import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { act } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { GraphRowDto } from "../../api/types";

const scrollToIndex = vi.fn();
vi.mock("@tanstack/react-virtual", () => ({
  useVirtualizer: ({ count }: { count: number }) => ({
    getVirtualItems: () =>
      Array.from({ length: count }, (_, index) => ({
        index,
        start: index * 28,
        size: 28,
        key: index,
      })),
    getTotalSize: () => count * 28,
    scrollToIndex,
  }),
}));

import { useRepoStore } from "../../store/useRepoStore";
import CommitGraph from "./CommitGraph";

const mk = (i: number): GraphRowDto => ({
  commit: {
    sha: `sha${i}`,
    parents: [],
    author_name: "Ana López",
    author_email: "a@x.com",
    date: "2026-10-22T11:00:00Z",
    subject: `commit ${i}`,
  },
  row: {
    sha: `sha${i}`,
    lane: 0,
    color: 0,
    incoming: [],
    outgoing: [],
    through: [],
    is_merge: false,
  },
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
    expect(screen.getByText("This repository has no commits yet")).toBeInTheDocument();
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
    useRepoStore.setState({
      rows: [mk(0), mk(1), mk(2)],
      done: true,
      scrollToSha: "sha2",
      scrollNonce: 1,
    });
    render(<CommitGraph />);
    expect(scrollToIndex).not.toHaveBeenCalled();
    act(() => useRepoStore.setState({ scrollNonce: 2 }));
    expect(scrollToIndex).toHaveBeenCalledWith(2, { align: "center" });
  });

  it("filters commits by search query and opens the new branch popover", async () => {
    useRepoStore.setState({ rows: [mk(0), mk(1), mk(2)], done: true });
    render(<CommitGraph />);
    const search = screen.getByLabelText("Buscar commits");
    await userEvent.type(search, "commit 2");
    expect(screen.getByText("commit 2")).toBeInTheDocument();
    expect(screen.queryByText("commit 0")).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: /Nueva rama/i }));
    expect(screen.getByRole("dialog", { name: "Crear nueva rama" })).toBeInTheDocument();
  });

  it("highlights the causal tree on ref pill hover and supports pinning/unpinning", async () => {
    const mkCommit = (
      sha: string,
      parents: string[],
      lane: number,
      refs: GraphRowDto["refs"] = [],
    ): GraphRowDto => ({
      commit: {
        sha,
        parents,
        author_name: "Ana López",
        author_email: "a@x.com",
        date: "2026-10-22T11:00:00Z",
        subject: `msg-${sha}`,
      },
      row: {
        sha,
        lane,
        color: lane,
        incoming: [],
        outgoing: [],
        through: [],
        is_merge: parents.length > 1,
      },
      refs,
    });

    useRepoStore.setState({
      rows: [
        mkCommit("m2", ["m1", "a2"], 0, [
          { name: "main", kind: "local", sha: "m2", is_head: true },
        ]),
        mkCommit("a2", ["m1"], 1, [
          { name: "ALW-396", kind: "local", sha: "a2", is_head: false },
        ]),
        mkCommit("u1", ["m1"], 2, [
          { name: "feat/ui", kind: "local", sha: "u1", is_head: false },
        ]),
        mkCommit("m1", [], 0),
      ],
      done: true,
    });

    render(<CommitGraph />);
    const pill = screen.getByText("ALW-396").closest(".ref-label")!;
    const rowOf = (sha: string) => screen.getByText(`msg-${sha}`).closest(".graph-row")!;

    // Hover triggers highlight after ~100ms
    await userEvent.hover(pill);
    await act(async () => {
      await new Promise((r) => setTimeout(r, 140));
    });

    expect(rowOf("m2")).toHaveAttribute("data-highlighted", "true");
    expect(rowOf("a2")).toHaveAttribute("data-highlighted", "true");
    expect(rowOf("m1")).toHaveAttribute("data-highlighted", "true");
    expect(rowOf("u1")).toHaveAttribute("data-highlighted", "false");
    expect(rowOf("u1")).toHaveClass("hl-dimmed");

    // Unhover clears highlight
    await userEvent.unhover(pill);
    expect(rowOf("u1")).not.toHaveAttribute("data-highlighted");

    // Pin via pin button persists highlight and shows chip
    await userEvent.click(screen.getByRole("button", { name: "Fijar árbol de ALW-396" }));
    expect(screen.getByTestId("pinned-highlight-chip")).toHaveTextContent("Árbol: ALW-396");
    expect(rowOf("u1")).toHaveAttribute("data-highlighted", "false");

    // Escape clears pinned highlight
    await userEvent.keyboard("{Escape}");
    expect(screen.queryByTestId("pinned-highlight-chip")).not.toBeInTheDocument();
    expect(rowOf("u1")).not.toHaveAttribute("data-highlighted");
  });

  it("shows Pull and Delete options in the branch context menu for local branches", async () => {
    const runPullBranch = vi.fn(async () => {});
    const runDeleteBranch = vi.fn(async () => {});
    const rowWithLocalBranch: GraphRowDto = {
      ...mk(0),
      refs: [{ name: "pack/alw-397-iteration-9", kind: "local", sha: "sha0", is_head: false }],
    };
    const rowWithHeadBranch: GraphRowDto = {
      ...mk(1),
      refs: [{ name: "main", kind: "local", sha: "sha1", is_head: true }],
    };
    const rowWithOnlyRemote: GraphRowDto = {
      ...mk(2),
      refs: [{ name: "origin/other", kind: "remote", sha: "sha2", is_head: false }],
    };

    useRepoStore.setState({
      rows: [rowWithLocalBranch, rowWithHeadBranch, rowWithOnlyRemote],
      done: true,
      runPullBranch,
      runDeleteBranch,
    });

    render(<CommitGraph />);

    // Non-HEAD local branch shows both Pull and Delete
    fireEvent.contextMenu(screen.getByText("commit 0").closest(".graph-row")!);
    const pullBtn = screen.getByRole("button", { name: "Pull pack/alw-397-iteration-9" });
    expect(pullBtn).toBeInTheDocument();
    const deleteBtn = screen.getByRole("button", { name: "Delete pack/alw-397-iteration-9" });
    expect(deleteBtn).toBeInTheDocument();

    await userEvent.click(pullBtn);
    expect(runPullBranch).toHaveBeenCalledWith("pack/alw-397-iteration-9");

    fireEvent.contextMenu(screen.getByText("commit 0").closest(".graph-row")!);
    await userEvent.click(screen.getByRole("button", { name: "Delete pack/alw-397-iteration-9" }));
    // Should open confirmation dialog instead of deleting immediately
    expect(runDeleteBranch).not.toHaveBeenCalled();
    expect(screen.getByRole("dialog", { name: "Eliminar rama local" })).toBeInTheDocument();

    // Cancel closes the dialog without deleting
    await userEvent.click(screen.getByRole("button", { name: "Cancelar" }));
    expect(screen.queryByRole("dialog", { name: "Eliminar rama local" })).not.toBeInTheDocument();
    expect(runDeleteBranch).not.toHaveBeenCalled();

    // Re-open and confirm triggers runDeleteBranch
    fireEvent.contextMenu(screen.getByText("commit 0").closest(".graph-row")!);
    await userEvent.click(screen.getByRole("button", { name: "Delete pack/alw-397-iteration-9" }));
    await userEvent.click(screen.getByRole("button", { name: "Eliminar rama" }));
    expect(runDeleteBranch).toHaveBeenCalledWith("pack/alw-397-iteration-9");

    // HEAD local branch shows Pull but NOT Delete
    fireEvent.contextMenu(screen.getByText("commit 1").closest(".graph-row")!);
    expect(screen.getByRole("button", { name: "Pull main" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Delete / })).not.toBeInTheDocument();

    // Remote-only row shows neither local Pull nor Delete, but supports Favorite
    fireEvent.contextMenu(screen.getByText("commit 2").closest(".graph-row")!);
    expect(screen.queryByRole("button", { name: /^Pull / })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Delete / })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Agregar origin/other a favoritas" }));
    expect(useRepoStore.getState().favoriteBranches).toContain("remote:origin/other");

    fireEvent.contextMenu(screen.getByText("commit 2").closest(".graph-row")!);
    await userEvent.click(screen.getByRole("button", { name: "Quitar origin/other de favoritas" }));
    expect(useRepoStore.getState().favoriteBranches).not.toContain("remote:origin/other");
  });
});
