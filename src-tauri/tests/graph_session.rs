mod common;

use std::io::Write;
use std::process::{Command, Stdio};
use std::sync::Mutex;

use common::TempRepo;
use kraken_lib::commands::{ActiveRepo, graph_page_impl};
use kraken_lib::error::AppError;
use kraken_lib::git::refs::list_refs;
use kraken_lib::graph::session::GraphSession;

fn start(repo: &TempRepo) -> GraphSession {
    GraphSession::start(repo.path(), list_refs(repo.path()).unwrap()).unwrap()
}

/// main: a - b - d(merge) ; feature: a - b - c
fn five_commit_repo() -> (TempRepo, Vec<String>) {
    let mut r = TempRepo::new();
    r.git(&["checkout", "-q", "-b", "main"]);
    let a = r.commit("a");
    let b = r.commit("b");
    r.git(&["checkout", "-q", "-b", "feature"]);
    let c = r.commit("c");
    r.git(&["checkout", "-q", "main"]);
    let d = r.commit("d");
    r.git(&["-c", "commit.gpgsign=false", "merge", "-q", "--no-ff", "-m", "merge", "feature"]);
    let m = r.git(&["rev-parse", "HEAD"]);
    (r, vec![a, b, c, d, m])
}

#[test]
fn pages_cover_all_commits_and_last_is_done() {
    let (repo, shas) = five_commit_repo();
    let mut s = start(&repo);
    let p1 = s.next_page(2).unwrap();
    assert_eq!(p1.rows.len(), 2);
    assert!(!p1.done);
    assert_eq!(p1.next_offset, 2);
    let p2 = s.next_page(2).unwrap();
    assert_eq!(p2.rows.len(), 2);
    assert!(!p2.done);
    let p3 = s.next_page(2).unwrap();
    assert_eq!(p3.rows.len(), 1);
    assert!(p3.done);
    assert_eq!(p3.next_offset, 5);
    let mut got: Vec<String> =
        [p1, p2, p3].iter().flat_map(|p| p.rows.iter().map(|r| r.commit.sha.clone())).collect();
    got.sort();
    let mut want = shas;
    want.sort();
    assert_eq!(got, want);
    // after done, stays done and empty
    let p4 = s.next_page(2).unwrap();
    assert!(p4.rows.is_empty() && p4.done);
}

#[test]
fn row_carries_refs_pointing_at_its_sha() {
    let (repo, shas) = five_commit_repo();
    let merge = &shas[4];
    let mut s = start(&repo);
    let page = s.next_page(10).unwrap();
    let row = page.rows.iter().find(|r| &r.commit.sha == merge).unwrap();
    let main = row.refs.iter().find(|r| r.name == "main").expect("main ref");
    assert!(main.is_head);
    assert_eq!(row.row.sha, *merge);
    let c_row = page.rows.iter().find(|r| r.commit.sha == shas[2]).unwrap();
    assert!(c_row.refs.iter().any(|r| r.name == "feature" && !r.is_head));
    let a_row = page.rows.iter().find(|r| r.commit.sha == shas[0]).unwrap();
    assert!(a_row.refs.is_empty());
}

#[test]
fn empty_repo_is_done_with_no_rows() {
    let repo = TempRepo::new();
    let mut s = start(&repo);
    let p = s.next_page(500).unwrap();
    assert!(p.rows.is_empty());
    assert!(p.done);
    assert_eq!(p.next_offset, 0);
}

#[test]
fn restarting_returns_rows_from_the_beginning() {
    let (repo, _) = five_commit_repo();
    let mut s = start(&repo);
    let first = s.next_page(3).unwrap();
    s.next_page(3).unwrap();
    drop(s);
    let mut s2 = start(&repo);
    let again = s2.next_page(3).unwrap();
    assert_eq!(first.rows[0].commit.sha, again.rows[0].commit.sha);
    assert_eq!(first.rows.len(), again.rows.len());
}

fn process_alive(pid: u32) -> bool {
    #[cfg(windows)]
    {
        let out = Command::new("tasklist")
            .args(["/FI", &format!("PID eq {pid}"), "/NH", "/FO", "CSV"])
            .output()
            .unwrap();
        String::from_utf8_lossy(&out.stdout).contains(&format!("\"{pid}\""))
    }
    #[cfg(not(windows))]
    {
        Command::new("kill").args(["-0", &pid.to_string()]).status().unwrap().success()
    }
}

#[test]
fn dropping_session_mid_stream_kills_git() {
    // Many commits via fast-import so git log has far more output than the pipe buffer holds.
    let repo = TempRepo::new();
    let mut stream = String::new();
    for i in 0..4000 {
        stream.push_str(&format!(
            "commit refs/heads/main\ncommitter T <t@x.com> {} +0000\ndata 12\ncommit-{:05}\n",
            1_600_000_000 + i,
            i
        ));
        stream.push('\n');
    }
    let mut child = Command::new("git")
        .arg("-C")
        .arg(repo.path())
        .args(["fast-import", "--quiet"])
        .stdin(Stdio::piped())
        .spawn()
        .unwrap();
    child.stdin.take().unwrap().write_all(stream.as_bytes()).unwrap();
    assert!(child.wait().unwrap().success());

    let mut s = start(&repo);
    let pid = s.child_id();
    let page = s.next_page(10).unwrap();
    assert_eq!(page.rows.len(), 10);
    assert!(!page.done);
    assert!(process_alive(pid), "git should still be streaming");
    drop(s);
    assert!(!process_alive(pid), "git child must be gone after drop");
}

fn active_for(repo: &TempRepo) -> Mutex<Option<ActiveRepo>> {
    Mutex::new(Some(ActiveRepo { path: repo.path().to_path_buf(), graph: None, graph_gen: 0 }))
}

#[test]
fn offset_rules() {
    let (repo, _) = five_commit_repo();
    let active = active_for(&repo);

    // continuing without a session is invalid
    let e = graph_page_impl(&active, 2, 2).unwrap_err();
    assert!(matches!(e, AppError::GitFailed { ref stderr } if stderr == "offset inválido"), "{e:?}");

    let p1 = graph_page_impl(&active, 0, 2).unwrap();
    assert_eq!(p1.next_offset, 2);
    // wrong offset is rejected and does not destroy the session
    let e = graph_page_impl(&active, 1, 2).unwrap_err();
    assert!(matches!(e, AppError::GitFailed { ref stderr } if stderr == "offset inválido"));
    let p2 = graph_page_impl(&active, 2, 2).unwrap();
    assert_eq!(p2.rows.len(), 2);
    assert_ne!(p1.rows[0].commit.sha, p2.rows[0].commit.sha);
    // offset 0 restarts
    let again = graph_page_impl(&active, 0, 2).unwrap();
    assert_eq!(again.rows[0].commit.sha, p1.rows[0].commit.sha);
    let p3 = graph_page_impl(&active, 2, 10).unwrap();
    assert!(p3.done);
}

#[test]
fn no_active_repo_is_an_error() {
    let active: Mutex<Option<ActiveRepo>> = Mutex::new(None);
    assert!(graph_page_impl(&active, 0, 2).is_err());
}

#[test]
fn zero_limit_still_makes_progress() {
    let (repo, _) = five_commit_repo();
    let mut s = start(&repo);
    let mut total = 0;
    for _ in 0..20 {
        let p = s.next_page(0).unwrap();
        total += p.rows.len();
        if p.done {
            break;
        }
    }
    assert_eq!(total, 5);
}

use kraken_lib::commands::{commit_open, graph_put, graph_run, graph_take, validate_repo};
use kraken_lib::repo_store::RecentRepos;

fn lock(m: &Mutex<Option<ActiveRepo>>) -> std::sync::MutexGuard<'_, Option<ActiveRepo>> {
    m.lock().unwrap()
}

/// Runs page 0 (size 2) and installs the session, as get_graph does.
fn first_page(active: &Mutex<Option<ActiveRepo>>) {
    let t = graph_take(&mut lock(active), 0).unwrap();
    let (_, s) = graph_run(&t.path, t.session, 2).unwrap();
    assert!(graph_put(&mut lock(active), &t.path, t.generation, s).is_none());
}

#[test]
fn stale_continuation_cannot_overwrite_a_restart() {
    let (repo, _) = five_commit_repo();
    let active = active_for(&repo);
    first_page(&active);
    // continuation (offset 2) is taken and "in flight"
    let slow = graph_take(&mut lock(&active), 2).unwrap();
    let (_, slow_session) = graph_run(&slow.path, slow.session, 2).unwrap(); // emitted = 4
    // meanwhile a restart installs a new session (emitted = 2)
    first_page(&active);
    // the stale session comes back: rejected
    let rejected = graph_put(&mut lock(&active), &slow.path, slow.generation, slow_session);
    assert!(rejected.is_some());
    drop(rejected);
    // newer session still continues at its own offset
    let p = graph_page_impl(&active, 2, 2).unwrap();
    assert_eq!(p.next_offset, 4);
}

#[test]
fn put_after_reopening_same_path_is_dropped() {
    let (repo, _) = five_commit_repo();
    let active = active_for(&repo);
    first_page(&active);
    let t = graph_take(&mut lock(&active), 2).unwrap();
    let (_, s) = graph_run(&t.path, t.session, 2).unwrap();
    let data = tempfile::tempdir().unwrap();
    let mut recent = RecentRepos::load(data.path());
    let info = validate_repo(repo.path().to_str().unwrap()).unwrap();
    let old = commit_open(&mut lock(&active), &mut recent, &info);
    drop(old);
    let rejected = graph_put(&mut lock(&active), &t.path, t.generation, s);
    assert!(rejected.is_some(), "stale session must not be installed after reopen");
    assert!(lock(&active).as_ref().unwrap().graph.is_none());
    assert!(matches!(graph_page_impl(&active, 2, 2), Err(AppError::GitFailed { .. })));
}

#[test]
fn put_after_switching_repo_is_dropped() {
    let (repo, _) = five_commit_repo();
    let (other, _) = five_commit_repo();
    let active = active_for(&repo);
    first_page(&active);
    let t = graph_take(&mut lock(&active), 2).unwrap();
    let (_, s) = graph_run(&t.path, t.session, 2).unwrap();
    let data = tempfile::tempdir().unwrap();
    let mut recent = RecentRepos::load(data.path());
    let info = validate_repo(other.path().to_str().unwrap()).unwrap();
    drop(commit_open(&mut lock(&active), &mut recent, &info));
    let rejected = graph_put(&mut lock(&active), &t.path, t.generation, s);
    assert!(rejected.is_some());
    assert!(lock(&active).as_ref().unwrap().graph.is_none());
}

#[test]
fn detached_head_gets_a_head_pill_on_its_row_only_in_the_graph() {
    let mut repo = TempRepo::new();
    repo.git(&["checkout", "-q", "-b", "main"]);
    let a = repo.commit("a");
    repo.commit("b");
    repo.git(&["checkout", "-q", "--detach", &a]);
    let active = active_for(&repo);
    let page = graph_page_impl(&active, 0, 10).unwrap();
    let row = page.rows.iter().find(|r| r.commit.sha == a).unwrap();
    let head = row.refs.iter().find(|r| r.name == "HEAD").expect("HEAD pill");
    assert!(head.is_head);
    assert_eq!(head.sha, a);
    // the sidebar list is unchanged
    assert!(list_refs(repo.path()).unwrap().iter().all(|r| r.name != "HEAD"));
}

#[test]
fn branch_checkout_and_empty_repo_get_no_head_pill() {
    let mut repo = TempRepo::new();
    repo.git(&["checkout", "-q", "-b", "main"]);
    let active = active_for(&repo);
    // no commits yet
    let _ = graph_page_impl(&active, 0, 10);
    repo.commit("a");
    let page = graph_page_impl(&active, 0, 10).unwrap();
    assert!(page.rows.iter().all(|r| r.refs.iter().all(|x| x.name != "HEAD")));
    assert!(page.rows[0].refs.iter().any(|x| x.name == "main" && x.is_head));
}

#[test]
fn head_state_command_helper_reports_branch_and_detached() {
    use kraken_lib::git::refs::head_state;
    let mut repo = TempRepo::new();
    repo.git(&["checkout", "-q", "-b", "main"]);
    let a = repo.commit("a");
    assert_eq!(head_state(repo.path()).unwrap().branch.as_deref(), Some("main"));
    repo.git(&["checkout", "-q", "--detach", &a]);
    let h = head_state(repo.path()).unwrap();
    assert_eq!(h.branch, None);
    assert_eq!(h.sha.as_deref(), Some(a.as_str()));
}
