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

function byCodeLine(expected: string) {
  return (_content: string, element: Element | null) =>
    Boolean(element?.classList.contains("cf-code-text") && element.textContent === expected);
}

describe("ConflictResolver", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useRepoStore.getState().reset();
  });

  it("composes output lines cleanly for A, B, A+B, and manual per-hunk edits", () => {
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

    expect(
      composeOutputLines(segs, {
        0: {
          takeOurs: true,
          takeTheirs: true,
          order: "ours-first",
          manualText: "trimmed custom line",
        },
      }),
    ).toEqual([
      { text: "top", source: "common" },
      { text: "trimmed custom line", source: "edited" },
      { text: "bottom", source: "common" },
    ]);
  });

  it("renders 3-way conflict panes with syntax highlighting, attribution by default, and saves resolved file", async () => {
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
          ours_commit: {
            sha: "aaaaaaa111111111111111111111111111111111",
            short_sha: "aaaaaaa",
            author_name: "Alice Dev",
            author_email: "alice@example.com",
            date: "2026-12-14T18:00:00Z",
            subject: "feat: set x to 1",
          },
          theirs_commit: {
            sha: "bbbbbbb222222222222222222222222222222222",
            short_sha: "bbbbbbb",
            author_name: "Bob Dev",
            author_email: "bob@example.com",
            date: "2026-12-15T10:00:00Z",
            subject: "feat: set x to 2",
          },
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
    expect(await screen.findByText(byCodeLine("const x = 1;"))).toBeInTheDocument();
    expect(screen.getByText(byCodeLine("const x = 2;"))).toBeInTheDocument();

    // Per-hunk commit attribution is visible by default and toggleable
    expect(screen.getByText("Alice Dev")).toBeInTheDocument();
    expect(screen.getByText("aaaaaaa")).toBeInTheDocument();
    expect(screen.getByText("Bob Dev")).toBeInTheDocument();
    expect(screen.getByText("bbbbbbb")).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Autoría" }));
    expect(screen.queryByText("Alice Dev")).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Autoría" }));
    expect(screen.getByText("Alice Dev")).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Take All Incoming (B)" }));
    await userEvent.click(screen.getByRole("button", { name: "Save & Mark Resolved" }));

    await waitFor(() =>
      expect(api.resolveConflictFile).toHaveBeenCalledWith("src/app.ts", "const x = 2;\n"),
    );
  });

  it("warns on save with unresolved hunks and supports direct Output editing after Take Both", async () => {
    vi.mocked(api.getConflictFile).mockResolvedValue({
      path: "src/app.ts",
      ours_text: "const a = 1;",
      theirs_text: "const b = 2;",
      base_text: "",
      working_text: "<<<<<<< main\nconst a = 1;\n=======\nconst b = 2;\n>>>>>>> feat\n",
      segments: [
        {
          kind: "conflict",
          id: 0,
          ours: ["const a = 1;"],
          base: null,
          theirs: ["const b = 2;"],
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
      used_worktree: false,
      files: [{ path: "src/app.ts", resolved: true }],
    });

    useRepoStore.setState({
      repo: { path: "/r", name: "proj", head: { branch: "main", sha: "aaa" } },
      conflictViewOpen: true,
      conflictState: {
        active: true,
        mode: "merge",
        source_label: "feat",
        target_label: "main",
        used_worktree: false,
        files: [{ path: "src/app.ts", resolved: false }],
      },
    });

    render(<ConflictResolver />);
    expect(await screen.findByText(/Conflict #1 unresolved/)).toBeInTheDocument();

    // Clicking Save with unresolved hunk opens guardrail warning modal
    await userEvent.click(screen.getByRole("button", { name: "Save & Mark Resolved" }));
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));

    // Apply A + B and edit directly inside Output
    await userEvent.click(screen.getByRole("button", { name: "A + B (Edit)" }));
    const editor = screen.getByLabelText("Output conflict 1") as HTMLTextAreaElement;
    expect(editor.value).toBe("const a = 1;\nconst b = 2;");

    await userEvent.clear(editor);
    await userEvent.type(editor, "const combined = 3;");
    expect(screen.getByText("✎ Edited")).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Save & Mark Resolved" }));
    await waitFor(() =>
      expect(api.resolveConflictFile).toHaveBeenCalledWith("src/app.ts", "const combined = 3;\n"),
    );
  });
});
