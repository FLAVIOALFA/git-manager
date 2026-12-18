// Mirror of the Rust DTOs (snake_case, exactly as serialized).
export type RefKind = "local" | "remote" | "tag";

export interface Commit {
  sha: string;
  parents: string[];
  author_name: string;
  author_email: string;
  date: string;
  subject: string;
}

export interface LaneRef {
  lane: number;
  color: number;
}

export interface GraphRow {
  sha: string;
  lane: number;
  color: number;
  incoming: LaneRef[];
  outgoing: LaneRef[];
  through: LaneRef[];
  is_merge: boolean;
}

export interface RefInfo {
  name: string;
  kind: RefKind;
  sha: string;
  is_head: boolean;
}

export interface GraphRowDto {
  commit: Commit;
  row: GraphRow;
  refs: RefInfo[];
}

export interface GraphPage {
  rows: GraphRowDto[];
  next_offset: number;
  done: boolean;
}

export interface FileChange {
  path: string;
  old_path: string | null;
  /** One of A, M, D, R. */
  status: string;
  additions: number | null;
  deletions: number | null;
}

export interface CommitDetail {
  commit: Commit;
  body: string;
  files: FileChange[];
}

export interface FileDiff {
  binary: boolean;
  text: string;
}

export interface HeadState {
  branch: string | null;
  sha: string | null;
}

export interface RepoInfo {
  path: string;
  name: string;
  head: HeadState;
}

export interface WorkingStatus {
  modified: number;
  added: number;
  deleted: number;
}

export interface WorkingFile {
  path: string;
  old_path: string | null;
  status: string;
  is_untracked: boolean;
}

export interface WorkingTreeDetail {
  unstaged: WorkingFile[];
  staged: WorkingFile[];
  conflicted: WorkingFile[];
  ahead: number;
  behind: number;
  merge_in_progress: boolean;
  rebase_in_progress: boolean;
  cherry_pick_in_progress: boolean;
}

export interface StashEntry {
  index: number;
  sha: string;
  message: string;
  date: string;
}

export interface CommitMessageParts {
  summary: string;
  description: string;
}

export type MergeOutcome =
  | {
      status: "merged";
      commit_sha: string;
      target_branch: string;
      source_branch: string;
      fast_forward: boolean;
      used_worktree: boolean;
    }
  | {
      status: "conflicts";
      source_branch: string;
      target_branch: string;
      files: string[];
      used_worktree: boolean;
    };

export interface ConflictFileEntry {
  path: string;
  resolved: boolean;
}

export interface ConflictState {
  active: boolean;
  mode: string;
  source_label: string;
  target_label: string;
  used_worktree: boolean;
  files: ConflictFileEntry[];
}

export interface ConflictCommitInfo {
  sha: string;
  short_sha: string;
  author_name: string;
  author_email: string;
  date: string;
  subject: string;
}

export type ConflictSegment =
  | { kind: "common"; lines: string[] }
  | {
      kind: "conflict";
      id: number;
      ours: string[];
      base: string[] | null;
      theirs: string[];
      ours_label: string;
      theirs_label: string;
      ours_commit?: ConflictCommitInfo | null;
      theirs_commit?: ConflictCommitInfo | null;
    };

export interface ConflictFileDetail {
  path: string;
  ours_text: string;
  theirs_text: string;
  base_text: string;
  working_text: string;
  segments: ConflictSegment[];
  conflict_count: number;
  is_binary: boolean;
}

export interface RemoteRepoInfo {
  remote_name: string;
  provider: string;
  full_name: string;
  url: string;
}

export interface PrTemplate {
  name: string;
  path: string;
  content: string;
}

export interface ConfiguredTokens {
  github: boolean;
  gitlab: boolean;
  bitbucket: boolean;
}

export interface PrContext {
  remotes: RemoteRepoInfo[];
  detected_provider: string;
  templates: PrTemplate[];
  gh_available: boolean;
  gh_authenticated: boolean;
  gh_user: string | null;
  configured_tokens: ConfiguredTokens;
}

export interface PullRequestItem {
  number: number;
  title: string;
  state: string;
  is_draft: boolean;
  url: string;
  author: string;
  head_branch: string;
  base_branch: string;
  updated_at: string;
}

export interface CreatePrRequest {
  provider: string;
  from_repo: string;
  from_branch: string;
  to_repo: string;
  to_branch: string;
  title: string;
  description: string;
  draft: boolean;
}

export interface CreatePrResult {
  number: number | null;
  url: string;
  title: string;
}

export interface ProviderAccount {
  id: string;
  provider: string;
  username: string;
  display_name: string | null;
  email: string | null;
  avatar_url: string | null;
  profile_url: string | null;
  auth_method: "oauth_device" | "pat" | "gh_cli" | "local" | string;
  scopes: string[];
  label?: string | null;
  color?: string | null;
  git_name?: string | null;
  git_email?: string | null;
  ssh_key_path?: string | null;
  is_default?: boolean;
}

export interface AccountProfileUpdate {
  label?: string | null;
  color?: string | null;
  git_name?: string | null;
  git_email?: string | null;
  ssh_key_path?: string | null;
  is_default?: boolean | null;
}

export interface CreateGenericAccountRequest {
  label: string;
  color?: string | null;
  git_name: string;
  git_email: string;
  ssh_key_path?: string | null;
  is_default?: boolean | null;
}

export type RepoAccountSource = "explicit" | "auto_remote" | "auto_email" | "default" | "none";

export interface ResolvedRepoAccount {
  account: ProviderAccount | null;
  source: RepoAccountSource;
  local_git_name: string | null;
  local_git_email: string | null;
}

export interface SshKeyCandidate {
  name: string;
  path: string;
}

export interface GhCliAccount {
  username: string;
  active: boolean;
}

export interface ProviderSummary {
  id: string;
  name: string;
  supported: boolean;
  connected: boolean;
  account: ProviderAccount | null;
  accounts?: ProviderAccount[];
  gh_cli_available: boolean;
  gh_cli_authenticated: boolean;
  gh_cli_user: string | null;
  gh_cli_accounts?: GhCliAccount[];
  has_oauth_client_id: boolean;
  oauth_client_id_source: string | null;
}

export interface ProviderPreferences {
  github_client_id: string | null;
  default_clone_dir: string | null;
  preferred_clone_protocol: "https" | "ssh" | string;
}

export interface RemoteRepository {
  id: string;
  name: string;
  full_name: string;
  owner: string;
  owner_avatar_url: string | null;
  owner_type: string;
  description: string | null;
  private: boolean;
  fork: boolean;
  archived: boolean;
  default_branch: string;
  clone_url: string;
  ssh_url: string;
  html_url: string;
  language: string | null;
  stargazers_count: number;
  updated_at: string;
  is_owner: boolean;
}

export interface DeviceFlowStart {
  device_code: string;
  user_code: string;
  verification_uri: string;
  expires_in: number;
  interval: number;
}

export interface DeviceFlowPollResult {
  status: "pending" | "slow_down" | "authorized" | "expired" | "denied" | "error";
  interval: number | null;
  account: ProviderAccount | null;
  message: string | null;
}

export interface CloneRepoRequest {
  provider: string | null;
  account_id?: string | null;
  url: string;
  destination_parent: string;
  folder_name: string;
}

export interface CloneRepoResult {
  path: string;
  name: string;
}

export interface UndoState {
  can_undo: boolean;
  can_redo: boolean;
  undo_label: string | null;
  redo_label: string | null;
}

export type AiProviderKind =
  | "openai"
  | "gemini"
  | "anthropic"
  | "ollama"
  | "openai_compatible";

export type AiCommitStyle = "conventional" | "simple" | "free";
export type AiCommitLanguage = "auto" | "es" | "en";

export interface AiConfigView {
  provider: AiProviderKind | string;
  model: string;
  base_url: string | null;
  style: AiCommitStyle | string;
  language: AiCommitLanguage | string;
  custom_instructions: string | null;
  has_api_key: boolean;
  api_key_source: "keyring" | "env" | null;
  configured: boolean;
  provider_keys: Record<string, "keyring" | "env" | string>;
}

export interface AiConfigUpdate {
  provider: string;
  model: string;
  base_url?: string | null;
  style: string;
  language: string;
  custom_instructions?: string | null;
  api_key?: string | null;
}

/** Payload serialized by the Rust `AppError` (`#[serde(tag="code", content="detail")]`). */
export type AppErrorPayload =
  | { code: "NotARepo" }
  | { code: "GitNotFound" }
  | { code: "GitFailed"; detail: { stderr: string } };

export type AppErrorCode = AppErrorPayload["code"];

export interface AppError extends Error {
  code: AppErrorCode | "Unknown";
  detail?: { stderr: string };
}
