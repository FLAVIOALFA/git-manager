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
