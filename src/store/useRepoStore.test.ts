import { beforeEach, describe, expect, it, vi } from "vitest";
import type { GraphPage, GraphRowDto, RefInfo } from "../api/types";

vi.mock("../api/git");

import * as api from "../api/git";
import { useRepoStore } from "./useRepoStore";

const row = (sha: string): GraphRowDto => ({
  commit: { sha, parents: [], author_name: "", author_email: "", date: "", subject: sha },
  row: { sha, lane: 0, color: 0, incoming: [], outgoing: [], through: [], is_merge: false },
  refs: [],
});
const page = (shas: string[], done: boolean, next = shas.length): GraphPage => ({
  rows: shas.map(row),
  next_offset: next,
  done,
});
const info = (path: string) => ({ path, name: path, head: { branch: "main", sha: "a" } });
const m = vi.mocked(api);

function deferred<T>() {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((a) => {
    resolve = a;
  });
  return { promise, resolve };
}

beforeEach(() => {
  vi.resetAllMocks();
  useRepoStore.getState().reset();
  m.getRefs.mockResolvedValue([]);
  m.describeError.mockImplementation((e) => (e as { detail: { stderr: string } }).detail.stderr);
});

async function open(path = "/r") {
  m.openRepo.mockResolvedValue(info(path));
  m.getGraph.mockResolvedValueOnce(page(["c1", "c2"], false));
  await useRepoStore.getState().openRepo(path);
}

describe("useRepoStore", () => {
  it("openRepo loads refs and the first page of 500", async () => {
    await open();
    const s = useRepoStore.getState();
    expect(s.repo?.path).toBe("/r");
    expect(s.rows).toHaveLength(2);
    expect(m.getGraph).toHaveBeenCalledWith(0, 500);
  });

  it("keeps a single get_graph in flight", async () => {
    await open();
    const d = deferred<GraphPage>();
    m.getGraph.mockReturnValueOnce(d.promise);
    const a = useRepoStore.getState().loadMore();
    const b = useRepoStore.getState().loadMore();
    expect(m.getGraph).toHaveBeenCalledTimes(2); // 1 from open + 1 now
    d.resolve(page(["c3"], true, 3));
    await Promise.all([a, b]);
    expect(m.getGraph).toHaveBeenCalledTimes(2);
    expect(useRepoStore.getState().rows).toHaveLength(3);
    expect(useRepoStore.getState().done).toBe(true);
  });

  it("restarts from offset 0 once when get_graph fails", async () => {
    await open();
    m.getGraph.mockRejectedValueOnce({ code: "GitFailed", detail: { stderr: "x" } });
    m.getGraph.mockResolvedValueOnce(page(["n1"], true));
    await useRepoStore.getState().loadMore();
    expect(m.getGraph).toHaveBeenNthCalledWith(2, 2, 500);
    expect(m.getGraph).toHaveBeenNthCalledWith(3, 0, 500);
    const s = useRepoStore.getState();
    expect(s.rows.map((r) => r.commit.sha)).toEqual(["n1"]);
    expect(s.error).toBeNull();
  });

  it("sets error and stops when the restart fails too", async () => {
    await open();
    m.getGraph.mockRejectedValue({ code: "GitFailed", detail: { stderr: "boom" } });
    await useRepoStore.getState().loadMore();
    expect(m.getGraph).toHaveBeenCalledTimes(3); // open + failed + one restart
    const s = useRepoStore.getState();
    expect(s.error).toBe("boom");
    expect(s.loading).toBe(false);
  });

  it("ignores the result of a stale openRepo", async () => {
    const d1 = deferred<ReturnType<typeof info>>();
    m.openRepo.mockReturnValueOnce(d1.promise);
    const first = useRepoStore.getState().openRepo("/old");
    await open("/new");
    d1.resolve(info("/old"));
    await first;
    expect(useRepoStore.getState().repo?.path).toBe("/new");
    expect(useRepoStore.getState().rows).toHaveLength(2);
  });

  it("jumpToRef pages until the commit is loaded, then selects it", async () => {
    const refs: RefInfo[] = [{ name: "feat", kind: "local", sha: "c5", is_head: false }];
    m.getRefs.mockResolvedValue(refs);
    await open();
    m.getGraph.mockResolvedValueOnce(page(["c3", "c4"], false, 4));
    m.getGraph.mockResolvedValueOnce(page(["c5"], true, 5));
    await useRepoStore.getState().jumpToRef("feat");
    const s = useRepoStore.getState();
    expect(s.selectedSha).toBe("c5");
    expect(s.scrollToSha).toBe("c5");
    expect(m.getGraph).toHaveBeenCalledTimes(3);
  });

  it("jumpToRef stops when history is exhausted", async () => {
    m.getRefs.mockResolvedValue([{ name: "t", kind: "tag", sha: "zz", is_head: false }]);
    await open();
    m.getGraph.mockResolvedValueOnce(page(["c3"], true));
    await useRepoStore.getState().jumpToRef("t");
    expect(useRepoStore.getState().selectedSha).toBeNull();
  });
});
