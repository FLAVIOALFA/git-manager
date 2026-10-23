use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::sync::atomic::{AtomicU64, Ordering};

use serde::Serialize;
use tauri::{Manager, State};

use crate::error::AppError;
use crate::git::ensure_repo;
use crate::git::refs::{HeadState, RefInfo, RefKind, head_state, list_refs};
use crate::git::run_git;
use crate::git::show::{CommitDetail, FileDiff, commit_detail, file_diff};
use crate::git::status::{WorkingStatus, working_tree_status};
use crate::graph::session::{GraphPage, GraphSession};
use crate::repo_store::RecentRepos;

#[derive(Debug)]
pub struct ActiveRepo {
    pub path: PathBuf,
    /// Streaming `git log` session for the paginated graph; dropped (child killed) with the repo.
    pub graph: Option<GraphSession>,
    /// Bumped on every graph restart; guards stale put-backs. Carried (+1) across reopen.
    pub graph_gen: u64,
}

pub struct AppState {
    pub repo: Mutex<Option<ActiveRepo>>,
    pub recent: Mutex<RecentRepos>,
    /// Ticket counter for `open_repo`: only the open that STARTED last may commit.
    pub open_ticket: AtomicU64,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct RepoInfo {
    pub path: String,
    pub name: String,
    pub head: HeadState,
}

/// Runs the git checks for `path` without touching any shared state.
pub fn validate_repo(path: &str) -> Result<RepoInfo, AppError> {
    let given = Path::new(path);
    ensure_repo(given)?;
    // Diff pathspecs are root-relative, so the repo must be addressed by its top level even
    // when the user picked a subfolder. Bare repos have none: fall back to the given path.
    let root = toplevel(given).unwrap_or_else(|| given.to_path_buf());
    let head = head_state(&root)?;
    let name = root
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_else(|| root.to_string_lossy().into_owned());
    Ok(RepoInfo { path: root.to_string_lossy().into_owned(), name, head })
}

/// `git rev-parse --show-toplevel` as a platform path (git prints forward slashes on Windows).
fn toplevel(p: &Path) -> Option<PathBuf> {
    let out = run_git(p, &["rev-parse", "--show-toplevel"]).ok()?;
    let line = out.trim_end_matches(['\r', '\n']);
    if line.is_empty() {
        return None;
    }
    // Re-collecting components turns `/` into the native separator on Windows.
    Some(Path::new(line).components().collect())
}

/// Replaces the active repo and records it in the recents (no git involved).
/// Returns the replaced repo: drop it after releasing locks (dropping its session kills git).
/// The new repo's generation is strictly larger than the old one's, so any in-flight
/// `graph_put` holding the old generation is rejected.
#[must_use]
pub fn commit_open(
    active: &mut Option<ActiveRepo>,
    recent: &mut RecentRepos,
    info: &RepoInfo,
) -> Option<ActiveRepo> {
    let graph_gen = active.as_ref().map_or(0, |a| a.graph_gen + 1);
    let old = active.replace(ActiveRepo {
        path: PathBuf::from(&info.path),
        graph: None,
        graph_gen,
    });
    recent.add(&info.path);
    let _ = recent.save(); // best effort: a failed write must not block opening
    old
}

/// Like `commit_open`, but only if `ticket` is still the latest open ticket (checked by the
/// caller while holding the repo + recent locks). A superseded open commits nothing; the
/// validated info is still returned to its caller, whose frontend epoch check discards it.
/// Returns (committed, replaced repo to drop outside the locks).
#[must_use]
pub fn commit_open_if_latest(
    counter: &AtomicU64,
    ticket: u64,
    active: &mut Option<ActiveRepo>,
    recent: &mut RecentRepos,
    info: &RepoInfo,
) -> (bool, Option<ActiveRepo>) {
    if counter.load(Ordering::SeqCst) != ticket {
        return (false, None);
    }
    (true, commit_open(active, recent, info))
}

/// Validates `path`, then replaces the active repo and records it in the recents.
/// On error the previous active repo and the recents are left untouched.
pub fn open_repo_impl(
    active: &mut Option<ActiveRepo>,
    recent: &mut RecentRepos,
    path: &str,
) -> Result<RepoInfo, AppError> {
    let info = validate_repo(path)?;
    let _old = commit_open(active, recent, &info);
    Ok(info)
}

pub fn active_path(active: &Option<ActiveRepo>) -> Result<PathBuf, AppError> {
    active.as_ref().map(|a| a.path.clone()).ok_or_else(|| AppError::GitFailed {
        stderr: "no repository open".to_string(),
    })
}

fn lock_err<T>(_: T) -> AppError {
    AppError::GitFailed { stderr: "internal state poisoned".to_string() }
}

fn current_path(state: &State<AppState>) -> Result<PathBuf, AppError> {
    let guard = state.repo.lock().map_err(lock_err)?;
    active_path(&guard)
}

/// Runs blocking work (git subprocesses) off the main thread.
async fn blocking<T, F>(f: F) -> Result<T, AppError>
where
    T: Send + 'static,
    F: FnOnce() -> Result<T, AppError> + Send + 'static,
{
    tauri::async_runtime::spawn_blocking(f)
        .await
        .map_err(|e| AppError::GitFailed { stderr: e.to_string() })?
}

#[tauri::command]
pub async fn open_repo(state: State<'_, AppState>, path: String) -> Result<RepoInfo, AppError> {
    let ticket = state.open_ticket.fetch_add(1, Ordering::SeqCst) + 1;
    // Git runs with no lock held; locks are taken only to publish the result.
    let info = blocking(move || validate_repo(&path)).await?;
    let (_committed, old) = {
        let mut active = state.repo.lock().map_err(lock_err)?;
        let mut recent = state.recent.lock().map_err(lock_err)?;
        commit_open_if_latest(&state.open_ticket, ticket, &mut active, &mut recent, &info)
    };
    drop(old); // kills the old graph session's git child outside the lock
    Ok(info)
}

#[tauri::command]
pub fn list_recent_repos(state: State<AppState>) -> Vec<String> {
    state.recent.lock().map(|r| r.list().to_vec()).unwrap_or_default()
}

#[tauri::command]
pub async fn get_status(state: State<'_, AppState>) -> Result<WorkingStatus, AppError> {
    let path = current_path(&state)?;
    blocking(move || working_tree_status(&path)).await
}

#[tauri::command]
pub async fn get_head(state: State<'_, AppState>) -> Result<HeadState, AppError> {
    let path = current_path(&state)?;
    blocking(move || head_state(&path)).await
}

#[tauri::command]
pub async fn get_refs(state: State<'_, AppState>) -> Result<Vec<RefInfo>, AppError> {
    let path = current_path(&state)?;
    blocking(move || list_refs(&path)).await
}

#[tauri::command]
pub async fn get_commit(state: State<'_, AppState>, sha: String) -> Result<CommitDetail, AppError> {
    let path = current_path(&state)?;
    blocking(move || commit_detail(&path, &sha)).await
}

#[tauri::command]
pub async fn get_diff(
    state: State<'_, AppState>,
    sha: String,
    path: String,
) -> Result<FileDiff, AppError> {
    let repo = current_path(&state)?;
    blocking(move || file_diff(&repo, &sha, &path)).await
}

fn invalid_offset() -> AppError {
    AppError::GitFailed { stderr: "offset inválido".into() }
}

/// Step 1 (lock briefly): decide what to do for `offset`. Returns the repo path and the
/// session to continue (`None` = start a new one). A mismatching offset leaves state intact.
pub struct GraphTake {
    pub path: PathBuf,
    /// Generation of the graph slot at take time; `graph_put` requires it unchanged.
    pub generation: u64,
    pub session: Option<GraphSession>,
    /// A replaced session. Drop it AFTER releasing the repo lock (dropping kills git).
    pub stale: Option<GraphSession>,
}

pub fn graph_take(active: &mut Option<ActiveRepo>, offset: usize) -> Result<GraphTake, AppError> {
    let repo = active.as_mut().ok_or_else(|| AppError::GitFailed {
        stderr: "no repository open".to_string(),
    })?;
    if offset == 0 {
        // Restart: invalidate any in-flight continuation.
        repo.graph_gen += 1;
        let stale = repo.graph.take();
        return Ok(GraphTake {
            path: repo.path.clone(),
            generation: repo.graph_gen,
            session: None,
            stale,
        });
    }
    match repo.graph.as_ref() {
        Some(s) if s.emitted() == offset => Ok(GraphTake {
            path: repo.path.clone(),
            generation: repo.graph_gen,
            session: repo.graph.take(),
            stale: None,
        }),
        _ => Err(invalid_offset()),
    }
}

/// Refs for the graph pills: the real refs plus a synthetic "HEAD" pill when detached.
/// (Only the graph gets it; `get_refs`/the sidebar list stays unchanged.)
pub fn graph_refs(path: &Path) -> Result<Vec<RefInfo>, AppError> {
    let mut refs = list_refs(path)?;
    let head = head_state(path)?;
    if let (None, Some(sha)) = (head.branch, head.sha) {
        refs.push(RefInfo { name: "HEAD".into(), kind: RefKind::Local, sha, is_head: true });
    }
    Ok(refs)
}

/// Step 2 (no lock held): git IO. Creates the session when none was handed over.
pub fn graph_run(
    path: &Path,
    session: Option<GraphSession>,
    limit: usize,
) -> Result<(GraphPage, GraphSession), AppError> {
    let mut session = match session {
        Some(s) => s,
        None => GraphSession::start(path, graph_refs(path)?)?,
    };
    let page = session.next_page(limit)?;
    Ok((page, session))
}

/// Step 3 (lock briefly): put the session back only if the same repo AND generation are
/// still current. Returns the session that was rejected or replaced, if any; the caller
/// drops it after releasing the lock.
#[must_use]
pub fn graph_put(
    active: &mut Option<ActiveRepo>,
    path: &Path,
    generation: u64,
    session: GraphSession,
) -> Option<GraphSession> {
    match active.as_mut() {
        Some(repo) if repo.path == path && repo.graph_gen == generation => {
            repo.graph.replace(session)
        }
        _ => Some(session),
    }
}

/// Synchronous composition of take/run/put; the mutex is never held during git IO.
pub fn graph_page_impl(
    repo: &Mutex<Option<ActiveRepo>>,
    offset: usize,
    limit: usize,
) -> Result<GraphPage, AppError> {
    let t = {
        let mut g = repo.lock().map_err(lock_err)?;
        graph_take(&mut g, offset)?
    };
    drop(t.stale);
    let (page, session) = graph_run(&t.path, t.session, limit)?;
    let rejected = {
        let mut g = repo.lock().map_err(lock_err)?;
        graph_put(&mut g, &t.path, t.generation, session)
    };
    drop(rejected);
    Ok(page)
}

#[tauri::command]
pub async fn get_graph(
    state: State<'_, AppState>,
    offset: usize,
    limit: usize,
) -> Result<GraphPage, AppError> {
    let t = {
        let mut g = state.repo.lock().map_err(lock_err)?;
        graph_take(&mut g, offset)?
    };
    let GraphTake { path, generation, session, stale } = t;
    drop(stale);
    let p = path.clone();
    let (page, session) = blocking(move || graph_run(&p, session, limit)).await?;
    let rejected = {
        let mut g = state.repo.lock().map_err(lock_err)?;
        graph_put(&mut g, &path, generation, session)
    };
    drop(rejected);
    Ok(page)
}

/// Builds the managed state, loading recents from the app data dir.
pub fn build_state(app: &tauri::App) -> AppState {
    let dir = app.path().app_data_dir().unwrap_or_else(|_| PathBuf::from("."));
    AppState { repo: Mutex::new(None), recent: Mutex::new(RecentRepos::load(&dir)),
        open_ticket: AtomicU64::new(0),
    }
}
