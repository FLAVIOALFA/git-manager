use std::io;
use std::path::Path;
use std::process::{Child, Command, Stdio};

use crate::error::AppError;
use crate::providers::clone::base64_encode;

/// Per-operation authentication and commit identity context derived from the repo's resolved account.
#[derive(Clone, Debug, Default)]
pub struct GitAuthContext {
    pub github_token: Option<String>,
    pub ssh_key_path: Option<String>,
    pub git_name: Option<String>,
    pub git_email: Option<String>,
}

/// Builds a `GIT_SSH_COMMAND` string that forces OpenSSH to use only `key_path`.
pub fn build_ssh_command(key_path: &str) -> Option<String> {
    let trimmed = key_path.trim();
    if trimmed.is_empty() {
        return None;
    }
    // Forward slashes avoid backslash-escape issues inside OpenSSH on Windows.
    let normalized = trimmed.replace('\\', "/").replace('"', "\\\"");
    Some(format!("ssh -i \"{normalized}\" -o IdentitiesOnly=yes"))
}

/// Builds the GitHub HTTP Basic extraHeader config value (`x-access-token:<tok>`).
pub fn github_extra_header_config(token: &str) -> Option<String> {
    let tok = token.trim();
    if tok.is_empty() {
        return None;
    }
    let encoded = base64_encode(format!("x-access-token:{tok}").as_bytes());
    Some(format!("http.https://github.com/.extraHeader=AUTHORIZATION: basic {encoded}"))
}

fn repo_has_github_https_remote(repo: &Path) -> bool {
    let Ok(out) = run_git(repo, &["remote", "-v"]) else {
        return false;
    };
    out.lines().any(|line| {
        line.split_whitespace()
            .nth(1)
            .is_some_and(|url| url.trim().to_ascii_lowercase().starts_with("https://github.com/"))
    })
}

fn git_command_with_auth(
    repo: &Path,
    args: &[&str],
    read_only: bool,
    auth: Option<&GitAuthContext>,
) -> Command {
    let mut cmd = Command::new("git");
    cmd.args(["-c", "log.showSignature=false"]);
    if let Some(ctx) = auth {
        if let Some(tok) = ctx.github_token.as_deref() {
            if repo_has_github_https_remote(repo) {
                if let Some(hdr) = github_extra_header_config(tok) {
                    // Disable both global and GitHub-scoped credential helpers (e.g. Windows GCM
                    // and `gh auth setup-git` in ~/.gitconfig) so they never override the repo's
                    // bound GitHub account token.
                    cmd.args([
                        "-c",
                        "credential.helper=",
                        "-c",
                        "credential.https://github.com.helper=",
                        "-c",
                        &hdr,
                    ]);
                }
            }
        }
        if let Some(ssh_cmd) = ctx.ssh_key_path.as_deref().and_then(build_ssh_command) {
            cmd.env("GIT_SSH_COMMAND", ssh_cmd);
        }
    }
    cmd.arg("-C").arg(repo).args(args);
    // Never hang waiting for interactive terminal credentials in background/GUI git calls.
    cmd.env("GIT_TERMINAL_PROMPT", "0");
    if read_only {
        cmd.env("GIT_OPTIONAL_LOCKS", "0");
    }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x08000000); // CREATE_NO_WINDOW
    }
    cmd
}

/// Single place where every git process is configured.
fn git_command(repo: &Path, args: &[&str]) -> Command {
    git_command_with_auth(repo, args, true, None)
}

fn git_command_opts(repo: &Path, args: &[&str], read_only: bool) -> Command {
    git_command_with_auth(repo, args, read_only, None)
}

fn map_spawn_err(e: io::Error) -> AppError {
    if e.kind() == io::ErrorKind::NotFound {
        AppError::GitNotFound
    } else {
        AppError::GitFailed { stderr: e.to_string() }
    }
}

/// Runs a read-only git command to completion; returns stdout (lossy UTF-8).
pub fn run_git(repo: &Path, args: &[&str]) -> Result<String, AppError> {
    let output = git_command(repo, args).output().map_err(map_spawn_err)?;
    if !output.status.success() {
        return Err(AppError::GitFailed {
            stderr: String::from_utf8_lossy(&output.stderr).trim().to_string(),
        });
    }
    Ok(String::from_utf8_lossy(&output.stdout).into_owned())
}

/// Runs a mutating git command to completion; returns stdout (lossy UTF-8).
pub fn run_git_write(repo: &Path, args: &[&str]) -> Result<String, AppError> {
    run_git_write_with_auth(repo, args, None)
}

/// Runs a mutating/remote git command with optional per-account HTTPS/SSH auth.
pub fn run_git_write_with_auth(
    repo: &Path,
    args: &[&str],
    auth: Option<&GitAuthContext>,
) -> Result<String, AppError> {
    let output = git_command_with_auth(repo, args, false, auth)
        .output()
        .map_err(map_spawn_err)?;
    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
        let stdout = String::from_utf8_lossy(&output.stdout).trim().to_string();
        return Err(AppError::GitFailed {
            stderr: if stderr.is_empty() { stdout } else { stderr },
        });
    }
    Ok(String::from_utf8_lossy(&output.stdout).into_owned())
}

/// Output of a git command whose non-zero exit code carries semantic meaning (e.g. merge conflicts).
pub struct GitRawOutput {
    pub success: bool,
    pub stdout: String,
    pub stderr: String,
}

/// Runs a git command and returns status + stdout + stderr without failing on non-zero exit.
pub fn run_git_raw(repo: &Path, args: &[&str]) -> Result<GitRawOutput, AppError> {
    let output = git_command_opts(repo, args, false).output().map_err(map_spawn_err)?;
    Ok(GitRawOutput {
        success: output.status.success(),
        stdout: String::from_utf8_lossy(&output.stdout).into_owned(),
        stderr: String::from_utf8_lossy(&output.stderr).into_owned(),
    })
}

/// Runs a mutating git command with data piped to stdin (e.g. `git apply --cached`).
pub fn run_git_with_stdin(repo: &Path, args: &[&str], stdin_data: &[u8]) -> Result<String, AppError> {
    run_git_with_stdin_and_identity(repo, args, stdin_data, None, None)
}

/// Runs a mutating git command with stdin data and optional per-command `user.name`/`user.email`.
pub fn run_git_with_stdin_and_identity(
    repo: &Path,
    args: &[&str],
    stdin_data: &[u8],
    git_name: Option<&str>,
    git_email: Option<&str>,
) -> Result<String, AppError> {
    use std::io::Write;
    let mut cmd = Command::new("git");
    cmd.args(["-c", "log.showSignature=false"]);
    if let Some(name) = git_name.map(str::trim).filter(|s| !s.is_empty()) {
        cmd.args(["-c", &format!("user.name={name}")]);
    }
    if let Some(email) = git_email.map(str::trim).filter(|s| !s.is_empty()) {
        cmd.args(["-c", &format!("user.email={email}")]);
    }
    cmd.arg("-C").arg(repo).args(args);
    cmd.env("GIT_TERMINAL_PROMPT", "0");
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x08000000);
    }

    let mut child = cmd
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(map_spawn_err)?;
    if let Some(mut stdin) = child.stdin.take() {
        stdin.write_all(stdin_data).map_err(|e| AppError::GitFailed { stderr: e.to_string() })?;
    }
    let output = child.wait_with_output().map_err(map_spawn_err)?;
    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
        let stdout = String::from_utf8_lossy(&output.stdout).trim().to_string();
        return Err(AppError::GitFailed {
            stderr: if stderr.is_empty() { stdout } else { stderr },
        });
    }
    Ok(String::from_utf8_lossy(&output.stdout).into_owned())
}

/// Reads repo-local `.git/config` `user.name` and `user.email` (ignoring global config).
pub fn read_local_git_identity(repo: &Path) -> (Option<String>, Option<String>) {
    let name = run_git(repo, &["config", "--local", "--get", "user.name"])
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());
    let email = run_git(repo, &["config", "--local", "--get", "user.email"])
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());
    (name, email)
}

/// Writes `user.name` and `user.email` into the repo's local `.git/config`.
pub fn sync_local_git_identity(
    repo: &Path,
    git_name: Option<&str>,
    git_email: Option<&str>,
) -> Result<(), AppError> {
    if let Some(name) = git_name.map(str::trim).filter(|s| !s.is_empty()) {
        run_git_write(repo, &["config", "--local", "user.name", name])?;
    }
    if let Some(email) = git_email.map(str::trim).filter(|s| !s.is_empty()) {
        run_git_write(repo, &["config", "--local", "user.email", email])?;
    }
    Ok(())
}

/// Spawns git with piped stdout, for streaming consumers.
pub fn spawn_git(repo: &Path, args: &[&str]) -> Result<Child, AppError> {
    git_command(repo, args)
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .map_err(map_spawn_err)
}

/// Maps a failed `rev-parse` to the error shown to the user: only git's own
/// "not a git repository" is `NotARepo`; anything else (dubious ownership,
/// permission denied, ...) keeps git's text.
pub fn classify_ensure_repo_error(stderr: &str) -> AppError {
    if stderr.to_lowercase().contains("not a git repository") {
        AppError::NotARepo
    } else {
        AppError::GitFailed { stderr: stderr.to_string() }
    }
}

/// Ok if `path` is inside a git repository.
pub fn ensure_repo(path: &Path) -> Result<(), AppError> {
    match run_git(path, &["rev-parse", "--git-dir"]) {
        Ok(_) => Ok(()),
        Err(AppError::GitFailed { stderr }) => Err(classify_ensure_repo_error(&stderr)),
        Err(e) => Err(e),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn command_sets_no_optional_locks_and_no_signature() {
        let cmd = git_command(Path::new("."), &["status"]);
        let args: Vec<_> = cmd.get_args().map(|a| a.to_string_lossy().into_owned()).collect();
        assert_eq!(&args[..2], ["-c", "log.showSignature=false"]);
        assert!(args.contains(&"status".to_string()));
        let lock = cmd.get_envs().find(|(k, _)| *k == "GIT_OPTIONAL_LOCKS");
        assert_eq!(
            lock.and_then(|(_, v)| v).map(|v| v.to_string_lossy().into_owned()),
            Some("0".into())
        );
    }

    #[test]
    fn only_not_a_repository_is_not_a_repo() {
        assert!(matches!(
            classify_ensure_repo_error("fatal: not a git repository (or any of the parent directories): .git"),
            AppError::NotARepo
        ));
        assert!(matches!(classify_ensure_repo_error("Fatal: Not A Git Repository"), AppError::NotARepo));
        match classify_ensure_repo_error("fatal: detected dubious ownership in repository at 'C:/x'") {
            AppError::GitFailed { stderr } => assert!(stderr.contains("dubious ownership")),
            e => panic!("got {e:?}"),
        }
    }
}
