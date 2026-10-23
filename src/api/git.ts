import { invoke } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import type {
  AppError,
  CommitDetail,
  FileDiff,
  GraphPage,
  HeadState,
  RefInfo,
  RepoInfo,
  WorkingStatus,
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
      return "La carpeta no es un repositorio Git";
    case "GitNotFound":
      return "No se encontró Git. Instálalo desde https://git-scm.com y reinicia la aplicación.";
    case "GitFailed":
      return err.detail?.stderr?.trim() || "Git falló al ejecutar la operación.";
    default:
      return err.message || "Error desconocido";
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

export async function pickFolder(): Promise<string | null> {
  const r = await open({ directory: true, multiple: false });
  return typeof r === "string" ? r : null;
}
