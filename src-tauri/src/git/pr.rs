use std::collections::HashMap;
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};

use serde::{Deserialize, Serialize};

use crate::error::AppError;
use crate::git::runner::{GitAuthContext, run_git, run_git_write_with_auth};

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct RemoteRepoInfo {
    pub remote_name: String,
    pub provider: String, // "github" | "gitlab" | "bitbucket" | "unknown"
    pub full_name: String, // e.g. "lainco/mbv.cms.front"
    pub url: String,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct PrTemplate {
    pub name: String,
    pub path: String,
    pub content: String,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
pub struct ConfiguredTokens {
    pub github: bool,
    pub gitlab: bool,
    pub bitbucket: bool,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct PrContext {
    pub remotes: Vec<RemoteRepoInfo>,
    pub detected_provider: String,
    pub templates: Vec<PrTemplate>,
    pub gh_available: bool,
    pub gh_authenticated: bool,
    pub gh_user: Option<String>,
    pub configured_tokens: ConfiguredTokens,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct PullRequestItem {
    pub number: u64,
    pub title: String,
    pub state: String,
    pub is_draft: bool,
    pub url: String,
    pub author: String,
    pub head_branch: String,
    pub base_branch: String,
    pub updated_at: String,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct CreatePrRequest {
    pub provider: String,
    pub from_repo: String,
    pub from_branch: String,
    pub to_repo: String,
    pub to_branch: String,
    pub title: String,
    pub description: String,
    pub draft: bool,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct CreatePrResult {
    pub number: Option<u64>,
    pub url: String,
    pub title: String,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
pub struct ProviderTokens {
    pub github: Option<String>,
    pub gitlab: Option<String>,
    pub bitbucket: Option<String>,
    #[serde(skip)]
    path: PathBuf,
}

impl ProviderTokens {
    pub fn load(app_data_dir: &Path) -> Self {
        let path = app_data_dir.join("provider_tokens.json");
        let mut tokens: Self = fs::read_to_string(&path)
            .ok()
            .and_then(|s| serde_json::from_str(&s).ok())
            .unwrap_or_default();
        tokens.path = path;
        tokens
    }

    pub fn save(&self) -> Result<(), AppError> {
        if let Some(parent) = self.path.parent() {
            let _ = fs::create_dir_all(parent);
        }
        let json = serde_json::to_string_pretty(self)
            .map_err(|e| AppError::GitFailed { stderr: e.to_string() })?;
        fs::write(&self.path, json).map_err(|e| AppError::GitFailed { stderr: e.to_string() })
    }

    pub fn set_token(&mut self, provider: &str, token: Option<String>) {
        let clean = token.map(|t| t.trim().to_string()).filter(|t| !t.is_empty());
        match provider {
            "github" => self.github = clean,
            "gitlab" => self.gitlab = clean,
            "bitbucket" => self.bitbucket = clean,
            _ => {}
        }
    }

    pub fn configured(&self) -> ConfiguredTokens {
        ConfiguredTokens {
            github: self.github.as_ref().is_some_and(|t| !t.is_empty()),
            gitlab: self.gitlab.as_ref().is_some_and(|t| !t.is_empty()),
            bitbucket: self.bitbucket.as_ref().is_some_and(|t| !t.is_empty()),
        }
    }
}

fn hidden_cmd(program: &str) -> Command {
    let mut cmd = Command::new(program);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x08000000);
    }
    cmd
}

/// Parses a git remote URL (SSH or HTTPS) into `(provider, "owner/repo")`.
pub fn parse_remote_url(url: &str) -> (String, String) {
    let trimmed = url.trim().trim_end_matches('/').trim_end_matches(".git");
    let lower = trimmed.to_lowercase();
    let provider = if lower.contains("github.com") {
        "github"
    } else if lower.contains("gitlab") {
        "gitlab"
    } else if lower.contains("bitbucket") {
        "bitbucket"
    } else {
        "unknown"
    };

    // Extract owner/repo from SSH `git@host:owner/repo` or HTTPS `https://host/owner/repo`
    let path_part = if let Some(rest) = trimmed.strip_prefix("http://").or_else(|| trimmed.strip_prefix("https://")) {
        rest.split_once('/').map(|(_, p)| p).unwrap_or(rest)
    } else if let Some(rest) = trimmed.strip_prefix("ssh://") {
        rest.split_once('/').map(|(_, p)| p).unwrap_or(rest)
    } else if let Some((_, p)) = trimmed.split_once(':') {
        p
    } else {
        trimmed
    };

    let full_name = path_part.trim_start_matches('/').to_string();
    (provider.to_string(), full_name)
}

pub fn list_remotes(repo: &Path) -> Vec<RemoteRepoInfo> {
    let Ok(out) = run_git(repo, &["remote", "-v"]) else {
        return Vec::new();
    };
    let mut seen: HashMap<String, RemoteRepoInfo> = HashMap::new();
    let mut order = Vec::new();
    for line in out.lines() {
        let mut parts = line.split_whitespace();
        let (Some(name), Some(url)) = (parts.next(), parts.next()) else { continue };
        if !seen.contains_key(name) {
            let (provider, full_name) = parse_remote_url(url);
            order.push(name.to_string());
            seen.insert(
                name.to_string(),
                RemoteRepoInfo {
                    remote_name: name.to_string(),
                    provider,
                    full_name,
                    url: url.to_string(),
                },
            );
        }
    }
    order.into_iter().filter_map(|k| seen.remove(&k)).collect()
}

pub fn discover_pr_templates(repo: &Path) -> Vec<PrTemplate> {
    let mut templates = Vec::new();
    let single_candidates = [
        ".github/pull_request_template.md",
        ".github/PULL_REQUEST_TEMPLATE.md",
        "docs/pull_request_template.md",
        "pull_request_template.md",
        "PULL_REQUEST_TEMPLATE.md",
    ];
    for rel in single_candidates {
        let full = repo.join(rel);
        if full.is_file() {
            if let Ok(content) = fs::read_to_string(&full) {
                let name = Path::new(rel)
                    .file_name()
                    .map(|n| n.to_string_lossy().into_owned())
                    .unwrap_or_else(|| rel.to_string());
                if !templates.iter().any(|t: &PrTemplate| t.path.eq_ignore_ascii_case(rel)) {
                    templates.push(PrTemplate { name, path: rel.to_string(), content });
                }
            }
        }
    }

    let dir_candidates = [
        ".github/PULL_REQUEST_TEMPLATE",
        ".github/pull_request_template",
        ".gitlab/merge_request_templates",
    ];
    for dir_rel in dir_candidates {
        let dir = repo.join(dir_rel);
        if let Ok(entries) = fs::read_dir(&dir) {
            for entry in entries.flatten() {
                let p = entry.path();
                if p.is_file() && p.extension().is_some_and(|e| e.eq_ignore_ascii_case("md")) {
                    if let Ok(content) = fs::read_to_string(&p) {
                        let name = p
                            .file_name()
                            .map(|n| n.to_string_lossy().into_owned())
                            .unwrap_or_default();
                        let rel = format!("{dir_rel}/{name}");
                        if !templates.iter().any(|t| t.path.eq_ignore_ascii_case(&rel)) {
                            templates.push(PrTemplate { name, path: rel, content });
                        }
                    }
                }
            }
        }
    }

    templates
}

fn check_gh_status() -> (bool, bool, Option<String>) {
    let ver = hidden_cmd("gh").arg("--version").output();
    if !matches!(ver, Ok(ref o) if o.status.success()) {
        return (false, false, None);
    }
    let auth = hidden_cmd("gh").args(["auth", "status"]).output();
    match auth {
        Ok(o) if o.status.success() => {
            let combined = format!(
                "{}\n{}",
                String::from_utf8_lossy(&o.stdout),
                String::from_utf8_lossy(&o.stderr)
            );
            let user = combined.lines().find_map(|l| {
                let idx = l.find("account ")?;
                let rest = &l[idx + "account ".len()..];
                rest.split_whitespace().next().map(|s| s.trim_matches(|c| c == '(' || c == ')').to_string())
            });
            (true, true, user)
        }
        _ => (true, false, None),
    }
}

pub fn get_pr_context(repo: &Path, tokens: &ProviderTokens) -> PrContext {
    let remotes = list_remotes(repo);
    let detected_provider = remotes
        .iter()
        .find(|r| r.remote_name == "origin")
        .or_else(|| remotes.first())
        .map(|r| {
            if r.provider == "unknown" {
                "github".to_string()
            } else {
                r.provider.clone()
            }
        })
        .unwrap_or_else(|| "github".to_string());
    let templates = discover_pr_templates(repo);
    let (gh_available, gh_authenticated, gh_user) = check_gh_status();

    PrContext {
        remotes,
        detected_provider,
        templates,
        gh_available,
        gh_authenticated,
        gh_user,
        configured_tokens: tokens.configured(),
    }
}

fn run_curl_json(
    method: &str,
    url: &str,
    headers: &[(&str, String)],
    body: Option<&str>,
) -> Result<String, AppError> {
    let mut cmd = hidden_cmd("curl");
    cmd.args(["-sS", "-f", "-X", method, url]);
    for (k, v) in headers {
        cmd.arg("-H").arg(format!("{k}: {v}"));
    }
    if body.is_some() {
        cmd.args(["-H", "Content-Type: application/json", "--data-binary", "@-"]);
    }
    let mut child = cmd
        .stdin(if body.is_some() { Stdio::piped() } else { Stdio::null() })
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| AppError::GitFailed { stderr: format!("Failed to invoke curl: {e}") })?;

    if let (Some(b), Some(mut stdin)) = (body, child.stdin.take()) {
        stdin.write_all(b.as_bytes()).map_err(|e| AppError::GitFailed { stderr: e.to_string() })?;
    }
    let output = child
        .wait_with_output()
        .map_err(|e| AppError::GitFailed { stderr: e.to_string() })?;
    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
        let stdout = String::from_utf8_lossy(&output.stdout).trim().to_string();
        return Err(AppError::GitFailed {
            stderr: if !stdout.is_empty() { stdout } else { stderr },
        });
    }
    Ok(String::from_utf8_lossy(&output.stdout).into_owned())
}

pub fn list_pull_requests(repo: &Path, tokens: &ProviderTokens) -> Result<Vec<PullRequestItem>, AppError> {
    let remotes = list_remotes(repo);
    let primary = remotes
        .iter()
        .find(|r| r.remote_name == "origin")
        .or_else(|| remotes.first());

    let Some(remote) = primary else {
        return Ok(Vec::new());
    };

    if remote.provider == "github" {
        // Prefer the repo's resolved GitHub account token directly via REST API
        // so multi-account repos never leak to a different global `gh` CLI session.
        if let Some(token) = &tokens.github {
            let url = format!("https://api.github.com/repos/{}/pulls?state=open&per_page=30", remote.full_name);
            let raw = run_curl_json(
                "GET",
                &url,
                &[
                    ("Authorization", format!("Bearer {token}")),
                    ("Accept", "application/vnd.github+json".into()),
                    ("User-Agent", "kraken-clone".into()),
                ],
                None,
            )?;
            let vals: Vec<serde_json::Value> = serde_json::from_str(&raw).unwrap_or_default();
            return Ok(vals
                .into_iter()
                .map(|v| PullRequestItem {
                    number: v["number"].as_u64().unwrap_or(0),
                    title: v["title"].as_str().unwrap_or("").to_string(),
                    state: v["state"].as_str().unwrap_or("open").to_uppercase(),
                    is_draft: v["draft"].as_bool().unwrap_or(false),
                    url: v["html_url"].as_str().unwrap_or("").to_string(),
                    author: v["user"]["login"].as_str().unwrap_or("").to_string(),
                    head_branch: v["head"]["ref"].as_str().unwrap_or("").to_string(),
                    base_branch: v["base"]["ref"].as_str().unwrap_or("").to_string(),
                    updated_at: v["updated_at"].as_str().unwrap_or("").to_string(),
                })
                .collect());
        }

        // Fallback to gh CLI only when no GitHub account token is bound/resolved for this repo
        let out = hidden_cmd("gh")
            .current_dir(repo)
            .args([
                "pr",
                "list",
                "--limit",
                "30",
                "--json",
                "number,title,state,isDraft,url,author,headRefName,baseRefName,updatedAt",
            ])
            .output();
        if let Ok(o) = out {
            if o.status.success() {
                let raw = String::from_utf8_lossy(&o.stdout);
                if let Ok(vals) = serde_json::from_str::<Vec<serde_json::Value>>(&raw) {
                    return Ok(vals
                        .into_iter()
                        .map(|v| PullRequestItem {
                            number: v["number"].as_u64().unwrap_or(0),
                            title: v["title"].as_str().unwrap_or("").to_string(),
                            state: v["state"].as_str().unwrap_or("OPEN").to_string(),
                            is_draft: v["isDraft"].as_bool().unwrap_or(false),
                            url: v["url"].as_str().unwrap_or("").to_string(),
                            author: v["author"]["login"].as_str().unwrap_or("").to_string(),
                            head_branch: v["headRefName"].as_str().unwrap_or("").to_string(),
                            base_branch: v["baseRefName"].as_str().unwrap_or("").to_string(),
                            updated_at: v["updatedAt"].as_str().unwrap_or("").to_string(),
                        })
                        .collect());
                }
            }
        }
    } else if remote.provider == "gitlab" {
        if let Some(token) = &tokens.gitlab {
            let encoded = remote.full_name.replace('/', "%2F");
            let url = format!("https://gitlab.com/api/v4/projects/{encoded}/merge_requests?state=opened&per_page=30");
            let raw = run_curl_json("GET", &url, &[("PRIVATE-TOKEN", token.clone())], None)?;
            let vals: Vec<serde_json::Value> = serde_json::from_str(&raw).unwrap_or_default();
            return Ok(vals
                .into_iter()
                .map(|v| PullRequestItem {
                    number: v["iid"].as_u64().unwrap_or(0),
                    title: v["title"].as_str().unwrap_or("").to_string(),
                    state: "OPEN".into(),
                    is_draft: v["draft"].as_bool().unwrap_or(false),
                    url: v["web_url"].as_str().unwrap_or("").to_string(),
                    author: v["author"]["username"].as_str().unwrap_or("").to_string(),
                    head_branch: v["source_branch"].as_str().unwrap_or("").to_string(),
                    base_branch: v["target_branch"].as_str().unwrap_or("").to_string(),
                    updated_at: v["updated_at"].as_str().unwrap_or("").to_string(),
                })
                .collect());
        }
    } else if remote.provider == "bitbucket" {
        if let Some(token) = &tokens.bitbucket {
            let url = format!("https://api.bitbucket.org/2.0/repositories/{}/pullrequests?state=OPEN", remote.full_name);
            let raw = run_curl_json("GET", &url, &[("Authorization", format!("Bearer {token}"))], None)?;
            let parsed: serde_json::Value = serde_json::from_str(&raw).unwrap_or_default();
            let vals = parsed["values"].as_array().cloned().unwrap_or_default();
            return Ok(vals
                .into_iter()
                .map(|v| PullRequestItem {
                    number: v["id"].as_u64().unwrap_or(0),
                    title: v["title"].as_str().unwrap_or("").to_string(),
                    state: "OPEN".into(),
                    is_draft: false,
                    url: v["links"]["html"]["href"].as_str().unwrap_or("").to_string(),
                    author: v["author"]["display_name"].as_str().unwrap_or("").to_string(),
                    head_branch: v["source"]["branch"]["name"].as_str().unwrap_or("").to_string(),
                    base_branch: v["destination"]["branch"]["name"].as_str().unwrap_or("").to_string(),
                    updated_at: v["updated_on"].as_str().unwrap_or("").to_string(),
                })
                .collect());
        }
    }

    Ok(Vec::new())
}

fn strip_remote_prefix(branch: &str) -> String {
    // If branch is "origin/feature/x" and no local branch starts with "origin/", strip "origin/"
    if let Some(rest) = branch.strip_prefix("origin/") {
        rest.to_string()
    } else {
        branch.to_string()
    }
}

pub fn create_pull_request(
    repo: &Path,
    req: &CreatePrRequest,
    tokens: &ProviderTokens,
    auth: Option<&GitAuthContext>,
) -> Result<CreatePrResult, AppError> {
    if req.title.trim().is_empty() {
        return Err(AppError::GitFailed { stderr: "Pull request title is required".into() });
    }
    let from_branch = strip_remote_prefix(&req.from_branch);
    let to_branch = strip_remote_prefix(&req.to_branch);
    if from_branch.is_empty() || to_branch.is_empty() {
        return Err(AppError::GitFailed { stderr: "Both source and target branches are required".into() });
    }

    // Best-effort push source branch if it exists locally so PR creation succeeds smoothly
    let local_exists = run_git(repo, &["show-ref", "--verify", "--quiet", &format!("refs/heads/{from_branch}")]).is_ok();
    if local_exists {
        let _ = run_git_write_with_auth(repo, &["push", "-u", "origin", &from_branch], auth);
    }

    if req.provider == "github" {
        // Prefer the repo's resolved GitHub account token directly via REST API
        if let Some(token) = &tokens.github {
            let repo_slug = req.to_repo.trim();
            let url = format!("https://api.github.com/repos/{repo_slug}/pulls");
            let payload = serde_json::json!({
                "title": req.title.trim(),
                "body": req.description,
                "head": from_branch,
                "base": to_branch,
                "draft": req.draft,
            });
            let raw = run_curl_json(
                "POST",
                &url,
                &[
                    ("Authorization", format!("Bearer {token}")),
                    ("Accept", "application/vnd.github+json".into()),
                    ("User-Agent", "kraken-clone".into()),
                ],
                Some(&payload.to_string()),
            )?;
            let v: serde_json::Value = serde_json::from_str(&raw).unwrap_or_default();
            return Ok(CreatePrResult {
                number: v["number"].as_u64(),
                url: v["html_url"].as_str().unwrap_or("").to_string(),
                title: req.title.trim().to_string(),
            });
        }

        // Fallback to gh CLI when no GitHub account token is resolved for this repo
        let mut args = vec![
            "pr".to_string(),
            "create".to_string(),
            "--head".to_string(),
            from_branch.clone(),
            "--base".to_string(),
            to_branch.clone(),
            "--title".to_string(),
            req.title.trim().to_string(),
            "--body".to_string(),
            req.description.clone(),
        ];
        if !req.to_repo.trim().is_empty() {
            args.push("--repo".to_string());
            args.push(req.to_repo.trim().to_string());
        }
        if req.draft {
            args.push("--draft".to_string());
        }
        let out = hidden_cmd("gh").current_dir(repo).args(&args).output();
        if let Ok(o) = out {
            if o.status.success() {
                let url = String::from_utf8_lossy(&o.stdout).trim().to_string();
                let number = url.rsplit('/').next().and_then(|s| s.parse::<u64>().ok());
                return Ok(CreatePrResult {
                    number,
                    url,
                    title: req.title.trim().to_string(),
                });
            }
            let err = String::from_utf8_lossy(&o.stderr).trim().to_string();
            return Err(AppError::GitFailed {
                stderr: if err.is_empty() { "gh pr create failed".into() } else { err },
            });
        }

        return Err(AppError::GitFailed {
            stderr: "GitHub authentication required: connect a GitHub account in Settings or sign in with `gh auth login`.".into(),
        });
    }

    if req.provider == "gitlab" {
        let token = tokens.gitlab.as_ref().ok_or_else(|| AppError::GitFailed {
            stderr: "GitLab Personal Access Token required. Configure it in Settings.".into(),
        })?;
        let encoded = req.to_repo.trim().replace('/', "%2F");
        let url = format!("https://gitlab.com/api/v4/projects/{encoded}/merge_requests");
        let title = if req.draft && !req.title.starts_with("Draft:") {
            format!("Draft: {}", req.title.trim())
        } else {
            req.title.trim().to_string()
        };
        let payload = serde_json::json!({
            "source_branch": from_branch,
            "target_branch": to_branch,
            "title": title,
            "description": req.description,
        });
        let raw = run_curl_json("POST", &url, &[("PRIVATE-TOKEN", token.clone())], Some(&payload.to_string()))?;
        let v: serde_json::Value = serde_json::from_str(&raw).unwrap_or_default();
        return Ok(CreatePrResult {
            number: v["iid"].as_u64(),
            url: v["web_url"].as_str().unwrap_or("").to_string(),
            title,
        });
    }

    if req.provider == "bitbucket" {
        let token = tokens.bitbucket.as_ref().ok_or_else(|| AppError::GitFailed {
            stderr: "Bitbucket Access Token required. Configure it in Settings.".into(),
        })?;
        let url = format!("https://api.bitbucket.org/2.0/repositories/{}/pullrequests", req.to_repo.trim());
        let payload = serde_json::json!({
            "title": req.title.trim(),
            "description": req.description,
            "source": { "branch": { "name": from_branch } },
            "destination": { "branch": { "name": to_branch } },
        });
        let raw = run_curl_json(
            "POST",
            &url,
            &[("Authorization", format!("Bearer {token}"))],
            Some(&payload.to_string()),
        )?;
        let v: serde_json::Value = serde_json::from_str(&raw).unwrap_or_default();
        return Ok(CreatePrResult {
            number: v["id"].as_u64(),
            url: v["links"]["html"]["href"].as_str().unwrap_or("").to_string(),
            title: req.title.trim().to_string(),
        });
    }

    Err(AppError::GitFailed { stderr: format!("Unsupported provider: {}", req.provider) })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_github_gitlab_bitbucket_urls() {
        assert_eq!(
            parse_remote_url("git@github.com:lainco/mbv.cms.front.git"),
            ("github".into(), "lainco/mbv.cms.front".into())
        );
        assert_eq!(
            parse_remote_url("https://github.com/lainco/mbv.cms.front.git"),
            ("github".into(), "lainco/mbv.cms.front".into())
        );
        assert_eq!(
            parse_remote_url("git@gitlab.com:org/team/repo.git"),
            ("gitlab".into(), "org/team/repo".into())
        );
        assert_eq!(
            parse_remote_url("https://bitbucket.org/acme/service.git"),
            ("bitbucket".into(), "acme/service".into())
        );
    }
}
