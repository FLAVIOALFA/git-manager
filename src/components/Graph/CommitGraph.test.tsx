/**
 * jsdom has no layout, so the real virtualizer renders no rows. We mock
 * `@tanstack/react-virtual` with a fake virtualizer that exposes every row as a
 * visible item and records scrollToIndex calls.
 */
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { act } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { GraphRowDto } from "../../api/types";

const scrollToIndex = vi.fn();
vi.mock("@tanstack/react-virtual", () => ({
  useVirtualizer: ({ count }: { count: number }) => ({
    getVirtualItems: () =>
      Array.from({ length: count }, (_, index) => ({ index, start: index * 28, size: 28, key: index })),
    getTotalSize: () => count * 28,
    scrollToIndex,
  }),
}));

import { useRepoStore } from "../../store/useRepoStore";
import CommitGraph from "./CommitGraph";

const mk = (i: number): GraphRowDto => ({
  commit: {
    sha: `sha${i}`, parents: [], author_name: "Ana López", author_email: "a@x.com",
    date: "2026-10-22T11:00:00Z", subject: `commit ${i}`,
  },
  row: { sha: `sha${i}`, lane: 0, color: 0, incoming: [], outgoing: [], through: [], is_merge: false },
  refs: [],
});

const loadMore = vi.fn(async () => {});

beforeEach(() => {
  scrollToIndex.mockClear();
  loadMore.mockClear();
  useRepoStore.getState().reset();
  useRepoStore.setState({ loadMore });
});

describe("CommitGraph", () => {
  it("shows the empty state when done with no rows", () => {
    useRepoStore.setState({ rows: [], done: true });
    render(<CommitGraph />);
    expect(screen.getByText("Este repositorio aún no tiene commits")).toBeInTheDocument();
  });

  it("calls loadMore when the visible items reach near the end and not done", () => {
    useRepoStore.setState({ rows: Array.from({ length: 30 }, (_, i) => mk(i)), done: false });
    render(<CommitGraph />);
    expect(loadMore).toHaveBeenCalled();
  });

  it("does not call loadMore when done", () => {
    useRepoStore.setState({ rows: Array.from({ length: 30 }, (_, i) => mk(i)), done: true });
    render(<CommitGraph />);
    expect(loadMore).not.toHaveBeenCalled();
  });

  it("selects a row on click", async () => {
    useRepoStore.setState({ rows: [mk(0), mk(1)], done: true });
    render(<CommitGraph />);
    await userEvent.click(screen.getByText("commit 1"));
    expect(useRepoStore.getState().selectedSha).toBe("sha1");
  });

  it("moves selection with ArrowDown", async () => {
    useRepoStore.setState({ rows: [mk(0), mk(1)], done: true, selectedSha: "sha0" });
    render(<CommitGraph />);
    screen.getByRole("grid").focus();
    await userEvent.keyboard("{ArrowDown}");
    expect(useRepoStore.getState().selectedSha).toBe("sha1");
  });

  it("scrolls only when scrollNonce changes", () => {
    useRepoStore.setState({ rows: [mk(0), mk(1), mk(2)], done: true, scrollToSha: "sha2", scrollNonce: 1 });
    render(<CommitGraph />);
    expect(scrollToIndex).not.toHaveBeenCalled();
    act(() => useRepoStore.setState({ scrollNonce: 2 }));
    expect(scrollToIndex).toHaveBeenCalledWith(2, { align: "center" });
  });
});
