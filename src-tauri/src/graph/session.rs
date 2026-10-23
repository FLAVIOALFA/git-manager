use std::collections::HashMap;
use std::io::BufReader;
use std::path::Path;
use std::process::{Child, ChildStdout};

use serde::Serialize;

use crate::error::AppError;
use crate::git::log::{Commit, LOG_ARGS, LogReader};
use crate::git::refs::RefInfo;
use crate::git::spawn_git;
use crate::graph::{GraphRow, LaneLayout};

#[derive(Serialize, Clone, Debug)]
pub struct GraphRowDto {
    pub commit: Commit,
    pub row: GraphRow,
    pub refs: Vec<RefInfo>,
}

#[derive(Serialize, Clone, Debug)]
pub struct GraphPage {
    pub rows: Vec<GraphRowDto>,
    pub next_offset: usize,
    pub done: bool,
}

/// Keeps `git log` open and the lane state, so pages are produced incrementally.
pub struct GraphSession {
    child: Child,
    reader: LogReader<BufReader<ChildStdout>>,
    layout: LaneLayout,
    refs_by_sha: HashMap<String, Vec<RefInfo>>,
    emitted: usize,
    done: bool,
    /// git exited non-zero after rows were already delivered: report on the next call.
    failed: bool,
}

impl std::fmt::Debug for GraphSession {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("GraphSession")
            .field("emitted", &self.emitted)
            .field("done", &self.done)
            .finish()
    }
}

fn git_failed() -> AppError {
    AppError::GitFailed { stderr: "git log failed".to_string() }
}

impl GraphSession {
    pub fn start(repo: &Path, refs: Vec<RefInfo>) -> Result<Self, AppError> {
        let mut refs_by_sha: HashMap<String, Vec<RefInfo>> = HashMap::new();
        for r in refs {
            refs_by_sha.entry(r.sha.clone()).or_default().push(r);
        }
        let mut child = spawn_git(repo, LOG_ARGS)?;
        let stdout = match child.stdout.take() {
            Some(s) => s,
            None => {
                let _ = child.kill();
                let _ = child.wait();
                return Err(git_failed());
            }
        };
        Ok(Self {
            child,
            reader: LogReader::new(BufReader::new(stdout)),
            layout: LaneLayout::new(),
            refs_by_sha,
            emitted: 0,
            done: false,
            failed: false,
        })
    }

    /// Number of rows already emitted (the offset a continuing request must use).
    pub fn emitted(&self) -> usize {
        self.emitted
    }

    pub fn child_id(&self) -> u32 {
        self.child.id()
    }

    pub fn next_page(&mut self, limit: usize) -> Result<GraphPage, AppError> {
        if self.failed {
            self.failed = false;
            self.done = true;
            return Err(git_failed());
        }
        let limit = limit.max(1); // a 0 limit would make a loop-until-done caller spin forever
        let mut rows = Vec::new();
        while !self.done && rows.len() < limit {
            match self.reader.next_commit() {
                Some(commit) => {
                    let row = self.layout.push(&commit.sha, &commit.parents);
                    let refs = self.refs_by_sha.get(&commit.sha).cloned().unwrap_or_default();
                    rows.push(GraphRowDto { commit, row, refs });
                }
                None => {
                    self.done = true;
                    let ok = self.child.wait().map(|s| s.success()).unwrap_or(false);
                    if !ok {
                        if rows.is_empty() {
                            return Err(git_failed());
                        }
                        // Deliver what we have; surface the failure on the next call.
                        self.done = false;
                        self.failed = true;
                    }
                }
            }
        }
        self.emitted += rows.len();
        Ok(GraphPage { rows, next_offset: self.emitted, done: self.done })
    }
}

impl Drop for GraphSession {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}
