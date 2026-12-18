use std::collections::HashMap;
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
pub struct ConflictCommitInfo {
    pub sha: String,
    pub short_sha: String,
    pub author_name: String,
    pub author_email: String,
    pub date: String,
    pub subject: String,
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
        ours_commit: Option<ConflictCommitInfo>,
        theirs_commit: Option<ConflictCommitInfo>,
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
                        ours_commit: None,
                        theirs_commit: None,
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

fn format_unix_iso_utc(secs: i64) -> String {
    let days = secs.div_euclid(86_400);
    let rem = secs.rem_euclid(86_400);
    let hour = rem / 3600;
    let minute = (rem % 3600) / 60;
    let second = rem % 60;

    // Howard Hinnant's civil-from-days algorithm (days since 1970-01-01)
    let z = days + 719_468;
    let era = if z >= 0 { z } else { z - 146_096 } / 146_097;
    let doe = (z - era * 146_097) as u64;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let y = (yoe as i64) + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = if m <= 2 { y + 1 } else { y };

    format!("{year:04}-{m:02}-{d:02}T{hour:02}:{minute:02}:{second:02}Z")
}

/// Parses `git blame --porcelain` output and returns the most recently authored commit.
fn parse_blame_porcelain(output: &str) -> Option<ConflictCommitInfo> {
    struct Entry {
        sha: String,
        author_name: String,
        author_email: String,
        author_time: i64,
        subject: String,
    }

    let mut entries: HashMap<String, Entry> = HashMap::new();
    let mut current_sha: Option<String> = None;

    for raw in output.lines() {
        if raw.starts_with('\t') {
            continue;
        }
        let mut parts = raw.split_whitespace();
        if let Some(first) = parts.next() {
            if first.len() == 40 && first.bytes().all(|b| b.is_ascii_hexdigit()) {
                let sha = first.to_string();
                entries.entry(sha.clone()).or_insert_with(|| Entry {
                    sha: sha.clone(),
                    author_name: String::new(),
                    author_email: String::new(),
                    author_time: 0,
                    subject: String::new(),
                });
                current_sha = Some(sha);
                continue;
            }
        }
        if let Some(ref sha) = current_sha {
            if let Some(entry) = entries.get_mut(sha) {
                if let Some(v) = raw.strip_prefix("author ") {
                    entry.author_name = v.trim().to_string();
                } else if let Some(v) = raw.strip_prefix("author-mail ") {
                    entry.author_email = v
                        .trim()
                        .trim_start_matches('<')
                        .trim_end_matches('>')
                        .to_string();
                } else if let Some(v) = raw.strip_prefix("author-time ") {
                    if let Ok(ts) = v.trim().parse::<i64>() {
                        entry.author_time = ts;
                    }
                } else if let Some(v) = raw.strip_prefix("summary ") {
                    entry.subject = v.trim().to_string();
                }
            }
        }
    }

    let best = entries
        .into_values()
        .filter(|e| !e.sha.chars().all(|c| c == '0'))
        .max_by_key(|e| e.author_time)?;

    let short_sha = best.sha.chars().take(7).collect();
    Some(ConflictCommitInfo {
        sha: best.sha,
        short_sha,
        author_name: best.author_name,
        author_email: best.author_email,
        date: if best.author_time > 0 {
            format_unix_iso_utc(best.author_time)
        } else {
            String::new()
        },
        subject: best.subject,
    })
}

fn resolve_theirs_rev(work_dir: &Path) -> Option<&'static str> {
    for candidate in ["MERGE_HEAD", "REBASE_HEAD", "CHERRY_PICK_HEAD", "REVERT_HEAD"] {
        if run_git(work_dir, &["rev-parse", "--verify", "--quiet", candidate]).is_ok() {
            return Some(candidate);
        }
    }
    None
}

fn file_last_commit(work_dir: &Path, rev: &str, path: &str) -> Option<ConflictCommitInfo> {
    let out = run_git(
        work_dir,
        &["log", "-n", "1", "--format=%H%x1f%h%x1f%an%x1f%ae%x1f%aI%x1f%s", rev, "--", path],
    )
    .ok()?;
    let line = out.lines().next()?.trim();
    if line.is_empty() {
        return None;
    }
    let parts: Vec<&str> = line.split('\x1f').collect();
    if parts.len() < 6 {
        return None;
    }
    Some(ConflictCommitInfo {
        sha: parts[0].to_string(),
        short_sha: parts[1].to_string(),
        author_name: parts[2].to_string(),
        author_email: parts[3].to_string(),
        date: parts[4].to_string(),
        subject: parts[5].to_string(),
    })
}

fn blame_hunk_commit(
    work_dir: &Path,
    rev: &str,
    path: &str,
    start_line: usize,
    line_count: usize,
) -> Option<ConflictCommitInfo> {
    if line_count == 0 {
        return None;
    }
    let end_line = start_line + line_count - 1;
    let range = format!("{start_line},{end_line}");
    let out = run_git(
        work_dir,
        &["blame", "--porcelain", "-L", &range, rev, "--", path],
    )
    .ok()?;
    parse_blame_porcelain(&out)
}

fn attach_hunk_attribution(work_dir: &Path, path: &str, segments: &mut [ConflictSegment]) {
    let ours_rev = if run_git(work_dir, &["rev-parse", "--verify", "--quiet", "HEAD"]).is_ok() {
        Some("HEAD")
    } else {
        None
    };
    let theirs_rev = resolve_theirs_rev(work_dir);

    let ours_fallback = ours_rev.and_then(|r| file_last_commit(work_dir, r, path));
    let theirs_fallback = theirs_rev.and_then(|r| file_last_commit(work_dir, r, path));

    let mut ours_line: usize = 1;
    let mut theirs_line: usize = 1;

    for seg in segments.iter_mut() {
        match seg {
            ConflictSegment::Common { lines } => {
                ours_line += lines.len();
                theirs_line += lines.len();
            }
            ConflictSegment::Conflict {
                ours,
                theirs,
                ours_commit,
                theirs_commit,
                ..
            } => {
                *ours_commit = ours_rev
                    .and_then(|r| blame_hunk_commit(work_dir, r, path, ours_line, ours.len()))
                    .or_else(|| ours_fallback.clone());
                *theirs_commit = theirs_rev
                    .and_then(|r| blame_hunk_commit(work_dir, r, path, theirs_line, theirs.len()))
                    .or_else(|| theirs_fallback.clone());
                ours_line += ours.len();
                theirs_line += theirs.len();
            }
        }
    }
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
    let (mut segments, conflict_count) = parse_conflict_markers(&working_text);
    attach_hunk_attribution(work_dir, path, &mut segments);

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
            ConflictSegment::Conflict { id, ours, base, theirs, ours_label, theirs_label, .. } => {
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

    #[test]
    fn parses_blame_porcelain_and_picks_most_recent_commit() {
        let sample = "\
1111111111111111111111111111111111111111 1 1 1
author Older Dev
author-mail <older@example.com>
author-time 1700000000
author-tz +0000
summary feat: older change
\tconst a = 1;
2222222222222222222222222222222222222222 2 2 1
author Newer Dev
author-mail <newer@example.com>
author-time 1765883700
author-tz -0300
summary refactor: newer change
\tconst b = 2;
";
        let info = parse_blame_porcelain(sample).expect("should parse blame");
        assert_eq!(info.short_sha, "2222222");
        assert_eq!(info.author_name, "Newer Dev");
        assert_eq!(info.author_email, "newer@example.com");
        assert_eq!(info.subject, "refactor: newer change");
        assert_eq!(info.date, "2025-12-16T11:15:00Z");
    }
}
