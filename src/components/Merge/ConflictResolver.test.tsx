import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../api/git", () => ({
  getConflictFile: vi.fn(),
  resolveConflictFile: vi.fn(),
  resolveConflictBinary: vi.fn(),
  completeMerge: vi.fn(),
  abortMerge: vi.fn(),
  getConflictState: vi.fn(),
  describeError: vi.fn(String),
}));

import * as api from "../../api/git";
import { useRepoStore } from "../../store/useRepoStore";
import ConflictResolver, { composeOutputLines } from "./ConflictResolver";

describe("ConflictResolver", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useRepoStore.getState().reset();
  });

  it("composes output lines cleanly for A, B, and A+B in either order", () => {
    const segs = [
      { kind: "common" as const, lines: ["top"] },
      {
        kind: "conflict" as const,
        id: 0,
        ours: ["ours line"],
        base: null,
        theirs: ["theirs line"],
        ours_label: "main",
        theirs_label: "feat",
      },
      { kind: "common" as const, lines: ["bottom"] },
    ];
    expect(
      composeOutputLines(segs, { 0: { takeOurs: true, takeTheirs: false, order: "ours-first" } }).map(
        (l) => l.text,
      ),
    ).toEqual(["top", "ours line", "bottom"]);

    expect(
      composeOutputLines(segs, { 0: { takeOurs: true, takeTheirs: true, order: "theirs-first" } }).map(
        (l) => l.text,
      ),
    ).toEqual(["top", "theirs line", "ours line", "bottom"]);
  });

  it("renders 3-way conflict panes, toggles hunks, and saves resolved file", async () => {
    vi.mocked(api.getConflictFile).mockResolvedValue({
      path: "src/app.ts",
      ours_text: "const x = 1;",
      theirs_text: "const x = 2;",
      base_text: "const x = 0;",
      working_text: "<<<<<<< main\nconst x = 1;\n=======\nconst x = 2;\n>>>>>>> feat\n",
      segments: [
        {
          kind: "conflict",
          id: 0,
          ours: ["const x = 1;"],
          base: null,
          theirs: ["const x = 2;"],
          ours_label: "main",
          theirs_label: "feat",
        },
      ],
      conflict_count: 1,
      is_binary: false,
    });
    vi.mocked(api.resolveConflictFile).mockResolvedValue(undefined);
    vi.mocked(api.getConflictState).mockResolvedValue({
      active: true,
      mode: "merge",
      source_label: "feat",
      target_label: "main",
      used_worktree: true,
      files: [{ path: "src/app.ts", resolved: true }],
    });

    useRepoStore.setState({
      repo: { path: "/r", name: "proj", head: { branch: "wip", sha: "aaa" } },
      conflictViewOpen: true,
      conflictState: {
        active: true,
        mode: "merge",
        source_label: "feat",
        target_label: "main",
        used_worktree: true,
        files: [{ path: "src/app.ts", resolved: false }],
      },
    });

    render(<ConflictResolver />);
    expect(await screen.findByText("Isolated Worktree (Current branch safe)")).toBeInTheDocument();
    expect(await screen.findByText("const x = 1;")).toBeInTheDocument();
    expect(screen.getByText("const x = 2;")).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Take All Incoming (B)" }));
    await userEvent.click(screen.getByRole("button", { name: "Save & Mark Resolved" }));

    await waitFor(() =>
      expect(api.resolveConflictFile).toHaveBeenCalledWith("src/app.ts", "const x = 2;\n"),
    );
  });
});
