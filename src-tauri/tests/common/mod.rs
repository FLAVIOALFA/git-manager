#![allow(dead_code)]
use std::path::{Path, PathBuf};
use std::process::Command;

use tempfile::TempDir;

#[cfg(windows)]
const NULL_DEVICE: &str = "NUL";
#[cfg(not(windows))]
const NULL_DEVICE: &str = "/dev/null";

const AUTHOR_DATE: &str = "2020-01-01T00:00:00+0000";

/// Throwaway git repository for integration tests.
pub struct TempRepo {
    _dir: TempDir,
    path: PathBuf,
    counter: u32,
}

impl TempRepo {
    pub fn new() -> Self {
        Self::new_in(&[])
    }

    /// Creates the repo inside nested subfolders of a temp dir (e.g. names with spaces/non-ASCII).
    pub fn new_in(subdirs: &[&str]) -> Self {
        let dir = TempDir::new().expect("tempdir");
        let mut path = dir.path().to_path_buf();
        for s in subdirs {
            path.push(s);
        }
        std::fs::create_dir_all(&path).expect("create repo dir");
        let repo = TempRepo { _dir: dir, path, counter: 0 };
        repo.git(&["init", "-q"]);
        repo.git(&["config", "user.name", "Test User"]);
        repo.git(&["config", "user.email", "test@example.com"]);
        repo
    }

    pub fn path(&self) -> &Path {
        &self.path
    }

    pub fn git(&self, args: &[&str]) -> String {
        let out = Command::new("git")
            .args(args)
            .current_dir(&self.path)
            .env("GIT_CONFIG_NOSYSTEM", "1")
            .env("GIT_CONFIG_GLOBAL", NULL_DEVICE)
            .env("GIT_AUTHOR_NAME", "Test User")
            .env("GIT_AUTHOR_EMAIL", "test@example.com")
            .env("GIT_AUTHOR_DATE", AUTHOR_DATE)
            .env("GIT_COMMITTER_NAME", "Test User")
            .env("GIT_COMMITTER_EMAIL", "test@example.com")
            .env("GIT_COMMITTER_DATE", AUTHOR_DATE)
            .output()
            .expect("run git");
        assert!(
            out.status.success(),
            "git {:?} failed: {}",
            args,
            String::from_utf8_lossy(&out.stderr)
        );
        String::from_utf8_lossy(&out.stdout).trim().to_string()
    }

    /// Creates a new file and commits it; returns the commit sha.
    pub fn commit(&mut self, msg: &str) -> String {
        self.counter += 1;
        let name = format!("file{}.txt", self.counter);
        std::fs::write(self.path.join(&name), format!("{msg}\n")).expect("write file");
        self.git(&["add", &name]);
        self.git(&["-c", "commit.gpgsign=false", "commit", "-q", "-m", msg]);
        self.git(&["rev-parse", "HEAD"])
    }
}
