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
    DeviceFlowPollResult, DeviceFlowStart, GhCliAccount, GitHubProvider, RawDevicePoll,
    check_gh_cli_status_detailed, import_gh_cli_token_for, poll_device_flow_raw, start_device_flow,
};
use crate::providers::http::hidden_cmd;
use crate::providers::keyring_store::{
    KeyringSecretStore, SecretStore, account_secret_key, provider_secret_key,
};

pub const GITHUB_CLIENT_ID_ENV: &str = "KRAKEN_GITHUB_CLIENT_ID";

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct ProviderAccount {
    #[serde(default)]
    pub id: String,
    /// "github" | "generic" (extensible to "gitlab" | "bitbucket")
    pub provider: String,
    pub username: String,
    pub display_name: Option<String>,
    pub email: Option<String>,
    pub avatar_url: Option<String>,
    pub profile_url: Option<String>,
    /// "oauth_device" | "pat" | "gh_cli" | "local"
    pub auth_method: String,
    #[serde(default)]
    pub scopes: Vec<String>,
    /// Optional user-defined alias (e.g. "Trabajo", "Personal")
    #[serde(default)]
    pub label: Option<String>,
    /// Optional accent hex color (e.g. "#38bdf8")
    #[serde(default)]
    pub color: Option<String>,
    /// Git commit author name (`user.name`)
    #[serde(default)]
    pub git_name: Option<String>,
    /// Git commit author email (`user.email`)
    #[serde(default)]
    pub git_email: Option<String>,
    /// Optional path to an SSH private key file
    #[serde(default)]
    pub ssh_key_path: Option<String>,
    /// Whether this account is the default fallback
    #[serde(default)]
    pub is_default: bool,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
pub struct AccountProfileUpdate {
    pub label: Option<String>,
    pub color: Option<String>,
    pub git_name: Option<String>,
    pub git_email: Option<String>,
    pub ssh_key_path: Option<String>,
    pub is_default: Option<bool>,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct CreateGenericAccountRequest {
    pub label: String,
    pub color: Option<String>,
    pub git_name: String,
    pub git_email: String,
    pub ssh_key_path: Option<String>,
    pub is_default: Option<bool>,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct ResolvedRepoAccount {
    pub account: Option<ProviderAccount>,
    /// "explicit" | "auto_remote" | "auto_email" | "default" | "none"
    pub source: String,
    pub local_git_name: Option<String>,
    pub local_git_email: Option<String>,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct SshKeyCandidate {
    pub name: String,
    pub path: String,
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
    #[serde(default)]
    pub accounts: Vec<ProviderAccount>,
    pub gh_cli_available: bool,
    pub gh_cli_authenticated: bool,
    pub gh_cli_user: Option<String>,
    #[serde(default)]
    pub gh_cli_accounts: Vec<GhCliAccount>,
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
    /// Legacy v1 single-account map (migrated transparently to `account_list` on load).
    #[serde(default, skip_serializing_if = "HashMap::is_empty")]
    accounts: HashMap<String, ProviderAccount>,
    /// Multi-account v2 list.
    #[serde(default)]
    account_list: Vec<ProviderAccount>,
    /// Explicit mapping of normalized repo path -> account_id.
    #[serde(default)]
    repo_bindings: HashMap<String, String>,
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
            account_list: Vec::new(),
            repo_bindings: HashMap::new(),
        }
    }
}

pub fn make_account_id(provider: &str, handle: &str) -> String {
    let clean: String = handle
        .trim()
        .to_ascii_lowercase()
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() || c == '-' || c == '_' || c == '.' { c } else { '-' })
        .collect();
    let trimmed = clean.trim_matches('-');
    let slug = if trimmed.is_empty() { "account" } else { trimmed };
    format!("{}:{slug}", provider.trim().to_ascii_lowercase())
}

pub fn normalize_repo_key(path: &str) -> String {
    let trimmed = path.trim().trim_end_matches(['/', '\\']);
    #[cfg(windows)]
    {
        trimmed.replace('/', "\\").to_ascii_lowercase()
    }
    #[cfg(not(windows))]
    {
        trimmed.to_string()
    }
}

fn clean_opt(val: Option<String>) -> Option<String> {
    val.map(|s| s.trim().to_string()).filter(|s| !s.is_empty())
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
        let mut mgr = Self {
            config_path,
            config,
            secrets,
            registry: ProviderRegistry::default(),
        };
        mgr.migrate_legacy_accounts();
        mgr
    }

    fn migrate_legacy_accounts(&mut self) {
        if self.config.accounts.is_empty() {
            // Ensure all v2 accounts have an id and at least one default if non-empty
            let mut changed = false;
            for acc in &mut self.config.account_list {
                if acc.id.trim().is_empty() {
                    acc.id = make_account_id(&acc.provider, &acc.username);
                    changed = true;
                }
                if acc.git_name.is_none() {
                    acc.git_name = acc.display_name.clone().or_else(|| Some(acc.username.clone()));
                }
                if acc.git_email.is_none() {
                    acc.git_email = acc.email.clone();
                }
            }
            if !self.config.account_list.is_empty()
                && !self.config.account_list.iter().any(|a| a.is_default)
            {
                self.config.account_list[0].is_default = true;
                changed = true;
            }
            if changed {
                let _ = self.save();
            }
            return;
        }

        let legacy = std::mem::take(&mut self.config.accounts);
        for (provider_id, mut acc) in legacy {
            if acc.provider.trim().is_empty() {
                acc.provider = provider_id.clone();
            }
            if acc.id.trim().is_empty() {
                acc.id = make_account_id(&acc.provider, &acc.username);
            }
            if acc.git_name.is_none() {
                acc.git_name = acc.display_name.clone().or_else(|| Some(acc.username.clone()));
            }
            if acc.git_email.is_none() {
                acc.git_email = acc.email.clone();
            }
            // Migrate keyring secret from `provider:<id>` -> `account:<account_id>`
            let old_key = provider_secret_key(&provider_id);
            let new_key = account_secret_key(&acc.id);
            if self.secrets.get_secret(&new_key).ok().flatten().is_none() {
                if let Ok(Some(tok)) = self.secrets.get_secret(&old_key) {
                    if !tok.trim().is_empty() {
                        let _ = self.secrets.set_secret(&new_key, tok.trim());
                    }
                }
            }
            if !self.config.account_list.iter().any(|a| a.id == acc.id) {
                self.config.account_list.push(acc);
            }
        }

        if !self.config.account_list.is_empty()
            && !self.config.account_list.iter().any(|a| a.is_default)
        {
            self.config.account_list[0].is_default = true;
        }
        let _ = self.save();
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
        self.config.github_client_id = clean_opt(client_id);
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

    /// Lists all configured accounts (GitHub + generic/SSH).
    pub fn list_accounts(&self) -> Vec<ProviderAccount> {
        self.config.account_list.clone()
    }

    /// Lists all accounts belonging to a specific provider (e.g. "github" or "generic").
    /// For token-backed providers like "github", only accounts whose keyring token is present are returned.
    pub fn list_connected_accounts_for_provider(&self, provider_id: &str) -> Vec<ProviderAccount> {
        self.config
            .account_list
            .iter()
            .filter(|a| a.provider == provider_id)
            .filter(|a| {
                if provider_id == "generic" {
                    true
                } else {
                    self.get_token_for_account(&a.id).is_some()
                }
            })
            .cloned()
            .collect()
    }

    pub fn get_account_by_id(&self, account_id: &str) -> Option<ProviderAccount> {
        self.config
            .account_list
            .iter()
            .find(|a| a.id == account_id)
            .cloned()
    }

    pub fn get_token_for_account(&self, account_id: &str) -> Option<String> {
        if let Some(tok) = self
            .secrets
            .get_secret(&account_secret_key(account_id))
            .ok()
            .flatten()
            .filter(|t| !t.trim().is_empty())
        {
            return Some(tok);
        }
        // Fallback for legacy key if this is a github account
        if let Some(acc) = self.get_account_by_id(account_id) {
            if acc.provider == "github" {
                return self
                    .secrets
                    .get_secret(&provider_secret_key("github"))
                    .ok()
                    .flatten()
                    .filter(|t| !t.trim().is_empty());
            }
        }
        None
    }

    /// Returns the primary/default account for `provider_id`.
    pub fn get_account(&self, provider_id: &str) -> Option<ProviderAccount> {
        let list = self.list_connected_accounts_for_provider(provider_id);
        list.iter()
            .find(|a| a.is_default)
            .or_else(|| list.first())
            .cloned()
    }

    /// Returns the token for the primary/default account of `provider_id`.
    pub fn get_token(&self, provider_id: &str) -> Option<String> {
        if let Some(acc) = self.get_account(provider_id) {
            if let Some(tok) = self.get_token_for_account(&acc.id) {
                return Some(tok);
            }
        }
        self.secrets
            .get_secret(&provider_secret_key(provider_id))
            .ok()
            .flatten()
            .filter(|t| !t.trim().is_empty())
    }

    pub fn list_providers(&self) -> Vec<ProviderSummary> {
        let (gh_avail, gh_auth, gh_user, gh_accounts_cli) = check_gh_cli_status_detailed();
        let gh_accounts = self.list_connected_accounts_for_provider("github");
        let primary_gh = gh_accounts
            .iter()
            .find(|a| a.is_default)
            .or_else(|| gh_accounts.first())
            .cloned();
        let cid_info = self.resolve_github_client_id(None);

        let github = ProviderSummary {
            id: "github".into(),
            name: "GitHub".into(),
            supported: true,
            connected: !gh_accounts.is_empty(),
            account: primary_gh,
            accounts: gh_accounts,
            gh_cli_available: gh_avail,
            gh_cli_authenticated: gh_auth,
            gh_cli_user: gh_user,
            gh_cli_accounts: gh_accounts_cli,
            has_oauth_client_id: cid_info.is_some(),
            oauth_client_id_source: cid_info.map(|(_, src)| src.to_string()),
        };

        let gitlab = ProviderSummary {
            id: "gitlab".into(),
            name: "GitLab".into(),
            supported: false,
            connected: false,
            account: None,
            accounts: Vec::new(),
            gh_cli_available: false,
            gh_cli_authenticated: false,
            gh_cli_user: None,
            gh_cli_accounts: Vec::new(),
            has_oauth_client_id: false,
            oauth_client_id_source: None,
        };

        let bitbucket = ProviderSummary {
            id: "bitbucket".into(),
            name: "Bitbucket".into(),
            supported: false,
            connected: false,
            account: None,
            accounts: Vec::new(),
            gh_cli_available: false,
            gh_cli_authenticated: false,
            gh_cli_user: None,
            gh_cli_accounts: Vec::new(),
            has_oauth_client_id: false,
            oauth_client_id_source: None,
        };

        vec![github, gitlab, bitbucket]
    }

    /// Saves or updates a connected provider account and stores its secret under `account:<id>`.
    pub fn save_connected_account(
        &mut self,
        provider_id: &str,
        token: &str,
        mut account: ProviderAccount,
    ) -> Result<ProviderAccount, AppError> {
        if account.provider.trim().is_empty() {
            account.provider = provider_id.to_string();
        }
        if account.id.trim().is_empty() {
            account.id = make_account_id(&account.provider, &account.username);
        }
        if account.git_name.is_none() {
            account.git_name = account
                .display_name
                .clone()
                .or_else(|| Some(account.username.clone()));
        }
        if account.git_email.is_none() {
            account.git_email = account.email.clone();
        }

        // Preserve user-customized fields if reconnecting an existing account
        if let Some(existing) = self
            .config
            .account_list
            .iter()
            .find(|a| a.id == account.id)
            .cloned()
        {
            if account.label.is_none() {
                account.label = existing.label;
            }
            if account.color.is_none() {
                account.color = existing.color;
            }
            if existing.git_name.is_some() {
                account.git_name = existing.git_name;
            }
            if existing.git_email.is_some() {
                account.git_email = existing.git_email;
            }
            if account.ssh_key_path.is_none() {
                account.ssh_key_path = existing.ssh_key_path;
            }
            account.is_default = existing.is_default;
        } else if self.config.account_list.is_empty() {
            account.is_default = true;
        }

        self.secrets
            .set_secret(&account_secret_key(&account.id), token.trim())?;

        if let Some(slot) = self
            .config
            .account_list
            .iter_mut()
            .find(|a| a.id == account.id)
        {
            *slot = account.clone();
        } else {
            self.config.account_list.push(account.clone());
        }

        self.save()?;
        Ok(account)
    }

    /// Creates a generic/SSH-only Git profile account (no GitHub/provider API token required).
    pub fn create_generic_account(
        &mut self,
        req: CreateGenericAccountRequest,
    ) -> Result<ProviderAccount, AppError> {
        let label = req.label.trim().to_string();
        let git_name = req.git_name.trim().to_string();
        let git_email = req.git_email.trim().to_string();
        if label.is_empty() {
            return Err(AppError::GitFailed {
                stderr: "Account label is required.".into(),
            });
        }
        if git_name.is_empty() || git_email.is_empty() {
            return Err(AppError::GitFailed {
                stderr: "Git name and email are required.".into(),
            });
        }

        let base_id = make_account_id("generic", &label);
        let mut id = base_id.clone();
        let mut suffix = 2usize;
        while self.config.account_list.iter().any(|a| a.id == id) {
            id = format!("{base_id}-{suffix}");
            suffix += 1;
        }

        let make_default = req.is_default.unwrap_or(false) || self.config.account_list.is_empty();
        if make_default {
            for a in &mut self.config.account_list {
                a.is_default = false;
            }
        }

        let account = ProviderAccount {
            id,
            provider: "generic".into(),
            username: git_email.clone(),
            display_name: Some(git_name.clone()),
            email: Some(git_email.clone()),
            avatar_url: None,
            profile_url: None,
            auth_method: "local".into(),
            scopes: Vec::new(),
            label: Some(label),
            color: clean_opt(req.color),
            git_name: Some(git_name),
            git_email: Some(git_email),
            ssh_key_path: clean_opt(req.ssh_key_path),
            is_default: make_default,
        };

        self.config.account_list.push(account.clone());
        self.save()?;
        Ok(account)
    }

    /// Updates editable profile metadata for an existing account.
    pub fn update_account_profile(
        &mut self,
        account_id: &str,
        patch: AccountProfileUpdate,
    ) -> Result<ProviderAccount, AppError> {
        let idx = self
            .config
            .account_list
            .iter()
            .position(|a| a.id == account_id)
            .ok_or_else(|| AppError::GitFailed {
                stderr: format!("Account '{account_id}' not found."),
            })?;

        if patch.is_default == Some(true) {
            for a in &mut self.config.account_list {
                a.is_default = false;
            }
        }

        let acc = &mut self.config.account_list[idx];
        if let Some(label) = patch.label {
            acc.label = clean_opt(Some(label));
        }
        if let Some(color) = patch.color {
            acc.color = clean_opt(Some(color));
        }
        if let Some(git_name) = patch.git_name {
            acc.git_name = clean_opt(Some(git_name));
            if acc.provider == "generic" {
                acc.display_name = acc.git_name.clone();
            }
        }
        if let Some(git_email) = patch.git_email {
            acc.git_email = clean_opt(Some(git_email));
            if acc.provider == "generic" {
                acc.email = acc.git_email.clone();
                if let Some(ref em) = acc.git_email {
                    acc.username = em.clone();
                }
            }
        }
        if let Some(ssh_key_path) = patch.ssh_key_path {
            acc.ssh_key_path = clean_opt(Some(ssh_key_path));
        }
        if let Some(is_default) = patch.is_default {
            acc.is_default = is_default;
        }

        let updated = acc.clone();
        if !self.config.account_list.is_empty()
            && !self.config.account_list.iter().any(|a| a.is_default)
        {
            self.config.account_list[0].is_default = true;
        }
        self.save()?;
        Ok(updated)
    }

    pub fn set_default_account(&mut self, account_id: &str) -> Result<(), AppError> {
        if !self.config.account_list.iter().any(|a| a.id == account_id) {
            return Err(AppError::GitFailed {
                stderr: format!("Account '{account_id}' not found."),
            });
        }
        for a in &mut self.config.account_list {
            a.is_default = a.id == account_id;
        }
        self.save()
    }

    /// Removes a specific account by ID, wiping its keyring secret and repo bindings.
    pub fn remove_account(&mut self, account_id: &str) -> Result<(), AppError> {
        let _ = self.secrets.delete_secret(&account_secret_key(account_id));
        let was_github = self
            .config
            .account_list
            .iter()
            .find(|a| a.id == account_id)
            .is_some_and(|a| a.provider == "github");
        self.config.account_list.retain(|a| a.id != account_id);
        self.config.repo_bindings.retain(|_, v| v != account_id);

        if was_github && !self.config.account_list.iter().any(|a| a.provider == "github") {
            let _ = self.secrets.delete_secret(&provider_secret_key("github"));
        }
        if !self.config.account_list.is_empty()
            && !self.config.account_list.iter().any(|a| a.is_default)
        {
            self.config.account_list[0].is_default = true;
        }
        self.save()
    }

    /// Disconnects all accounts for `provider_id` (legacy compatibility).
    pub fn disconnect(&mut self, provider_id: &str) -> Result<(), AppError> {
        let ids: Vec<String> = self
            .config
            .account_list
            .iter()
            .filter(|a| a.provider == provider_id)
            .map(|a| a.id.clone())
            .collect();
        for id in ids {
            let _ = self.secrets.delete_secret(&account_secret_key(&id));
            self.config.repo_bindings.retain(|_, v| v != &id);
        }
        let _ = self.secrets.delete_secret(&provider_secret_key(provider_id));
        self.config.account_list.retain(|a| a.provider != provider_id);
        if !self.config.account_list.is_empty()
            && !self.config.account_list.iter().any(|a| a.is_default)
        {
            self.config.account_list[0].is_default = true;
        }
        self.save()
    }

    /// Explicitly binds `repo_path` to `account_id`, or clears the explicit binding when `None`.
    pub fn bind_repo_account(
        &mut self,
        repo_path: &str,
        account_id: Option<&str>,
    ) -> Result<(), AppError> {
        let key = normalize_repo_key(repo_path);
        match account_id.map(str::trim).filter(|s| !s.is_empty()) {
            Some(id) => {
                if !self.config.account_list.iter().any(|a| a.id == id) {
                    return Err(AppError::GitFailed {
                        stderr: format!("Account '{id}' not found."),
                    });
                }
                self.config.repo_bindings.insert(key, id.to_string());
            }
            None => {
                self.config.repo_bindings.remove(&key);
            }
        }
        self.save()
    }

    /// Resolves which account applies to `repo_path`, returning `(account, source)` where
    /// `source` is one of `"explicit" | "auto_remote" | "auto_email" | "default" | "none"`.
    pub fn resolve_account_for_repo(
        &self,
        repo_path: &str,
        remote_owner: Option<&str>,
        local_email: Option<&str>,
    ) -> (Option<ProviderAccount>, &'static str) {
        let key = normalize_repo_key(repo_path);

        // 1. Explicit per-repo binding
        if let Some(bound_id) = self.config.repo_bindings.get(&key) {
            if let Some(acc) = self.get_account_by_id(bound_id) {
                return (Some(acc), "explicit");
            }
        }

        // 2. Auto-detect by remote owner (matches GitHub username)
        if let Some(owner) = remote_owner.map(str::trim).filter(|s| !s.is_empty()) {
            if let Some(acc) = self
                .config
                .account_list
                .iter()
                .find(|a| a.provider == "github" && a.username.eq_ignore_ascii_case(owner))
            {
                return (Some(acc.clone()), "auto_remote");
            }
        }

        // 3. Auto-detect by local git config user.email
        if let Some(email) = local_email.map(str::trim).filter(|s| !s.is_empty()) {
            if let Some(acc) = self.config.account_list.iter().find(|a| {
                a.git_email
                    .as_deref()
                    .is_some_and(|e| e.eq_ignore_ascii_case(email))
                    || a.email
                        .as_deref()
                        .is_some_and(|e| e.eq_ignore_ascii_case(email))
            }) {
                return (Some(acc.clone()), "auto_email");
            }
        }

        // 4. Default account fallback
        if let Some(acc) = self
            .config
            .account_list
            .iter()
            .find(|a| a.is_default)
            .or_else(|| self.config.account_list.first())
        {
            return (Some(acc.clone()), "default");
        }

        (None, "none")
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

    pub fn import_gh_cli(&self, username: Option<&str>) -> Result<(String, ProviderAccount), AppError> {
        import_gh_cli_token_for(username)
    }
}

/// Lists likely private SSH key files in `~/.ssh`.
pub fn list_ssh_keys() -> Vec<SshKeyCandidate> {
    let home = std::env::var_os("USERPROFILE")
        .or_else(|| std::env::var_os("HOME"))
        .map(PathBuf::from);
    let Some(home_dir) = home else {
        return Vec::new();
    };
    list_ssh_keys_in_dir(&home_dir.join(".ssh"))
}

pub fn list_ssh_keys_in_dir(ssh_dir: &Path) -> Vec<SshKeyCandidate> {
    let Ok(entries) = fs::read_dir(ssh_dir) else {
        return Vec::new();
    };
    let ignored = [
        "config",
        "known_hosts",
        "known_hosts.old",
        "authorized_keys",
        "authorized_keys2",
        "environment",
    ];
    let mut keys = Vec::new();
    for entry in entries.flatten() {
        let path = entry.path();
        if !path.is_file() {
            continue;
        }
        let Some(name) = path.file_name().and_then(|n| n.to_str()) else {
            continue;
        };
        let lower = name.to_ascii_lowercase();
        if lower.ends_with(".pub")
            || lower.ends_with(".ppk")
            || lower.ends_with(".bak")
            || ignored.contains(&lower.as_str())
            || lower.starts_with('.')
        {
            continue;
        }
        keys.push(SshKeyCandidate {
            name: name.to_string(),
            path: path.to_string_lossy().into_owned(),
        });
    }
    keys.sort_by(|a, b| a.name.cmp(&b.name));
    keys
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

    fn sample_github_account(username: &str, email: Option<&str>) -> ProviderAccount {
        ProviderAccount {
            id: make_account_id("github", username),
            provider: "github".into(),
            username: username.into(),
            display_name: Some(format!("User {username}")),
            email: email.map(str::to_string),
            avatar_url: None,
            profile_url: Some(format!("https://github.com/{username}")),
            auth_method: "pat".into(),
            scopes: vec!["repo".into()],
            label: None,
            color: None,
            git_name: Some(format!("User {username}")),
            git_email: email.map(str::to_string),
            ssh_key_path: None,
            is_default: false,
        }
    }

    #[test]
    fn provider_manager_persists_multiple_accounts_and_generic_profiles() {
        let dir = tempfile::tempdir().unwrap();
        let secrets = Arc::new(MemorySecretStore::default());
        let mut mgr = ProviderManager::load_with_store(dir.path(), secrets.clone());

        let personal = mgr
            .save_connected_account(
                "github",
                "ghp_personal",
                sample_github_account("flavio-personal", Some("flavio@personal.dev")),
            )
            .unwrap();
        let work = mgr
            .save_connected_account(
                "github",
                "ghp_work",
                sample_github_account("flavio-work", Some("flavio@company.com")),
            )
            .unwrap();
        let generic = mgr
            .create_generic_account(CreateGenericAccountRequest {
                label: "Self-Hosted".into(),
                color: Some("#22c55e".into()),
                git_name: "Flavio Corp".into(),
                git_email: "flavio@corp.local".into(),
                ssh_key_path: Some("C:\\Users\\Flavio\\.ssh\\id_corp".into()),
                is_default: Some(false),
            })
            .unwrap();

        assert!(personal.is_default);
        assert!(!work.is_default);
        assert_eq!(mgr.list_accounts().len(), 3);
        assert_eq!(mgr.get_token_for_account(&personal.id).as_deref(), Some("ghp_personal"));
        assert_eq!(mgr.get_token_for_account(&work.id).as_deref(), Some("ghp_work"));

        // Edit profile metadata
        let updated_work = mgr
            .update_account_profile(
                &work.id,
                AccountProfileUpdate {
                    label: Some("Trabajo".into()),
                    color: Some("#a855f7".into()),
                    ssh_key_path: Some("C:\\Users\\Flavio\\.ssh\\id_work".into()),
                    ..Default::default()
                },
            )
            .unwrap();
        assert_eq!(updated_work.label.as_deref(), Some("Trabajo"));
        assert_eq!(updated_work.color.as_deref(), Some("#a855f7"));

        // Reload from disk and verify secrets never leak into providers.json
        let reloaded = ProviderManager::load_with_store(dir.path(), secrets.clone());
        assert_eq!(reloaded.list_accounts().len(), 3);
        assert_eq!(reloaded.get_token_for_account(&work.id).as_deref(), Some("ghp_work"));
        let disk_json = fs::read_to_string(dir.path().join("providers.json")).unwrap();
        assert!(!disk_json.contains("ghp_personal"));
        assert!(!disk_json.contains("ghp_work"));

        // Remove work account and ensure generic + personal remain
        let mut mgr2 = reloaded;
        mgr2.remove_account(&work.id).unwrap();
        assert_eq!(mgr2.list_accounts().len(), 2);
        assert_eq!(mgr2.get_token_for_account(&work.id), None);
        assert!(mgr2.get_account_by_id(&generic.id).is_some());
    }

    #[test]
    fn migrates_legacy_single_account_and_keyring_secret() {
        let dir = tempfile::tempdir().unwrap();
        let secrets = Arc::new(MemorySecretStore::default());
        secrets
            .set_secret(&provider_secret_key("github"), "ghp_legacy_secret")
            .unwrap();

        let legacy_json = r#"{
            "github_client_id": "Iv1.abc",
            "preferred_clone_protocol": "https",
            "accounts": {
                "github": {
                    "provider": "github",
                    "username": "octocat",
                    "display_name": "The Octocat",
                    "email": "octocat@github.com",
                    "auth_method": "pat",
                    "scopes": ["repo"]
                }
            }
        }"#;
        fs::write(dir.path().join("providers.json"), legacy_json).unwrap();

        let mgr = ProviderManager::load_with_store(dir.path(), secrets.clone());
        let accounts = mgr.list_accounts();
        assert_eq!(accounts.len(), 1);
        assert_eq!(accounts[0].id, "github:octocat");
        assert!(accounts[0].is_default);
        assert_eq!(accounts[0].git_name.as_deref(), Some("The Octocat"));
        assert_eq!(accounts[0].git_email.as_deref(), Some("octocat@github.com"));
        assert_eq!(
            mgr.get_token_for_account("github:octocat").as_deref(),
            Some("ghp_legacy_secret")
        );
    }

    #[test]
    fn resolves_repo_account_by_explicit_then_remote_then_email_then_default() {
        let dir = tempfile::tempdir().unwrap();
        let secrets = Arc::new(MemorySecretStore::default());
        let mut mgr = ProviderManager::load_with_store(dir.path(), secrets);

        let acc1 = mgr
            .save_connected_account(
                "github",
                "tok1",
                sample_github_account("personal-user", Some("me@home.dev")),
            )
            .unwrap();
        let acc2 = mgr
            .save_connected_account(
                "github",
                "tok2",
                sample_github_account("work-user", Some("me@work.com")),
            )
            .unwrap();

        // Default fallback
        let (res, src) = mgr.resolve_account_for_repo("D:\\repos\\unknown", Some("other-org"), None);
        assert_eq!(res.unwrap().id, acc1.id);
        assert_eq!(src, "default");

        // Auto-detect by remote owner
        let (res, src) = mgr.resolve_account_for_repo("D:\\repos\\w1", Some("Work-User"), None);
        assert_eq!(res.unwrap().id, acc2.id);
        assert_eq!(src, "auto_remote");

        // Auto-detect by local git email
        let (res, src) =
            mgr.resolve_account_for_repo("D:\\repos\\w2", Some("acme-org"), Some("me@work.com"));
        assert_eq!(res.unwrap().id, acc2.id);
        assert_eq!(src, "auto_email");

        // Explicit binding overrides everything
        mgr.bind_repo_account("D:\\repos\\w1", Some(&acc1.id)).unwrap();
        let (res, src) = mgr.resolve_account_for_repo("d:/repos/w1/", Some("work-user"), Some("me@work.com"));
        assert_eq!(res.unwrap().id, acc1.id);
        assert_eq!(src, "explicit");
    }

    #[test]
    fn lists_ssh_private_keys_skipping_public_and_config_files() {
        let dir = tempfile::tempdir().unwrap();
        fs::write(dir.path().join("id_ed25519"), "PRIVATE").unwrap();
        fs::write(dir.path().join("id_ed25519.pub"), "PUBLIC").unwrap();
        fs::write(dir.path().join("id_work"), "PRIVATE").unwrap();
        fs::write(dir.path().join("config"), "Host *").unwrap();
        fs::write(dir.path().join("known_hosts"), "github.com ...").unwrap();

        let keys = list_ssh_keys_in_dir(dir.path());
        let names: Vec<_> = keys.into_iter().map(|k| k.name).collect();
        assert_eq!(names, vec!["id_ed25519", "id_work"]);
    }
}
