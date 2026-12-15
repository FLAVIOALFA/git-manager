use std::path::Path;

use crate::error::AppError;
use crate::git::runner::run_git;
use crate::git::stage::{WorkingFile, working_file_diff, working_tree_detail};

pub const MAX_DIFF_BYTES: usize = 24 * 1024;
const EMPTY_TREE_SHA: &str = "4b825dc642cb6eb9a060e54bf8d69288fbee4904";

const IGNORED_FILENAMES: &[&str] = &[
    "package-lock.json",
    "yarn.lock",
    "pnpm-lock.yaml",
    "cargo.lock",
    "poetry.lock",
    "gemfile.lock",
    "composer.lock",
    "bun.lock",
    "bun.lockb",
    "go.sum",
    "flake.lock",
    "uv.lock",
];

const IGNORED_SUFFIXES: &[&str] = &[
    ".min.js",
    ".min.css",
    ".bundle.js",
    ".map",
    ".png",
    ".jpg",
    ".jpeg",
    ".gif",
    ".webp",
    ".ico",
    ".bmp",
    ".pdf",
    ".zip",
    ".tar",
    ".gz",
    ".7z",
    ".woff",
    ".woff2",
    ".ttf",
    ".eot",
    ".mp3",
    ".mp4",
    ".mov",
    ".exe",
    ".dll",
    ".so",
    ".dylib",
    ".wasm",
];

#[derive(Clone, Debug, PartialEq)]
pub struct CommitDiffContext {
    /// `"staged"` | `"unstaged"` | `"amend"`
    pub scope: String,
    pub stat: String,
    pub diff: String,
    pub truncated: bool,
    pub skipped_files: Vec<String>,
    pub recent_commits: Vec<String>,
}

pub fn is_ignored_for_detailed_diff(path: &str) -> bool {
    let lower = path.replace('\\', "/").to_ascii_lowercase();
    let basename = lower.rsplit('/').next().unwrap_or(&lower);
    if IGNORED_FILENAMES.contains(&basename) {
        return true;
    }
    IGNORED_SUFFIXES.iter().any(|suffix| lower.ends_with(suffix))
}

/// Truncates `text` to at most `max_bytes` on a valid UTF-8 boundary.
pub fn truncate_utf8(text: &str, max_bytes: usize) -> (String, bool) {
    if text.len() <= max_bytes {
        return (text.to_string(), false);
    }
    let mut end = max_bytes;
    while end > 0 && !text.is_char_boundary(end) {
        end -= 1;
    }
    // Prefer cutting on a newline for readability
    if let Some(nl) = text[..end].rfind('\n') {
        if nl > max_bytes / 2 {
            end = nl;
        }
    }
    (text[..end].to_string(), true)
}

fn recent_commit_subjects(repo: &Path, limit: usize) -> Vec<String> {
    let n = format!("-n{limit}");
    match run_git(repo, &["log", &n, "--format=%s"]) {
        Ok(out) => out
            .lines()
            .map(str::trim)
            .filter(|l| !l.is_empty())
            .map(String::from)
            .collect(),
        Err(_) => Vec::new(),
    }
}

fn collect_files_diff(
    repo: &Path,
    files: &[WorkingFile],
    staged: bool,
) -> Result<(String, String, Vec<String>), AppError> {
    let mut stat_lines = Vec::with_capacity(files.len());
    let mut diff_buf = String::new();
    let mut skipped_files = Vec::new();

    for f in files {
        let status_label = if f.status == "?" { "A" } else { f.status.as_str() };
        stat_lines.push(format!("{status_label}\t{}", f.path));

        if is_ignored_for_detailed_diff(&f.path) {
            skipped_files.push(f.path.clone());
            continue;
        }

        // Stop reading further diffs if we already well exceeded MAX_DIFF_BYTES
        if diff_buf.len() > MAX_DIFF_BYTES + 4096 {
            continue;
        }

        match working_file_diff(repo, &f.path, staged, f.is_untracked) {
            Ok(fd) if fd.binary => {
                skipped_files.push(f.path.clone());
            }
            Ok(fd) if !fd.text.trim().is_empty() => {
                if !diff_buf.is_empty() {
                    diff_buf.push('\n');
                }
                diff_buf.push_str(&fd.text);
            }
            _ => {}
        }
    }

    Ok((stat_lines.join("\n"), diff_buf, skipped_files))
}

fn collect_amend_diff(repo: &Path) -> Result<(String, String, Vec<String>), AppError> {
    // Verify HEAD exists
    run_git(repo, &["rev-parse", "--verify", "HEAD"]).map_err(|_| AppError::GitFailed {
        stderr: "No hay un commit previo para enmendar.".into(),
    })?;

    // Base ref is HEAD~1 if it exists, otherwise the empty tree (root commit)
    let base = if run_git(repo, &["rev-parse", "--verify", "HEAD~1"]).is_ok() {
        "HEAD~1"
    } else {
        EMPTY_TREE_SHA
    };

    let name_status = run_git(
        repo,
        &["diff", "--cached", "--name-status", "-M", base],
    )?;

    let mut stat_lines = Vec::new();
    let mut paths_to_diff = Vec::new();
    let mut skipped_files = Vec::new();

    for line in name_status.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        stat_lines.push(trimmed.to_string());
        let cols: Vec<&str> = trimmed.split('\t').collect();
        let path = cols.last().copied().unwrap_or("");
        if path.is_empty() {
            continue;
        }
        if is_ignored_for_detailed_diff(path) {
            skipped_files.push(path.to_string());
        } else {
            paths_to_diff.push(path.to_string());
        }
    }

    let mut diff_buf = String::new();
    for path in &paths_to_diff {
        if diff_buf.len() > MAX_DIFF_BYTES + 4096 {
            break;
        }
        let args = [
            "-c",
            "diff.external=",
            "-c",
            "diff.noprefix=false",
            "-c",
            "diff.mnemonicPrefix=false",
            "diff",
            "--cached",
            "--no-color",
            "--no-ext-diff",
            "-M",
            base,
            "--",
            path.as_str(),
        ];
        if let Ok(text) = run_git(repo, &args) {
            let binary = text
                .lines()
                .any(|l| l.starts_with("Binary files ") || l == "GIT binary patch");
            if binary {
                skipped_files.push(path.clone());
            } else if !text.trim().is_empty() {
                if !diff_buf.is_empty() {
                    diff_buf.push('\n');
                }
                diff_buf.push_str(&text);
            }
        }
    }

    Ok((stat_lines.join("\n"), diff_buf, skipped_files))
}

pub fn collect_commit_diff_context(
    repo: &Path,
    amend: bool,
) -> Result<CommitDiffContext, AppError> {
    let detail = working_tree_detail(repo)?;

    let (scope, stat, raw_diff, skipped_files) = if amend {
        let (stat, diff, skipped) = collect_amend_diff(repo)?;
        ("amend".to_string(), stat, diff, skipped)
    } else if !detail.staged.is_empty() {
        let (stat, diff, skipped) = collect_files_diff(repo, &detail.staged, true)?;
        ("staged".to_string(), stat, diff, skipped)
    } else if !detail.unstaged.is_empty() {
        let (stat, diff, skipped) = collect_files_diff(repo, &detail.unstaged, false)?;
        ("unstaged".to_string(), stat, diff, skipped)
    } else {
        return Err(AppError::GitFailed {
            stderr: "No hay cambios para analizar.".into(),
        });
    };

    if stat.trim().is_empty() && raw_diff.trim().is_empty() {
        return Err(AppError::GitFailed {
            stderr: "No hay cambios para analizar.".into(),
        });
    }

    let (diff, truncated) = truncate_utf8(&raw_diff, MAX_DIFF_BYTES);
    let recent_commits = recent_commit_subjects(repo, 5);

    Ok(CommitDiffContext {
        scope,
        stat,
        diff,
        truncated,
        skipped_files,
        recent_commits,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use tempfile::tempdir;

    fn init_repo() -> tempfile::TempDir {
        let dir = tempdir().unwrap();
        run_git(dir.path(), &["init"]).unwrap();
        run_git(dir.path(), &["config", "user.name", "Test User"]).unwrap();
        run_git(dir.path(), &["config", "user.email", "test@example.com"]).unwrap();
        fs::write(dir.path().join("README.md"), "hello\n").unwrap();
        run_git(dir.path(), &["add", "."]).unwrap();
        run_git(dir.path(), &["commit", "-m", "chore: initial commit"]).unwrap();
        dir
    }

    #[test]
    fn filters_lockfiles_and_binaries() {
        assert!(is_ignored_for_detailed_diff("package-lock.json"));
        assert!(is_ignored_for_detailed_diff("src-tauri/Cargo.lock"));
        assert!(is_ignored_for_detailed_diff("assets/logo.png"));
        assert!(is_ignored_for_detailed_diff("dist/app.min.js"));
        assert!(!is_ignored_for_detailed_diff("src/App.tsx"));
        assert!(!is_ignored_for_detailed_diff("src-tauri/src/lib.rs"));
    }

    #[test]
    fn collects_staged_only_when_staged_present() {
        let dir = init_repo();
        fs::write(dir.path().join("a.txt"), "staged content\n").unwrap();
        fs::write(dir.path().join("b.txt"), "unstaged content\n").unwrap();
        run_git(dir.path(), &["add", "a.txt"]).unwrap();

        let ctx = collect_commit_diff_context(dir.path(), false).unwrap();
        assert_eq!(ctx.scope, "staged");
        assert!(ctx.stat.contains("a.txt"));
        assert!(!ctx.stat.contains("b.txt"));
        assert!(ctx.diff.contains("staged content"));
        assert_eq!(ctx.recent_commits, vec!["chore: initial commit"]);
    }

    #[test]
    fn falls_back_to_unstaged_including_untracked_when_no_staged() {
        let dir = init_repo();
        fs::write(dir.path().join("new_file.ts"), "export const x = 1;\n").unwrap();
        fs::write(dir.path().join("package-lock.json"), "{}\n").unwrap();

        let ctx = collect_commit_diff_context(dir.path(), false).unwrap();
        assert_eq!(ctx.scope, "unstaged");
        assert!(ctx.stat.contains("new_file.ts"));
        assert!(ctx.stat.contains("package-lock.json"));
        assert!(ctx.diff.contains("export const x = 1;"));
        assert!(ctx.skipped_files.iter().any(|p| p == "package-lock.json"));
    }

    #[test]
    fn collects_amend_diff_including_head_commit() {
        let dir = init_repo();
        fs::write(dir.path().join("feature.rs"), "fn hi() {}\n").unwrap();
        run_git(dir.path(), &["add", "feature.rs"]).unwrap();
        run_git(dir.path(), &["commit", "-m", "feat: add hi"]).unwrap();

        // Add another staged change to amend into HEAD
        fs::write(dir.path().join("feature.rs"), "fn hi() { println!(\"hi\"); }\n").unwrap();
        run_git(dir.path(), &["add", "feature.rs"]).unwrap();

        let ctx = collect_commit_diff_context(dir.path(), true).unwrap();
        assert_eq!(ctx.scope, "amend");
        assert!(ctx.stat.contains("feature.rs"));
        assert!(ctx.diff.contains("println!"));
    }

    #[test]
    fn truncates_utf8_cleanly() {
        let text = "line1\nline2\nline3\n";
        let (out, truncated) = truncate_utf8(text, 10);
        assert!(truncated);
        assert!(out.len() <= 10);
    }
}
