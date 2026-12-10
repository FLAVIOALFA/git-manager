use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};

use serde::Serialize;

use crate::error::AppError;
use crate::git::conflicts::list_conflicted_paths;
use crate::git::refs::head_state;
use crate::git::runner::{run_git, run_git_raw, run_git_write};

static WORKTREE_SEQ: AtomicU64 = AtomicU64::new(1);

/// Active temporary worktree for resolving conflicts of a non-HEAD drag-and-drop merge/rebase.
#[derive(Debug, Clone)]
pub struct MergeWorktreeSession {
    pub worktree_path: PathBuf,
    pub source: String,
    pub target: String,
    pub old_target_sha: String,
    pub is_rebase: bool,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(tag = "status", rename_all = "snake_case")]
pub enum MergeOutcome {
    Merged {
        commit_sha: String,
        target_branch: String,
        source_branch: String,
        fast_forward: bool,
        used_worktree: bool,
    },
    Conflicts {
        source_branch: String,
        target_branch: String,
        files: Vec<String>,
        used_worktree: bool,
    },
}

fn make_temp_worktree_dir(prefix: &str) -> PathBuf {
    let seq = WORKTREE_SEQ.fetch_add(1, Ordering::Relaxed);
    let pid = std::process::id();
    let ts = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0);
    std::env::temp_dir().join(format!("kraken-{prefix}-{pid}-{ts}-{seq}"))
}

pub fn cleanup_worktree(repo: &Path, worktree_path: &Path) {
    let wt_str = worktree_path.to_string_lossy().into_owned();
    let _ = run_git_write(repo, &["worktree", "remove", "--force", &wt_str]);
    if worktree_path.exists() {
        let _ = fs::remove_dir_all(worktree_path);
    }
    let _ = run_git_write(repo, &["worktree", "prune"]);
}

/// Merges `source` into `target`.
/// If `target` is currently checked out (HEAD), runs directly in `repo`.
/// If `target` is NOT HEAD, performs the merge in an isolated temporary `git worktree`
/// so the user's current branch and uncommitted WIP files are untouched!
/// Returns `(MergeOutcome, Option<MergeWorktreeSession>)` where the session is `Some`
/// only when a non-HEAD merge hit conflicts that need interactive resolution.
pub fn merge_branches(
    repo: &Path,
    source: &str,
    target: &str,
) -> Result<(MergeOutcome, Option<MergeWorktreeSession>), AppError> {
    if source == target {
        return Err(AppError::GitFailed {
            stderr: format!("Cannot merge '{source}' into itself"),
        });
    }

    let head = head_state(repo)?;
    let target_is_head = head.branch.as_deref() == Some(target);

    if target_is_head {
        let old_sha = run_git(repo, &["rev-parse", "HEAD"])?.trim().to_string();
        let source_sha = run_git(repo, &["rev-parse", source])?.trim().to_string();
        let raw = run_git_raw(repo, &["merge", source])?;
        if raw.success {
            let new_sha = run_git(repo, &["rev-parse", "HEAD"])?.trim().to_string();
            return Ok((
                MergeOutcome::Merged {
                    commit_sha: new_sha.clone(),
                    target_branch: target.to_string(),
                    source_branch: source.to_string(),
                    fast_forward: new_sha == source_sha && new_sha != old_sha,
                    used_worktree: false,
                },
                None,
            ));
        }

        let files = list_conflicted_paths(repo)?;
        if !files.is_empty() {
            return Ok((
                MergeOutcome::Conflicts {
                    source_branch: source.to_string(),
                    target_branch: target.to_string(),
                    files,
                    used_worktree: false,
                },
                None,
            ));
        }

        let msg = if !raw.stderr.trim().is_empty() {
            raw.stderr.trim().to_string()
        } else {
            raw.stdout.trim().to_string()
        };
        return Err(AppError::GitFailed { stderr: msg });
    }

    // Non-HEAD merge: verify target is a local branch
    let target_ref = format!("refs/heads/{target}");
    let old_target_sha = run_git(repo, &["rev-parse", "--verify", &target_ref])
        .map_err(|_| AppError::GitFailed {
            stderr: format!("Target '{target}' is not a local branch. Checkout or select a local branch as target."),
        })?
        .trim()
        .to_string();
    let source_sha = run_git(repo, &["rev-parse", source])?.trim().to_string();

    let wt_dir = make_temp_worktree_dir("merge");
    let wt_str = wt_dir.to_string_lossy().into_owned();
    run_git_write(repo, &["worktree", "add", "--detach", &wt_str, &old_target_sha])?;

    let merge_msg = format!("Merge branch '{source}' into {target}");
    let raw = run_git_raw(&wt_dir, &["merge", source, "-m", &merge_msg]);
    let raw = match raw {
        Ok(r) => r,
        Err(e) => {
            cleanup_worktree(repo, &wt_dir);
            return Err(e);
        }
    };

    if raw.success {
        let new_sha = match run_git(&wt_dir, &["rev-parse", "HEAD"]) {
            Ok(s) => s.trim().to_string(),
            Err(e) => {
                cleanup_worktree(repo, &wt_dir);
                return Err(e);
            }
        };
        let update_res = run_git_write(
            repo,
            &["update-ref", &target_ref, &new_sha, &old_target_sha],
        );
        cleanup_worktree(repo, &wt_dir);
        update_res?;
        return Ok((
            MergeOutcome::Merged {
                commit_sha: new_sha.clone(),
                target_branch: target.to_string(),
                source_branch: source.to_string(),
                fast_forward: new_sha == source_sha && new_sha != old_target_sha,
                used_worktree: true,
            },
            None,
        ));
    }

    let files = list_conflicted_paths(&wt_dir).unwrap_or_default();
    if !files.is_empty() {
        let session = MergeWorktreeSession {
            worktree_path: wt_dir,
            source: source.to_string(),
            target: target.to_string(),
            old_target_sha,
            is_rebase: false,
        };
        return Ok((
            MergeOutcome::Conflicts {
                source_branch: source.to_string(),
                target_branch: target.to_string(),
                files,
                used_worktree: true,
            },
            Some(session),
        ));
    }

    cleanup_worktree(repo, &wt_dir);
    let msg = if !raw.stderr.trim().is_empty() {
        raw.stderr.trim().to_string()
    } else {
        raw.stdout.trim().to_string()
    };
    Err(AppError::GitFailed { stderr: msg })
}

/// Rebases `source` onto `onto`. Uses a temporary worktree if `source` is not HEAD.
pub fn rebase_branches(
    repo: &Path,
    source: &str,
    onto: &str,
) -> Result<(MergeOutcome, Option<MergeWorktreeSession>), AppError> {
    if source == onto {
        return Err(AppError::GitFailed {
            stderr: format!("Cannot rebase '{source}' onto itself"),
        });
    }

    let head = head_state(repo)?;
    let source_is_head = head.branch.as_deref() == Some(source);

    if source_is_head {
        let raw = run_git_raw(repo, &["rebase", onto])?;
        if raw.success {
            let new_sha = run_git(repo, &["rev-parse", "HEAD"])?.trim().to_string();
            return Ok((
                MergeOutcome::Merged {
                    commit_sha: new_sha,
                    target_branch: onto.to_string(),
                    source_branch: source.to_string(),
                    fast_forward: false,
                    used_worktree: false,
                },
                None,
            ));
        }
        let files = list_conflicted_paths(repo)?;
        if !files.is_empty() {
            return Ok((
                MergeOutcome::Conflicts {
                    source_branch: source.to_string(),
                    target_branch: onto.to_string(),
                    files,
                    used_worktree: false,
                },
                None,
            ));
        }
        let msg = if !raw.stderr.trim().is_empty() {
            raw.stderr.trim().to_string()
        } else {
            raw.stdout.trim().to_string()
        };
        return Err(AppError::GitFailed { stderr: msg });
    }

    // Non-HEAD rebase via temporary worktree
    let source_ref = format!("refs/heads/{source}");
    let old_source_sha = run_git(repo, &["rev-parse", "--verify", &source_ref])
        .map_err(|_| AppError::GitFailed {
            stderr: format!("Source '{source}' is not a local branch."),
        })?
        .trim()
        .to_string();

    let wt_dir = make_temp_worktree_dir("rebase");
    let wt_str = wt_dir.to_string_lossy().into_owned();
    run_git_write(repo, &["worktree", "add", "--detach", &wt_str, &old_source_sha])?;

    let raw = match run_git_raw(&wt_dir, &["rebase", onto]) {
        Ok(r) => r,
        Err(e) => {
            cleanup_worktree(repo, &wt_dir);
            return Err(e);
        }
    };

    if raw.success {
        let new_sha = match run_git(&wt_dir, &["rev-parse", "HEAD"]) {
            Ok(s) => s.trim().to_string(),
            Err(e) => {
                cleanup_worktree(repo, &wt_dir);
                return Err(e);
            }
        };
        let update_res = run_git_write(
            repo,
            &["update-ref", &source_ref, &new_sha, &old_source_sha],
        );
        cleanup_worktree(repo, &wt_dir);
        update_res?;
        return Ok((
            MergeOutcome::Merged {
                commit_sha: new_sha,
                target_branch: source.to_string(),
                source_branch: onto.to_string(),
                fast_forward: false,
                used_worktree: true,
            },
            None,
        ));
    }

    let files = list_conflicted_paths(&wt_dir).unwrap_or_default();
    if !files.is_empty() {
        let session = MergeWorktreeSession {
            worktree_path: wt_dir,
            source: onto.to_string(),
            target: source.to_string(),
            old_target_sha: old_source_sha,
            is_rebase: true,
        };
        return Ok((
            MergeOutcome::Conflicts {
                source_branch: onto.to_string(),
                target_branch: source.to_string(),
                files,
                used_worktree: true,
            },
            Some(session),
        ));
    }

    cleanup_worktree(repo, &wt_dir);
    let msg = if !raw.stderr.trim().is_empty() {
        raw.stderr.trim().to_string()
    } else {
        raw.stdout.trim().to_string()
    };
    Err(AppError::GitFailed { stderr: msg })
}
