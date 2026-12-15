import { create } from "zustand";
import * as api from "../api/git";
import type {
  AiConfigView,
  ConflictState,
  GraphPage,
  GraphRowDto,
  MergeOutcome,
  ProviderAccount,
  ProviderSummary,
  PullRequestItem,
  RefInfo,
  RefKind,
  RepoInfo,
  ResolvedRepoAccount,
  StashEntry,
  UndoState,
  WorkingTreeDetail,
} from "../api/types";

import type { HighlightTarget } from "../components/Graph/branchHighlight";

export const PAGE_SIZE = 500;
export const WIP_SHA = "__WIP__";

export const FAVORITE_BRANCHES_STORAGE_KEY = "kraken-clone:favorite-branches:v1";
export const FAVORITE_REPOS_STORAGE_KEY = "kraken-clone:favorite-repos:v1";
export const OPEN_TABS_STORAGE_KEY = "kraken-clone:open-tabs:v1";

interface PersistedSession {
  tabs: RepoTab[];
  activePath: string | null;
}

function loadFavoriteRepos(): string[] {
  try {
    const raw = window.localStorage.getItem(FAVORITE_REPOS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed)
      ? parsed.filter((x): x is string => typeof x === "string" && x.length > 0)
      : [];
  } catch {
    return [];
  }
}

function saveFavoriteRepos(paths: string[]): void {
  try {
    if (paths.length === 0) {
      window.localStorage.removeItem(FAVORITE_REPOS_STORAGE_KEY);
    } else {
      window.localStorage.setItem(FAVORITE_REPOS_STORAGE_KEY, JSON.stringify(paths));
    }
  } catch {
    // ignore storage quota errors
  }
}

function loadPersistedSession(): PersistedSession {
  try {
    const raw = window.localStorage.getItem(OPEN_TABS_STORAGE_KEY);
    if (!raw) return { tabs: [], activePath: null };
    const parsed = JSON.parse(raw) as Partial<PersistedSession> | null;
    if (!parsed || !Array.isArray(parsed.tabs)) return { tabs: [], activePath: null };
    const tabs = parsed.tabs.filter(
      (t): t is RepoTab =>
        Boolean(t) &&
        typeof t === "object" &&
        typeof t.path === "string" &&
        typeof t.name === "string" &&
        t.path.length > 0,
    );
    const activePath =
      typeof parsed.activePath === "string" && tabs.some((t) => t.path === parsed.activePath)
        ? parsed.activePath
        : (tabs[0]?.path ?? null);
    return { tabs, activePath };
  } catch {
    return { tabs: [], activePath: null };
  }
}

function savePersistedSession(tabs: RepoTab[], activePath: string | null): void {
  try {
    if (tabs.length === 0) {
      window.localStorage.removeItem(OPEN_TABS_STORAGE_KEY);
    } else {
      window.localStorage.setItem(
        OPEN_TABS_STORAGE_KEY,
        JSON.stringify({ tabs, activePath }),
      );
    }
  } catch {
    // ignore storage quota errors
  }
}

export function isNonFastForwardPushError(message: string): boolean {
  return /non-fast-forward|fetch first|updates were rejected because the (?:tip of your current branch is behind|remote contains work)/i.test(
    message,
  );
}

export function favoriteBranchKey(kind: RefKind, name: string): string {
  return `${kind}:${name}`;
}

function readFavoriteBranchesMap(): Record<string, string[]> {
  try {
    const raw = window.localStorage.getItem(FAVORITE_BRANCHES_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const out: Record<string, string[]> = {};
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      if (Array.isArray(v)) {
        out[k] = v.filter((x): x is string => typeof x === "string");
      }
    }
    return out;
  } catch {
    return {};
  }
}

export function loadFavoriteBranches(repoPath: string): string[] {
  return readFavoriteBranchesMap()[repoPath] ?? [];
}

function saveFavoriteBranches(repoPath: string, keys: string[]): void {
  try {
    const map = readFavoriteBranchesMap();
    if (keys.length === 0) {
      delete map[repoPath];
    } else {
      map[repoPath] = keys;
    }
    window.localStorage.setItem(FAVORITE_BRANCHES_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // ignore storage quota errors
  }
}

export const AUTO_FETCH_STORAGE_KEY = "kraken-clone:auto-fetch-interval-sec:v1";
export const DEFAULT_AUTO_FETCH_INTERVAL_SEC = 180;
export const AUTO_FETCH_OPTIONS: ReadonlyArray<{ value: number; label: string }> = [
  { value: 0, label: "Desactivado (manual)" },
  { value: 60, label: "Cada 1 minuto" },
  { value: 180, label: "Cada 3 minutos" },
  { value: 300, label: "Cada 5 minutos" },
  { value: 600, label: "Cada 10 minutos" },
  { value: 900, label: "Cada 15 minutos" },
];

export function formatAutoFetchInterval(seconds: number): string {
  if (seconds <= 0) return "Desactivado";
  const exact = AUTO_FETCH_OPTIONS.find((o) => o.value === seconds);
  if (exact) return exact.label;
  if (seconds < 60) return `Cada ${seconds} s`;
  const mins = Math.round(seconds / 60);
  return mins === 1 ? "Cada 1 minuto" : `Cada ${mins} minutos`;
}

function loadAutoFetchIntervalSec(): number {
  try {
    const raw = window.localStorage.getItem(AUTO_FETCH_STORAGE_KEY);
    if (raw === null) return DEFAULT_AUTO_FETCH_INTERVAL_SEC;
    const parsed = Number(raw);
    if (!Number.isFinite(parsed) || parsed < 0) return DEFAULT_AUTO_FETCH_INTERVAL_SEC;
    return Math.round(parsed);
  } catch {
    return DEFAULT_AUTO_FETCH_INTERVAL_SEC;
  }
}

export type SettingsTab = "github" | "generic" | "gitlab" | "bitbucket" | "ai" | "general";

export interface RepoTab {
  path: string;
  name: string;
}

export type ActiveDiffTarget =
  | { mode: "commit"; sha: string; path: string; oldPath?: string | null; status?: string }
  | { mode: "working"; path: string; staged: boolean; isUntracked: boolean; status?: string };

export interface DropActionPrompt {
  source: string;
  sourceKind: RefKind;
  target: string;
  targetKind: RefKind;
  x: number;
  y: number;
}

export type ToastKind = "ok" | "info" | "warn" | "error";

export interface ToastAction {
  label: string;
  href?: string;
  onClick?: () => void;
}

export interface ToastOptions {
  description?: string;
  linkUrl?: string;
  action?: ToastAction;
  /** Auto-dismiss duration in ms. 0 means persistent until dismissed manually. */
  durationMs?: number;
}

export interface ToastMessage {
  id: number;
  message: string;
  kind: ToastKind;
  description?: string;
  linkUrl?: string;
  action?: ToastAction;
  durationMs: number;
  createdAt: number;
}

export const MAX_VISIBLE_TOASTS = 3;

export const DEFAULT_TOAST_DURATION_MS: Record<ToastKind, number> = {
  ok: 4500,
  info: 4500,
  warn: 6000,
  error: 0,
};

interface RepoState {
  repo: RepoInfo | null;
  tabs: RepoTab[];
  refs: RefInfo[];
  rows: GraphRowDto[];
  done: boolean;
  selectedSha: string | null;
  scrollToSha: string | null;
  scrollNonce: number;
  filter: string;
  error: string | null;
  errorCode: string | null;
  loading: boolean;
  busyAction: string | null;
  nextOffset: number;
  epoch: number;

  working: WorkingTreeDetail | null;
  stashes: StashEntry[];
  pullRequests: PullRequestItem[];
  prLoading: boolean;
  undoState: UndoState;
  conflictState: ConflictState | null;
  conflictViewOpen: boolean;

  activeDiff: ActiveDiffTarget | null;
  dropAction: DropActionPrompt | null;
  prModal: { open: boolean; fromBranch?: string; toBranch?: string } | null;
  pinnedHighlight: HighlightTarget | null;
  favoriteBranches: string[];
  favoriteRepos: string[];
  settingsOpen: boolean;
  settingsTab: SettingsTab;
  aiConfig: AiConfigView | null;
  cloneModalOpen: boolean;
  providers: ProviderSummary[];
  accounts: ProviderAccount[];
  repoAccount: ResolvedRepoAccount | null;
  providersLoading: boolean;
  toasts: ToastMessage[];
  autoFetchIntervalSec: number;
  autoFetching: boolean;
  lastFetchedAt: number | null;

  openRepo(path: string): Promise<void>;
  closeTab(path: string): Promise<void>;
  restoreSession(): Promise<void>;
  refreshRepo(opts?: { keepSelection?: boolean }): Promise<void>;
  refreshWorking(): Promise<void>;
  refreshPullRequests(): Promise<void>;
  refreshConflicts(): Promise<void>;
  autoFetch(): Promise<boolean>;
  setAutoFetchIntervalSec(seconds: number): void;
  markFetched(): void;
  loadMore(): Promise<void>;
  select(sha: string | null): void;
  setFilter(q: string): void;
  jumpToRef(name: string): Promise<void>;
  reset(): void;
  dismissError(): void;
  retry(): Promise<void>;

  openDiff(target: ActiveDiffTarget | null): void;
  setDropAction(prompt: DropActionPrompt | null): void;
  openPrModal(fromBranch?: string, toBranch?: string): void;
  closePrModal(): void;
  setPinnedHighlight(target: HighlightTarget | null): void;
  togglePinnedHighlight(target: HighlightTarget): void;
  toggleFavoriteBranch(kind: RefKind, name: string): void;
  toggleFavoriteRepo(path: string): void;
  setSettingsOpen(open: boolean, tab?: SettingsTab): void;
  refreshAiConfig(): Promise<AiConfigView | null>;
  setCloneModalOpen(open: boolean): void;
  refreshProviders(): Promise<void>;
  refreshRepoAccount(): Promise<void>;
  setRepoAccount(accountId: string | null, syncGitConfig?: boolean): Promise<void>;
  syncRepoAccountToGitConfig(): Promise<void>;
  setConflictViewOpen(open: boolean): void;
  showToast(message: string, kind?: ToastKind, urlOrOptions?: string | ToastOptions): number;
  dismissToast(id?: number): void;

  // High-level Git operations
  runMerge(source: string, target: string): Promise<MergeOutcome | null>;
  runRebase(source: string, onto: string): Promise<MergeOutcome | null>;
  runCheckout(name: string, isRemote: boolean): Promise<void>;
  runPullBranch(name: string): Promise<void>;
  runDeleteBranch(name: string, force?: boolean): Promise<void>;
  runPushCurrent(forceWithLease?: boolean): Promise<"ok" | "behind" | "error">;
  runPullAndPush(rebase?: boolean): Promise<boolean>;
  runAction(label: string, fn: () => Promise<unknown>, successMessage?: string): Promise<boolean>;
}

const emptyUndo: UndoState = {
  can_undo: false,
  can_redo: false,
  undo_label: null,
  redo_label: null,
};

const initialRepoData = {
  repo: null as RepoInfo | null,
  refs: [] as RefInfo[],
  rows: [] as GraphRowDto[],
  done: false,
  selectedSha: null as string | null,
  scrollToSha: null as string | null,
  scrollNonce: 0,
  filter: "",
  error: null as string | null,
  errorCode: null as string | null,
  loading: false,
  busyAction: null as string | null,
  nextOffset: 0,
  working: null as WorkingTreeDetail | null,
  stashes: [] as StashEntry[],
  pullRequests: [] as PullRequestItem[],
  prLoading: false,
  undoState: emptyUndo,
  conflictState: null as ConflictState | null,
  conflictViewOpen: false,
  activeDiff: null as ActiveDiffTarget | null,
  dropAction: null as DropActionPrompt | null,
  prModal: null as { open: boolean; fromBranch?: string; toBranch?: string } | null,
  pinnedHighlight: null as HighlightTarget | null,
  favoriteBranches: [] as string[],
  repoAccount: null as ResolvedRepoAccount | null,
  autoFetching: false,
  lastFetchedAt: null as number | null,
};

const codeOf = (e: unknown): string | null => {
  const c = (e as { code?: unknown } | null)?.code;
  return typeof c === "string" ? c : null;
};

function safeApiFn<K extends keyof typeof api>(key: K): (typeof api)[K] | null {
  try {
    const fn = api[key];
    return typeof fn === "function" ? fn : null;
  } catch {
    return null;
  }
}

let inflight: Promise<void> | null = null;
let autoFetchInflight: Promise<boolean> | null = null;
let toastCounter = 0;

export const useRepoStore = create<RepoState>((set, get) => ({
  ...initialRepoData,
  tabs: [],
  favoriteRepos: loadFavoriteRepos(),
  settingsOpen: false,
  settingsTab: "github",
  aiConfig: null,
  cloneModalOpen: false,
  providers: [],
  accounts: [],
  providersLoading: false,
  toasts: [],
  autoFetchIntervalSec: loadAutoFetchIntervalSec(),
  epoch: 0,

  reset() {
    inflight = null;
    autoFetchInflight = null;
    savePersistedSession(get().tabs, null);
    set((s) => ({ ...initialRepoData, epoch: s.epoch + 1 }));
  },

  dismissError() {
    set({ error: null, errorCode: null });
  },

  showToast(message, kind = "info", urlOrOptions) {
    const id = ++toastCounter;
    const opts: ToastOptions =
      typeof urlOrOptions === "string"
        ? { action: { label: "Open PR ↗", href: urlOrOptions } }
        : (urlOrOptions ?? {});
    const durationMs = opts.durationMs ?? DEFAULT_TOAST_DURATION_MS[kind];
    const nextToast: ToastMessage = {
      id,
      message,
      kind,
      description: opts.description,
      linkUrl: opts.linkUrl,
      action: opts.action,
      durationMs,
      createdAt: Date.now(),
    };
    set((s) => {
      const next = [nextToast, ...s.toasts];
      if (next.length > MAX_VISIBLE_TOASTS) {
        // Prefer dropping the oldest non-error toast so persistent errors stay visible.
        let dropIdx = -1;
        for (let i = next.length - 1; i >= 1; i--) {
          if (next[i].kind !== "error") {
            dropIdx = i;
            break;
          }
        }
        next.splice(dropIdx === -1 ? next.length - 1 : dropIdx, 1);
      }
      return { toasts: next };
    });
    return id;
  },

  dismissToast(id) {
    if (id === undefined) {
      set({ toasts: [] });
      return;
    }
    set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) }));
  },

  openDiff(target) {
    set({ activeDiff: target });
  },

  setDropAction(prompt) {
    set({ dropAction: prompt });
  },

  openPrModal(fromBranch, toBranch) {
    set({ prModal: { open: true, fromBranch, toBranch } });
  },

  closePrModal() {
    set({ prModal: null });
  },

  setPinnedHighlight(target) {
    set({ pinnedHighlight: target });
  },

  togglePinnedHighlight(target) {
    set((s) => ({
      pinnedHighlight:
        s.pinnedHighlight &&
        s.pinnedHighlight.sha === target.sha &&
        s.pinnedHighlight.name === target.name
          ? null
          : target,
    }));
  },

  toggleFavoriteBranch(kind, name) {
    if (kind !== "local" && kind !== "remote") return;
    const key = favoriteBranchKey(kind, name);
    const repoPath = get().repo?.path;
    set((s) => {
      const exists = s.favoriteBranches.includes(key);
      const next = exists
        ? s.favoriteBranches.filter((k) => k !== key)
        : [...s.favoriteBranches, key];
      if (repoPath) saveFavoriteBranches(repoPath, next);
      return { favoriteBranches: next };
    });
  },

  toggleFavoriteRepo(path) {
    const trimmed = path.trim();
    if (!trimmed) return;
    set((s) => {
      const exists = s.favoriteRepos.includes(trimmed);
      const next = exists
        ? s.favoriteRepos.filter((p) => p !== trimmed)
        : [trimmed, ...s.favoriteRepos];
      saveFavoriteRepos(next);
      return { favoriteRepos: next };
    });
  },

  setSettingsOpen(open, tab) {
    set((s) => ({
      settingsOpen: open,
      settingsTab: tab ?? s.settingsTab,
    }));
  },

  async refreshAiConfig() {
    const fn = safeApiFn("getAiConfig");
    if (!fn) return null;
    try {
      const cfg = await fn();
      set({ aiConfig: cfg });
      return cfg;
    } catch {
      return null;
    }
  },

  setCloneModalOpen(open) {
    set({ cloneModalOpen: open });
  },

  async refreshProviders() {
    const listProvidersFn = safeApiFn("listProviders");
    if (!listProvidersFn) return;
    set({ providersLoading: true });
    try {
      const listAccountsFn = safeApiFn("listAccounts");
      const [providers, accounts] = await Promise.all([
        listProvidersFn(),
        listAccountsFn ? listAccountsFn().catch(() => null) : Promise.resolve(null),
      ]);
      const fallbackAccounts = providers.flatMap((p) =>
        p.accounts && p.accounts.length > 0 ? p.accounts : p.account ? [p.account] : [],
      );
      set({
        providers,
        accounts: accounts ?? fallbackAccounts,
      });
      if (get().repo) {
        void get().refreshRepoAccount();
      }
    } catch {
      // keep previous state on transient errors
    } finally {
      set({ providersLoading: false });
    }
  },

  async refreshRepoAccount() {
    const getRepoAccountFn = safeApiFn("getRepoAccount");
    if (!get().repo || !getRepoAccountFn) return;
    const epoch = get().epoch;
    try {
      const resolved = await getRepoAccountFn();
      if (get().epoch === epoch) {
        set({ repoAccount: resolved });
      }
    } catch {
      // ignore transient errors
    }
  },

  async setRepoAccount(accountId, syncGitConfig = false) {
    const setRepoAccountFn = safeApiFn("setRepoAccount");
    if (!get().repo || !setRepoAccountFn) return;
    const epoch = get().epoch;
    try {
      const resolved = await setRepoAccountFn(accountId, syncGitConfig);
      if (get().epoch === epoch) {
        set({ repoAccount: resolved });
        const acc = resolved.account;
        const label = acc ? (acc.label || `@${acc.username}`) : "Sin cuenta";
        get().showToast(
          accountId
            ? `Cuenta del repositorio: ${label}${syncGitConfig ? " (sincronizada en .git/config)" : ""}`
            : `Vínculo manual eliminado (${label})`,
          "ok",
        );
        void get().refreshPullRequests();
      }
    } catch (e) {
      get().showToast(api.describeError(e), "error");
    }
  },

  async syncRepoAccountToGitConfig() {
    const syncFn = safeApiFn("syncRepoAccountToGitConfig");
    if (!get().repo || !syncFn) return;
    const epoch = get().epoch;
    try {
      const resolved = await syncFn();
      if (get().epoch === epoch) {
        set({ repoAccount: resolved });
        get().showToast("Identidad Git sincronizada en .git/config", "ok");
      }
    } catch (e) {
      get().showToast(api.describeError(e), "error");
    }
  },

  setConflictViewOpen(open) {
    set({ conflictViewOpen: open });
  },

  async retry() {
    const repo = get().repo;
    if (!repo) {
      get().dismissError();
      return;
    }
    await get().openRepo(repo.path);
  },

  async closeTab(path) {
    const tabs = get().tabs.filter((t) => t.path !== path);
    const activePath =
      get().repo?.path === path
        ? (tabs[tabs.length - 1]?.path ?? null)
        : (get().repo?.path ?? null);
    savePersistedSession(tabs, activePath);
    set({ tabs });
    if (get().repo?.path === path) {
      if (tabs.length > 0) {
        await get().openRepo(tabs[tabs.length - 1].path);
      } else {
        get().reset();
      }
    }
  },

  async restoreSession() {
    if (get().repo || get().errorCode) return;
    const { tabs, activePath } = loadPersistedSession();
    if (tabs.length === 0 || !activePath) return;
    set({ tabs });
    await get().openRepo(activePath);
    // If the saved active repo no longer exists or failed to open, drop it cleanly.
    if (!get().repo && get().error) {
      const remaining = get().tabs.filter((t) => t.path !== activePath);
      const fallback = remaining[0]?.path ?? null;
      savePersistedSession(remaining, fallback);
      set({ tabs: remaining, error: null, errorCode: null });
      if (fallback) {
        await get().openRepo(fallback);
        if (!get().repo && get().error) {
          savePersistedSession([], null);
          set({ tabs: [], error: null, errorCode: null });
        }
      }
    }
  },

  async openRepo(path) {
    const epoch = get().epoch + 1;
    inflight = null;
    autoFetchInflight = null;
    set({ epoch, loading: false, error: null, errorCode: null });
    let repo: RepoInfo;
    try {
      repo = await api.openRepo(path);
      if (get().epoch !== epoch) return;
      const prevTabs = get().tabs;
      const tabs = prevTabs.some((t) => t.path === repo.path)
        ? prevTabs
        : [...prevTabs, { path: repo.path, name: repo.name }];
      savePersistedSession(tabs, repo.path);
      set({
        ...initialRepoData,
        repo,
        tabs,
        epoch,
        favoriteBranches: loadFavoriteBranches(repo.path),
      });
    } catch (e) {
      if (get().epoch !== epoch) return;
      set({ error: api.describeError(e), errorCode: codeOf(e) });
      return;
    }

    let refsError: string | null = null;
    let refsCode: string | null = null;
    try {
      const refs = await api.getRefs();
      if (get().epoch !== epoch) return;
      set({ refs });
    } catch (e) {
      if (get().epoch !== epoch) return;
      refsError = api.describeError(e);
      refsCode = codeOf(e);
    }

    // Load working tree, stashes, conflicts, undo state in parallel (best-effort so partial mocks never break)
    void Promise.allSettled([
      Promise.resolve(api.getWorkingDetail?.()).then((working) => {
        if (get().epoch === epoch && working) {
          set((st) => ({
            working,
            selectedSha:
              st.selectedSha ??
              (working.unstaged.length + working.staged.length + working.conflicted.length > 0
                ? WIP_SHA
                : null),
          }));
        }
      }),
      Promise.resolve(api.listStashes?.()).then((stashes) => {
        if (get().epoch === epoch && stashes) set({ stashes });
      }),
      Promise.resolve(api.getConflictState?.()).then((conflictState) => {
        if (get().epoch === epoch && conflictState) {
          set({ conflictState, conflictViewOpen: conflictState.active });
        }
      }),
      Promise.resolve(api.getUndoState?.()).then((undoState) => {
        if (get().epoch === epoch && undoState) set({ undoState });
      }),
      (() => {
        const fn = safeApiFn("getRepoAccount");
        return fn
          ? Promise.resolve(fn()).then((repoAccount) => {
              if (get().epoch === epoch && repoAccount) set({ repoAccount });
            })
          : Promise.resolve();
      })(),
    ]);

    await get().loadMore();
    if (refsError && get().epoch === epoch && !get().error) {
      set({ error: refsError, errorCode: refsCode });
    }

    // Fetch PRs lazily in background so opening local repos stays instantaneous
    void get().refreshPullRequests();
  },

  async refreshWorking() {
    const epoch = get().epoch;
    if (!get().repo) return;
    try {
      const [working, stashes, undoState, head] = await Promise.all([
        api.getWorkingDetail(),
        api.listStashes().catch(() => get().stashes),
        api.getUndoState().catch(() => get().undoState),
        api.getHead().catch(() => null),
      ]);
      if (get().epoch !== epoch) return;
      set((st) => ({
        working,
        stashes,
        undoState,
        repo: head && st.repo ? { ...st.repo, head } : st.repo,
      }));
    } catch {
      /* non-fatal */
    }
  },

  async refreshConflicts() {
    const epoch = get().epoch;
    if (!get().repo) return;
    try {
      const conflictState = await api.getConflictState();
      if (get().epoch !== epoch) return;
      set({ conflictState });
    } catch {
      /* non-fatal */
    }
  },

  async refreshPullRequests() {
    const epoch = get().epoch;
    if (!get().repo || typeof api.listPullRequests !== "function") return;
    set({ prLoading: true });
    try {
      const pullRequests = await api.listPullRequests();
      if (get().epoch !== epoch) return;
      set({ pullRequests: pullRequests ?? [], prLoading: false });
    } catch {
      if (get().epoch === epoch) set({ prLoading: false });
    }
  },

  setAutoFetchIntervalSec(seconds) {
    const normalized = Number.isFinite(seconds) && seconds > 0 ? Math.round(seconds) : 0;
    set({ autoFetchIntervalSec: normalized });
    try {
      window.localStorage.setItem(AUTO_FETCH_STORAGE_KEY, String(normalized));
    } catch {
      // ignore storage errors
    }
  },

  markFetched() {
    set({ lastFetchedAt: Date.now() });
  },

  autoFetch() {
    if (autoFetchInflight) return autoFetchInflight;
    const s = get();
    if (
      !s.repo ||
      s.busyAction ||
      s.conflictState?.active ||
      typeof api.fetchAll !== "function"
    ) {
      return Promise.resolve(false);
    }
    const epoch = s.epoch;
    set({ autoFetching: true });

    const run = async (): Promise<boolean> => {
      try {
        await api.fetchAll();
        if (get().epoch !== epoch) return false;
        set({ lastFetchedAt: Date.now() });
        await get().refreshRepo({ keepSelection: true });
        return true;
      } catch {
        // Silent in background (offline, no remote, transient auth/network error)
        return false;
      }
    };

    const p = run().finally(() => {
      if (autoFetchInflight === p) {
        autoFetchInflight = null;
      }
      if (get().epoch === epoch) {
        set({ autoFetching: false });
      }
    });
    autoFetchInflight = p;
    return p;
  },

  async refreshRepo(opts) {
    const repo = get().repo;
    if (!repo) return;
    const epoch = get().epoch;
    const prevSelected = opts?.keepSelection ? get().selectedSha : null;
    inflight = null;

    try {
      const [head, refs, working, stashes, conflictState, undoState, page] = await Promise.all([
        api.getHead().catch(() => repo.head),
        api.getRefs(),
        api.getWorkingDetail().catch(() => get().working),
        api.listStashes().catch(() => get().stashes),
        api.getConflictState().catch(() => get().conflictState),
        api.getUndoState().catch(() => get().undoState),
        api.getGraph(0, PAGE_SIZE),
      ]);
      if (get().epoch !== epoch) return;
      set({
        repo: { ...repo, head },
        refs,
        working,
        stashes,
        conflictState,
        undoState,
        rows: page.rows,
        nextOffset: page.next_offset,
        done: page.done,
        selectedSha: prevSelected ?? get().selectedSha,
        error: null,
        errorCode: null,
      });
    } catch (e) {
      if (get().epoch !== epoch) return;
      set({ error: api.describeError(e), errorCode: codeOf(e) });
    }
  },

  loadMore() {
    if (inflight) return inflight;
    const s = get();
    if (!s.repo || s.done) return Promise.resolve();
    const epoch = s.epoch;
    set({ loading: true, error: null, errorCode: null });

    const run = async () => {
      let page: GraphPage;
      try {
        page = await api.getGraph(get().nextOffset, PAGE_SIZE);
        if (get().epoch !== epoch) return;
        set((st) => ({
          rows: st.rows.concat(page.rows),
          nextOffset: page.next_offset,
          done: page.done,
        }));
      } catch {
        if (get().epoch !== epoch) return;
        set({ rows: [], nextOffset: 0, done: false });
        try {
          page = await api.getGraph(0, PAGE_SIZE);
          if (get().epoch !== epoch) return;
          set({
            rows: page.rows,
            nextOffset: page.next_offset,
            done: page.done,
            error: null,
            errorCode: null,
          });
        } catch (e2) {
          if (get().epoch !== epoch) return;
          set({ error: api.describeError(e2), errorCode: codeOf(e2) });
        }
      }
    };

    const p = run().finally(() => {
      if (inflight === p) {
        inflight = null;
        set({ loading: false });
      }
    });
    inflight = p;
    return p;
  },

  select(sha) {
    set({ selectedSha: sha, activeDiff: null });
  },

  setFilter(q) {
    set({ filter: q });
  },

  async jumpToRef(name) {
    const ref = get().refs.find((r) => r.name === name);
    if (!ref) return;
    const loaded = () => get().rows.some((r) => r.commit.sha === ref.sha);
    const epoch = get().epoch;
    while (!loaded() && !get().done) {
      const before = get().rows.length;
      await get().loadMore();
      if (get().epoch !== epoch) return;
      if (get().error) return;
      if (get().rows.length === before && !get().done) return;
    }
    if (get().epoch !== epoch || !loaded()) return;
    set((st) => ({
      selectedSha: ref.sha,
      scrollToSha: ref.sha,
      scrollNonce: st.scrollNonce + 1,
    }));
  },

  async runAction(label, fn, successMessage) {
    set({ busyAction: label, error: null, errorCode: null });
    try {
      await fn();
      await get().refreshRepo({ keepSelection: true });
      if (successMessage) get().showToast(successMessage, "ok");
      return true;
    } catch (e) {
      const msg = api.describeError(e);
      set({ error: msg, errorCode: codeOf(e) });
      get().showToast(msg, "error");
      return false;
    } finally {
      set({ busyAction: null });
    }
  },

  async runCheckout(name, isRemote) {
    await get().runAction(
      `Checking out ${name}…`,
      () => api.checkoutBranch(name, isRemote),
      `Checked out ${name}`,
    );
  },

  async runPullBranch(name) {
    await get().runAction(
      `Pulling ${name}…`,
      () => api.pullBranch(name),
      `Pulled ${name}`,
    );
  },

  async runPushCurrent(forceWithLease = false) {
    set({
      busyAction: forceWithLease ? "Force pushing…" : "Pushing…",
      error: null,
      errorCode: null,
    });
    try {
      await api.pushCurrent(forceWithLease);
      await get().refreshRepo({ keepSelection: true });
      get().showToast(
        forceWithLease ? "Force pushed to remote" : "Pushed to remote",
        "ok",
      );
      return "ok";
    } catch (e) {
      const msg = api.describeError(e);
      if (!forceWithLease && isNonFastForwardPushError(msg)) {
        return "behind";
      }
      set({ error: msg, errorCode: codeOf(e) });
      get().showToast(msg, "error");
      return "error";
    } finally {
      set({ busyAction: null });
    }
  },

  async runPullAndPush(rebase = false) {
    set({
      busyAction: rebase ? "Pulling (rebase)…" : "Pulling…",
      error: null,
      errorCode: null,
    });
    try {
      try {
        await api.pullCurrent(rebase);
      } catch (e) {
        const msg = api.describeError(e);
        await get().refreshRepo({ keepSelection: true });
        const conflictState = await Promise.resolve(api.getConflictState?.()).catch(() => null);
        const hasConflicts = Boolean(conflictState?.active) || /conflict/i.test(msg);
        if (hasConflicts) {
          if (conflictState) {
            set({ conflictState, conflictViewOpen: true });
          } else {
            get().setConflictViewOpen(true);
          }
          get().showToast(
            "El Pull generó conflictos — resolvelos y volvé a hacer Push",
            "warn",
            {
              description: "Abrimos el Conflict Editor para resolver los archivos en conflicto",
              action: {
                label: "Resolve",
                onClick: () => get().setConflictViewOpen(true),
              },
            },
          );
          return false;
        }
        set({ error: msg, errorCode: codeOf(e) });
        get().showToast(msg, "error");
        return false;
      }

      set({ busyAction: "Pushing…" });
      await api.pushCurrent(false);
      await get().refreshRepo({ keepSelection: true });
      get().showToast(
        rebase ? "Rebased & pushed to remote" : "Pulled & pushed to remote",
        "ok",
      );
      return true;
    } catch (e) {
      const msg = api.describeError(e);
      set({ error: msg, errorCode: codeOf(e) });
      get().showToast(msg, "error");
      return false;
    } finally {
      set({ busyAction: null });
    }
  },

  async runDeleteBranch(name, force = false) {
    set({ busyAction: `Deleting ${name}…`, error: null, errorCode: null });
    try {
      await api.deleteBranch(name, force);
      const deletedKey = favoriteBranchKey("local", name);
      if (get().favoriteBranches.includes(deletedKey)) {
        const nextFavs = get().favoriteBranches.filter((k) => k !== deletedKey);
        const repoPath = get().repo?.path;
        if (repoPath) saveFavoriteBranches(repoPath, nextFavs);
        set({ favoriteBranches: nextFavs });
      }
      await get().refreshRepo({ keepSelection: true });
      get().showToast(`Deleted branch ${name}`, "ok");
    } catch (e) {
      const msg = api.describeError(e);
      set({ error: msg, errorCode: codeOf(e) });
      const notMerged = !force && /not fully merged/i.test(msg);
      if (notMerged) {
        get().showToast(`Branch "${name}" is not fully merged`, "warn", {
          description: "Use Force delete (-D) to delete it anyway",
          durationMs: 0,
          action: {
            label: "Force delete",
            onClick: () => void get().runDeleteBranch(name, true),
          },
        });
      } else {
        get().showToast(msg, "error");
      }
    } finally {
      set({ busyAction: null });
    }
  },

  async runMerge(source, target) {
    set({ busyAction: `Merging ${source} into ${target}…`, error: null, errorCode: null });
    try {
      const outcome = await api.mergeBranches(source, target);
      if (outcome.status === "merged") {
        await get().refreshRepo({ keepSelection: true });
        const via = outcome.used_worktree ? " (without switching branch)" : "";
        get().showToast(
          `Merged ${source} into ${target}${via}`,
          "ok",
        );
      } else {
        await get().refreshRepo({ keepSelection: true });
        const conflictState = await api.getConflictState();
        set({ conflictState, conflictViewOpen: true });
        get().showToast(
          `Merge conflicts in ${outcome.files.length} file(s)`,
          "warn",
          {
            description: "Resolve the conflicts in the Conflict Editor",
            action: {
              label: "Resolve",
              onClick: () => get().setConflictViewOpen(true),
            },
          },
        );
      }
      return outcome;
    } catch (e) {
      const msg = api.describeError(e);
      set({ error: msg, errorCode: codeOf(e) });
      get().showToast(msg, "error");
      return null;
    } finally {
      set({ busyAction: null });
    }
  },

  async runRebase(source, onto) {
    set({ busyAction: `Rebasing ${source} onto ${onto}…`, error: null, errorCode: null });
    try {
      const outcome = await api.rebaseBranches(source, onto);
      if (outcome.status === "merged") {
        await get().refreshRepo({ keepSelection: true });
        get().showToast(`Rebased ${source} onto ${onto}`, "ok");
      } else {
        await get().refreshRepo({ keepSelection: true });
        const conflictState = await api.getConflictState();
        set({ conflictState, conflictViewOpen: true });
        get().showToast(
          `Rebase conflicts in ${outcome.files.length} file(s)`,
          "warn",
          {
            description: "Resolve the conflicts to continue rebasing",
            action: {
              label: "Resolve",
              onClick: () => get().setConflictViewOpen(true),
            },
          },
        );
      }
      return outcome;
    } catch (e) {
      const msg = api.describeError(e);
      set({ error: msg, errorCode: codeOf(e) });
      get().showToast(msg, "error");
      return null;
    } finally {
      set({ busyAction: null });
    }
  },
}));
