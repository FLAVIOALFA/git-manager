use std::io;
use std::path::Path;
use std::process::{Child, Command, Stdio};

use crate::error::AppError;

/// Single place where every git process is configured.
fn git_command(repo: &Path, args: &[&str]) -> Command {
    let mut cmd = Command::new("git");
    cmd.arg("-C").arg(repo).args(args);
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

/// Ok if `path` is inside a git repository.
pub fn ensure_repo(path: &Path) -> Result<(), AppError> {
    match run_git(path, &["rev-parse", "--git-dir"]) {
        Ok(_) => Ok(()),
        Err(AppError::GitFailed { .. }) => Err(AppError::NotARepo),
        Err(e) => Err(e),
    }
}
