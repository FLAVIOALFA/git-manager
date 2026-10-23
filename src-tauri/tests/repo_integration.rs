mod common;

use common::TempRepo;
use kraken_lib::commands::{ActiveRepo, open_repo_impl};
use kraken_lib::error::AppError;
use kraken_lib::git::status::{WorkingStatus, working_tree_status};
use kraken_lib::repo_store::RecentRepos;

#[test]
fn status_counts_new_modified_deleted_and_rename() {
    let mut repo = TempRepo::new();
    repo.commit("one"); // file1.txt
    repo.commit("two"); // file2.txt
    repo.commit("three"); // file3.txt
    std::fs::write(repo.path().join("untracked.txt"), "x").unwrap();
    std::fs::write(repo.path().join("file1.txt"), "changed\n").unwrap();
    std::fs::remove_file(repo.path().join("file2.txt")).unwrap();
    repo.git(&["mv", "file3.txt", "renamed.txt"]);
    let s = working_tree_status(repo.path()).unwrap();
    assert_eq!(s, WorkingStatus { modified: 2, added: 1, deleted: 1 });
}

#[test]
fn status_clean_repo_is_zero() {
    let mut repo = TempRepo::new();
    repo.commit("one");
    assert_eq!(working_tree_status(repo.path()).unwrap(), WorkingStatus::default());
}

#[test]
fn open_repo_on_plain_folder_is_not_a_repo_and_keeps_active() {
    let good = TempRepo::new();
    let data = tempfile::tempdir().unwrap();
    let mut recent = RecentRepos::load(data.path());
    let mut active = None;
    open_repo_impl(&mut active, &mut recent, good.path().to_str().unwrap()).unwrap();

    let plain = tempfile::tempdir().unwrap();
    let err = open_repo_impl(&mut active, &mut recent, plain.path().to_str().unwrap()).unwrap_err();
    assert!(matches!(err, AppError::NotARepo), "got: {err:?}");
    assert_eq!(active.as_ref().unwrap().path, good.path());
    assert_eq!(recent.list().len(), 1);
}

#[test]
fn open_repo_returns_name_and_head() {
    let mut repo = TempRepo::new_in(&["my project"]);
    let sha = repo.commit("first");
    let data = tempfile::tempdir().unwrap();
    let mut recent = RecentRepos::load(data.path());
    let mut active: Option<ActiveRepo> = None;
    let info = open_repo_impl(&mut active, &mut recent, repo.path().to_str().unwrap()).unwrap();
    assert_eq!(info.name, "my project");
    assert_eq!(info.head.sha.as_deref(), Some(sha.as_str()));
    assert!(info.head.branch.is_some());
    assert_eq!(active.unwrap().path, repo.path());
    assert_eq!(recent.list()[0], repo.path().to_str().unwrap());
    assert_eq!(RecentRepos::load(data.path()).list().len(), 1);
}

#[test]
fn status_does_not_refresh_the_index() {
    let mut repo = TempRepo::new();
    repo.commit("one"); // file1.txt
    let index = repo.path().join(".git").join("index");
    // Make the stat cache stale: same content, newer mtime. A plain `git status`
    // would rewrite the index to refresh it (taking index.lock).
    let f = std::fs::OpenOptions::new().write(true).open(repo.path().join("file1.txt")).unwrap();
    f.set_modified(std::time::SystemTime::now() + std::time::Duration::from_secs(5)).unwrap();
    drop(f);
    let before = std::fs::read(&index).unwrap();
    assert_eq!(working_tree_status(repo.path()).unwrap(), WorkingStatus::default());
    assert_eq!(std::fs::read(&index).unwrap(), before, "index must be untouched");
}

#[test]
fn log_show_signature_in_config_does_not_pollute_records() {
    use kraken_lib::git::show::commit_detail;
    let mut repo = TempRepo::new();
    let sha = repo.commit("signed? no");
    repo.git(&["config", "log.showSignature", "true"]);
    let d = commit_detail(repo.path(), &sha).unwrap();
    assert_eq!(d.commit.subject, "signed? no");
    assert_eq!(d.commit.sha, sha);
    let out = kraken_lib::git::run_git(repo.path(), &["log", "--format=%H"]).unwrap();
    assert_eq!(out.trim(), sha);
}

fn canon(p: &std::path::Path) -> std::path::PathBuf {
    std::fs::canonicalize(p).unwrap()
}

#[test]
fn opening_a_subfolder_resolves_the_repo_root_and_diffs_work() {
    use kraken_lib::git::show::{commit_detail, file_diff};
    let mut repo = TempRepo::new_in(&["proj"]);
    std::fs::create_dir(repo.path().join("src")).unwrap();
    std::fs::write(repo.path().join("src").join("a.txt"), "hello\n").unwrap();
    repo.git(&["add", "."]);
    repo.git(&["-c", "commit.gpgsign=false", "commit", "-q", "-m", "sub"]);
    let sha = repo.git(&["rev-parse", "HEAD"]);
    let _ = &mut repo;

    let data = tempfile::tempdir().unwrap();
    let mut recent = RecentRepos::load(data.path());
    let mut active: Option<ActiveRepo> = None;
    let sub = repo.path().join("src");
    let info = open_repo_impl(&mut active, &mut recent, sub.to_str().unwrap()).unwrap();
    assert_eq!(canon(std::path::Path::new(&info.path)), canon(repo.path()));
    assert_eq!(info.name, "proj");
    let root = active.as_ref().unwrap().path.clone();
    assert_eq!(canon(&root), canon(repo.path()));

    let detail = commit_detail(&root, &sha).unwrap();
    assert_eq!(detail.files[0].path, "src/a.txt");
    let d = file_diff(&root, &sha, "src/a.txt").unwrap();
    assert!(d.text.contains("+hello"), "{}", d.text);

    // opening via the root afterwards yields ONE recents entry
    open_repo_impl(&mut active, &mut recent, repo.path().to_str().unwrap()).unwrap();
    assert_eq!(recent.list().len(), 1, "{:?}", recent.list());
}

#[test]
fn opening_a_bare_repo_falls_back_to_the_given_path() {
    let dir = tempfile::tempdir().unwrap();
    let st = std::process::Command::new("git")
        .args(["init", "-q", "--bare"])
        .arg(dir.path())
        .status()
        .unwrap();
    assert!(st.success());
    let data = tempfile::tempdir().unwrap();
    let mut recent = RecentRepos::load(data.path());
    let mut active: Option<ActiveRepo> = None;
    let info = open_repo_impl(&mut active, &mut recent, dir.path().to_str().unwrap()).unwrap();
    assert_eq!(info.path, dir.path().to_str().unwrap());
}

#[test]
fn older_open_finishing_after_a_newer_one_does_not_overwrite_active() {
    use kraken_lib::commands::{validate_repo, commit_open_if_latest};
    use std::sync::atomic::{AtomicU64, Ordering};
    let a = TempRepo::new();
    let b = TempRepo::new();
    let data = tempfile::tempdir().unwrap();
    let mut recent = RecentRepos::load(data.path());
    let mut active: Option<ActiveRepo> = None;
    let counter = AtomicU64::new(0);
    let t_a = counter.fetch_add(1, Ordering::SeqCst) + 1; // open A starts first
    let t_b = counter.fetch_add(1, Ordering::SeqCst) + 1; // open B starts second
    let info_a = validate_repo(a.path().to_str().unwrap()).unwrap();
    let info_b = validate_repo(b.path().to_str().unwrap()).unwrap();
    // B finishes first, then A finishes late
    let (committed_b, _old) = commit_open_if_latest(&counter, t_b, &mut active, &mut recent, &info_b);
    assert!(committed_b);
    let (committed_a, old) = commit_open_if_latest(&counter, t_a, &mut active, &mut recent, &info_a);
    assert!(!committed_a);
    assert!(old.is_none());
    assert_eq!(active.as_ref().unwrap().path, std::path::PathBuf::from(&info_b.path));
    assert_eq!(recent.list().len(), 1);
}
