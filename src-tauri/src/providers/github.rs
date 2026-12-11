use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::error::AppError;
use crate::providers::http::{extract_api_error, hidden_cmd, request_json};
use crate::providers::{GitProvider, ProviderAccount, RemoteRepository};

const GITHUB_API: &str = "https://api.github.com";
const GITHUB_DEVICE_CODE_URL: &str = "https://github.com/login/device/code";
const GITHUB_OAUTH_TOKEN_URL: &str = "https://github.com/login/oauth/access_token";
const USER_AGENT: &str = "kraken-clone";

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct GhCliAccount {
    pub username: String,
    pub active: bool,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct DeviceFlowStart {
    pub device_code: String,
    pub user_code: String,
    pub verification_uri: String,
    pub expires_in: u64,
    pub interval: u64,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct DeviceFlowPollResult {
    /// "pending" | "slow_down" | "authorized" | "expired" | "denied" | "error"
    pub status: String,
    pub interval: Option<u64>,
    pub account: Option<ProviderAccount>,
    pub message: Option<String>,
}

pub enum RawDevicePoll {
    Pending,
    SlowDown(u64),
    Authorized(String),
    Expired,
    Denied,
    Error(String),
}

pub struct GitHubProvider;

impl GitHubProvider {
    fn auth_headers(token: &str) -> Vec<(&'static str, String)> {
        vec![
            ("Authorization", format!("Bearer {token}")),
            ("Accept", "application/vnd.github+json".into()),
            ("X-GitHub-Api-Version", "2022-11-28".into()),
            ("User-Agent", USER_AGENT.into()),
        ]
    }
}

impl GitProvider for GitHubProvider {
    fn id(&self) -> &'static str {
        "github"
    }

    fn display_name(&self) -> &'static str {
        "GitHub"
    }

    fn validate_token(&self, token: &str, auth_method: &str) -> Result<ProviderAccount, AppError> {
        let clean = token.trim();
        if clean.is_empty() {
            return Err(AppError::GitFailed {
                stderr: "GitHub token cannot be empty.".into(),
            });
        }

        let resp = request_json("GET", &format!("{GITHUB_API}/user"), &Self::auth_headers(clean), None)?;
        if resp.status < 200 || resp.status >= 300 {
            return Err(AppError::GitFailed {
                stderr: extract_api_error(resp.status, &resp.body, "GitHub authentication failed"),
            });
        }

        let scopes = resp
            .headers
            .get("x-oauth-scopes")
            .map(|s| {
                s.split(',')
                    .map(|part| part.trim().to_string())
                    .filter(|part| !part.is_empty())
                    .collect::<Vec<_>>()
            })
            .unwrap_or_default();

        parse_github_user(&resp.body, auth_method, scopes)
    }

    fn list_repositories(
        &self,
        token: &str,
        viewer_login: Option<&str>,
    ) -> Result<Vec<RemoteRepository>, AppError> {
        let clean = token.trim();
        if clean.is_empty() {
            return Err(AppError::GitFailed {
                stderr: "GitHub is not connected.".into(),
            });
        }

        let headers = Self::auth_headers(clean);
        let mut all = Vec::new();

        // Fetch up to 3 pages (300 most recently updated repos)
        for page in 1..=3 {
            let url = format!(
                "{GITHUB_API}/user/repos?affiliation=owner,collaborator,organization_member&sort=updated&direction=desc&per_page=100&page={page}"
            );
            let resp = request_json("GET", &url, &headers, None)?;
            if resp.status < 200 || resp.status >= 300 {
                return Err(AppError::GitFailed {
                    stderr: extract_api_error(resp.status, &resp.body, "Failed to load GitHub repositories"),
                });
            }

            let items = parse_github_repos(&resp.body, viewer_login)?;
            let count = items.len();
            all.extend(items);
            if count < 100 {
                break;
            }
        }

        Ok(all)
    }
}

pub fn parse_github_user(
    body: &str,
    auth_method: &str,
    scopes: Vec<String>,
) -> Result<ProviderAccount, AppError> {
    let v: Value = serde_json::from_str(body).map_err(|e| AppError::GitFailed {
        stderr: format!("Invalid GitHub user response: {e}"),
    })?;

    let username = v["login"]
        .as_str()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .ok_or_else(|| AppError::GitFailed {
            stderr: "GitHub response did not include a username.".into(),
        })?
        .to_string();

    let display_name = v["name"]
        .as_str()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string);
    let email = v["email"]
        .as_str()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string);
    let git_name = display_name.clone().or_else(|| Some(username.clone()));
    let git_email = email.clone();

    Ok(ProviderAccount {
        id: format!("github:{}", username.to_ascii_lowercase()),
        provider: "github".into(),
        username,
        display_name,
        email,
        avatar_url: v["avatar_url"].as_str().map(str::to_string),
        profile_url: v["html_url"].as_str().map(str::to_string),
        auth_method: auth_method.to_string(),
        scopes,
        label: None,
        color: None,
        git_name,
        git_email,
        ssh_key_path: None,
        is_default: false,
    })
}

pub fn parse_github_repos(body: &str, viewer_login: Option<&str>) -> Result<Vec<RemoteRepository>, AppError> {
    let arr: Vec<Value> = serde_json::from_str(body).map_err(|e| AppError::GitFailed {
        stderr: format!("Invalid GitHub repositories response: {e}"),
    })?;

    let viewer_lower = viewer_login.map(|s| s.to_ascii_lowercase());

    Ok(arr
        .into_iter()
        .filter_map(|v| {
            let name = v["name"].as_str()?.to_string();
            let full_name = v["full_name"].as_str()?.to_string();
            let owner = v["owner"]["login"].as_str().unwrap_or("").to_string();
            let is_owner = viewer_lower
                .as_ref()
                .map(|vl| owner.to_ascii_lowercase() == *vl)
                .unwrap_or(false);
            Some(RemoteRepository {
                id: v["id"].to_string(),
                name,
                full_name,
                owner,
                owner_avatar_url: v["owner"]["avatar_url"].as_str().map(str::to_string),
                owner_type: v["owner"]["type"].as_str().unwrap_or("User").to_string(),
                description: v["description"].as_str().map(str::to_string),
                private: v["private"].as_bool().unwrap_or(false),
                fork: v["fork"].as_bool().unwrap_or(false),
                archived: v["archived"].as_bool().unwrap_or(false),
                default_branch: v["default_branch"].as_str().unwrap_or("main").to_string(),
                clone_url: v["clone_url"].as_str().unwrap_or("").to_string(),
                ssh_url: v["ssh_url"].as_str().unwrap_or("").to_string(),
                html_url: v["html_url"].as_str().unwrap_or("").to_string(),
                language: v["language"].as_str().map(str::to_string),
                stargazers_count: v["stargazers_count"].as_u64().unwrap_or(0),
                updated_at: v["updated_at"].as_str().unwrap_or("").to_string(),
                is_owner,
            })
        })
        .collect())
}

pub fn start_device_flow(client_id: &str) -> Result<DeviceFlowStart, AppError> {
    let cid = client_id.trim();
    if cid.is_empty() {
        return Err(AppError::GitFailed {
            stderr: "GitHub OAuth Client ID is required to start Device Flow.".into(),
        });
    }

    let payload = serde_json::json!({
        "client_id": cid,
        "scope": "repo read:user read:org",
    });

    let resp = request_json(
        "POST",
        GITHUB_DEVICE_CODE_URL,
        &[
            ("Accept", "application/json".into()),
            ("User-Agent", USER_AGENT.into()),
        ],
        Some(&payload.to_string()),
    )?;

    if resp.status < 200 || resp.status >= 300 {
        return Err(AppError::GitFailed {
            stderr: extract_api_error(resp.status, &resp.body, "Could not start GitHub Device Flow"),
        });
    }

    let v: Value = serde_json::from_str(&resp.body).map_err(|e| AppError::GitFailed {
        stderr: format!("Invalid GitHub device flow response: {e}"),
    })?;

    if let Some(err) = v["error"].as_str() {
        let desc = v["error_description"].as_str().unwrap_or(err);
        return Err(AppError::GitFailed {
            stderr: format!("GitHub Device Flow error: {desc}"),
        });
    }

    Ok(DeviceFlowStart {
        device_code: v["device_code"].as_str().unwrap_or("").to_string(),
        user_code: v["user_code"].as_str().unwrap_or("").to_string(),
        verification_uri: v["verification_uri"]
            .as_str()
            .unwrap_or("https://github.com/login/device")
            .to_string(),
        expires_in: v["expires_in"].as_u64().unwrap_or(900),
        interval: v["interval"].as_u64().unwrap_or(5),
    })
}

pub fn poll_device_flow_raw(client_id: &str, device_code: &str) -> Result<RawDevicePoll, AppError> {
    let payload = serde_json::json!({
        "client_id": client_id.trim(),
        "device_code": device_code.trim(),
        "grant_type": "urn:ietf:params:oauth:grant-type:device_code",
    });

    let resp = request_json(
        "POST",
        GITHUB_OAUTH_TOKEN_URL,
        &[
            ("Accept", "application/json".into()),
            ("User-Agent", USER_AGENT.into()),
        ],
        Some(&payload.to_string()),
    )?;

    if resp.status < 200 || resp.status >= 300 {
        return Err(AppError::GitFailed {
            stderr: extract_api_error(resp.status, &resp.body, "GitHub OAuth polling failed"),
        });
    }

    Ok(parse_device_poll_response(&resp.body))
}

pub fn parse_device_poll_response(body: &str) -> RawDevicePoll {
    let Ok(v) = serde_json::from_str::<Value>(body) else {
        return RawDevicePoll::Error("Invalid response from GitHub OAuth".into());
    };

    if let Some(token) = v["access_token"].as_str().filter(|t| !t.trim().is_empty()) {
        return RawDevicePoll::Authorized(token.to_string());
    }

    match v["error"].as_str().unwrap_or("") {
        "authorization_pending" => RawDevicePoll::Pending,
        "slow_down" => RawDevicePoll::SlowDown(v["interval"].as_u64().unwrap_or(10)),
        "expired_token" => RawDevicePoll::Expired,
        "access_denied" => RawDevicePoll::Denied,
        other => {
            let desc = v["error_description"]
                .as_str()
                .filter(|s| !s.is_empty())
                .unwrap_or(if other.is_empty() { "Unknown OAuth error" } else { other });
            RawDevicePoll::Error(desc.to_string())
        }
    }
}

/// Parses `gh auth status` output into all authenticated GitHub accounts.
pub fn parse_gh_cli_accounts(output: &str) -> Vec<GhCliAccount> {
    let mut accounts: Vec<GhCliAccount> = Vec::new();
    let mut current_idx: Option<usize> = None;

    for line in output.lines() {
        let trimmed = line.trim();
        if let Some(idx) = trimmed.find("account ") {
            let rest = &trimmed[idx + "account ".len()..];
            if let Some(user) = rest
                .split_whitespace()
                .next()
                .map(|s| s.trim_matches(|c| c == '(' || c == ')').to_string())
                .filter(|s| !s.is_empty())
            {
                if let Some(pos) = accounts.iter().position(|a| a.username.eq_ignore_ascii_case(&user)) {
                    current_idx = Some(pos);
                } else {
                    accounts.push(GhCliAccount {
                        username: user,
                        active: false,
                    });
                    current_idx = Some(accounts.len() - 1);
                }
            }
        } else if let Some(ci) = current_idx {
            let lower = trimmed.to_ascii_lowercase();
            if lower.contains("active account: true") {
                accounts[ci].active = true;
            }
        }
    }

    if !accounts.is_empty() && !accounts.iter().any(|a| a.active) {
        accounts[0].active = true;
    }
    accounts
}

pub fn check_gh_cli_status_detailed() -> (bool, bool, Option<String>, Vec<GhCliAccount>) {
    let ver = hidden_cmd("gh").arg("--version").output();
    if !matches!(ver, Ok(ref o) if o.status.success()) {
        return (false, false, None, Vec::new());
    }
    let auth = hidden_cmd("gh").args(["auth", "status"]).output();
    match auth {
        Ok(o) if o.status.success() => {
            let combined = format!(
                "{}\n{}",
                String::from_utf8_lossy(&o.stdout),
                String::from_utf8_lossy(&o.stderr)
            );
            let accounts = parse_gh_cli_accounts(&combined);
            let active_user = accounts
                .iter()
                .find(|a| a.active)
                .or_else(|| accounts.first())
                .map(|a| a.username.clone());
            (true, !accounts.is_empty() || active_user.is_some(), active_user, accounts)
        }
        _ => (true, false, None, Vec::new()),
    }
}

pub fn check_gh_cli_status() -> (bool, bool, Option<String>) {
    let (avail, auth, user, _) = check_gh_cli_status_detailed();
    (avail, auth, user)
}

/// Reads the active (or specified `--user`) GitHub token from `gh auth token` and validates it.
pub fn import_gh_cli_token_for(username: Option<&str>) -> Result<(String, ProviderAccount), AppError> {
    let mut cmd = hidden_cmd("gh");
    cmd.args(["auth", "token", "--hostname", "github.com"]);
    if let Some(u) = username.map(str::trim).filter(|s| !s.is_empty()) {
        cmd.args(["--user", u]);
    }
    let out = cmd.output().map_err(|e| AppError::GitFailed {
        stderr: format!("GitHub CLI (`gh`) not found or could not be executed: {e}"),
    })?;

    if !out.status.success() {
        let stderr = String::from_utf8_lossy(&out.stderr).trim().to_string();
        return Err(AppError::GitFailed {
            stderr: if stderr.is_empty() {
                "No active `gh` CLI session found. Run `gh auth login` first.".into()
            } else {
                stderr
            },
        });
    }

    let token = String::from_utf8_lossy(&out.stdout).trim().to_string();
    if token.is_empty() {
        return Err(AppError::GitFailed {
            stderr: "`gh auth token` returned an empty token.".into(),
        });
    }

    let account = GitHubProvider.validate_token(&token, "gh_cli")?;
    Ok((token, account))
}

/// Reads the active GitHub token from `gh auth token` and validates it against the API.
pub fn import_gh_cli_token() -> Result<(String, ProviderAccount), AppError> {
    import_gh_cli_token_for(None)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_github_user_profile() {
        let json = r#"{
            "login": "flavio-dev",
            "name": "Flavio",
            "email": "flavio@example.com",
            "avatar_url": "https://avatars.githubusercontent.com/u/1",
            "html_url": "https://github.com/flavio-dev"
        }"#;
        let acc = parse_github_user(json, "pat", vec!["repo".into(), "read:user".into()]).unwrap();
        assert_eq!(acc.provider, "github");
        assert_eq!(acc.username, "flavio-dev");
        assert_eq!(acc.display_name.as_deref(), Some("Flavio"));
        assert_eq!(acc.auth_method, "pat");
        assert_eq!(acc.scopes, vec!["repo", "read:user"]);
    }

    #[test]
    fn parses_github_repos_and_marks_ownership() {
        let json = r#"[
            {
                "id": 101,
                "name": "kraken-clone",
                "full_name": "flavio/kraken-clone",
                "owner": { "login": "flavio", "type": "User", "avatar_url": "https://a/1" },
                "description": "Git GUI",
                "private": true,
                "fork": false,
                "archived": false,
                "default_branch": "main",
                "clone_url": "https://github.com/flavio/kraken-clone.git",
                "ssh_url": "git@github.com:flavio/kraken-clone.git",
                "html_url": "https://github.com/flavio/kraken-clone",
                "language": "TypeScript",
                "stargazers_count": 42,
                "updated_at": "2026-12-01T10:00:00Z"
            },
            {
                "id": 202,
                "name": "backend",
                "full_name": "acme-org/backend",
                "owner": { "login": "acme-org", "type": "Organization" },
                "private": false,
                "fork": true,
                "archived": false,
                "default_branch": "develop",
                "clone_url": "https://github.com/acme-org/backend.git",
                "ssh_url": "git@github.com:acme-org/backend.git",
                "html_url": "https://github.com/acme-org/backend",
                "stargazers_count": 5,
                "updated_at": "2026-11-20T10:00:00Z"
            }
        ]"#;
        let repos = parse_github_repos(json, Some("Flavio")).unwrap();
        assert_eq!(repos.len(), 2);
        assert!(repos[0].is_owner);
        assert!(repos[0].private);
        assert_eq!(repos[0].language.as_deref(), Some("TypeScript"));
        assert!(!repos[1].is_owner);
        assert_eq!(repos[1].owner_type, "Organization");
        assert!(repos[1].fork);
    }

    #[test]
    fn parses_device_flow_poll_states() {
        assert!(matches!(
            parse_device_poll_response(r#"{"error":"authorization_pending"}"#),
            RawDevicePoll::Pending
        ));
        assert!(matches!(
            parse_device_poll_response(r#"{"error":"slow_down","interval":15}"#),
            RawDevicePoll::SlowDown(15)
        ));
        assert!(matches!(
            parse_device_poll_response(r#"{"error":"expired_token"}"#),
            RawDevicePoll::Expired
        ));
        assert!(matches!(
            parse_device_poll_response(r#"{"error":"access_denied"}"#),
            RawDevicePoll::Denied
        ));
        match parse_device_poll_response(r#"{"access_token":"gho_xyz"}"#) {
            RawDevicePoll::Authorized(tok) => assert_eq!(tok, "gho_xyz"),
            _ => panic!("expected Authorized"),
        }
    }
}
