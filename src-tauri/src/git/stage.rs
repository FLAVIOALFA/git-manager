use std::fs;
use std::path::Path;

use serde::Serialize;

use crate::error::AppError;
use crate::git::runner::{run_git, run_git_with_stdin, run_git_with_stdin_and_identity, run_git_write};
use crate::git::show::FileDiff;

#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct WorkingFile {
    pub path: String,
    pub old_path: Option<String>,
    /// One of "A", "M", "D", "R", "C", "U", "?".
    pub status: String,
    pub is_untracked: bool,
}

#[derive(Serialize, Clone, Debug, Default, PartialEq)]
pub struct WorkingTreeDetail {
    pub unstaged: Vec<WorkingFile>,
    pub staged: Vec<WorkingFile>,
    pub conflicted: Vec<WorkingFile>,
    pub ahead: usize,
    pub behind: usize,
    pub merge_in_progress: bool,
    pub rebase_in_progress: bool,
    pub cherry_pick_in_progress: bool,
}

/// Parses `git status --porcelain=v1 -z -uall` into staged, unstaged, and conflicted lists.
pub fn parse_working_files(output: &str) -> (Vec<WorkingFile>, Vec<WorkingFile>, Vec<WorkingFile>) {
    let mut unstaged = Vec::new();
    let mut staged = Vec::new();
    let mut conflicted = Vec::new();

    let mut entries = output.split('\0').filter(|e| !e.is_empty());
    while let Some(entry) = entries.next() {
        let mut chars = entry.chars();
        let (Some(x), Some(y)) = (chars.next(), chars.next()) else { continue };
        // Third character is space; path follows at byte offset 3.
        let path = entry.get(3..).unwrap_or("").to_string();
        if path.is_empty() {
            continue;
        }
        let old_path = if matches!(x, 'R' | 'C') || matches!(y, 'R' | 'C') {
            entries.next().map(|s| s.to_string())
        } else {
            None
        };

        if x == '!' {
            continue;
        }

        // Untracked file
        if x == '?' && y == '?' {
            unstaged.push(WorkingFile {
                path,
                old_path: None,
                status: "?".into(),
                is_untracked: true,
            });
            continue;
        }

        // Unmerged / conflicted states: DD, AU, UD, UA, DU, AA, UU
        let unmerged = x == 'U' || y == 'U' || (x == 'A' && y == 'A') || (x == 'D' && y == 'D');
        if unmerged {
            conflicted.push(WorkingFile {
                path,
                old_path,
                status: "U".into(),
                is_untracked: false,
            });
            continue;
        }

        // Index (staged) change
        if x != ' ' {
            staged.push(WorkingFile {
                path: path.clone(),
                old_path: old_path.clone(),
                status: x.to_string(),
                is_untracked: false,
            });
        }

        // Worktree (unstaged) change
        if y != ' ' {
            unstaged.push(WorkingFile {
                path,
                old_path,
                status: y.to_string(),
                is_untracked: false,
            });
        }
    }

    (unstaged, staged, conflicted)
}

fn ahead_behind(repo: &Path) -> (usize, usize) {
    let Ok(out) = run_git(repo, &["rev-list", "--left-right", "--count", "HEAD...@{upstream}"]) else {
        return (0, 0);
    };
    let mut parts = out.split_whitespace();
    let ahead = parts.next().and_then(|s| s.parse().ok()).unwrap_or(0);
    let behind = parts.next().and_then(|s| s.parse().ok()).unwrap_or(0);
    (ahead, behind)
}

fn git_dir_path(repo: &Path) -> Option<std::path::PathBuf> {
    let out = run_git(repo, &["rev-parse", "--git-dir"]).ok()?;
    let trimmed = out.trim();
    if trimmed.is_empty() {
        return None;
    }
    let p = Path::new(trimmed);
    if p.is_absolute() {
        Some(p.to_path_buf())
    } else {
        Some(repo.join(p))
    }
}

pub fn working_tree_detail(repo: &Path) -> Result<WorkingTreeDetail, AppError> {
    let out = run_git(repo, &["status", "--porcelain=v1", "-z", "-uall"])?;
    let (unstaged, staged, conflicted) = parse_working_files(&out);
    let (ahead, behind) = ahead_behind(repo);
    let git_dir = git_dir_path(repo);
    let merge_in_progress = git_dir.as_ref().is_some_and(|d| d.join("MERGE_HEAD").exists());
    let rebase_in_progress = git_dir
        .as_ref()
        .is_some_and(|d| d.join("rebase-merge").exists() || d.join("rebase-apply").exists());
    let cherry_pick_in_progress =
        git_dir.as_ref().is_some_and(|d| d.join("CHERRY_PICK_HEAD").exists());

    Ok(WorkingTreeDetail {
        unstaged,
        staged,
        conflicted,
        ahead,
        behind,
        merge_in_progress,
        rebase_in_progress,
        cherry_pick_in_progress,
    })
}

/// Returns unified diff for a file in the working tree (unstaged) or index (staged).
pub fn working_file_diff(
    repo: &Path,
    path: &str,
    staged: bool,
    is_untracked: bool,
) -> Result<FileDiff, AppError> {
    if is_untracked && !staged {
        let full = repo.join(path);
        let bytes = fs::read(&full).map_err(|e| AppError::GitFailed { stderr: e.to_string() })?;
        if bytes.iter().take(8000).any(|&b| b == 0) {
            return Ok(FileDiff { binary: true, text: String::new() });
        }
        let content = String::from_utf8_lossy(&bytes);
        let lines: Vec<&str> = content.split('\n').collect();
        let line_count = if lines.last() == Some(&"") { lines.len().saturating_sub(1) } else { lines.len() };
        let mut text = format!(
            "diff --git a/{path} b/{path}\nnew file mode 100644\n--- /dev/null\n+++ b/{path}\n@@ -0,0 +1,{line_count} @@\n"
        );
        for line in lines.iter().take(line_count) {
            text.push('+');
            text.push_str(line.trim_end_matches('\r'));
            text.push('\n');
        }
        return Ok(FileDiff { binary: false, text });
    }

    let mut args = vec![
        "-c",
        "diff.external=",
        "-c",
        "diff.noprefix=false",
        "-c",
        "diff.mnemonicPrefix=false",
        "diff",
        "--no-color",
        "--no-ext-diff",
        "-M",
    ];
    if staged {
        args.push("--cached");
    }
    args.push("--");
    args.push(path);

    let text = run_git(repo, &args)?;
    let binary = text.lines().any(|l| l.starts_with("Binary files ") || l == "GIT binary patch");
    if binary {
        Ok(FileDiff { binary: true, text: String::new() })
    } else {
        Ok(FileDiff { binary: false, text })
    }
}

pub fn stage_file(repo: &Path, path: &str) -> Result<(), AppError> {
    run_git_write(repo, &["add", "--", path])?;
    Ok(())
}

pub fn stage_all(repo: &Path) -> Result<(), AppError> {
    run_git_write(repo, &["add", "-A"])?;
    Ok(())
}

pub fn unstage_file(repo: &Path, path: &str) -> Result<(), AppError> {
    // Works both when HEAD exists and on unborn initial commit
    let has_head = run_git(repo, &["rev-parse", "--verify", "HEAD"]).is_ok();
    if has_head {
        run_git_write(repo, &["reset", "HEAD", "--", path])?;
    } else {
        run_git_write(repo, &["rm", "--cached", "--", path])?;
    }
    Ok(())
}

pub fn unstage_all(repo: &Path) -> Result<(), AppError> {
    let has_head = run_git(repo, &["rev-parse", "--verify", "HEAD"]).is_ok();
    if has_head {
        run_git_write(repo, &["reset", "HEAD"])?;
    } else {
        run_git_write(repo, &["rm", "--cached", "-r", "."])?;
    }
    Ok(())
}

pub fn discard_file(repo: &Path, path: &str, is_untracked: bool) -> Result<(), AppError> {
    if is_untracked {
        let full = repo.join(path);
        if full.is_dir() {
            fs::remove_dir_all(&full)
                .map_err(|e| AppError::GitFailed { stderr: e.to_string() })?;
        } else if full.exists() {
            fs::remove_file(&full).map_err(|e| AppError::GitFailed { stderr: e.to_string() })?;
        }
    } else {
        run_git_write(repo, &["checkout", "--", path])?;
    }
    Ok(())
}

pub fn apply_hunk(repo: &Path, patch: &str, reverse: bool) -> Result<(), AppError> {
    let mut args = vec!["apply", "--cached", "--unidiff-zero"];
    if reverse {
        args.push("-R");
    }
    run_git_with_stdin(repo, &args, patch.as_bytes())?;
    Ok(())
}

/// Discards a single unstaged hunk directly from the working tree.
pub fn discard_hunk(repo: &Path, patch: &str) -> Result<(), AppError> {
    run_git_with_stdin(repo, &["apply", "-R", "--unidiff-zero"], patch.as_bytes())?;
    Ok(())
}

pub fn commit_changes(
    repo: &Path,
    summary: &str,
    description: &str,
    amend: bool,
) -> Result<String, AppError> {
    commit_changes_with_identity(repo, summary, description, amend, None, None)
}

pub fn commit_changes_with_identity(
    repo: &Path,
    summary: &str,
    description: &str,
    amend: bool,
    git_name: Option<&str>,
    git_email: Option<&str>,
) -> Result<String, AppError> {
    let msg = if description.trim().is_empty() {
        summary.trim().to_string()
    } else {
        format!("{}\n\n{}", summary.trim(), description.trim())
    };
    if msg.is_empty() {
        return Err(AppError::GitFailed { stderr: "Commit summary cannot be empty".into() });
    }
    let mut args = vec!["commit", "-F", "-"];
    if amend {
        args.push("--amend");
    }
    run_git_with_stdin_and_identity(repo, &args, msg.as_bytes(), git_name, git_email)?;
    let sha = run_git(repo, &["rev-parse", "HEAD"])?;
    Ok(sha.trim().to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parse_working_files_splits_staged_unstaged_untracked_and_conflicted() {
        let out = "M  staged.ts\0 M unstaged.ts\0MM both.ts\0?? new.ts\0UU conflict.ts\0R  newname.ts\0oldname.ts\0";
        let (unstaged, staged, conflicted) = parse_working_files(out);
        assert_eq!(staged.len(), 3);
        assert_eq!(staged[0].path, "staged.ts");
        assert_eq!(staged[1].path, "both.ts");
        assert_eq!(staged[2].path, "newname.ts");
        assert_eq!(staged[2].old_path.as_deref(), Some("oldname.ts"));

        assert_eq!(unstaged.len(), 3);
        assert_eq!(unstaged[0].path, "unstaged.ts");
        assert_eq!(unstaged[1].path, "both.ts");
        assert_eq!(unstaged[2].path, "new.ts");
        assert!(unstaged[2].is_untracked);

        assert_eq!(conflicted.len(), 1);
        assert_eq!(conflicted[0].path, "conflict.ts");
    }
}
