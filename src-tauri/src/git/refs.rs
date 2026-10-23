use std::path::Path;

use serde::Serialize;

use crate::error::AppError;
use crate::git::runner::run_git;

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "lowercase")]
pub enum RefKind {
    Local,
    Remote,
    Tag,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct RefInfo {
    pub name: String,
    pub kind: RefKind,
    pub sha: String,
    pub is_head: bool,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct HeadState {
    pub branch: Option<String>,
    pub sha: Option<String>,
}

pub fn parse_refs(output: &str) -> Vec<RefInfo> {
    output
        .lines()
        .filter_map(|line| {
            let mut f = line.split('\u{1f}');
            let refname = f.next()?;
            let obj = f.next()?;
            let deref = f.next().unwrap_or("");
            let head = f.next().unwrap_or("");
            let (kind, name) = if let Some(n) = refname.strip_prefix("refs/heads/") {
                (RefKind::Local, n)
            } else if let Some(n) = refname.strip_prefix("refs/remotes/") {
                // Only the remote's symbolic head (`<remote>/HEAD`, two segments).
                if n.split('/').count() == 2 && n.ends_with("/HEAD") {
                    return None;
                }
                (RefKind::Remote, n)
            } else if let Some(n) = refname.strip_prefix("refs/tags/") {
                (RefKind::Tag, n)
            } else {
                return None;
            };
            // Only one tag level is peeled by `%(*objectname)`.
            let sha = if deref.is_empty() { obj } else { deref };
            Some(RefInfo {
                name: name.to_string(),
                kind,
                sha: sha.to_string(),
                is_head: head.trim() == "*",
            })
        })
        .collect()
}

pub fn list_refs(repo: &Path) -> Result<Vec<RefInfo>, AppError> {
    let out = run_git(
        repo,
        &[
            "for-each-ref",
            "--format=%(refname)%1f%(objectname)%1f%(*objectname)%1f%(HEAD)",
            "refs/heads",
            "refs/remotes",
            "refs/tags",
        ],
    )?;
    Ok(parse_refs(&out))
}

/// Read-only; an empty repo (unborn HEAD) yields `sha: None`, detached yields `branch: None`.
pub fn head_state(repo: &Path) -> Result<HeadState, AppError> {
    let optional = |args: &[&str]| -> Result<Option<String>, AppError> {
        match run_git(repo, args) {
            Ok(s) => {
                let s = s.trim();
                Ok(if s.is_empty() { None } else { Some(s.to_string()) })
            }
            // With `-q`, detached/unborn HEAD exit 1 with empty stderr; real failures print `fatal: ...`.
            Err(AppError::GitFailed { stderr }) if stderr.trim().is_empty() => Ok(None),
            Err(e) => Err(e),
        }
    };
    Ok(HeadState {
        branch: optional(&["symbolic-ref", "-q", "--short", "HEAD"])?,
        sha: optional(&["rev-parse", "--verify", "-q", "HEAD"])?,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    const S: &str = "\u{1f}";

    fn line(refname: &str, obj: &str, deref: &str, head: &str) -> String {
        format!("{refname}{S}{obj}{S}{deref}{S}{head}\n")
    }

    #[test]
    fn one_line_per_kind() {
        let out = [
            line("refs/heads/main", "aaa", "", "*"),
            line("refs/remotes/origin/main", "bbb", "", " "),
            line("refs/tags/v1.0", "ccc", "", " "),
        ]
        .concat();
        let refs = parse_refs(&out);
        assert_eq!(
            refs,
            vec![
                RefInfo { name: "main".into(), kind: RefKind::Local, sha: "aaa".into(), is_head: true },
                RefInfo { name: "origin/main".into(), kind: RefKind::Remote, sha: "bbb".into(), is_head: false },
                RefInfo { name: "v1.0".into(), kind: RefKind::Tag, sha: "ccc".into(), is_head: false },
            ]
        );
    }

    #[test]
    fn annotated_tag_uses_dereferenced_sha() {
        let refs = parse_refs(&line("refs/tags/v2", "tagobj", "commitsha", " "));
        assert_eq!(refs.len(), 1);
        assert_eq!(refs[0].sha, "commitsha");
    }

    #[test]
    fn remote_head_is_omitted() {
        let out = [
            line("refs/remotes/origin/HEAD", "bbb", "", " "),
            line("refs/remotes/origin/main", "bbb", "", " "),
        ]
        .concat();
        let refs = parse_refs(&out);
        assert_eq!(refs.len(), 1);
        assert_eq!(refs[0].name, "origin/main");
    }

    #[test]
    fn remote_head_only_two_segments_skipped() {
        let out = [
            line("refs/remotes/origin/HEAD", "bbb", "", " "),
            line("refs/remotes/origin/foo/HEAD", "ccc", "", " "),
        ]
        .concat();
        let refs = parse_refs(&out);
        assert_eq!(refs.len(), 1);
        assert_eq!(refs[0].name, "origin/foo/HEAD");
    }

    #[test]
    fn remote_with_folders() {
        let refs = parse_refs(&line("refs/remotes/origin/alw/x", "bbb", "", " "));
        assert_eq!(refs[0].name, "origin/alw/x");
        assert_eq!(refs[0].kind, RefKind::Remote);
    }

    #[test]
    fn branch_with_slashes_keeps_folders() {
        let refs = parse_refs(&line("refs/heads/pack/RB2-1", "aaa", "", " "));
        assert_eq!(refs[0].name, "pack/RB2-1");
        assert_eq!(refs[0].kind, RefKind::Local);
    }
}
