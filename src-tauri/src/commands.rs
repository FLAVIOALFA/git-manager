use std::path::{Path, PathBuf};
use std::sync::Mutex;

use serde::Serialize;
use tauri::{Manager, State};

use crate::error::AppError;
use crate::git::refs::{HeadState, RefInfo, head_state, list_refs};
use crate::git::status::{WorkingStatus, working_tree_status};
use crate::git::ensure_repo;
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

/// Validates `path`, replaces the active repo and records it in the recents.
/// On error the previous active repo is left untouched.
pub fn open_repo_impl(
    active: &mut Option<ActiveRepo>,
    recent: &mut RecentRepos,
    path: &str,
) -> Result<RepoInfo, AppError> {
    let p = Path::new(path);
    ensure_repo(p)?;
    let head = head_state(p)?;
    let name = p
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_else(|| path.to_string());
    *active = Some(ActiveRepo { path: p.to_path_buf() });
    recent.add(path);
    let _ = recent.save(); // best effort: a failed write must not block opening
    Ok(RepoInfo { path: path.to_string(), name, head })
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

#[tauri::command]
pub fn open_repo(state: State<AppState>, path: String) -> Result<RepoInfo, AppError> {
    let mut active = state.repo.lock().map_err(lock_err)?;
    let mut recent = state.recent.lock().map_err(lock_err)?;
    open_repo_impl(&mut active, &mut recent, &path)
}

#[tauri::command]
pub fn list_recent_repos(state: State<AppState>) -> Vec<String> {
    state.recent.lock().map(|r| r.list().to_vec()).unwrap_or_default()
}

#[tauri::command]
pub fn get_status(state: State<AppState>) -> Result<WorkingStatus, AppError> {
    working_tree_status(&current_path(&state)?)
}

#[tauri::command]
pub fn get_refs(state: State<AppState>) -> Result<Vec<RefInfo>, AppError> {
    list_refs(&current_path(&state)?)
}

/// Builds the managed state, loading recents from the app data dir.
pub fn build_state(app: &tauri::App) -> AppState {
    let dir = app.path().app_data_dir().unwrap_or_else(|_| PathBuf::from("."));
    AppState { repo: Mutex::new(None), recent: Mutex::new(RecentRepos::load(&dir)) }
}
