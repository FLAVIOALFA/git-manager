mod common;

use common::TempRepo;
use kraken_lib::error::AppError;
use kraken_lib::git::show::{commit_detail, file_diff, FileChange};

fn find<'a>(files: &'a [FileChange], path: &str) -> &'a FileChange {
    files.iter().find(|f| f.path == path).unwrap_or_else(|| panic!("no {path} in {files:?}"))
}

fn write(repo: &TempRepo, name: &str, bytes: &[u8]) {
    std::fs::write(repo.path().join(name), bytes).unwrap();
}

fn commit_all(repo: &TempRepo, msg: &str) -> String {
    repo.git(&["add", "-A"]);
    repo.git(&["-c", "commit.gpgsign=false", "commit", "-q", "-m", msg]);
    repo.git(&["rev-parse", "HEAD"])
}

#[test]
fn added_modified_renamed_with_counts() {
    let mut repo = TempRepo::new();
    write(&repo, "mod.txt", b"a\nb\nc\n");
    write(&repo, "old.txt", b"one\ntwo\nthree\nfour\nfive\nsix\n");
    commit_all(&repo, "base");
    write(&repo, "mod.txt", b"a\nB\nc\nd\n");
    repo.git(&["mv", "old.txt", "new name.txt"]);
    write(&repo, "added.txt", b"x\ny\n");
    let sha = commit_all(&repo, "change");
    let _ = &mut repo;

    let d = commit_detail(repo.path(), &sha).unwrap();
    assert_eq!(d.commit.sha, sha);
    assert_eq!(d.commit.subject, "change");
    assert_eq!(d.files.len(), 3, "{:?}", d.files);
    let a = find(&d.files, "added.txt");
    assert_eq!((a.status, a.additions, a.deletions, a.old_path.clone()), ('A', Some(2), Some(0), None));
    let m = find(&d.files, "mod.txt");
    assert_eq!((m.status, m.additions, m.deletions), ('M', Some(2), Some(1)));
    let r = find(&d.files, "new name.txt");
    assert_eq!(r.status, 'R');
    assert_eq!(r.old_path.as_deref(), Some("old.txt"));
    assert_eq!((r.additions, r.deletions), (Some(0), Some(0)));
}

#[test]
fn root_commit_files_are_added() {
    let mut repo = TempRepo::new();
    let sha = repo.commit("root");
    let d = commit_detail(repo.path(), &sha).unwrap();
    assert_eq!(d.files.len(), 1);
    assert_eq!(d.files[0].status, 'A');
    assert_eq!(d.files[0].path, "file1.txt");
    assert_eq!(d.files[0].additions, Some(1));
    assert!(d.commit.parents.is_empty());
}

#[test]
fn merge_commit_diffs_against_first_parent() {
    let mut repo = TempRepo::new();
    repo.commit("base");
    let main = repo.git(&["rev-parse", "--abbrev-ref", "HEAD"]);
    repo.git(&["checkout", "-q", "-b", "feature"]);
    write(&repo, "feat.txt", b"f\n");
    commit_all(&repo, "feat");
    repo.git(&["checkout", "-q", &main]);
    write(&repo, "main.txt", b"m\n");
    commit_all(&repo, "main work");
    repo.git(&["-c", "commit.gpgsign=false", "merge", "-q", "--no-ff", "-m", "merge feature", "feature"]);
    let sha = repo.git(&["rev-parse", "HEAD"]);
    let _ = &mut repo;

    let d = commit_detail(repo.path(), &sha).unwrap();
    assert_eq!(d.commit.parents.len(), 2);
    // Against parent 1 (main), only feat.txt is new.
    assert_eq!(d.files.len(), 1, "{:?}", d.files);
    assert_eq!(d.files[0].path, "feat.txt");
    assert_eq!(d.files[0].status, 'A');
    let diff = file_diff(repo.path(), &sha, "feat.txt").unwrap();
    assert!(diff.text.contains("+f"), "{}", diff.text);
}

#[test]
fn binary_file_is_flagged_without_text() {
    let repo = TempRepo::new();
    write(&repo, "bin.dat", &[0u8, 1, 2, 0, 255, 0, 7]);
    let sha = commit_all(&repo, "bin");
    let d = commit_detail(repo.path(), &sha).unwrap();
    assert_eq!(d.files[0].additions, None);
    assert_eq!(d.files[0].deletions, None);
    let diff = file_diff(repo.path(), &sha, "bin.dat").unwrap();
    assert!(diff.binary);
    assert_eq!(diff.text, "");
}

#[test]
fn invalid_sha_errors_without_git() {
    // A path that is not a repo: if git ran we would get NotARepo-ish stderr instead.
    let dir = tempfile::tempdir().unwrap();
    for bad in ["; rm -rf", "--help", "abc12", "ABCDEF1234", ""] {
        let e = commit_detail(dir.path(), bad).unwrap_err();
        assert!(matches!(&e, AppError::GitFailed { stderr } if stderr == "sha inválido"), "{bad}: {e:?}");
        let e = file_diff(dir.path(), bad, "x").unwrap_err();
        assert!(matches!(&e, AppError::GitFailed { stderr } if stderr == "sha inválido"), "{bad}: {e:?}");
    }
}

#[test]
fn crlf_diff_keeps_carriage_returns() {
    let repo = TempRepo::new();
    repo.git(&["config", "core.autocrlf", "false"]);
    write(&repo, "crlf.txt", b"one\r\ntwo\r\n");
    let sha = commit_all(&repo, "crlf");
    let diff = file_diff(repo.path(), &sha, "crlf.txt").unwrap();
    assert!(!diff.binary);
    assert!(diff.text.contains("+one\r\n"), "{:?}", diff.text);
    assert!(diff.text.contains("+two\r\n"), "{:?}", diff.text);
}

#[test]
fn body_multiline_and_empty() {
    let repo = TempRepo::new();
    write(&repo, "a.txt", b"a\n");
    repo.git(&["add", "-A"]);
    repo.git(&["-c", "commit.gpgsign=false", "commit", "-q", "-m", "subj", "-m", "line one\nline two", "-m", "para two"]);
    let sha = repo.git(&["rev-parse", "HEAD"]);
    let d = commit_detail(repo.path(), &sha).unwrap();
    assert_eq!(d.body, "line one\nline two\n\npara two");

    write(&repo, "b.txt", b"b\n");
    let sha2 = commit_all(&repo, "only subject");
    assert_eq!(commit_detail(repo.path(), &sha2).unwrap().body, "");
}
