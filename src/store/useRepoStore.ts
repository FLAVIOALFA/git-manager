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
  scrollNonce: 0,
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
    } catch (e) {
      if (get().epoch !== epoch) return;
      set({ error: api.describeError(e) });
      return;
    }
    let refsError: string | null = null;
    try {
      const refs = await api.getRefs();
      if (get().epoch !== epoch) return;
      set({ refs });
    } catch (e) {
      if (get().epoch !== epoch) return;
      refsError = api.describeError(e); // still try the graph; surfaced below
    }
    await get().loadMore();
    if (refsError && get().epoch === epoch && !get().error) set({ error: refsError });
  },

  loadMore() {
    if (inflight) return inflight;
    const s = get();
    if (!s.repo || s.done) return Promise.resolve();
    const epoch = s.epoch;
    set({ loading: true, error: null });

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
