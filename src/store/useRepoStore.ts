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
  filter: string;
  error: string | null;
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
}

const initial = {
  repo: null,
  refs: [],
  rows: [],
  done: false,
  selectedSha: null,
  scrollToSha: null,
  filter: "",
  error: null,
  loading: false,
  nextOffset: 0,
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

  async openRepo(path) {
    const epoch = get().epoch + 1;
    inflight = null;
    set({ epoch, loading: false, error: null });
    try {
      const repo = await api.openRepo(path);
      if (get().epoch !== epoch) return;
      set({ ...initial, repo, epoch });
      const refs = await api.getRefs();
      if (get().epoch !== epoch) return;
      set({ refs });
    } catch (e) {
      if (get().epoch !== epoch) return;
      set({ error: api.describeError(e) });
      return;
    }
    await get().loadMore();
  },

  loadMore() {
    if (inflight) return inflight;
    const s = get();
    if (!s.repo || s.done) return Promise.resolve();
    const epoch = s.epoch;
    set({ loading: true });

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
          set({ rows: page.rows, nextOffset: page.next_offset, done: page.done, error: null });
        } catch (e2) {
          if (get().epoch !== epoch) return;
          set({ error: api.describeError(e2) });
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
    while (!loaded() && !get().done && !get().error) {
      const before = get().rows.length;
      await get().loadMore();
      if (get().rows.length === before && !get().done) break; // no progress (error/stale)
    }
    if (loaded()) set({ selectedSha: ref.sha, scrollToSha: ref.sha });
  },
}));
