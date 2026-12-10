pub mod clone;
pub mod github;
pub mod http;
pub mod keyring_store;

use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Arc;

use serde::{Deserialize, Serialize};

use crate::error::AppError;
use crate::providers::github::{
    DeviceFlowPollResult, DeviceFlowStart, GitHubProvider, RawDevicePoll, check_gh_cli_status,
    import_gh_cli_token, poll_device_flow_raw, start_device_flow,
};
use crate::providers::http::hidden_cmd;
use crate::providers::keyring_store::{KeyringSecretStore, SecretStore, provider_secret_key};

pub const GITHUB_CLIENT_ID_ENV: &str = "KRAKEN_GITHUB_CLIENT_ID";

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct ProviderAccount {
    pub provider: String,
    pub username: String,
    pub display_name: Option<String>,
    pub email: Option<String>,
    pub avatar_url: Option<String>,
    pub profile_url: Option<String>,
    /// "oauth_device" | "pat" | "gh_cli"
    pub auth_method: String,
    pub scopes: Vec<String>,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct RemoteRepository {
    pub id: String,
    pub name: String,
    pub full_name: String,
    pub owner: String,
    pub owner_avatar_url: Option<String>,
    pub owner_type: String,
    pub description: Option<String>,
    pub private: bool,
    pub fork: bool,
    pub archived: bool,
    pub default_branch: String,
    pub clone_url: String,
    pub ssh_url: String,
    pub html_url: String,
    pub language: Option<String>,
    pub stargazers_count: u64,
    pub updated_at: String,
    pub is_owner: bool,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct ProviderSummary {
    pub id: String,
    pub name: String,
    pub supported: bool,
    pub connected: bool,
    pub account: Option<ProviderAccount>,
    pub gh_cli_available: bool,
    pub gh_cli_authenticated: bool,
    pub gh_cli_user: Option<String>,
    pub has_oauth_client_id: bool,
    pub oauth_client_id_source: Option<String>,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct ProviderPreferences {
    pub github_client_id: Option<String>,
    pub default_clone_dir: Option<String>,
    pub preferred_clone_protocol: String,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
struct StoredProvidersConfig {
    #[serde(default)]
    github_client_id: Option<String>,
    #[serde(default)]
    default_clone_dir: Option<String>,
    #[serde(default = "default_protocol")]
    preferred_clone_protocol: String,
    #[serde(default)]
    accounts: HashMap<String, ProviderAccount>,
}

fn default_protocol() -> String {
    "https".into()
}

impl Default for StoredProvidersConfig {
    fn default() -> Self {
        Self {
            github_client_id: None,
            default_clone_dir: None,
            preferred_clone_protocol: default_protocol(),
            accounts: HashMap::new(),
        }
    }
}

/// Extensible trait implemented by each Git hosting provider (GitHub, future GitLab/Bitbucket).
pub trait GitProvider: Send + Sync {
    fn id(&self) -> &'static str;
    fn display_name(&self) -> &'static str;
    fn validate_token(&self, token: &str, auth_method: &str) -> Result<ProviderAccount, AppError>;
    fn list_repositories(
        &self,
        token: &str,
        viewer_login: Option<&str>,
    ) -> Result<Vec<RemoteRepository>, AppError>;
}

pub struct ProviderRegistry {
    providers: HashMap<&'static str, Box<dyn GitProvider>>,
}

impl Default for ProviderRegistry {
    fn default() -> Self {
        let mut providers: HashMap<&'static str, Box<dyn GitProvider>> = HashMap::new();
        let gh = GitHubProvider;
        providers.insert(gh.id(), Box::new(gh));
        Self { providers }
    }
}

impl ProviderRegistry {
    pub fn get(&self, id: &str) -> Option<&dyn GitProvider> {
        self.providers.get(id).map(|b| b.as_ref())
    }
}

pub struct ProviderManager {
    config_path: PathBuf,
    config: StoredProvidersConfig,
    secrets: Arc<dyn SecretStore>,
    registry: ProviderRegistry,
}

impl ProviderManager {
    pub fn load(app_data_dir: &Path) -> Self {
        Self::load_with_store(app_data_dir, Arc::new(KeyringSecretStore))
    }

    pub fn load_with_store(app_data_dir: &Path, secrets: Arc<dyn SecretStore>) -> Self {
        let config_path = app_data_dir.join("providers.json");
        let config: StoredProvidersConfig = fs::read_to_string(&config_path)
            .ok()
            .and_then(|s| serde_json::from_str(&s).ok())
            .unwrap_or_default();
        Self {
            config_path,
            config,
            secrets,
            registry: ProviderRegistry::default(),
        }
    }

    fn save(&self) -> Result<(), AppError> {
        if let Some(parent) = self.config_path.parent() {
            let _ = fs::create_dir_all(parent);
        }
        let json = serde_json::to_string_pretty(&self.config).map_err(|e| AppError::GitFailed {
            stderr: format!("Failed to serialize provider config: {e}"),
        })?;
        fs::write(&self.config_path, json).map_err(|e| AppError::GitFailed {
            stderr: format!("Failed to save provider config: {e}"),
        })
    }

    pub fn resolve_github_client_id(&self, override_id: Option<&str>) -> Option<(String, &'static str)> {
        if let Some(id) = override_id.map(str::trim).filter(|s| !s.is_empty()) {
            return Some((id.to_string(), "override"));
        }
        if let Some(id) = self
            .config
            .github_client_id
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
        {
            return Some((id.to_string(), "config"));
        }
        if let Ok(env_id) = std::env::var(GITHUB_CLIENT_ID_ENV) {
            let trimmed = env_id.trim();
            if !trimmed.is_empty() {
                return Some((trimmed.to_string(), "env"));
            }
        }
        None
    }

    pub fn preferences(&self) -> ProviderPreferences {
        ProviderPreferences {
            github_client_id: self.config.github_client_id.clone(),
            default_clone_dir: self.config.default_clone_dir.clone(),
            preferred_clone_protocol: self.config.preferred_clone_protocol.clone(),
        }
    }

    pub fn set_github_client_id(&mut self, client_id: Option<String>) -> Result<(), AppError> {
        self.config.github_client_id = client_id
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty());
        self.save()
    }

    pub fn set_clone_preferences(
        &mut self,
        default_clone_dir: Option<String>,
        preferred_protocol: Option<String>,
    ) -> Result<(), AppError> {
        if let Some(dir) = default_clone_dir {
            let trimmed = dir.trim().to_string();
            self.config.default_clone_dir = if trimmed.is_empty() { None } else { Some(trimmed) };
        }
        if let Some(proto) = preferred_protocol {
            if proto == "https" || proto == "ssh" {
                self.config.preferred_clone_protocol = proto;
            }
        }
        self.save()
    }

    pub fn get_token(&self, provider_id: &str) -> Option<String> {
        self.secrets
            .get_secret(&provider_secret_key(provider_id))
            .ok()
            .flatten()
            .filter(|t| !t.trim().is_empty())
    }

    pub fn get_account(&self, provider_id: &str) -> Option<ProviderAccount> {
        self.config.accounts.get(provider_id).cloned()
    }

    pub fn list_providers(&self) -> Vec<ProviderSummary> {
        let (gh_avail, gh_auth, gh_user) = check_gh_cli_status();
        let gh_token_present = self.get_token("github").is_some();
        let gh_account = self.config.accounts.get("github").cloned();
        let cid_info = self.resolve_github_client_id(None);

        let github = ProviderSummary {
            id: "github".into(),
            name: "GitHub".into(),
            supported: true,
            connected: gh_token_present && gh_account.is_some(),
            account: if gh_token_present { gh_account } else { None },
            gh_cli_available: gh_avail,
            gh_cli_authenticated: gh_auth,
            gh_cli_user: gh_user,
            has_oauth_client_id: cid_info.is_some(),
            oauth_client_id_source: cid_info.map(|(_, src)| src.to_string()),
        };

        let gitlab = ProviderSummary {
            id: "gitlab".into(),
            name: "GitLab".into(),
            supported: false,
            connected: false,
            account: None,
            gh_cli_available: false,
            gh_cli_authenticated: false,
            gh_cli_user: None,
            has_oauth_client_id: false,
            oauth_client_id_source: None,
        };

        let bitbucket = ProviderSummary {
            id: "bitbucket".into(),
            name: "Bitbucket".into(),
            supported: false,
            connected: false,
            account: None,
            gh_cli_available: false,
            gh_cli_authenticated: false,
            gh_cli_user: None,
            has_oauth_client_id: false,
            oauth_client_id_source: None,
        };

        vec![github, gitlab, bitbucket]
    }

    pub fn save_connected_account(
        &mut self,
        provider_id: &str,
        token: &str,
        account: ProviderAccount,
    ) -> Result<ProviderAccount, AppError> {
        self.secrets
            .set_secret(&provider_secret_key(provider_id), token.trim())?;
        self.config.accounts.insert(provider_id.to_string(), account.clone());
        self.save()?;
        Ok(account)
    }

    pub fn disconnect(&mut self, provider_id: &str) -> Result<(), AppError> {
        self.secrets.delete_secret(&provider_secret_key(provider_id))?;
        self.config.accounts.remove(provider_id);
        self.save()
    }

    pub fn validate_pat_token(
        &self,
        provider_id: &str,
        token: &str,
    ) -> Result<ProviderAccount, AppError> {
        let provider = self.registry.get(provider_id).ok_or_else(|| AppError::GitFailed {
            stderr: format!("Provider '{provider_id}' is not supported yet."),
        })?;
        provider.validate_token(token, "pat")
    }

    pub fn list_repositories_with_token(
        &self,
        provider_id: &str,
        token: &str,
        viewer_login: Option<&str>,
    ) -> Result<Vec<RemoteRepository>, AppError> {
        let provider = self.registry.get(provider_id).ok_or_else(|| AppError::GitFailed {
            stderr: format!("Provider '{provider_id}' is not supported yet."),
        })?;
        provider.list_repositories(token, viewer_login)
    }

    pub fn start_github_device_flow(&self, client_id_override: Option<&str>) -> Result<DeviceFlowStart, AppError> {
        let (cid, _) = self
            .resolve_github_client_id(client_id_override)
            .ok_or_else(|| AppError::GitFailed {
                stderr: format!(
                    "No GitHub OAuth Client ID configured. Enter one below or set {GITHUB_CLIENT_ID_ENV}."
                ),
            })?;
        start_device_flow(&cid)
    }

    pub fn poll_github_device_flow_raw(
        &self,
        client_id_override: Option<&str>,
        device_code: &str,
    ) -> Result<RawDevicePoll, AppError> {
        let (cid, _) = self
            .resolve_github_client_id(client_id_override)
            .ok_or_else(|| AppError::GitFailed {
                stderr: "GitHub OAuth Client ID is missing.".into(),
            })?;
        poll_device_flow_raw(&cid, device_code)
    }

    pub fn finish_github_oauth_token(&self, access_token: &str) -> Result<ProviderAccount, AppError> {
        GitHubProvider.validate_token(access_token, "oauth_device")
    }

    pub fn import_gh_cli(&self) -> Result<(String, ProviderAccount), AppError> {
        import_gh_cli_token()
    }
}

/// Opens an https:// URL in the user's default system browser.
pub fn open_external_url(url: &str) -> Result<(), AppError> {
    let trimmed = url.trim();
    if !trimmed.starts_with("https://") && !trimmed.starts_with("http://") {
        return Err(AppError::GitFailed {
            stderr: "Only http(s) URLs can be opened externally.".into(),
        });
    }

    #[cfg(target_os = "windows")]
    {
        hidden_cmd("cmd")
            .args(["/C", "start", "", trimmed])
            .spawn()
            .map_err(|e| AppError::GitFailed {
                stderr: format!("Could not open browser: {e}"),
            })?;
    }

    #[cfg(target_os = "macos")]
    {
        hidden_cmd("open")
            .arg(trimmed)
            .spawn()
            .map_err(|e| AppError::GitFailed {
                stderr: format!("Could not open browser: {e}"),
            })?;
    }

    #[cfg(all(unix, not(target_os = "macos")))]
    {
        hidden_cmd("xdg-open")
            .arg(trimmed)
            .spawn()
            .map_err(|e| AppError::GitFailed {
                stderr: format!("Could not open browser: {e}"),
            })?;
    }

    Ok(())
}

pub fn build_poll_result(
    status: &str,
    interval: Option<u64>,
    account: Option<ProviderAccount>,
    message: Option<String>,
) -> DeviceFlowPollResult {
    DeviceFlowPollResult {
        status: status.into(),
        interval,
        account,
        message,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::providers::keyring_store::MemorySecretStore;

    #[test]
    fn provider_manager_persists_account_and_secrets_and_disconnects() {
        let dir = tempfile::tempdir().unwrap();
        let secrets = Arc::new(MemorySecretStore::default());
        let mut mgr = ProviderManager::load_with_store(dir.path(), secrets.clone());

        let account = ProviderAccount {
            provider: "github".into(),
            username: "octocat".into(),
            display_name: Some("The Octocat".into()),
            email: None,
            avatar_url: Some("https://avatars.githubusercontent.com/u/583231".into()),
            profile_url: Some("https://github.com/octocat".into()),
            auth_method: "pat".into(),
            scopes: vec!["repo".into()],
        };

        mgr.save_connected_account("github", "ghp_test_token", account.clone())
            .unwrap();
        mgr.set_github_client_id(Some("Iv1.123456".into())).unwrap();
        mgr.set_clone_preferences(Some("D:\\repos".into()), Some("ssh".into()))
            .unwrap();

        // Reload from disk with same secret store
        let reloaded = ProviderManager::load_with_store(dir.path(), secrets.clone());
        assert_eq!(reloaded.get_token("github").as_deref(), Some("ghp_test_token"));
        assert_eq!(reloaded.get_account("github"), Some(account));
        assert_eq!(reloaded.preferences().github_client_id.as_deref(), Some("Iv1.123456"));
        assert_eq!(reloaded.preferences().default_clone_dir.as_deref(), Some("D:\\repos"));
        assert_eq!(reloaded.preferences().preferred_clone_protocol, "ssh");

        // Ensure providers.json does NOT contain the secret token!
        let disk_json = fs::read_to_string(dir.path().join("providers.json")).unwrap();
        assert!(!disk_json.contains("ghp_test_token"));

        // Disconnect wipes both keyring secret and account metadata
        let mut mgr2 = reloaded;
        mgr2.disconnect("github").unwrap();
        assert_eq!(mgr2.get_token("github"), None);
        assert_eq!(mgr2.get_account("github"), None);
    }
}
