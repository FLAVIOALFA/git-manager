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
