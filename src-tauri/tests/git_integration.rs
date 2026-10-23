mod common;

use common::TempRepo;
use kraken_lib::error::AppError;
use kraken_lib::git::{ensure_repo, run_git};

#[test]
fn ensure_repo_ok_on_temp_repo() {
    let repo = TempRepo::new();
    assert!(ensure_repo(repo.path()).is_ok());
}

#[test]
fn ensure_repo_not_a_repo_on_plain_folder() {
    let dir = tempfile::tempdir().unwrap();
    // Guard against the temp dir living inside some repo.
    let err = ensure_repo(dir.path()).unwrap_err();
    assert!(matches!(err, AppError::NotARepo), "got: {err:?}");
}

#[test]
fn run_git_unknown_command_is_git_failed_with_stderr() {
    let repo = TempRepo::new();
    match run_git(repo.path(), &["no-such-cmd"]) {
        Err(AppError::GitFailed { stderr }) => assert!(!stderr.trim().is_empty()),
        other => panic!("expected GitFailed, got {other:?}"),
    }
}

#[test]
fn works_with_spaces_and_non_ascii_in_path() {
    let mut repo = TempRepo::new_in(&["mis repos", "ñandú"]);
    let sha = repo.commit("first");
    ensure_repo(repo.path()).unwrap();
    let head = run_git(repo.path(), &["rev-parse", "HEAD"]).unwrap();
    assert_eq!(head.trim(), sha);
}

#[test]
fn app_error_serializes_with_code_and_detail() {
    let v = serde_json::to_value(AppError::GitFailed { stderr: "boom".into() }).unwrap();
    assert_eq!(v["code"], "GitFailed");
    assert_eq!(v["detail"]["stderr"], "boom");
    let v = serde_json::to_value(AppError::NotARepo).unwrap();
    assert_eq!(v["code"], "NotARepo");
}
