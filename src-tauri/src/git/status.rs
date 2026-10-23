use std::path::Path;

use serde::Serialize;

use crate::error::AppError;
use crate::git::runner::run_git;

#[derive(Serialize, Clone, Debug, Default, PartialEq)]
pub struct WorkingStatus {
    pub modified: usize,
    pub added: usize,
    pub deleted: usize,
}

/// Parses `git status --porcelain=v1 -z` output.
pub fn parse_status(output: &str) -> WorkingStatus {
    let mut s = WorkingStatus::default();
    let mut entries = output.split('\0').filter(|e| !e.is_empty());
    while let Some(entry) = entries.next() {
        let mut chars = entry.chars();
        let (Some(x), Some(y)) = (chars.next(), chars.next()) else { continue };
        let renamed = matches!(x, 'R' | 'C') || matches!(y, 'R' | 'C');
        if renamed {
            entries.next(); // the old path comes as its own NUL-separated field
        }
        if x == '?' || (x == 'A' && y != 'D') {
            s.added += 1;
        } else if x == '!' {
            continue;
        } else if renamed {
            s.modified += 1;
        } else if x == 'D' || y == 'D' {
            s.deleted += 1;
        } else {
            s.modified += 1;
        }
    }
    s
}

/// Read-only: counts changed files in the working tree and index.
pub fn working_tree_status(repo: &Path) -> Result<WorkingStatus, AppError> {
    let out = run_git(repo, &["status", "--porcelain=v1", "-z"])?;
    Ok(parse_status(&out))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rename_entry_counts_once() {
        // "R  new\0old\0": the old path is a separate NUL field.
        let s = parse_status("R  new.txt\0old.txt\0?? u.txt\0 M m.txt\0 D d.txt\0A  a.txt\0");
        assert_eq!(s, WorkingStatus { modified: 2, added: 2, deleted: 1 });
    }
}
