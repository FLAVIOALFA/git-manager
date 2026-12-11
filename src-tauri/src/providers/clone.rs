use std::fs;
use std::io::BufReader;
use std::path::{Path, PathBuf};
use std::process::Stdio;

use serde::{Deserialize, Serialize};

use crate::error::AppError;
use crate::git::runner::build_ssh_command;
use crate::providers::http::hidden_cmd;

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct CloneRepoRequest {
    pub provider: Option<String>,
    #[serde(default)]
    pub account_id: Option<String>,
    pub url: String,
    pub destination_parent: String,
    pub folder_name: String,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct CloneRepoResult {
    pub path: String,
    pub name: String,
}

/// Validates and computes the destination directory for a git clone.
pub fn resolve_clone_target(destination_parent: &str, folder_name: &str) -> Result<PathBuf, AppError> {
    let parent = destination_parent.trim();
    let folder = folder_name.trim();
    if parent.is_empty() {
        return Err(AppError::GitFailed {
            stderr: "Please select a destination folder.".into(),
        });
    }
    if folder.is_empty() {
        return Err(AppError::GitFailed {
            stderr: "Repository folder name is required.".into(),
        });
    }
    if folder == "." || folder == ".." || folder.contains('/') || folder.contains('\\') {
        return Err(AppError::GitFailed {
            stderr: "Folder name must be a single valid directory name.".into(),
        });
    }

    let parent_path = Path::new(parent);
    if !parent_path.exists() {
        fs::create_dir_all(parent_path).map_err(|e| AppError::GitFailed {
            stderr: format!("Could not create destination parent folder: {e}"),
        })?;
    }

    let target = parent_path.join(folder);
    if target.exists() {
        let is_non_empty = fs::read_dir(&target)
            .map(|mut rd| rd.next().is_some())
            .unwrap_or(true);
        if is_non_empty {
            return Err(AppError::GitFailed {
                stderr: format!("Destination folder already exists and is not empty: {}", target.display()),
            });
        }
    }
    Ok(target)
}

/// RFC 4648 standard Base64 encoder for HTTP Basic auth headers.
pub fn base64_encode(input: &[u8]) -> String {
    const TABLE: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(input.len().div_ceil(3) * 4);
    for chunk in input.chunks(3) {
        let b0 = chunk[0] as u32;
        let b1 = if chunk.len() > 1 { chunk[1] as u32 } else { 0 };
        let b2 = if chunk.len() > 2 { chunk[2] as u32 } else { 0 };
        let triple = (b0 << 16) | (b1 << 8) | b2;

        out.push(TABLE[((triple >> 18) & 0x3F) as usize] as char);
        out.push(TABLE[((triple >> 12) & 0x3F) as usize] as char);
        if chunk.len() > 1 {
            out.push(TABLE[((triple >> 6) & 0x3F) as usize] as char);
        } else {
            out.push('=');
        }
        if chunk.len() > 2 {
            out.push(TABLE[(triple & 0x3F) as usize] as char);
        } else {
            out.push('=');
        }
    }
    out
}

/// Builds a GitHub `http.https://github.com/.extraHeader` argument when cloning an
/// HTTPS GitHub URL with a connected token, without ever embedding the token into
/// the remote URL stored in `.git/config`.
pub fn github_https_auth_config(url: &str, token: Option<&str>) -> Option<String> {
    let tok = token?.trim();
    if tok.is_empty() {
        return None;
    }
    let lower = url.trim().to_ascii_lowercase();
    if !lower.starts_with("https://github.com/") {
        return None;
    }
    let raw = format!("x-access-token:{tok}");
    let encoded = base64_encode(raw.as_bytes());
    Some(format!("http.https://github.com/.extraHeader=AUTHORIZATION: basic {encoded}"))
}

/// Clones a git repository into `destination_parent/folder_name`, streaming stderr
/// progress lines to `on_progress`.
pub fn clone_repository<F>(
    req: &CloneRepoRequest,
    github_token: Option<&str>,
    ssh_key_path: Option<&str>,
    mut on_progress: F,
) -> Result<CloneRepoResult, AppError>
where
    F: FnMut(String),
{
    let url = req.url.trim();
    if url.is_empty() {
        return Err(AppError::GitFailed {
            stderr: "Repository URL is required.".into(),
        });
    }

    let target = resolve_clone_target(&req.destination_parent, &req.folder_name)?;

    let mut cmd = hidden_cmd("git");
    cmd.env("GIT_TERMINAL_PROMPT", "0");

    if let Some(auth_cfg) = github_https_auth_config(url, github_token) {
        cmd.args([
            "-c",
            "credential.helper=",
            "-c",
            "credential.https://github.com.helper=",
            "-c",
            &auth_cfg,
        ]);
    }
    if let Some(ssh_cmd) = ssh_key_path.and_then(build_ssh_command) {
        cmd.env("GIT_SSH_COMMAND", ssh_cmd);
    }

    cmd.args(["clone", "--progress", url])
        .arg(&target)
        .stdout(Stdio::null())
        .stderr(Stdio::piped());

    let mut child = cmd.spawn().map_err(|e| {
        if e.kind() == std::io::ErrorKind::NotFound {
            AppError::GitNotFound
        } else {
            AppError::GitFailed {
                stderr: format!("Failed to launch git clone: {e}"),
            }
        }
    })?;

    let mut collected_stderr = Vec::new();
    if let Some(stderr) = child.stderr.take() {
        let mut reader = BufReader::new(stderr);
        let mut buf = Vec::new();
        // Git writes progress updates separated by `\r` or `\n`.
        loop {
            buf.clear();
            let mut byte = [0u8; 1];
            let mut saw_any = false;
            loop {
                match std::io::Read::read(&mut reader, &mut byte) {
                    Ok(0) => break,
                    Ok(_) => {
                        saw_any = true;
                        if byte[0] == b'\r' || byte[0] == b'\n' {
                            break;
                        }
                        buf.push(byte[0]);
                    }
                    Err(_) => break,
                }
            }
            if !saw_any && buf.is_empty() {
                break;
            }
            let line = String::from_utf8_lossy(&buf).trim().to_string();
            if !line.is_empty() {
                on_progress(line.clone());
                collected_stderr.push(line);
            }
        }
    }

    let status = child.wait().map_err(|e| AppError::GitFailed {
        stderr: format!("Failed waiting for git clone: {e}"),
    })?;

    if !status.success() {
        let msg = collected_stderr
            .into_iter()
            .filter(|l| !l.starts_with("Cloning into"))
            .collect::<Vec<_>>()
            .join("\n");
        return Err(AppError::GitFailed {
            stderr: if msg.is_empty() {
                "git clone failed".into()
            } else {
                msg
            },
        });
    }

    let name = target
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_else(|| req.folder_name.trim().to_string());

    Ok(CloneRepoResult {
        path: target.to_string_lossy().into_owned(),
        name,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn base64_encodes_rfc4648_vectors() {
        assert_eq!(base64_encode(b""), "");
        assert_eq!(base64_encode(b"f"), "Zg==");
        assert_eq!(base64_encode(b"fo"), "Zm8=");
        assert_eq!(base64_encode(b"foo"), "Zm9v");
        assert_eq!(base64_encode(b"foobar"), "Zm9vYmFy");
        assert_eq!(
            base64_encode(b"x-access-token:ghp_abc"),
            "eC1hY2Nlc3MtdG9rZW46Z2hwX2FiYw=="
        );
    }

    #[test]
    fn github_https_auth_applies_only_to_github_https() {
        assert!(github_https_auth_config("https://github.com/org/repo.git", Some("tok")).is_some());
        assert!(github_https_auth_config("git@github.com:org/repo.git", Some("tok")).is_none());
        assert!(github_https_auth_config("https://gitlab.com/org/repo.git", Some("tok")).is_none());
        assert!(github_https_auth_config("https://github.com/org/repo.git", None).is_none());
    }

    #[test]
    fn rejects_invalid_folder_names() {
        let dir = tempfile::tempdir().unwrap();
        let parent = dir.path().to_str().unwrap();
        assert!(resolve_clone_target(parent, "").is_err());
        assert!(resolve_clone_target(parent, "..").is_err());
        assert!(resolve_clone_target(parent, "a/b").is_err());
        assert!(resolve_clone_target(parent, "a\\b").is_err());
        assert!(resolve_clone_target(parent, "my-repo").is_ok());
    }
}
