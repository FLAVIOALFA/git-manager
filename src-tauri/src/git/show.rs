use std::collections::HashMap;
use std::path::Path;

use serde::Serialize;

use crate::error::AppError;
use crate::git::log::{parse_record, Commit};
use crate::git::run_git;

#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct FileChange {
    pub path: String,
    pub old_path: Option<String>,
    /// One of A, M, D, R (T is reported as M).
    pub status: char,
    /// `None` for binary files.
    pub additions: Option<usize>,
    pub deletions: Option<usize>,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct CommitDetail {
    pub commit: Commit,
    pub body: String,
    pub files: Vec<FileChange>,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct FileDiff {
    pub binary: bool,
    pub text: String,
}

/// `^[0-9a-f]{7,40}$`, checked by hand. Run before any git call.
pub fn validate_sha(sha: &str) -> Result<(), AppError> {
    let ok = (7..=40).contains(&sha.len())
        && sha.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b));
    if ok {
        Ok(())
    } else {
        Err(AppError::GitFailed { stderr: "sha inválido".into() })
    }
}

/// Parses `git show --numstat -z` output into path -> (additions, deletions).
/// A `-\t-` entry (binary) yields `(None, None)`.
pub fn parse_numstat(out: &str) -> HashMap<String, (Option<usize>, Option<usize>)> {
    let mut map = HashMap::new();
    let mut it = out.split('\0').map(|t| t.trim_start_matches('\n'));
    while let Some(tok) = it.next() {
        if tok.is_empty() {
            continue;
        }
        let mut f = tok.splitn(3, '\t');
        let (Some(a), Some(d), Some(p)) = (f.next(), f.next(), f.next()) else { continue };
        // Renames: empty path here, followed by old and new path tokens.
        let path = if p.is_empty() {
            let _old = it.next();
            it.next().unwrap_or("")
        } else {
            p
        };
        map.insert(path.to_string(), (a.parse().ok(), d.parse().ok()));
    }
    map
}

/// Parses `git show --name-status -z` output into (status, old_path, path) triples.
pub fn parse_name_status(out: &str) -> Vec<(char, Option<String>, String)> {
    let mut res = Vec::new();
    let mut it = out.split('\0').map(|t| t.trim_start_matches('\n'));
    while let Some(st) = it.next() {
        let Some(c) = st.chars().next() else { continue };
        match c {
            'R' | 'C' => {
                let (Some(old), Some(new)) = (it.next(), it.next()) else { break };
                let status = if c == 'C' { 'A' } else { 'R' };
                let old = (c == 'R').then(|| old.to_string());
                res.push((status, old, new.to_string()));
            }
            _ => {
                let Some(p) = it.next() else { break };
                let status = if c == 'T' { 'M' } else { c };
                res.push((status, None, p.to_string()));
            }
        }
    }
    res
}

const DETAIL_FORMAT: &str = "--format=%H%x1f%P%x1f%an%x1f%ae%x1f%aI%x1f%s%x1e%b";

pub fn commit_detail(repo: &Path, sha: &str) -> Result<CommitDetail, AppError> {
    validate_sha(sha)?;
    let head = run_git(repo, &["show", "-s", DETAIL_FORMAT, sha])?;
    let (meta, body) = head.split_once('\x1e').unwrap_or((&head, ""));
    let commit = parse_record(meta).ok_or_else(|| AppError::GitFailed {
        stderr: "commit no encontrado".into(),
    })?;
    let body = body.trim_end().to_string();

    let mut base = SHOW_BASE.to_vec();
    base.push("-z");
    let run = |extra: &str| {
        let mut args = base.clone();
        args.push(extra);
        args.push(sha);
        run_git(repo, &args)
    };
    let stats = parse_numstat(&run("--numstat")?);
    let files = parse_name_status(&run("--name-status")?)
        .into_iter()
        .map(|(status, old_path, path)| {
            let (additions, deletions) = stats.get(&path).copied().unwrap_or((None, None));
            FileChange { path, old_path, status, additions, deletions }
        })
        .collect();
    Ok(CommitDetail { commit, body, files })
}

/// Global + show flags shared by every `show` call: literal pathspecs and no user-config
/// influence (color, external diff, textconv) on the output.
const SHOW_BASE: [&str; 9] = [
    "--literal-pathspecs",
    "show",
    "--first-parent",
    "-M",
    "--root",
    "--format=",
    "--no-color",
    "--no-ext-diff",
    "--no-textconv",
];

/// Diff of `path` in `sha` (against the first parent). A path that is not part of the commit
/// yields `FileDiff { binary: false, text: "" }`, not an error. For a renamed file the old
/// path is included in the pathspec so git reports a rename, not a whole-file add.
pub fn file_diff(repo: &Path, sha: &str, path: &str) -> Result<FileDiff, AppError> {
    validate_sha(sha)?;
    let listing = {
        let mut args = SHOW_BASE.to_vec();
        args.extend(["-z", "--name-status", sha]);
        run_git(repo, &args)?
    };
    let old = parse_name_status(&listing)
        .into_iter()
        .find(|(_, _, p)| p == path)
        .and_then(|(_, old, _)| old);
    let mut specs = vec!["--", path];
    if let Some(o) = old.as_deref() {
        specs.push(o);
    }
    let numstat = {
        let mut args = SHOW_BASE.to_vec();
        args.extend(["--numstat", sha]);
        args.extend(&specs);
        run_git(repo, &args)?
    };
    if numstat.lines().next().is_some_and(|l| l.starts_with("-\t-\t")) {
        return Ok(FileDiff { binary: true, text: String::new() });
    }
    let mut args = SHOW_BASE.to_vec();
    args.extend(["--patch", sha]);
    args.extend(&specs);
    Ok(FileDiff { binary: false, text: run_git(repo, &args)? })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sha_validation() {
        assert!(validate_sha("abc1234").is_ok());
        assert!(validate_sha(&"a".repeat(40)).is_ok());
        for bad in ["", "abc123", "; rm -rf", "--help", "ABCDEF1234", "abc123g", &"a".repeat(41), "-abcdef1"] {
            assert!(validate_sha(bad).is_err(), "{bad}");
        }
    }

    #[test]
    fn numstat_parsing() {
        let out = "2\t1\ta.txt\0-\t-\tbin.dat\0\n0\t0\t\0old.txt\0new.txt\0";
        let m = parse_numstat(out);
        assert_eq!(m["a.txt"], (Some(2), Some(1)));
        assert_eq!(m["bin.dat"], (None, None));
        assert_eq!(m["new.txt"], (Some(0), Some(0)));
        assert_eq!(m.len(), 3);
    }

    #[test]
    fn name_status_parsing() {
        let out = "A\0a.txt\0M\0b.txt\0R100\0old.txt\0new.txt\0D\0c.txt\0";
        assert_eq!(
            parse_name_status(out),
            vec![
                ('A', None, "a.txt".to_string()),
                ('M', None, "b.txt".to_string()),
                ('R', Some("old.txt".to_string()), "new.txt".to_string()),
                ('D', None, "c.txt".to_string()),
            ]
        );
        assert!(parse_name_status("").is_empty());
    }
}
