use std::io;
use std::path::{Path, PathBuf};

const MAX_RECENT: usize = 10;
const FILE_NAME: &str = "recent_repos.json";

/// Most-recently-opened repositories, persisted as JSON. Free of Tauri types.
#[derive(Debug, Clone)]
pub struct RecentRepos {
    file: PathBuf,
    paths: Vec<String>,
}

impl RecentRepos {
    /// Loads `recent_repos.json` from `dir`; a missing or corrupt file yields an empty list.
    pub fn load(dir: &Path) -> Self {
        let file = dir.join(FILE_NAME);
        let paths = std::fs::read_to_string(&file)
            .ok()
            .and_then(|s| serde_json::from_str::<Vec<String>>(&s).ok())
            .unwrap_or_default();
        let mut r = RecentRepos { file, paths };
        r.paths.truncate(MAX_RECENT);
        r
    }

    /// Puts `path` first, removing any previous occurrence; keeps at most 10.
    pub fn add(&mut self, path: &str) {
        self.paths.retain(|p| p != path);
        self.paths.insert(0, path.to_string());
        self.paths.truncate(MAX_RECENT);
    }

    pub fn save(&self) -> io::Result<()> {
        if let Some(parent) = self.file.parent() {
            std::fs::create_dir_all(parent)?;
        }
        let json = serde_json::to_string_pretty(&self.paths).map_err(io::Error::other)?;
        // Atomic: write a sibling temp file, then rename over the target.
        let tmp = self.file.with_extension("json.tmp");
        std::fs::write(&tmp, json)?;
        std::fs::rename(&tmp, &self.file)
    }

    pub fn list(&self) -> &[String] {
        &self.paths
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn twelve_adds_keep_ten_newest_first() {
        let dir = tempfile::tempdir().unwrap();
        let mut r = RecentRepos::load(dir.path());
        for i in 0..12 {
            r.add(&format!("/repo/{i}"));
        }
        assert_eq!(r.list().len(), 10);
        assert_eq!(r.list()[0], "/repo/11");
        assert_eq!(r.list()[9], "/repo/2");
    }

    #[test]
    fn readd_moves_to_front_without_duplicates() {
        let dir = tempfile::tempdir().unwrap();
        let mut r = RecentRepos::load(dir.path());
        r.add("a");
        r.add("b");
        r.add("c");
        r.add("a");
        assert_eq!(r.list(), ["a", "c", "b"]);
    }

    #[test]
    fn save_and_reload_keeps_order() {
        let dir = tempfile::tempdir().unwrap();
        let nested = dir.path().join("not").join("yet");
        let mut r = RecentRepos::load(&nested);
        r.add("a");
        r.add("b");
        r.save().unwrap();
        let again = RecentRepos::load(&nested);
        assert_eq!(again.list(), ["b", "a"]);
    }

    #[test]
    fn corrupt_file_yields_empty_list() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(dir.path().join("recent_repos.json"), "{ not json").unwrap();
        assert!(RecentRepos::load(dir.path()).list().is_empty());
    }
}
