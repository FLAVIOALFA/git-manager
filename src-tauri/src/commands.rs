use std::path::{Path, PathBuf};
use std::sync::Mutex;

use serde::Serialize;
use tauri::{Manager, State};

use crate::error::AppError;
use crate::git::ensure_repo;
use crate::git::refs::{HeadState, RefInfo, head_state, list_refs};
use crate::git::status::{WorkingStatus, working_tree_status};
use crate::repo_store::RecentRepos;

#[derive(Debug, Clone)]
pub struct ActiveRepo {
    pub path: PathBuf,
}

pub struct AppState {
    pub repo: Mutex<Option<ActiveRepo>>,
    pub recent: Mutex<RecentRepos>,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct RepoInfo {
    pub path: String,
    pub name: String,
    pub head: HeadState,
}

/// Runs the git checks for `path` without touching any shared state.
pub fn validate_repo(path: &str) -> Result<RepoInfo, AppError> {
    let p = Path::new(path);
    ensure_repo(p)?;
    let head = head_state(p)?;
    let name = p
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_else(|| path.to_string());
    Ok(RepoInfo { path: path.to_string(), name, head })
}

/// Replaces the active repo and records it in the recents (no git involved).
pub fn commit_open(active: &mut Option<ActiveRepo>, recent: &mut RecentRepos, info: &RepoInfo) {
    *active = Some(ActiveRepo { path: PathBuf::from(&info.path) });
    recent.add(&info.path);
    let _ = recent.save(); // best effort: a failed write must not block opening
}

/// Validates `path`, then replaces the active repo and records it in the recents.
/// On error the previous active repo and the recents are left untouched.
pub fn open_repo_impl(
    active: &mut Option<ActiveRepo>,
    recent: &mut RecentRepos,
    path: &str,
) -> Result<RepoInfo, AppError> {
    let info = validate_repo(path)?;
    commit_open(active, recent, &info);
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
    // Git runs with no lock held; locks are taken only to publish the result.
    let info = blocking(move || validate_repo(&path)).await?;
    let mut active = state.repo.lock().map_err(lock_err)?;
    let mut recent = state.recent.lock().map_err(lock_err)?;
    commit_open(&mut active, &mut recent, &info);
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
pub async fn get_refs(state: State<'_, AppState>) -> Result<Vec<RefInfo>, AppError> {
    let path = current_path(&state)?;
    blocking(move || list_refs(&path)).await
}

/// Builds the managed state, loading recents from the app data dir.
pub fn build_state(app: &tauri::App) -> AppState {
    let dir = app.path().app_data_dir().unwrap_or_else(|_| PathBuf::from("."));
    AppState { repo: Mutex::new(None), recent: Mutex::new(RecentRepos::load(&dir)) }
}
