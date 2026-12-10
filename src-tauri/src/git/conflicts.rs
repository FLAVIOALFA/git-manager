use std::fs;
use std::path::Path;

use serde::Serialize;

use crate::error::AppError;
use crate::git::merge::{MergeWorktreeSession, cleanup_worktree};
use crate::git::runner::{run_git, run_git_raw, run_git_write};
use crate::git::stage::parse_working_files;

#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct ConflictFileEntry {
    pub path: String,
    pub resolved: bool,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct ConflictState {
    pub active: bool,
    pub mode: String, // "merge" | "rebase" | "cherry-pick" | "none"
    pub source_label: String,
    pub target_label: String,
    pub used_worktree: bool,
    pub files: Vec<ConflictFileEntry>,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum ConflictSegment {
    Common {
        lines: Vec<String>,
    },
    Conflict {
        id: usize,
        ours: Vec<String>,
        base: Option<Vec<String>>,
        theirs: Vec<String>,
        ours_label: String,
        theirs_label: String,
    },
}

#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct ConflictFileDetail {
    pub path: String,
    pub ours_text: String,
    pub theirs_text: String,
    pub base_text: String,
    pub working_text: String,
    pub segments: Vec<ConflictSegment>,
    pub conflict_count: usize,
    pub is_binary: bool,
}

/// Lists paths currently in an unmerged (conflicted) index state in `work_dir`.
pub fn list_conflicted_paths(work_dir: &Path) -> Result<Vec<String>, AppError> {
    let out = run_git(work_dir, &["status", "--porcelain=v1", "-z", "-uall"])?;
    let (_unstaged, _staged, conflicted) = parse_working_files(&out);
    Ok(conflicted.into_iter().map(|f| f.path).collect())
}

/// Parses git conflict markers (`<<<<<<<`, optional `|||||||`, `=======`, `>>>>>>>`)
/// into structured Common and Conflict segments.
pub fn parse_conflict_markers(text: &str) -> (Vec<ConflictSegment>, usize) {
    let mut segments = Vec::new();
    let mut common: Vec<String> = Vec::new();
    let mut conflict_id: usize = 0;

    enum State {
        Normal,
        Ours {
            ours_label: String,
            ours: Vec<String>,
        },
        Base {
            ours_label: String,
            ours: Vec<String>,
            base: Vec<String>,
        },
        Theirs {
            ours_label: String,
            ours: Vec<String>,
            base: Option<Vec<String>>,
            theirs: Vec<String>,
        },
    }

    let mut state = State::Normal;
    let raw_lines: Vec<&str> = text.split('\n').collect();
    // Drop trailing empty element if text ended with '\n'
    let line_count = if raw_lines.last() == Some(&"") && raw_lines.len() > 1 {
        raw_lines.len() - 1
    } else {
        raw_lines.len()
    };

    for raw in raw_lines.into_iter().take(line_count) {
        let line = raw.strip_suffix('\r').unwrap_or(raw);
        match state {
            State::Normal => {
                if let Some(rest) = line.strip_prefix("<<<<<<<") {
                    if !common.is_empty() {
                        segments.push(ConflictSegment::Common {
                            lines: std::mem::take(&mut common),
                        });
                    }
                    state = State::Ours {
                        ours_label: rest.trim().to_string(),
                        ours: Vec::new(),
                    };
                } else {
                    common.push(line.to_string());
                }
            }
            State::Ours { ours_label, mut ours } => {
                if line.starts_with("|||||||") {
                    state = State::Base { ours_label, ours, base: Vec::new() };
                } else if line.starts_with("=======") {
                    state = State::Theirs {
                        ours_label,
                        ours,
                        base: None,
                        theirs: Vec::new(),
                    };
                } else {
                    ours.push(line.to_string());
                    state = State::Ours { ours_label, ours };
                }
            }
            State::Base { ours_label, ours, mut base } => {
                if line.starts_with("=======") {
                    state = State::Theirs {
                        ours_label,
                        ours,
                        base: Some(base),
                        theirs: Vec::new(),
                    };
                } else {
                    base.push(line.to_string());
                    state = State::Base { ours_label, ours, base };
                }
            }
            State::Theirs { ours_label, ours, base, mut theirs } => {
                if let Some(rest) = line.strip_prefix(">>>>>>>") {
                    segments.push(ConflictSegment::Conflict {
                        id: conflict_id,
                        ours,
                        base,
                        theirs,
                        ours_label,
                        theirs_label: rest.trim().to_string(),
                    });
                    conflict_id += 1;
                    state = State::Normal;
                } else {
                    theirs.push(line.to_string());
                    state = State::Theirs { ours_label, ours, base, theirs };
                }
            }
        }
    }

    // Flush any unterminated state safely as common text
    match state {
        State::Normal => {
            if !common.is_empty() {
                segments.push(ConflictSegment::Common { lines: common });
            }
        }
        State::Ours { ours, .. } => {
            segments.push(ConflictSegment::Common { lines: ours });
        }
        State::Base { ours, base, .. } => {
            let mut all = ours;
            all.extend(base);
            segments.push(ConflictSegment::Common { lines: all });
        }
        State::Theirs { ours, theirs, .. } => {
            let mut all = ours;
            all.extend(theirs);
            segments.push(ConflictSegment::Common { lines: all });
        }
    }

    (segments, conflict_id)
}

fn read_index_stage(work_dir: &Path, stage: u8, path: &str) -> String {
    let spec = format!(":{stage}:{path}");
    run_git(work_dir, &["show", &spec]).unwrap_or_default()
}

pub fn get_conflict_file_detail(
    work_dir: &Path,
    path: &str,
) -> Result<ConflictFileDetail, AppError> {
    let full = work_dir.join(path);
    let bytes = fs::read(&full).unwrap_or_default();
    let is_binary = bytes.iter().take(8000).any(|&b| b == 0);
    if is_binary {
        return Ok(ConflictFileDetail {
            path: path.to_string(),
            ours_text: String::new(),
            theirs_text: String::new(),
            base_text: String::new(),
            working_text: String::new(),
            segments: Vec::new(),
            conflict_count: 0,
            is_binary: true,
        });
    }

    let working_text = String::from_utf8_lossy(&bytes).into_owned();
    let base_text = read_index_stage(work_dir, 1, path);
    let ours_text = read_index_stage(work_dir, 2, path);
    let theirs_text = read_index_stage(work_dir, 3, path);
    let (segments, conflict_count) = parse_conflict_markers(&working_text);

    Ok(ConflictFileDetail {
        path: path.to_string(),
        ours_text,
        theirs_text,
        base_text,
        working_text,
        segments,
        conflict_count,
        is_binary: false,
    })
}

pub fn resolve_conflict_file(
    work_dir: &Path,
    path: &str,
    content: &str,
) -> Result<(), AppError> {
    let full = work_dir.join(path);
    if let Some(parent) = full.parent() {
        let _ = fs::create_dir_all(parent);
    }
    fs::write(&full, content.as_bytes())
        .map_err(|e| AppError::GitFailed { stderr: e.to_string() })?;
    run_git_write(work_dir, &["add", "--", path])?;
    Ok(())
}

pub fn resolve_conflict_binary(
    work_dir: &Path,
    path: &str,
    side: &str, // "ours" | "theirs"
) -> Result<(), AppError> {
    let flag = match side {
        "ours" => "--ours",
        "theirs" => "--theirs",
        _ => return Err(AppError::GitFailed { stderr: format!("Invalid side: {side}") }),
    };
    run_git_write(work_dir, &["checkout", flag, "--", path])?;
    run_git_write(work_dir, &["add", "--", path])?;
    Ok(())
}

/// Computes the current ConflictState from either an active MergeWorktreeSession or the main repo.
pub fn current_conflict_state(
    repo: &Path,
    session: Option<&MergeWorktreeSession>,
    tracked_files: &[String],
) -> Result<ConflictState, AppError> {
    if let Some(s) = session {
        let still_unmerged = list_conflicted_paths(&s.worktree_path)?;
        let mut all_paths: Vec<String> = tracked_files.to_vec();
        for p in &still_unmerged {
            if !all_paths.contains(p) {
                all_paths.push(p.clone());
            }
        }
        let files = all_paths
            .into_iter()
            .map(|path| ConflictFileEntry {
                resolved: !still_unmerged.contains(&path),
                path,
            })
            .collect();
        return Ok(ConflictState {
            active: true,
            mode: if s.is_rebase { "rebase".into() } else { "merge".into() },
            source_label: s.source.clone(),
            target_label: s.target.clone(),
            used_worktree: true,
            files,
        });
    }

    // Check main repo git dir
    let git_dir_out = run_git(repo, &["rev-parse", "--git-dir"])?;
    let gd_raw = git_dir_out.trim();
    let git_dir = if Path::new(gd_raw).is_absolute() {
        Path::new(gd_raw).to_path_buf()
    } else {
        repo.join(gd_raw)
    };

    let in_merge = git_dir.join("MERGE_HEAD").exists();
    let in_rebase = git_dir.join("rebase-merge").exists() || git_dir.join("rebase-apply").exists();
    let in_cp = git_dir.join("CHERRY_PICK_HEAD").exists();

    let still_unmerged = list_conflicted_paths(repo)?;
    if !in_merge && !in_rebase && !in_cp && still_unmerged.is_empty() {
        return Ok(ConflictState {
            active: false,
            mode: "none".into(),
            source_label: String::new(),
            target_label: String::new(),
            used_worktree: false,
            files: Vec::new(),
        });
    }

    let mode = if in_merge {
        "merge"
    } else if in_rebase {
        "rebase"
    } else if in_cp {
        "cherry-pick"
    } else {
        "merge"
    };

    let target_label = run_git(repo, &["symbolic-ref", "--short", "HEAD"])
        .map(|s| s.trim().to_string())
        .unwrap_or_else(|_| "HEAD".into());
    let source_label = if in_merge {
        fs::read_to_string(git_dir.join("MERGE_MSG"))
            .ok()
            .and_then(|m| m.lines().next().map(|l| l.trim().to_string()))
            .unwrap_or_else(|| "Incoming".into())
    } else {
        "Incoming".into()
    };

    let mut all_paths: Vec<String> = tracked_files.to_vec();
    for p in &still_unmerged {
        if !all_paths.contains(p) {
            all_paths.push(p.clone());
        }
    }
    let files = all_paths
        .into_iter()
        .map(|path| ConflictFileEntry {
            resolved: !still_unmerged.contains(&path),
            path,
        })
        .collect();

    Ok(ConflictState {
        active: true,
        mode: mode.into(),
        source_label,
        target_label,
        used_worktree: false,
        files,
    })
}

/// Finishes an active merge/rebase once all conflicted files are resolved.
pub fn complete_active_merge(
    repo: &Path,
    session: Option<MergeWorktreeSession>,
    commit_message: Option<&str>,
) -> Result<String, AppError> {
    if let Some(s) = session {
        let remaining = list_conflicted_paths(&s.worktree_path)?;
        if !remaining.is_empty() {
            return Err(AppError::GitFailed {
                stderr: format!("{} file(s) still have unresolved conflicts", remaining.len()),
            });
        }
        if s.is_rebase {
            let raw = run_git_raw(&s.worktree_path, &["-c", "core.editor=true", "rebase", "--continue"])?;
            if !raw.success {
                return Err(AppError::GitFailed {
                    stderr: if raw.stderr.trim().is_empty() { raw.stdout } else { raw.stderr },
                });
            }
        } else {
            let msg = commit_message
                .filter(|m| !m.trim().is_empty())
                .map(|m| m.to_string())
                .unwrap_or_else(|| format!("Merge branch '{}' into {}", s.source, s.target));
            run_git_write(&s.worktree_path, &["commit", "-m", &msg])?;
        }
        let new_sha = run_git(&s.worktree_path, &["rev-parse", "HEAD"])?.trim().to_string();
        let target_ref = format!("refs/heads/{}", s.target);
        let update_res = run_git_write(
            repo,
            &["update-ref", &target_ref, &new_sha, &s.old_target_sha],
        );
        cleanup_worktree(repo, &s.worktree_path);
        update_res?;
        return Ok(new_sha);
    }

    // Main repo merge / rebase / cherry-pick
    let remaining = list_conflicted_paths(repo)?;
    if !remaining.is_empty() {
        return Err(AppError::GitFailed {
            stderr: format!("{} file(s) still have unresolved conflicts", remaining.len()),
        });
    }
    let git_dir_out = run_git(repo, &["rev-parse", "--git-dir"])?;
    let gd_raw = git_dir_out.trim();
    let git_dir = if Path::new(gd_raw).is_absolute() {
        Path::new(gd_raw).to_path_buf()
    } else {
        repo.join(gd_raw)
    };
    if git_dir.join("rebase-merge").exists() || git_dir.join("rebase-apply").exists() {
        run_git_write(repo, &["-c", "core.editor=true", "rebase", "--continue"])?;
    } else if git_dir.join("CHERRY_PICK_HEAD").exists() {
        run_git_write(repo, &["-c", "core.editor=true", "cherry-pick", "--continue"])?;
    } else if let Some(msg) = commit_message.filter(|m| !m.trim().is_empty()) {
        run_git_write(repo, &["commit", "-m", msg])?;
    } else {
        run_git_write(repo, &["commit", "--no-edit"])?;
    }
    let sha = run_git(repo, &["rev-parse", "HEAD"])?.trim().to_string();
    Ok(sha)
}

pub fn abort_active_merge(
    repo: &Path,
    session: Option<MergeWorktreeSession>,
) -> Result<(), AppError> {
    if let Some(s) = session {
        cleanup_worktree(repo, &s.worktree_path);
        return Ok(());
    }
    let git_dir_out = run_git(repo, &["rev-parse", "--git-dir"])?;
    let gd_raw = git_dir_out.trim();
    let git_dir = if Path::new(gd_raw).is_absolute() {
        Path::new(gd_raw).to_path_buf()
    } else {
        repo.join(gd_raw)
    };
    if git_dir.join("MERGE_HEAD").exists() {
        run_git_write(repo, &["merge", "--abort"])?;
    } else if git_dir.join("rebase-merge").exists() || git_dir.join("rebase-apply").exists() {
        run_git_write(repo, &["rebase", "--abort"])?;
    } else if git_dir.join("CHERRY_PICK_HEAD").exists() {
        run_git_write(repo, &["cherry-pick", "--abort"])?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_standard_and_diff3_conflict_markers() {
        let sample = "\
line 1
<<<<<<< HEAD
ours A
ours B
=======
theirs X
>>>>>>> feature/foo
middle
<<<<<<< HEAD
ours 2
||||||| base
base 2
=======
theirs 2
>>>>>>> feature/foo
end
";
        let (segs, count) = parse_conflict_markers(sample);
        assert_eq!(count, 2);
        assert_eq!(segs.len(), 5);
        assert_eq!(segs[0], ConflictSegment::Common { lines: vec!["line 1".into()] });
        match &segs[1] {
            ConflictSegment::Conflict { id, ours, base, theirs, ours_label, theirs_label } => {
                assert_eq!(*id, 0);
                assert_eq!(ours, &["ours A", "ours B"]);
                assert!(base.is_none());
                assert_eq!(theirs, &["theirs X"]);
                assert_eq!(ours_label, "HEAD");
                assert_eq!(theirs_label, "feature/foo");
            }
            _ => panic!("expected conflict"),
        }
        match &segs[3] {
            ConflictSegment::Conflict { id, ours, base, theirs, .. } => {
                assert_eq!(*id, 1);
                assert_eq!(ours, &["ours 2"]);
                assert_eq!(base.as_deref(), Some(&["base 2".to_string()][..]));
                assert_eq!(theirs, &["theirs 2"]);
            }
            _ => panic!("expected conflict"),
        }
    }
}
