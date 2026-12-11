use std::path::Path;

use serde::Serialize;

use crate::error::AppError;
use crate::git::runner::{GitAuthContext, run_git, run_git_write, run_git_write_with_auth};

#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct StashEntry {
    pub index: usize,
    pub sha: String,
    pub message: String,
    pub date: String,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct CommitMessageParts {
    pub summary: String,
    pub description: String,
}

pub fn checkout_branch(repo: &Path, name: &str, is_remote: bool) -> Result<(), AppError> {
    if is_remote {
        // Strip leading remote prefix (e.g. "origin/feature/x" -> "feature/x")
        let local_name = name.split_once('/').map(|(_, rest)| rest).unwrap_or(name);
        // If local branch already exists, just check it out; otherwise create tracking branch.
        let exists = run_git(repo, &["show-ref", "--verify", "--quiet", &format!("refs/heads/{local_name}")]).is_ok();
        if exists {
            run_git_write(repo, &["checkout", local_name])?;
        } else {
            run_git_write(repo, &["checkout", "-b", local_name, "--track", name])?;
        }
    } else {
        run_git_write(repo, &["checkout", name])?;
    }
    Ok(())
}

pub fn create_branch(repo: &Path, name: &str, start_point: Option<&str>, checkout: bool) -> Result<(), AppError> {
    let trimmed = name.trim();
    if trimmed.is_empty() {
        return Err(AppError::GitFailed { stderr: "Branch name cannot be empty".into() });
    }
    if checkout {
        match start_point {
            Some(sp) if !sp.is_empty() => run_git_write(repo, &["checkout", "-b", trimmed, sp])?,
            _ => run_git_write(repo, &["checkout", "-b", trimmed])?,
        };
    } else {
        match start_point {
            Some(sp) if !sp.is_empty() => run_git_write(repo, &["branch", trimmed, sp])?,
            _ => run_git_write(repo, &["branch", trimmed])?,
        };
    }
    Ok(())
}

pub fn delete_branch(repo: &Path, name: &str, force: bool) -> Result<(), AppError> {
    let flag = if force { "-D" } else { "-d" };
    run_git_write(repo, &["branch", flag, name])?;
    Ok(())
}

pub fn rename_branch(repo: &Path, old_name: &str, new_name: &str) -> Result<(), AppError> {
    run_git_write(repo, &["branch", "-m", old_name, new_name])?;
    Ok(())
}

pub fn fetch_all(repo: &Path) -> Result<String, AppError> {
    fetch_all_with_auth(repo, None)
}

pub fn fetch_all_with_auth(repo: &Path, auth: Option<&GitAuthContext>) -> Result<String, AppError> {
    run_git_write_with_auth(repo, &["fetch", "--all", "--prune"], auth)
}

pub fn pull_current(repo: &Path, rebase: bool) -> Result<String, AppError> {
    pull_current_with_auth(repo, rebase, None)
}

pub fn pull_current_with_auth(
    repo: &Path,
    rebase: bool,
    auth: Option<&GitAuthContext>,
) -> Result<String, AppError> {
    if rebase {
        run_git_write_with_auth(repo, &["pull", "--rebase"], auth)
    } else {
        run_git_write_with_auth(repo, &["pull"], auth)
    }
}

pub fn pull_branch(repo: &Path, branch: &str) -> Result<String, AppError> {
    pull_branch_with_auth(repo, branch, None)
}

pub fn pull_branch_with_auth(
    repo: &Path,
    branch: &str,
    auth: Option<&GitAuthContext>,
) -> Result<String, AppError> {
    let trimmed = branch.trim();
    if trimmed.is_empty() {
        return Err(AppError::GitFailed {
            stderr: "Branch name cannot be empty".into(),
        });
    }

    let local_ref = format!("refs/heads/{trimmed}");
    run_git(repo, &["show-ref", "--verify", "--quiet", &local_ref]).map_err(|_| {
        AppError::GitFailed {
            stderr: format!("Local branch '{trimmed}' does not exist"),
        }
    })?;

    let remote = run_git(repo, &["config", "--get", &format!("branch.{trimmed}.remote")])
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "origin".to_string());

    let remote_branch = run_git(repo, &["config", "--get", &format!("branch.{trimmed}.merge")])
        .ok()
        .map(|s| s.trim().to_string())
        .and_then(|s| s.strip_prefix("refs/heads/").map(|b| b.to_string()))
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| trimmed.to_string());

    let current_head = run_git(repo, &["symbolic-ref", "--short", "HEAD"])
        .ok()
        .map(|s| s.trim().to_string());

    if current_head.as_deref() == Some(trimmed) {
        let has_upstream = run_git(
            repo,
            &["rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{upstream}"],
        )
        .is_ok();
        if has_upstream {
            return run_git_write_with_auth(repo, &["pull"], auth);
        }
        return run_git_write_with_auth(repo, &["pull", &remote, &remote_branch], auth);
    }

    let ff_refspec = format!("refs/heads/{remote_branch}:refs/heads/{trimmed}");
    let tracking_refspec = format!("+refs/heads/{remote_branch}:refs/remotes/{remote}/{remote_branch}");
    run_git_write_with_auth(repo, &["fetch", &remote, &ff_refspec, &tracking_refspec], auth)
}

pub fn push_current(repo: &Path, force_with_lease: bool) -> Result<String, AppError> {
    push_current_with_auth(repo, force_with_lease, None)
}

pub fn push_current_with_auth(
    repo: &Path,
    force_with_lease: bool,
    auth: Option<&GitAuthContext>,
) -> Result<String, AppError> {
    let branch = run_git(repo, &["symbolic-ref", "--short", "HEAD"])
        .map(|s| s.trim().to_string())
        .unwrap_or_default();
    let has_upstream = run_git(repo, &["rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{upstream}"]).is_ok();
    if !has_upstream && !branch.is_empty() {
        let mut args = vec!["push", "-u", "origin", &branch];
        if force_with_lease {
            args.insert(1, "--force-with-lease");
        }
        return run_git_write_with_auth(repo, &args, auth);
    }
    if force_with_lease {
        run_git_write_with_auth(repo, &["push", "--force-with-lease"], auth)
    } else {
        run_git_write_with_auth(repo, &["push"], auth)
    }
}

pub fn list_stashes(repo: &Path) -> Result<Vec<StashEntry>, AppError> {
    let out = run_git(repo, &["stash", "list", "--format=%H%x1f%gd%x1f%gs%x1f%aI"])?;
    let mut list = Vec::new();
    for (idx, line) in out.lines().enumerate() {
        let mut parts = line.split('\x1f');
        let (Some(sha), Some(_gd), Some(msg), Some(date)) =
            (parts.next(), parts.next(), parts.next(), parts.next())
        else {
            continue;
        };
        list.push(StashEntry {
            index: idx,
            sha: sha.to_string(),
            message: msg.to_string(),
            date: date.to_string(),
        });
    }
    Ok(list)
}

pub fn stash_save(repo: &Path, message: Option<&str>) -> Result<(), AppError> {
    match message {
        Some(m) if !m.trim().is_empty() => {
            run_git_write(repo, &["stash", "push", "-u", "-m", m.trim()])?;
        }
        _ => {
            run_git_write(repo, &["stash", "push", "-u"])?;
        }
    }
    Ok(())
}

pub fn stash_pop(repo: &Path, index: Option<usize>) -> Result<(), AppError> {
    let target = format!("stash@{{{}}}", index.unwrap_or(0));
    run_git_write(repo, &["stash", "pop", &target])?;
    Ok(())
}

pub fn stash_apply(repo: &Path, index: usize) -> Result<(), AppError> {
    let target = format!("stash@{{{index}}}");
    run_git_write(repo, &["stash", "apply", &target])?;
    Ok(())
}

pub fn stash_drop(repo: &Path, index: usize) -> Result<(), AppError> {
    let target = format!("stash@{{{index}}}");
    run_git_write(repo, &["stash", "drop", &target])?;
    Ok(())
}

pub fn reset_branch(repo: &Path, target: &str, mode: &str) -> Result<(), AppError> {
    let flag = match mode {
        "soft" => "--soft",
        "mixed" => "--mixed",
        "hard" => "--hard",
        _ => return Err(AppError::GitFailed { stderr: format!("Invalid reset mode: {mode}") }),
    };
    run_git_write(repo, &["reset", flag, target])?;
    Ok(())
}

pub fn cherry_pick(repo: &Path, sha: &str) -> Result<(), AppError> {
    run_git_write(repo, &["cherry-pick", sha])?;
    Ok(())
}

pub fn revert_commit(repo: &Path, sha: &str) -> Result<(), AppError> {
    run_git_write(repo, &["revert", "--no-edit", sha])?;
    Ok(())
}

pub fn create_tag(repo: &Path, name: &str, target: &str) -> Result<(), AppError> {
    run_git_write(repo, &["tag", name.trim(), target])?;
    Ok(())
}

pub fn delete_tag(repo: &Path, name: &str) -> Result<(), AppError> {
    run_git_write(repo, &["tag", "-d", name])?;
    Ok(())
}

pub fn get_last_commit_message(repo: &Path) -> Result<CommitMessageParts, AppError> {
    let subject = run_git(repo, &["log", "-1", "--format=%s"])?.trim_end().to_string();
    let body = run_git(repo, &["log", "-1", "--format=%b"])?.trim_end().to_string();
    Ok(CommitMessageParts { summary: subject, description: body })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use std::path::PathBuf;
    use std::sync::atomic::{AtomicU64, Ordering};

    static TEST_SEQ: AtomicU64 = AtomicU64::new(1);

    struct TempDir(PathBuf);

    impl TempDir {
        fn new(label: &str) -> Self {
            let seq = TEST_SEQ.fetch_add(1, Ordering::Relaxed);
            let dir = std::env::temp_dir().join(format!(
                "kraken-ops-{label}-{}-{seq}",
                std::process::id()
            ));
            fs::create_dir_all(&dir).unwrap();
            Self(dir)
        }
    }

    impl Drop for TempDir {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    fn git(repo: &Path, args: &[&str]) -> String {
        run_git(repo, args).expect("git command should succeed")
    }

    fn setup_remote_and_clones(label: &str) -> (TempDir, PathBuf, PathBuf, PathBuf) {
        let root = TempDir::new(label);
        let origin = root.0.join("origin.git");
        let peer = root.0.join("peer");
        let local = root.0.join("local");
        fs::create_dir_all(&origin).unwrap();
        git(&origin, &["init", "--bare"]);

        git(&root.0, &["clone", origin.to_str().unwrap(), peer.to_str().unwrap()]);
        git(&peer, &["config", "user.name", "Test"]);
        git(&peer, &["config", "user.email", "test@example.com"]);
        git(&peer, &["checkout", "-b", "main"]);
        fs::write(peer.join("a.txt"), "v1\n").unwrap();
        git(&peer, &["add", "."]);
        git(&peer, &["commit", "-m", "initial"]);
        git(&peer, &["push", "-u", "origin", "main"]);

        git(&peer, &["checkout", "-b", "feature/demo"]);
        fs::write(peer.join("f.txt"), "f1\n").unwrap();
        git(&peer, &["add", "."]);
        git(&peer, &["commit", "-m", "feature v1"]);
        git(&peer, &["push", "-u", "origin", "feature/demo"]);

        git(&root.0, &["clone", origin.to_str().unwrap(), local.to_str().unwrap()]);
        git(&local, &["config", "user.name", "Test"]);
        git(&local, &["config", "user.email", "test@example.com"]);
        git(&local, &["checkout", "-b", "feature/demo", "--track", "origin/feature/demo"]);
        git(&local, &["checkout", "main"]);

        (root, origin, peer, local)
    }

    #[test]
    fn pull_branch_updates_non_head_local_branch_without_switching_head() {
        let (_root, _origin, peer, local) = setup_remote_and_clones("non-head");

        // Peer pushes a new commit to feature/demo
        fs::write(peer.join("f.txt"), "f2\n").unwrap();
        git(&peer, &["add", "."]);
        git(&peer, &["commit", "-m", "feature v2"]);
        git(&peer, &["push", "origin", "feature/demo"]);
        let remote_tip = git(&peer, &["rev-parse", "HEAD"]).trim().to_string();

        // Local is on `main` with uncommitted changes
        fs::write(local.join("wip.txt"), "dirty\n").unwrap();

        pull_branch(&local, "feature/demo").expect("pull_branch should succeed");

        assert_eq!(git(&local, &["symbolic-ref", "--short", "HEAD"]).trim(), "main");
        assert_eq!(git(&local, &["rev-parse", "refs/heads/feature/demo"]).trim(), remote_tip);
        assert_eq!(git(&local, &["rev-parse", "refs/remotes/origin/feature/demo"]).trim(), remote_tip);
        assert_eq!(fs::read_to_string(local.join("wip.txt")).unwrap(), "dirty\n");
    }

    #[test]
    fn pull_branch_updates_current_head_branch() {
        let (_root, _origin, peer, local) = setup_remote_and_clones("head");

        git(&peer, &["checkout", "main"]);
        fs::write(peer.join("a.txt"), "v2\n").unwrap();
        git(&peer, &["add", "."]);
        git(&peer, &["commit", "-m", "main v2"]);
        git(&peer, &["push", "origin", "main"]);
        let remote_tip = git(&peer, &["rev-parse", "HEAD"]).trim().to_string();

        pull_branch(&local, "main").expect("pull_branch on HEAD should succeed");

        assert_eq!(git(&local, &["rev-parse", "HEAD"]).trim(), remote_tip);
    }

    #[test]
    fn pull_branch_rejects_diverged_non_head_branch() {
        let (_root, _origin, peer, local) = setup_remote_and_clones("diverged");

        // Local adds a commit on feature/demo, then switches back to main
        git(&local, &["checkout", "feature/demo"]);
        fs::write(local.join("local-only.txt"), "local\n").unwrap();
        git(&local, &["add", "."]);
        git(&local, &["commit", "-m", "local diverged"]);
        git(&local, &["checkout", "main"]);

        // Peer pushes a different commit to feature/demo
        fs::write(peer.join("remote-only.txt"), "remote\n").unwrap();
        git(&peer, &["add", "."]);
        git(&peer, &["commit", "-m", "remote diverged"]);
        git(&peer, &["push", "origin", "feature/demo"]);

        let err = pull_branch(&local, "feature/demo").unwrap_err();
        match err {
            AppError::GitFailed { stderr } => assert!(!stderr.is_empty()),
            other => panic!("expected GitFailed, got {other:?}"),
        }
    }
}
