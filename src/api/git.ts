import { invoke } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import type {
  AppError,
  CloneRepoRequest,
  CloneRepoResult,
  CommitDetail,
  CommitMessageParts,
  ConflictFileDetail,
  ConflictState,
  CreatePrRequest,
  CreatePrResult,
  DeviceFlowPollResult,
  DeviceFlowStart,
  FileDiff,
  GraphPage,
  HeadState,
  MergeOutcome,
  PrContext,
  ProviderAccount,
  ProviderPreferences,
  ProviderSummary,
  PullRequestItem,
  RefInfo,
  RemoteRepository,
  RepoInfo,
  StashEntry,
  UndoState,
  WorkingStatus,
  WorkingTreeDetail,
} from "./types";

export function toAppError(raw: unknown): AppError {
  const p = raw as { code?: unknown; detail?: unknown } | null;
  if (p && typeof p === "object" && typeof p.code === "string") {
    const err = new Error(p.code) as AppError;
    err.code = p.code as AppError["code"];
    err.detail = p.detail as AppError["detail"];
    return err;
  }
  const err = new Error(typeof raw === "string" ? raw : String(raw)) as AppError;
  err.code = "Unknown";
  return err;
}

async function call<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  try {
    return await invoke<T>(cmd, args);
  } catch (e) {
    throw toAppError(e);
  }
}

export function describeError(e: unknown): string {
  const err = e instanceof Error && "code" in e ? (e as AppError) : toAppError(e);
  switch (err.code) {
    case "NotARepo":
      return "This folder is not a Git repository";
    case "GitNotFound":
      return "Git was not found. Install it from https://git-scm.com and restart the application.";
    case "GitFailed":
      return err.detail?.stderr?.trim() || "Git failed to execute the operation.";
    default:
      return err.message || "Unknown error";
  }
}

export const openRepo = (path: string) => call<RepoInfo>("open_repo", { path });
export const listRecentRepos = () => call<string[]>("list_recent_repos");
export const getHead = () => call<HeadState>("get_head");
export const getRefs = () => call<RefInfo[]>("get_refs");
export const getGraph = (offset: number, limit: number) =>
  call<GraphPage>("get_graph", { offset, limit });
export const getCommit = (sha: string) => call<CommitDetail>("get_commit", { sha });
export const getDiff = (sha: string, path: string) =>
  call<FileDiff>("get_diff", { sha, path });
export const getStatus = () => call<WorkingStatus>("get_status");

// Working tree & staging
export const getWorkingDetail = () => call<WorkingTreeDetail>("get_working_detail");
export const getWorkingDiff = (path: string, staged: boolean, isUntracked: boolean) =>
  call<FileDiff>("get_working_diff", { path, staged, isUntracked });
export const stageFile = (path: string) => call<void>("stage_file", { path });
export const stageAll = () => call<void>("stage_all");
export const unstageFile = (path: string) => call<void>("unstage_file", { path });
export const unstageAll = () => call<void>("unstage_all");
export const discardFile = (path: string, isUntracked: boolean) =>
  call<void>("discard_file", { path, isUntracked });
export const applyHunk = (patch: string, reverse: boolean) =>
  call<void>("apply_hunk", { patch, reverse });
export const discardHunk = (patch: string) => call<void>("discard_hunk", { patch });
export const commitChanges = (summary: string, description: string, amend: boolean) =>
  call<string>("commit_changes", { summary, description, amend });
export const getLastCommitMessage = () =>
  call<CommitMessageParts>("get_last_commit_message");

// Branch, remote, stash & commit operations
export const checkoutBranch = (name: string, isRemote: boolean) =>
  call<void>("checkout_branch", { name, isRemote });
export const createBranch = (name: string, startPoint?: string | null, checkout = true) =>
  call<void>("create_branch", { name, startPoint: startPoint ?? null, checkout });
export const deleteBranch = (name: string, force = false) =>
  call<void>("delete_branch", { name, force });
export const renameBranch = (oldName: string, newName: string) =>
  call<void>("rename_branch", { oldName, newName });
export const fetchAll = () => call<string>("fetch_all");
export const pullCurrent = (rebase = false) => call<string>("pull_current", { rebase });
export const pullBranch = (branch: string) => call<string>("pull_branch", { branch });
export const pushCurrent = (forceWithLease = false) =>
  call<string>("push_current", { forceWithLease });
export const listStashes = () => call<StashEntry[]>("list_stashes");
export const stashSave = (message?: string | null) =>
  call<void>("stash_save", { message: message ?? null });
export const stashPop = (index?: number | null) =>
  call<void>("stash_pop", { index: index ?? null });
export const stashApply = (index: number) => call<void>("stash_apply", { index });
export const stashDrop = (index: number) => call<void>("stash_drop", { index });
export const resetBranch = (target: string, mode: "soft" | "mixed" | "hard") =>
  call<void>("reset_branch", { target, mode });
export const cherryPick = (sha: string) => call<void>("cherry_pick", { sha });
export const revertCommit = (sha: string) => call<void>("revert_commit", { sha });
export const createTag = (name: string, target: string) =>
  call<void>("create_tag", { name, target });
export const deleteTag = (name: string) => call<void>("delete_tag", { name });

// Drag & Drop Merge / Rebase & 3-Way Conflicts
export const mergeBranches = (source: string, target: string) =>
  call<MergeOutcome>("merge_branches", { source, target });
export const rebaseBranches = (source: string, onto: string) =>
  call<MergeOutcome>("rebase_branches", { source, onto });
export const getConflictState = () => call<ConflictState>("get_conflict_state");
export const getConflictFile = (path: string) =>
  call<ConflictFileDetail>("get_conflict_file", { path });
export const resolveConflictFile = (path: string, content: string) =>
  call<void>("resolve_conflict_file", { path, content });
export const resolveConflictBinary = (path: string, side: "ours" | "theirs") =>
  call<void>("resolve_conflict_binary", { path, side });
export const completeMerge = (commitMessage?: string | null) =>
  call<string>("complete_merge", { commitMessage: commitMessage ?? null });
export const abortMerge = () => call<void>("abort_merge");

// Pull Requests & Provider Settings
export const getPrContext = () => call<PrContext>("get_pr_context");
export const listPullRequests = () => call<PullRequestItem[]>("list_pull_requests");
export const createPullRequest = (request: CreatePrRequest) =>
  call<CreatePrResult>("create_pull_request", { request });
export const saveProviderToken = (provider: string, token: string | null) =>
  call<void>("save_provider_token", { provider, token });

// Provider Connections & Remote Repositories
export const listProviders = () => call<ProviderSummary[]>("list_providers");
export const getProviderPreferences = () =>
  call<ProviderPreferences>("get_provider_preferences");
export const setGithubClientId = (clientId: string | null) =>
  call<void>("set_github_client_id", { clientId });
export const setClonePreferences = (
  defaultCloneDir: string | null,
  preferredProtocol: string | null,
) => call<void>("set_clone_preferences", { defaultCloneDir, preferredProtocol });
export const connectProviderPat = (provider: string, token: string) =>
  call<ProviderAccount>("connect_provider_pat", { provider, token });
export const connectGithubGhCli = () =>
  call<ProviderAccount>("connect_github_gh_cli");
export const startGithubDeviceFlow = (clientId?: string | null) =>
  call<DeviceFlowStart>("start_github_device_flow", { clientId: clientId ?? null });
export const pollGithubDeviceFlow = (deviceCode: string, clientId?: string | null) =>
  call<DeviceFlowPollResult>("poll_github_device_flow", {
    deviceCode,
    clientId: clientId ?? null,
  });
export const disconnectProvider = (provider: string) =>
  call<void>("disconnect_provider", { provider });
export const listProviderRepos = (provider: string) =>
  call<RemoteRepository[]>("list_provider_repos", { provider });
export const cloneRepository = (request: CloneRepoRequest) =>
  call<CloneRepoResult>("clone_repository", { request });
export const openExternalUrl = (url: string) =>
  call<void>("open_external_url", { url });

// Undo / Redo
export const getUndoState = () => call<UndoState>("get_undo_state");
export const undoAction = () => call<string>("undo_action");
export const redoAction = () => call<string>("redo_action");

export async function pickFolder(): Promise<string | null> {
  const r = await open({ directory: true, multiple: false });
  return typeof r === "string" ? r : null;
}
