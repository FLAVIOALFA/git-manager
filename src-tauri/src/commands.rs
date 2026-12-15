use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::sync::atomic::{AtomicU64, Ordering};

use serde::Serialize;
use tauri::{Emitter, Manager, State};

use crate::ai::{
    AiConfig, AiConfigManager, AiConfigUpdate, AiConfigView, collect_commit_diff_context,
    generate_commit_message as do_generate_commit_message,
    test_ai_connection as do_test_ai_connection,
};
use crate::error::AppError;
use crate::git::conflicts::{
    ConflictFileDetail, ConflictState, abort_active_merge, complete_active_merge,
    current_conflict_state, get_conflict_file_detail, resolve_conflict_binary as do_resolve_binary,
    resolve_conflict_file as do_resolve_file,
};
use crate::git::ensure_repo;
use crate::git::merge::{
    MergeOutcome, MergeWorktreeSession, cleanup_worktree, merge_branches as do_merge_branches,
    rebase_branches as do_rebase_branches,
};
use crate::git::ops::{self, CommitMessageParts, StashEntry};
use crate::git::pr::{
    self, CreatePrRequest, CreatePrResult, PrContext, ProviderTokens, PullRequestItem,
};
use crate::git::refs::{HeadState, RefInfo, RefKind, head_state, list_refs};
use crate::git::run_git;
use crate::git::runner::{
    GitAuthContext, read_local_git_identity, run_git_write, sync_local_git_identity,
};
use crate::git::show::{CommitDetail, FileDiff, commit_detail, file_diff};
use crate::git::stage::{self, WorkingTreeDetail};
use crate::git::status::{WorkingStatus, working_tree_status};
use crate::graph::session::{GraphPage, GraphSession};
use crate::providers::clone::{CloneRepoRequest, CloneRepoResult, clone_repository as do_clone_repository};
use crate::providers::github::{
    DeviceFlowPollResult, DeviceFlowStart, GitHubProvider, RawDevicePoll,
    check_gh_cli_status_detailed, import_gh_cli_token_for, poll_device_flow_raw, start_device_flow,
};
use crate::providers::{
    AccountProfileUpdate, CreateGenericAccountRequest, GitProvider, ProviderAccount,
    ProviderManager, ProviderPreferences, ProviderSummary, RemoteRepository, ResolvedRepoAccount,
    SshKeyCandidate, build_poll_result, list_ssh_keys as do_list_ssh_keys,
    open_external_url as do_open_external_url,
};
use crate::repo_store::RecentRepos;

#[derive(Debug)]
pub struct ActiveRepo {
    pub path: PathBuf,
    /// Streaming `git log` session for the paginated graph; dropped (child killed) with the repo.
    pub graph: Option<GraphSession>,
    /// Bumped on every graph restart; guards stale put-backs. Carried (+1) across reopen.
    pub graph_gen: u64,
}

#[derive(Debug, Clone)]
pub struct UndoEntry {
    pub label: String,
    pub ref_name: String, // e.g. "refs/heads/main"
    pub before_sha: String,
    pub after_sha: String,
    pub is_head_branch: bool,
}

#[derive(Serialize, Clone, Debug, Default)]
pub struct UndoState {
    pub can_undo: bool,
    pub can_redo: bool,
    pub undo_label: Option<String>,
    pub redo_label: Option<String>,
}

pub struct AppState {
    pub repo: Mutex<Option<ActiveRepo>>,
    pub recent: Mutex<RecentRepos>,
    /// Ticket counter for `open_repo`: only the open that STARTED last may commit.
    pub open_ticket: AtomicU64,
    /// Active isolated worktree when a non-HEAD drag-and-drop merge/rebase has conflicts.
    pub merge_session: Mutex<Option<MergeWorktreeSession>>,
    /// Files initially reported as conflicted so we can show resolved vs unresolved cleanly.
    pub conflict_files: Mutex<Vec<String>>,
    /// Persisted PATs for GitHub / GitLab / Bitbucket.
    pub tokens: Mutex<ProviderTokens>,
    /// Extensible provider accounts + OS keyring token manager.
    pub providers: Mutex<ProviderManager>,
    /// AI commit message generator config + OS keyring secret manager.
    pub ai: Mutex<AiConfigManager>,
    pub undo_stack: Mutex<Vec<UndoEntry>>,
    pub redo_stack: Mutex<Vec<UndoEntry>>,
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
    // Reset repo-scoped transient state (merge session, conflict list, undo/redo)
    if let Ok(mut ms) = state.merge_session.lock() {
        if let Some(prev) = ms.take() {
            let repo_path = PathBuf::from(&info.path);
            let _ = std::thread::spawn(move || cleanup_worktree(&repo_path, &prev.worktree_path));
        }
    }
    if let Ok(mut cf) = state.conflict_files.lock() {
        cf.clear();
    }
    if let Ok(mut u) = state.undo_stack.lock() {
        u.clear();
    }
    if let Ok(mut r) = state.redo_stack.lock() {
        r.clear();
    }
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

/// Records a reversible ref movement onto the undo stack (clears redo).
fn record_undo(state: &State<'_, AppState>, entry: UndoEntry) {
    if entry.before_sha.is_empty() || entry.before_sha == entry.after_sha {
        return;
    }
    if let Ok(mut u) = state.undo_stack.lock() {
        u.push(entry);
        if u.len() > 25 {
            u.remove(0);
        }
    }
    if let Ok(mut r) = state.redo_stack.lock() {
        r.clear();
    }
}

fn current_work_dir(state: &State<'_, AppState>) -> Result<PathBuf, AppError> {
    if let Ok(ms) = state.merge_session.lock() {
        if let Some(s) = ms.as_ref() {
            return Ok(s.worktree_path.clone());
        }
    }
    current_path(state)
}

#[tauri::command]
pub async fn get_working_detail(state: State<'_, AppState>) -> Result<WorkingTreeDetail, AppError> {
    let path = current_path(&state)?;
    blocking(move || stage::working_tree_detail(&path)).await
}

#[tauri::command]
pub async fn get_working_diff(
    state: State<'_, AppState>,
    path: String,
    staged: bool,
    is_untracked: bool,
) -> Result<FileDiff, AppError> {
    let repo = current_path(&state)?;
    blocking(move || stage::working_file_diff(&repo, &path, staged, is_untracked)).await
}

#[tauri::command]
pub async fn stage_file(state: State<'_, AppState>, path: String) -> Result<(), AppError> {
    let repo = current_path(&state)?;
    blocking(move || stage::stage_file(&repo, &path)).await
}

#[tauri::command]
pub async fn stage_all(state: State<'_, AppState>) -> Result<(), AppError> {
    let repo = current_path(&state)?;
    blocking(move || stage::stage_all(&repo)).await
}

#[tauri::command]
pub async fn unstage_file(state: State<'_, AppState>, path: String) -> Result<(), AppError> {
    let repo = current_path(&state)?;
    blocking(move || stage::unstage_file(&repo, &path)).await
}

#[tauri::command]
pub async fn unstage_all(state: State<'_, AppState>) -> Result<(), AppError> {
    let repo = current_path(&state)?;
    blocking(move || stage::unstage_all(&repo)).await
}

#[tauri::command]
pub async fn discard_file(
    state: State<'_, AppState>,
    path: String,
    is_untracked: bool,
) -> Result<(), AppError> {
    let repo = current_path(&state)?;
    blocking(move || stage::discard_file(&repo, &path, is_untracked)).await
}

#[tauri::command]
pub async fn apply_hunk(
    state: State<'_, AppState>,
    patch: String,
    reverse: bool,
) -> Result<(), AppError> {
    let repo = current_path(&state)?;
    blocking(move || stage::apply_hunk(&repo, &patch, reverse)).await
}

#[tauri::command]
pub async fn discard_hunk(state: State<'_, AppState>, patch: String) -> Result<(), AppError> {
    let repo = current_path(&state)?;
    blocking(move || stage::discard_hunk(&repo, &patch)).await
}

#[tauri::command]
pub async fn commit_changes(
    state: State<'_, AppState>,
    summary: String,
    description: String,
    amend: bool,
) -> Result<String, AppError> {
    let repo = current_path(&state)?;
    let (_, auth) = resolve_repo_account_and_auth(&state, &repo).await?;
    let repo_for_before = repo.clone();
    let before = blocking(move || {
        let head = head_state(&repo_for_before)?;
        Ok((head.branch, head.sha.unwrap_or_default()))
    })
    .await?;

    let sha = blocking(move || {
        stage::commit_changes_with_identity(
            &repo,
            &summary,
            &description,
            amend,
            auth.git_name.as_deref(),
            auth.git_email.as_deref(),
        )
    })
    .await?;
    if let (Some(branch), before_sha) = before {
        record_undo(
            &state,
            UndoEntry {
                label: if amend { "Amend commit".into() } else { "Commit".into() },
                ref_name: format!("refs/heads/{branch}"),
                before_sha,
                after_sha: sha.clone(),
                is_head_branch: true,
            },
        );
    }
    Ok(sha)
}

#[tauri::command]
pub async fn get_last_commit_message(
    state: State<'_, AppState>,
) -> Result<CommitMessageParts, AppError> {
    let repo = current_path(&state)?;
    blocking(move || ops::get_last_commit_message(&repo)).await
}

#[tauri::command]
pub async fn checkout_branch(
    state: State<'_, AppState>,
    name: String,
    is_remote: bool,
) -> Result<(), AppError> {
    let repo = current_path(&state)?;
    blocking(move || ops::checkout_branch(&repo, &name, is_remote)).await
}

#[tauri::command]
pub async fn create_branch(
    state: State<'_, AppState>,
    name: String,
    start_point: Option<String>,
    checkout: bool,
) -> Result<(), AppError> {
    let repo = current_path(&state)?;
    blocking(move || ops::create_branch(&repo, &name, start_point.as_deref(), checkout)).await
}

#[tauri::command]
pub async fn delete_branch(
    state: State<'_, AppState>,
    name: String,
    force: bool,
) -> Result<(), AppError> {
    let repo = current_path(&state)?;
    blocking(move || ops::delete_branch(&repo, &name, force)).await
}

#[tauri::command]
pub async fn rename_branch(
    state: State<'_, AppState>,
    old_name: String,
    new_name: String,
) -> Result<(), AppError> {
    let repo = current_path(&state)?;
    blocking(move || ops::rename_branch(&repo, &old_name, &new_name)).await
}

#[tauri::command]
pub async fn fetch_all(state: State<'_, AppState>) -> Result<String, AppError> {
    let repo = current_path(&state)?;
    let (_, auth) = resolve_repo_account_and_auth(&state, &repo).await?;
    blocking(move || ops::fetch_all_with_auth(&repo, Some(&auth))).await
}

#[tauri::command]
pub async fn pull_current(
    state: State<'_, AppState>,
    rebase: Option<bool>,
) -> Result<String, AppError> {
    let repo = current_path(&state)?;
    let (_, auth) = resolve_repo_account_and_auth(&state, &repo).await?;
    let use_rebase = rebase.unwrap_or(false);
    blocking(move || ops::pull_current_with_auth(&repo, use_rebase, Some(&auth))).await
}

#[tauri::command]
pub async fn pull_branch(state: State<'_, AppState>, branch: String) -> Result<String, AppError> {
    let repo = current_path(&state)?;
    let (_, auth) = resolve_repo_account_and_auth(&state, &repo).await?;
    blocking(move || ops::pull_branch_with_auth(&repo, &branch, Some(&auth))).await
}

#[tauri::command]
pub async fn push_current(
    state: State<'_, AppState>,
    force_with_lease: bool,
) -> Result<String, AppError> {
    let repo = current_path(&state)?;
    let (_, auth) = resolve_repo_account_and_auth(&state, &repo).await?;
    blocking(move || ops::push_current_with_auth(&repo, force_with_lease, Some(&auth))).await
}

#[tauri::command]
pub async fn list_stashes(state: State<'_, AppState>) -> Result<Vec<StashEntry>, AppError> {
    let repo = current_path(&state)?;
    blocking(move || ops::list_stashes(&repo)).await
}

#[tauri::command]
pub async fn stash_save(
    state: State<'_, AppState>,
    message: Option<String>,
) -> Result<(), AppError> {
    let repo = current_path(&state)?;
    blocking(move || ops::stash_save(&repo, message.as_deref())).await
}

#[tauri::command]
pub async fn stash_pop(
    state: State<'_, AppState>,
    index: Option<usize>,
) -> Result<(), AppError> {
    let repo = current_path(&state)?;
    blocking(move || ops::stash_pop(&repo, index)).await
}

#[tauri::command]
pub async fn stash_apply(state: State<'_, AppState>, index: usize) -> Result<(), AppError> {
    let repo = current_path(&state)?;
    blocking(move || ops::stash_apply(&repo, index)).await
}

#[tauri::command]
pub async fn stash_drop(state: State<'_, AppState>, index: usize) -> Result<(), AppError> {
    let repo = current_path(&state)?;
    blocking(move || ops::stash_drop(&repo, index)).await
}

#[tauri::command]
pub async fn reset_branch(
    state: State<'_, AppState>,
    target: String,
    mode: String,
) -> Result<(), AppError> {
    let repo = current_path(&state)?;
    let repo_before = repo.clone();
    let before = blocking(move || {
        let head = head_state(&repo_before)?;
        Ok((head.branch, head.sha.unwrap_or_default()))
    })
    .await?;
    let repo_after = repo.clone();
    blocking(move || ops::reset_branch(&repo, &target, &mode)).await?;
    let after_sha = blocking(move || Ok(run_git(&repo_after, &["rev-parse", "HEAD"])?.trim().to_string())).await?;
    if let (Some(branch), before_sha) = before {
        record_undo(
            &state,
            UndoEntry {
                label: "Reset".into(),
                ref_name: format!("refs/heads/{branch}"),
                before_sha,
                after_sha,
                is_head_branch: true,
            },
        );
    }
    Ok(())
}

#[tauri::command]
pub async fn cherry_pick(state: State<'_, AppState>, sha: String) -> Result<(), AppError> {
    let repo = current_path(&state)?;
    blocking(move || ops::cherry_pick(&repo, &sha)).await
}

#[tauri::command]
pub async fn revert_commit(state: State<'_, AppState>, sha: String) -> Result<(), AppError> {
    let repo = current_path(&state)?;
    blocking(move || ops::revert_commit(&repo, &sha)).await
}

#[tauri::command]
pub async fn create_tag(
    state: State<'_, AppState>,
    name: String,
    target: String,
) -> Result<(), AppError> {
    let repo = current_path(&state)?;
    blocking(move || ops::create_tag(&repo, &name, &target)).await
}

#[tauri::command]
pub async fn delete_tag(state: State<'_, AppState>, name: String) -> Result<(), AppError> {
    let repo = current_path(&state)?;
    blocking(move || ops::delete_tag(&repo, &name)).await
}

#[tauri::command]
pub async fn merge_branches(
    state: State<'_, AppState>,
    source: String,
    target: String,
) -> Result<MergeOutcome, AppError> {
    let repo = current_path(&state)?;
    // Clean up any stale worktree session first
    let prev_session = state.merge_session.lock().map_err(lock_err)?.take();
    if let Some(prev) = prev_session {
        let r = repo.clone();
        let _ = blocking(move || {
            cleanup_worktree(&r, &prev.worktree_path);
            Ok(())
        })
        .await;
    }

    let repo_before = repo.clone();
    let target_for_before = target.clone();
    let before_sha = blocking(move || {
        let sha = run_git(&repo_before, &["rev-parse", "--verify", &format!("refs/heads/{target_for_before}")])
            .map(|s| s.trim().to_string())
            .unwrap_or_default();
        Ok(sha)
    })
    .await?;

    let src = source.clone();
    let tgt = target.clone();
    let (outcome, session) = blocking(move || do_merge_branches(&repo, &src, &tgt)).await?;

    match &outcome {
        MergeOutcome::Merged { commit_sha, target_branch, source_branch, used_worktree, .. } => {
            if let Ok(mut cf) = state.conflict_files.lock() {
                cf.clear();
            }
            record_undo(
                &state,
                UndoEntry {
                    label: format!("Merge {source_branch} into {target_branch}"),
                    ref_name: format!("refs/heads/{target_branch}"),
                    before_sha,
                    after_sha: commit_sha.clone(),
                    is_head_branch: !used_worktree,
                },
            );
        }
        MergeOutcome::Conflicts { files, .. } => {
            if let Ok(mut cf) = state.conflict_files.lock() {
                *cf = files.clone();
            }
            if let Some(s) = session {
                if let Ok(mut ms) = state.merge_session.lock() {
                    *ms = Some(s);
                }
            }
        }
    }

    Ok(outcome)
}

#[tauri::command]
pub async fn rebase_branches(
    state: State<'_, AppState>,
    source: String,
    onto: String,
) -> Result<MergeOutcome, AppError> {
    let repo = current_path(&state)?;
    let prev_session = state.merge_session.lock().map_err(lock_err)?.take();
    if let Some(prev) = prev_session {
        let r = repo.clone();
        let _ = blocking(move || {
            cleanup_worktree(&r, &prev.worktree_path);
            Ok(())
        })
        .await;
    }

    let (outcome, session) = blocking(move || do_rebase_branches(&repo, &source, &onto)).await?;
    if let MergeOutcome::Conflicts { files, .. } = &outcome {
        if let Ok(mut cf) = state.conflict_files.lock() {
            *cf = files.clone();
        }
        if let Some(s) = session {
            if let Ok(mut ms) = state.merge_session.lock() {
                *ms = Some(s);
            }
        }
    }
    Ok(outcome)
}

#[tauri::command]
pub async fn get_conflict_state(state: State<'_, AppState>) -> Result<ConflictState, AppError> {
    let repo = current_path(&state)?;
    let session = state.merge_session.lock().map_err(lock_err)?.clone();
    let tracked = state.conflict_files.lock().map_err(lock_err)?.clone();
    blocking(move || current_conflict_state(&repo, session.as_ref(), &tracked)).await
}

#[tauri::command]
pub async fn get_conflict_file(
    state: State<'_, AppState>,
    path: String,
) -> Result<ConflictFileDetail, AppError> {
    let work_dir = current_work_dir(&state)?;
    blocking(move || get_conflict_file_detail(&work_dir, &path)).await
}

#[tauri::command]
pub async fn resolve_conflict_file(
    state: State<'_, AppState>,
    path: String,
    content: String,
) -> Result<(), AppError> {
    let work_dir = current_work_dir(&state)?;
    blocking(move || do_resolve_file(&work_dir, &path, &content)).await
}

#[tauri::command]
pub async fn resolve_conflict_binary(
    state: State<'_, AppState>,
    path: String,
    side: String,
) -> Result<(), AppError> {
    let work_dir = current_work_dir(&state)?;
    blocking(move || do_resolve_binary(&work_dir, &path, &side)).await
}

#[tauri::command]
pub async fn complete_merge(
    state: State<'_, AppState>,
    commit_message: Option<String>,
) -> Result<String, AppError> {
    let repo = current_path(&state)?;
    let session = state.merge_session.lock().map_err(lock_err)?.clone();
    let res = blocking(move || complete_active_merge(&repo, session, commit_message.as_deref())).await;
    if res.is_ok() {
        if let Ok(mut ms) = state.merge_session.lock() {
            *ms = None;
        }
        if let Ok(mut cf) = state.conflict_files.lock() {
            cf.clear();
        }
    }
    res
}

#[tauri::command]
pub async fn abort_merge(state: State<'_, AppState>) -> Result<(), AppError> {
    let repo = current_path(&state)?;
    let session = state.merge_session.lock().map_err(lock_err)?.take();
    if let Ok(mut cf) = state.conflict_files.lock() {
        cf.clear();
    }
    blocking(move || abort_active_merge(&repo, session)).await
}

fn detect_repo_hints(repo: &Path) -> (Option<String>, Option<String>, Option<String>) {
    let remotes = pr::list_remotes(repo);
    let primary = remotes
        .iter()
        .find(|r| r.remote_name == "origin")
        .or_else(|| remotes.first());
    let remote_owner = primary
        .filter(|r| r.provider == "github")
        .and_then(|r| r.full_name.split('/').next())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string);
    let (local_name, local_email) = read_local_git_identity(repo);
    (remote_owner, local_name, local_email)
}

async fn resolve_repo_account_and_auth(
    state: &State<'_, AppState>,
    repo: &Path,
) -> Result<(ResolvedRepoAccount, GitAuthContext), AppError> {
    let repo_clone = repo.to_path_buf();
    let (remote_owner, local_git_name, local_git_email) =
        blocking(move || Ok(detect_repo_hints(&repo_clone))).await?;

    let repo_str = repo.to_string_lossy();
    let (account, source, github_token) = {
        let mgr = state.providers.lock().map_err(lock_err)?;
        let (acc, src) = mgr.resolve_account_for_repo(
            &repo_str,
            remote_owner.as_deref(),
            local_git_email.as_deref(),
        );
        let tok = acc.as_ref().and_then(|a| {
            if a.provider == "github" {
                mgr.get_token_for_account(&a.id)
            } else {
                None
            }
        });
        (acc, src.to_string(), tok)
    };

    let auth = GitAuthContext {
        github_token,
        ssh_key_path: account.as_ref().and_then(|a| a.ssh_key_path.clone()),
        git_name: account.as_ref().and_then(|a| {
            a.git_name
                .clone()
                .or_else(|| a.display_name.clone())
                .or_else(|| Some(a.username.clone()))
        }),
        git_email: account
            .as_ref()
            .and_then(|a| a.git_email.clone().or_else(|| a.email.clone())),
    };

    let resolved = ResolvedRepoAccount {
        account,
        source,
        local_git_name,
        local_git_email,
    };
    Ok((resolved, auth))
}

fn effective_tokens_for_auth(
    state: &State<'_, AppState>,
    auth: &GitAuthContext,
) -> Result<ProviderTokens, AppError> {
    let mut tokens = state.tokens.lock().map_err(lock_err)?.clone();
    if let Some(ref gh_tok) = auth.github_token {
        tokens.github = Some(gh_tok.clone());
    }
    Ok(tokens)
}

#[tauri::command]
pub async fn get_pr_context(state: State<'_, AppState>) -> Result<PrContext, AppError> {
    let repo = current_path(&state)?;
    let (_, auth) = resolve_repo_account_and_auth(&state, &repo).await?;
    let tokens = effective_tokens_for_auth(&state, &auth)?;
    blocking(move || Ok(pr::get_pr_context(&repo, &tokens))).await
}

#[tauri::command]
pub async fn list_pull_requests(
    state: State<'_, AppState>,
) -> Result<Vec<PullRequestItem>, AppError> {
    let repo = current_path(&state)?;
    let (_, auth) = resolve_repo_account_and_auth(&state, &repo).await?;
    let tokens = effective_tokens_for_auth(&state, &auth)?;
    blocking(move || pr::list_pull_requests(&repo, &tokens)).await
}

#[tauri::command]
pub async fn create_pull_request(
    state: State<'_, AppState>,
    request: CreatePrRequest,
) -> Result<CreatePrResult, AppError> {
    let repo = current_path(&state)?;
    let (_, auth) = resolve_repo_account_and_auth(&state, &repo).await?;
    let tokens = effective_tokens_for_auth(&state, &auth)?;
    blocking(move || pr::create_pull_request(&repo, &request, &tokens, Some(&auth))).await
}

#[tauri::command]
pub fn save_provider_token(
    state: State<'_, AppState>,
    provider: String,
    token: Option<String>,
) -> Result<(), AppError> {
    let mut tokens = state.tokens.lock().map_err(lock_err)?;
    tokens.set_token(&provider, token);
    tokens.save()
}

#[tauri::command]
pub async fn list_providers(state: State<'_, AppState>) -> Result<Vec<ProviderSummary>, AppError> {
    // Snapshot keyring/config state quickly, then check gh CLI off the main thread.
    let (gh_accounts, cid_info) = {
        let mgr = state.providers.lock().map_err(lock_err)?;
        (
            mgr.list_connected_accounts_for_provider("github"),
            mgr.resolve_github_client_id(None),
        )
    };
    let primary_gh = gh_accounts
        .iter()
        .find(|a| a.is_default)
        .or_else(|| gh_accounts.first())
        .cloned();
    blocking(move || {
        let (gh_avail, gh_auth, gh_user, gh_cli_accounts) = check_gh_cli_status_detailed();
        let github = ProviderSummary {
            id: "github".into(),
            name: "GitHub".into(),
            supported: true,
            connected: !gh_accounts.is_empty(),
            account: primary_gh,
            accounts: gh_accounts,
            gh_cli_available: gh_avail,
            gh_cli_authenticated: gh_auth,
            gh_cli_user: gh_user,
            gh_cli_accounts,
            has_oauth_client_id: cid_info.is_some(),
            oauth_client_id_source: cid_info.map(|(_, src)| src.to_string()),
        };
        let gitlab = ProviderSummary {
            id: "gitlab".into(),
            name: "GitLab".into(),
            supported: false,
            connected: false,
            account: None,
            accounts: Vec::new(),
            gh_cli_available: false,
            gh_cli_authenticated: false,
            gh_cli_user: None,
            gh_cli_accounts: Vec::new(),
            has_oauth_client_id: false,
            oauth_client_id_source: None,
        };
        let bitbucket = ProviderSummary {
            id: "bitbucket".into(),
            name: "Bitbucket".into(),
            supported: false,
            connected: false,
            account: None,
            accounts: Vec::new(),
            gh_cli_available: false,
            gh_cli_authenticated: false,
            gh_cli_user: None,
            gh_cli_accounts: Vec::new(),
            has_oauth_client_id: false,
            oauth_client_id_source: None,
        };
        Ok(vec![github, gitlab, bitbucket])
    })
    .await
}

#[tauri::command]
pub fn list_accounts(state: State<'_, AppState>) -> Result<Vec<ProviderAccount>, AppError> {
    let mgr = state.providers.lock().map_err(lock_err)?;
    Ok(mgr.list_accounts())
}

#[tauri::command]
pub fn create_generic_account(
    state: State<'_, AppState>,
    request: CreateGenericAccountRequest,
) -> Result<ProviderAccount, AppError> {
    let mut mgr = state.providers.lock().map_err(lock_err)?;
    mgr.create_generic_account(request)
}

#[tauri::command]
pub fn update_account_profile(
    state: State<'_, AppState>,
    account_id: String,
    patch: AccountProfileUpdate,
) -> Result<ProviderAccount, AppError> {
    let mut mgr = state.providers.lock().map_err(lock_err)?;
    mgr.update_account_profile(&account_id, patch)
}

#[tauri::command]
pub fn set_default_account(
    state: State<'_, AppState>,
    account_id: String,
) -> Result<(), AppError> {
    let mut mgr = state.providers.lock().map_err(lock_err)?;
    mgr.set_default_account(&account_id)
}

#[tauri::command]
pub fn remove_account(state: State<'_, AppState>, account_id: String) -> Result<(), AppError> {
    let mut mgr = state.providers.lock().map_err(lock_err)?;
    mgr.remove_account(&account_id)
}

#[tauri::command]
pub fn list_ssh_keys() -> Vec<SshKeyCandidate> {
    do_list_ssh_keys()
}

#[tauri::command]
pub async fn get_repo_account(state: State<'_, AppState>) -> Result<ResolvedRepoAccount, AppError> {
    let repo = current_path(&state)?;
    let (resolved, _) = resolve_repo_account_and_auth(&state, &repo).await?;
    Ok(resolved)
}

#[tauri::command]
pub async fn set_repo_account(
    state: State<'_, AppState>,
    account_id: Option<String>,
    sync_git_config: Option<bool>,
) -> Result<ResolvedRepoAccount, AppError> {
    let repo = current_path(&state)?;
    let repo_str = repo.to_string_lossy().into_owned();
    {
        let mut mgr = state.providers.lock().map_err(lock_err)?;
        mgr.bind_repo_account(&repo_str, account_id.as_deref())?;
    }
    let (resolved, auth) = resolve_repo_account_and_auth(&state, &repo).await?;
    if sync_git_config.unwrap_or(false) {
        let repo_sync = repo.clone();
        let gname = auth.git_name.clone();
        let gemail = auth.git_email.clone();
        blocking(move || sync_local_git_identity(&repo_sync, gname.as_deref(), gemail.as_deref()))
            .await?;
        let (reloaded, _) = resolve_repo_account_and_auth(&state, &repo).await?;
        return Ok(reloaded);
    }
    Ok(resolved)
}

#[tauri::command]
pub async fn sync_repo_account_to_git_config(
    state: State<'_, AppState>,
) -> Result<ResolvedRepoAccount, AppError> {
    let repo = current_path(&state)?;
    let (_, auth) = resolve_repo_account_and_auth(&state, &repo).await?;
    let repo_sync = repo.clone();
    blocking(move || {
        sync_local_git_identity(&repo_sync, auth.git_name.as_deref(), auth.git_email.as_deref())
    })
    .await?;
    let (resolved, _) = resolve_repo_account_and_auth(&state, &repo).await?;
    Ok(resolved)
}

#[tauri::command]
pub fn get_provider_preferences(state: State<'_, AppState>) -> Result<ProviderPreferences, AppError> {
    let mgr = state.providers.lock().map_err(lock_err)?;
    Ok(mgr.preferences())
}

#[tauri::command]
pub fn set_github_client_id(
    state: State<'_, AppState>,
    client_id: Option<String>,
) -> Result<(), AppError> {
    let mut mgr = state.providers.lock().map_err(lock_err)?;
    mgr.set_github_client_id(client_id)
}

#[tauri::command]
pub fn set_clone_preferences(
    state: State<'_, AppState>,
    default_clone_dir: Option<String>,
    preferred_protocol: Option<String>,
) -> Result<(), AppError> {
    let mut mgr = state.providers.lock().map_err(lock_err)?;
    mgr.set_clone_preferences(default_clone_dir, preferred_protocol)
}

#[tauri::command]
pub async fn connect_provider_pat(
    state: State<'_, AppState>,
    provider: String,
    token: String,
) -> Result<ProviderAccount, AppError> {
    if provider != "github" {
        return Err(AppError::GitFailed {
            stderr: format!("Provider '{provider}' is not supported yet."),
        });
    }
    let clean_token = token.trim().to_string();
    let tok_for_api = clean_token.clone();
    let account = blocking(move || GitHubProvider.validate_token(&tok_for_api, "pat")).await?;

    let mut mgr = state.providers.lock().map_err(lock_err)?;
    mgr.save_connected_account(&provider, &clean_token, account)
}

#[tauri::command]
pub async fn connect_github_gh_cli(
    state: State<'_, AppState>,
    username: Option<String>,
) -> Result<ProviderAccount, AppError> {
    let (token, account) = blocking(move || import_gh_cli_token_for(username.as_deref())).await?;
    let mut mgr = state.providers.lock().map_err(lock_err)?;
    mgr.save_connected_account("github", &token, account)
}

#[tauri::command]
pub async fn start_github_device_flow(
    state: State<'_, AppState>,
    client_id: Option<String>,
) -> Result<DeviceFlowStart, AppError> {
    let resolved_cid = {
        let mut mgr = state.providers.lock().map_err(lock_err)?;
        if let Some(ref cid) = client_id {
            if !cid.trim().is_empty() {
                let _ = mgr.set_github_client_id(Some(cid.trim().to_string()));
            }
        }
        mgr.resolve_github_client_id(client_id.as_deref())
            .map(|(id, _)| id)
            .ok_or_else(|| AppError::GitFailed {
                stderr: format!(
                    "No GitHub OAuth Client ID configured. Enter one below or set {}.",
                    crate::providers::GITHUB_CLIENT_ID_ENV
                ),
            })?
    };

    blocking(move || start_device_flow(&resolved_cid)).await
}

#[tauri::command]
pub async fn poll_github_device_flow(
    state: State<'_, AppState>,
    device_code: String,
    client_id: Option<String>,
) -> Result<DeviceFlowPollResult, AppError> {
    let resolved_cid = {
        let mgr = state.providers.lock().map_err(lock_err)?;
        mgr.resolve_github_client_id(client_id.as_deref())
            .map(|(id, _)| id)
            .ok_or_else(|| AppError::GitFailed {
                stderr: "GitHub OAuth Client ID is missing.".into(),
            })?
    };

    let outcome = blocking(move || poll_device_flow_raw(&resolved_cid, &device_code)).await?;
    match outcome {
        RawDevicePoll::Pending => Ok(build_poll_result("pending", None, None, None)),
        RawDevicePoll::SlowDown(interval) => Ok(build_poll_result("slow_down", Some(interval), None, None)),
        RawDevicePoll::Expired => Ok(build_poll_result(
            "expired",
            None,
            None,
            Some("Device code expired. Start again to get a new code.".into()),
        )),
        RawDevicePoll::Denied => Ok(build_poll_result(
            "denied",
            None,
            None,
            Some("Authorization was cancelled in GitHub.".into()),
        )),
        RawDevicePoll::Error(msg) => Ok(build_poll_result("error", None, None, Some(msg))),
        RawDevicePoll::Authorized(access_token) => {
            let tok_for_api = access_token.clone();
            let account = blocking(move || GitHubProvider.validate_token(&tok_for_api, "oauth_device")).await?;
            let saved = {
                let mut mgr = state.providers.lock().map_err(lock_err)?;
                mgr.save_connected_account("github", &access_token, account)?
            };
            Ok(build_poll_result("authorized", None, Some(saved), None))
        }
    }
}

#[tauri::command]
pub fn disconnect_provider(
    state: State<'_, AppState>,
    provider: String,
    account_id: Option<String>,
) -> Result<(), AppError> {
    {
        let mut mgr = state.providers.lock().map_err(lock_err)?;
        if let Some(id) = account_id.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
            mgr.remove_account(id)?;
        } else {
            mgr.disconnect(&provider)?;
        }
    }
    if provider == "github" && account_id.is_none() {
        if let Ok(mut tokens) = state.tokens.lock() {
            tokens.set_token("github", None);
            let _ = tokens.save();
        }
    }
    Ok(())
}

#[tauri::command]
pub async fn list_provider_repos(
    state: State<'_, AppState>,
    provider: String,
    account_id: Option<String>,
) -> Result<Vec<RemoteRepository>, AppError> {
    if provider != "github" {
        return Err(AppError::GitFailed {
            stderr: format!("Provider '{provider}' is not supported yet."),
        });
    }
    let (token, viewer_login) = {
        let mgr = state.providers.lock().map_err(lock_err)?;
        if let Some(id) = account_id.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
            let tok = mgr.get_token_for_account(id).ok_or_else(|| AppError::GitFailed {
                stderr: "Selected GitHub account is not connected.".into(),
            })?;
            let login = mgr.get_account_by_id(id).map(|a| a.username);
            (tok, login)
        } else {
            let tok = mgr.get_token("github").ok_or_else(|| AppError::GitFailed {
                stderr: "GitHub is not connected. Connect your account first.".into(),
            })?;
            let login = mgr.get_account("github").map(|a| a.username);
            (tok, login)
        }
    };
    blocking(move || GitHubProvider.list_repositories(&token, viewer_login.as_deref())).await
}

#[tauri::command]
pub async fn clone_repository(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    request: CloneRepoRequest,
) -> Result<CloneRepoResult, AppError> {
    let (resolved_account_id, github_token, ssh_key_path) = {
        let mgr = state.providers.lock().map_err(lock_err)?;
        if let Some(ref id) = request.account_id.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
            let acc = mgr.get_account_by_id(id);
            let tok = acc
                .as_ref()
                .filter(|a| a.provider == "github")
                .and_then(|a| mgr.get_token_for_account(&a.id));
            let ssh = acc.as_ref().and_then(|a| a.ssh_key_path.clone());
            (acc.map(|a| a.id), tok, ssh)
        } else if request.provider.as_deref() == Some("github") {
            let acc = mgr.get_account("github");
            let tok = acc.as_ref().and_then(|a| mgr.get_token_for_account(&a.id));
            let ssh = acc.as_ref().and_then(|a| a.ssh_key_path.clone());
            (acc.map(|a| a.id), tok, ssh)
        } else {
            let acc = mgr.get_account("github");
            let tok = acc.as_ref().and_then(|a| mgr.get_token_for_account(&a.id));
            let ssh = acc.as_ref().and_then(|a| a.ssh_key_path.clone());
            (None, tok, ssh)
        }
    };
    let dest_parent = request.destination_parent.clone();
    let app_for_progress = app.clone();
    let result = blocking(move || {
        do_clone_repository(&request, github_token.as_deref(), ssh_key_path.as_deref(), |line| {
            let _ = app_for_progress.emit("clone-progress", line);
        })
    })
    .await?;

    if let Ok(mut mgr) = state.providers.lock() {
        let _ = mgr.set_clone_preferences(Some(dest_parent), None);
        if let Some(acc_id) = resolved_account_id {
            let _ = mgr.bind_repo_account(&result.path, Some(&acc_id));
        }
    }

    Ok(result)
}

#[tauri::command]
pub fn open_external_url(url: String) -> Result<(), AppError> {
    do_open_external_url(&url)
}

#[tauri::command]
pub fn get_undo_state(state: State<'_, AppState>) -> Result<UndoState, AppError> {
    let u = state.undo_stack.lock().map_err(lock_err)?;
    let r = state.redo_stack.lock().map_err(lock_err)?;
    Ok(UndoState {
        can_undo: !u.is_empty(),
        can_redo: !r.is_empty(),
        undo_label: u.last().map(|e| e.label.clone()),
        redo_label: r.last().map(|e| e.label.clone()),
    })
}

#[tauri::command]
pub async fn undo_action(state: State<'_, AppState>) -> Result<String, AppError> {
    let repo = current_path(&state)?;
    let entry = state.undo_stack.lock().map_err(lock_err)?.pop().ok_or_else(|| AppError::GitFailed {
        stderr: "Nothing to undo".into(),
    })?;
    let e_clone = entry.clone();
    blocking(move || {
        if e_clone.is_head_branch {
            run_git_write(&repo, &["reset", "--mixed", &e_clone.before_sha])?;
        } else {
            run_git_write(&repo, &["update-ref", &e_clone.ref_name, &e_clone.before_sha])?;
        }
        Ok(())
    })
    .await?;
    let label = entry.label.clone();
    if let Ok(mut r) = state.redo_stack.lock() {
        r.push(entry);
    }
    Ok(label)
}

#[tauri::command]
pub async fn redo_action(state: State<'_, AppState>) -> Result<String, AppError> {
    let repo = current_path(&state)?;
    let entry = state.redo_stack.lock().map_err(lock_err)?.pop().ok_or_else(|| AppError::GitFailed {
        stderr: "Nothing to redo".into(),
    })?;
    let e_clone = entry.clone();
    blocking(move || {
        if e_clone.is_head_branch {
            run_git_write(&repo, &["reset", "--mixed", &e_clone.after_sha])?;
        } else {
            run_git_write(&repo, &["update-ref", &e_clone.ref_name, &e_clone.after_sha])?;
        }
        Ok(())
    })
    .await?;
    let label = entry.label.clone();
    if let Ok(mut u) = state.undo_stack.lock() {
        u.push(entry);
    }
    Ok(label)
}

#[tauri::command]
pub fn get_ai_config(state: State<'_, AppState>) -> Result<AiConfigView, AppError> {
    let mgr = state.ai.lock().map_err(lock_err)?;
    Ok(mgr.view())
}

#[tauri::command]
pub fn save_ai_config(
    state: State<'_, AppState>,
    update: AiConfigUpdate,
) -> Result<AiConfigView, AppError> {
    let mut mgr = state.ai.lock().map_err(lock_err)?;
    mgr.update(update)
}

#[tauri::command]
pub fn clear_ai_api_key(
    state: State<'_, AppState>,
    provider: String,
) -> Result<AiConfigView, AppError> {
    let mgr = state.ai.lock().map_err(lock_err)?;
    mgr.clear_api_key(&provider)
}

#[tauri::command]
pub async fn test_ai_config(
    state: State<'_, AppState>,
    update: Option<AiConfigUpdate>,
) -> Result<String, AppError> {
    let (config, api_key) = {
        let mgr = state.ai.lock().map_err(lock_err)?;
        if let Some(u) = update {
            let provider = u.provider.trim().to_ascii_lowercase();
            let resolved_key = u
                .api_key
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(String::from)
                .or_else(|| mgr.resolve_api_key(&provider).map(|(k, _)| k));
            let cfg = AiConfig {
                provider,
                model: u.model.trim().to_string(),
                base_url: u.base_url.map(|s| s.trim().to_string()).filter(|s| !s.is_empty()),
                style: u.style,
                language: u.language,
                custom_instructions: u.custom_instructions,
            };
            (cfg, resolved_key)
        } else {
            let cfg = mgr.config();
            let key = mgr.resolve_api_key(&cfg.provider).map(|(k, _)| k);
            (cfg, key)
        }
    };

    blocking(move || do_test_ai_connection(&config, api_key.as_deref())).await
}

#[tauri::command]
pub async fn generate_ai_commit_message(
    state: State<'_, AppState>,
    amend: bool,
) -> Result<CommitMessageParts, AppError> {
    let repo = current_path(&state)?;
    let (config, api_key) = {
        let mgr = state.ai.lock().map_err(lock_err)?;
        let cfg = mgr.config();
        let key = mgr.resolve_api_key(&cfg.provider).map(|(k, _)| k);
        (cfg, key)
    };

    blocking(move || {
        let ctx = collect_commit_diff_context(&repo, amend)?;
        do_generate_commit_message(&config, api_key.as_deref(), &ctx)
    })
    .await
}

/// Builds the managed state, loading recents from the app data dir.
pub fn build_state(app: &tauri::App) -> AppState {
    let dir = app.path().app_data_dir().unwrap_or_else(|_| PathBuf::from("."));
    AppState {
        repo: Mutex::new(None),
        recent: Mutex::new(RecentRepos::load(&dir)),
        open_ticket: AtomicU64::new(0),
        merge_session: Mutex::new(None),
        conflict_files: Mutex::new(Vec::new()),
        tokens: Mutex::new(ProviderTokens::load(&dir)),
        providers: Mutex::new(ProviderManager::load(&dir)),
        ai: Mutex::new(AiConfigManager::load(&dir)),
        undo_stack: Mutex::new(Vec::new()),
        redo_stack: Mutex::new(Vec::new()),
    }
}
