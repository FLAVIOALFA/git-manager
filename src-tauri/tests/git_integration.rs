mod common;

use common::TempRepo;
use kraken_lib::error::AppError;
use kraken_lib::git::log::{LOG_ARGS, LogReader};
use kraken_lib::git::refs::{head_state, list_refs, RefKind};
use kraken_lib::git::{ensure_repo, run_git, spawn_git};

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

#[test]
fn log_parses_unicode_and_quotes_subject_intact() {
    let mut repo = TempRepo::new();
    let subject = "línea\"con comillas 🚀";
    let sha = repo.commit(subject);
    let mut child = spawn_git(repo.path(), LOG_ARGS).unwrap();
    let mut reader = LogReader::new(std::io::BufReader::new(child.stdout.take().unwrap()));
    let c = reader.next_commit().expect("one commit");
    assert!(reader.next_commit().is_none());
    child.wait().unwrap();
    assert_eq!(c.sha, sha);
    assert_eq!(c.subject, subject);
    assert!(c.parents.is_empty());
    assert_eq!(c.author_name, "Test User");
    assert_eq!(c.author_email, "test@example.com");
    assert_eq!(c.date, "2020-01-01T00:00:00+00:00");
}

#[test]
fn list_refs_branch_lightweight_and_annotated_tag() {
    let mut repo = TempRepo::new();
    let sha = repo.commit("first");
    repo.git(&["branch", "-M", "main"]);
    repo.git(&["tag", "light"]);
    repo.git(&["tag", "-a", "annot", "-m", "annotated"]);
    let mut refs = list_refs(repo.path()).unwrap();
    refs.sort_by(|a, b| a.name.cmp(&b.name));
    assert_eq!(refs.len(), 3, "{refs:?}");
    assert!(refs.iter().all(|r| r.sha == sha), "{refs:?}");
    let main = refs.iter().find(|r| r.name == "main").unwrap();
    assert_eq!(main.kind, RefKind::Local);
    assert!(main.is_head);
    assert_eq!(refs.iter().find(|r| r.name == "light").unwrap().kind, RefKind::Tag);
    assert_eq!(refs.iter().find(|r| r.name == "annot").unwrap().kind, RefKind::Tag);
}

#[test]
fn empty_repo_has_no_refs_and_no_head_sha() {
    let repo = TempRepo::new();
    assert_eq!(list_refs(repo.path()).unwrap(), vec![]);
    let h = head_state(repo.path()).unwrap();
    assert_eq!(h.sha, None);
}

#[test]
fn head_state_on_branch() {
    let mut repo = TempRepo::new();
    let sha = repo.commit("first");
    repo.git(&["branch", "-M", "main"]);
    let h = head_state(repo.path()).unwrap();
    assert_eq!(h.branch.as_deref(), Some("main"));
    assert_eq!(h.sha.as_deref(), Some(sha.as_str()));
}

#[test]
fn detached_head_has_no_branch() {
    let mut repo = TempRepo::new();
    let sha = repo.commit("first");
    repo.git(&["checkout", "-q", "--detach"]);
    let h = head_state(repo.path()).unwrap();
    assert_eq!(h.branch, None);
    assert_eq!(h.sha.as_deref(), Some(sha.as_str()));
}

#[test]
fn head_state_propagates_real_failure() {
    let dir = tempfile::tempdir().unwrap();
    assert!(head_state(dir.path()).is_err());
}
