import { create } from "zustand";
import * as api from "../api/git";
import type { GraphPage, GraphRowDto, RefInfo, RepoInfo } from "../api/types";

export const PAGE_SIZE = 500;

interface RepoState {
  repo: RepoInfo | null;
  refs: RefInfo[];
  rows: GraphRowDto[];
  done: boolean;
  selectedSha: string | null;
  /** Set by jumpToRef so the graph can scroll to the commit; independent of plain selection. */
  scrollToSha: string | null;
  /** Incremented on every jumpToRef. Task 10: scroll to `scrollToSha` whenever `scrollNonce` changes. */
  scrollNonce: number;
  filter: string;
  error: string | null;
  /** AppError code of the current error (e.g. GitNotFound), when known. */
  errorCode: string | null;
  loading: boolean;
  nextOffset: number;
  /** Bumped on every openRepo; results from older epochs are discarded. */
  epoch: number;

  openRepo(path: string): Promise<void>;
  loadMore(): Promise<void>;
  select(sha: string | null): void;
  setFilter(q: string): void;
  jumpToRef(name: string): Promise<void>;
  reset(): void;
  dismissError(): void;
  /** Re-open the current repo (or just clear the error when none is open). */
  retry(): Promise<void>;
}

const initial = {
  repo: null,
  refs: [],
  rows: [],
  done: false,
  selectedSha: null,
  scrollToSha: null,
  scrollNonce: 0,
  filter: "",
  error: null,
  errorCode: null as string | null,
  loading: false,
  nextOffset: 0,
};

const codeOf = (e: unknown): string | null => {
  const c = (e as { code?: unknown } | null)?.code;
  return typeof c === "string" ? c : null;
};

/** The single in-flight page request, shared by concurrent loadMore callers. */
let inflight: Promise<void> | null = null;

export const useRepoStore = create<RepoState>((set, get) => ({
  ...initial,
  epoch: 0,

  reset() {
    inflight = null;
    set((s) => ({ ...initial, epoch: s.epoch + 1 }));
  },

  dismissError() {
    set({ error: null, errorCode: null });
  },

  async retry() {
    const repo = get().repo;
    if (!repo) {
      get().dismissError();
      return;
    }
    await get().openRepo(repo.path);
  },

  async openRepo(path) {
    const epoch = get().epoch + 1;
    inflight = null;
    set({ epoch, loading: false, error: null, errorCode: null });
    try {
      const repo = await api.openRepo(path);
      if (get().epoch !== epoch) return;
      set({ ...initial, repo, epoch });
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
      refsCode = codeOf(e); // still try the graph; surfaced below
    }
    await get().loadMore();
    if (refsError && get().epoch === epoch && !get().error) set({ error: refsError, errorCode: refsCode });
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
        // Any failure: restart once from offset 0.
        set({ rows: [], nextOffset: 0, done: false });
        try {
          page = await api.getGraph(0, PAGE_SIZE);
          if (get().epoch !== epoch) return;
          set({ rows: page.rows, nextOffset: page.next_offset, done: page.done, error: null, errorCode: null });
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
    set({ selectedSha: sha });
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
      if (get().epoch !== epoch) return; // repo switched: stop
      if (get().error) return;
      if (get().rows.length === before && !get().done) return; // no progress
    }
    if (get().epoch !== epoch || !loaded()) return;
    set((st) => ({ selectedSha: ref.sha, scrollToSha: ref.sha, scrollNonce: st.scrollNonce + 1 }));
  },
}));
