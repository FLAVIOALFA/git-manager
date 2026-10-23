use std::io;
use std::path::Path;
use std::process::{Child, Command, Stdio};

use crate::error::AppError;

/// Single place where every git process is configured.
fn git_command(repo: &Path, args: &[&str]) -> Command {
    let mut cmd = Command::new("git");
    // Global `-c` before the subcommand: user config must not inject gpg output into
    // log/show records. GIT_OPTIONAL_LOCKS=0: background `git status` must never take
    // `.git/index.lock` (it would race with the user's own git commands).
    cmd.args(["-c", "log.showSignature=false"]).arg("-C").arg(repo).args(args);
    cmd.env("GIT_OPTIONAL_LOCKS", "0");
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x08000000); // CREATE_NO_WINDOW
    }
    cmd
}

fn map_spawn_err(e: io::Error) -> AppError {
    if e.kind() == io::ErrorKind::NotFound {
        AppError::GitNotFound
    } else {
        AppError::GitFailed { stderr: e.to_string() }
    }
}

/// Runs git to completion; returns stdout (lossy UTF-8).
pub fn run_git(repo: &Path, args: &[&str]) -> Result<String, AppError> {
    let output = git_command(repo, args).output().map_err(map_spawn_err)?;
    if !output.status.success() {
        return Err(AppError::GitFailed {
            stderr: String::from_utf8_lossy(&output.stderr).trim().to_string(),
        });
    }
    Ok(String::from_utf8_lossy(&output.stdout).into_owned())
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
