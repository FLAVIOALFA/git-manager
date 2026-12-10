import { act, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { RefInfo } from "../../api/types";

vi.mock("../../api/git");

import { FAVORITE_BRANCHES_STORAGE_KEY, useRepoStore } from "../../store/useRepoStore";
import Sidebar from "./Sidebar";

const r = (name: string, kind: RefInfo["kind"], is_head = false): RefInfo => ({
  name,
  kind,
  sha: "b".repeat(40),
  is_head,
});

describe("Sidebar", () => {
  beforeEach(() => {
    window.localStorage.clear();
    useRepoStore.getState().reset();
    useRepoStore.setState({
      repo: {
        path: "/repos/demo",
        name: "demo",
        head: { branch: "main", sha: "b".repeat(40) },
      },
      refs: [
        r("main", "local", true),
        r("pack/RB2-1", "local"),
        r("origin/main", "remote"),
        r("origin/dev", "remote"),
        r("origin/x", "remote"),
        r("v1.0", "tag"),
      ],
    });
  });

  it("sidebar ref labels are plain rows, never inside the graph pill container", () => {
    const { container } = render(<Sidebar />);
    const labels = container.querySelectorAll(".ref-label");
    expect(labels.length).toBeGreaterThan(0);
    labels.forEach((l) => {
      expect(l.closest(".graph-refs")).toBeNull();
      expect(l.closest(".ref-item")).not.toBeNull();
    });
  });

  it("shows section counters and marks the HEAD branch with a check", () => {
    render(<Sidebar />);
    expect(within(screen.getByTestId("section-LOCAL")).getByTestId("count")).toHaveTextContent("2");
    expect(within(screen.getByTestId("section-REMOTE")).getByTestId("count")).toHaveTextContent("3");
    expect(within(screen.getByTestId("section-TAGS")).getByTestId("count")).toHaveTextContent("1");
    expect(screen.getByText("main", { selector: ".ref-label" }).parentElement).toHaveTextContent("✓");
  });

  it("does not mount collapsed folders, expands on click, and leaf click jumps", async () => {
    const jump = vi.fn(async () => {});
    useRepoStore.setState({ jumpToRef: jump });
    render(<Sidebar />);
    expect(screen.queryByText("RB2-1")).not.toBeInTheDocument();
    await userEvent.click(screen.getByText("pack"));
    await userEvent.click(screen.getByText("RB2-1"));
    expect(jump).toHaveBeenCalledWith("pack/RB2-1");
  });

  it("filters via the search box", async () => {
    render(<Sidebar />);
    await userEvent.type(screen.getByPlaceholderText("Filter branches, tags, PRs"), "rb2");
    expect(screen.getByText("RB2-1")).toBeInTheDocument();
    expect(screen.queryByText("v1.0")).not.toBeInTheDocument();
  });
});

describe("Sidebar HEAD expansion", () => {
  it("opens the HEAD folder when refs arrive after mount", async () => {
    useRepoStore.getState().reset();
    render(<Sidebar />);
    expect(screen.queryByText("deep")).not.toBeInTheDocument();
    act(() => {
      useRepoStore.setState({ refs: [r("feat/deep", "local", true)] });
    });
    expect(await screen.findByText("deep")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /feat/ })).toHaveAttribute("aria-expanded", "true");
  });
});

describe("Sidebar favorites and context menu", () => {
  beforeEach(() => {
    window.localStorage.clear();
    useRepoStore.getState().reset();
    useRepoStore.setState({
      repo: {
        path: "/repos/demo",
        name: "demo",
        head: { branch: "main", sha: "a".repeat(40) },
      },
      refs: [
        r("main", "local", true),
        r("pack/RB2-1", "local"),
        r("origin/dev", "remote"),
        r("v1.0", "tag"),
      ],
    });
  });

  it("hides FAVORITES when empty, toggles via inline star without jumping, and persists per repo", async () => {
    const jump = vi.fn(async () => {});
    useRepoStore.setState({ jumpToRef: jump });

    render(<Sidebar />);
    expect(screen.queryByTestId("section-FAVORITES")).not.toBeInTheDocument();

    // Expand pack folder and star pack/RB2-1
    await userEvent.click(screen.getByText("pack"));
    const rb2Row = screen.getByText("RB2-1").closest(".ref-row") as HTMLElement;
    await userEvent.click(within(rb2Row).getByRole("button", { name: "Marcar como favorita" }));

    expect(jump).not.toHaveBeenCalled();
    const favSection = screen.getByTestId("section-FAVORITES");
    expect(within(favSection).getByTestId("count")).toHaveTextContent("1");
    expect(within(favSection).getByText("pack/RB2-1")).toBeInTheDocument();

    // Persisted in localStorage keyed by repo path
    const stored = JSON.parse(window.localStorage.getItem(FAVORITE_BRANCHES_STORAGE_KEY) || "{}");
    expect(stored["/repos/demo"]).toEqual(["local:pack/RB2-1"]);

    // Unstar removes it and hides the section again
    await userEvent.click(
      within(favSection).getByRole("button", { name: "Quitar de favoritas" }),
    );
    expect(screen.queryByTestId("section-FAVORITES")).not.toBeInTheDocument();
  });

  it("hides favorite branches that no longer exist in refs", () => {
    useRepoStore.setState({
      favoriteBranches: ["local:deleted-branch", "local:pack/RB2-1"],
    });
    render(<Sidebar />);
    const favSection = screen.getByTestId("section-FAVORITES");
    expect(within(favSection).getByTestId("count")).toHaveTextContent("1");
    expect(within(favSection).getByText("pack/RB2-1")).toBeInTheDocument();
    expect(within(favSection).queryByText("deleted-branch")).not.toBeInTheDocument();
  });

  it("opens the full graph-equivalent context menu on sidebar branches and tags", async () => {
    const runPullBranch = vi.fn(async () => {});
    const runDeleteBranch = vi.fn(async () => {});
    const jumpToRef = vi.fn(async () => {});
    useRepoStore.setState({ runPullBranch, runDeleteBranch, jumpToRef });

    render(<Sidebar />);
    await userEvent.click(screen.getByText("pack"));
    const branchBtn = screen.getByText("RB2-1").closest("button")!;

    // Right-click local non-HEAD branch
    fireEvent.contextMenu(branchBtn);
    expect(screen.getByRole("button", { name: "Checkout pack/RB2-1" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Pull pack/RB2-1" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Merge pack/RB2-1 into main" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Create branch here…" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Cherry-pick commit" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Revert commit" })).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Reset current branch to here (Mixed)" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Fijar árbol de pack/RB2-1" })).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Agregar pack/RB2-1 a favoritas" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Create Pull Request…" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Copy branch name" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Copy commit SHA" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Delete pack/RB2-1" })).toBeInTheDocument();

    // Copy branch name copies to clipboard and shows toast
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText },
      configurable: true,
    });
    await userEvent.click(screen.getByRole("button", { name: "Copy branch name" }));
    expect(writeText).toHaveBeenCalledWith("pack/RB2-1");

    // Re-open for Fijar árbol
    fireEvent.contextMenu(branchBtn);

    // Fijar árbol pins in store and jumps to ref
    await userEvent.click(screen.getByRole("button", { name: "Fijar árbol de pack/RB2-1" }));
    expect(useRepoStore.getState().pinnedHighlight).toEqual({
      sha: "b".repeat(40),
      name: "pack/RB2-1",
    });
    expect(jumpToRef).toHaveBeenCalledWith("pack/RB2-1");

    // Delete opens confirmation modal
    fireEvent.contextMenu(branchBtn);
    await userEvent.click(screen.getByRole("button", { name: "Delete pack/RB2-1" }));
    expect(screen.getByRole("dialog", { name: "Eliminar rama local" })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Eliminar rama" }));
    expect(runDeleteBranch).toHaveBeenCalledWith("pack/RB2-1");

    // Create branch here opens modal
    fireEvent.contextMenu(branchBtn);
    await userEvent.click(screen.getByRole("button", { name: "Create branch here…" }));
    expect(screen.getByRole("dialog", { name: "Crear nueva rama" })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Cancelar" }));

    // Right-click tag adapts menu (no Checkout/Pull/Merge/Delete/Favorite/PR)
    const tagBtn = screen.getByText("v1.0").closest("button")!;
    fireEvent.contextMenu(tagBtn);
    expect(screen.getByRole("button", { name: "Create branch here…" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Copy commit SHA" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Checkout / })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Delete / })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Agregar .* a favoritas/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Copy branch name" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Create Pull Request…" })).not.toBeInTheDocument();
  });

  it("supports pointer drag-and-drop between branches to trigger BranchDropMenu", async () => {
    const jumpToRef = vi.fn(async () => {});
    useRepoStore.setState({ jumpToRef });

    render(<Sidebar />);
    await userEvent.click(screen.getByText("pack"));

    const sourceBtn = screen.getByText("RB2-1").closest("button")!;
    const targetBtn = screen.getByText("main", { selector: ".ref-label" }).closest("button")!;

    const origElementFromPoint = document.elementFromPoint;
    document.elementFromPoint = vi.fn(() => targetBtn);
    try {
      fireEvent.pointerDown(sourceBtn, { button: 0, clientX: 50, clientY: 100 });
      fireEvent.pointerMove(window, { clientX: 50, clientY: 140 });
      expect(targetBtn).toHaveClass("ref-drop-hover");
      expect(screen.getByText("→")).toBeInTheDocument();

      fireEvent.pointerUp(window, { clientX: 50, clientY: 140 });
    } finally {
      document.elementFromPoint = origElementFromPoint;
    }

    expect(useRepoStore.getState().dropAction).toEqual({
      source: "pack/RB2-1",
      sourceKind: "local",
      target: "main",
      targetKind: "local",
      x: 50,
      y: 140,
    });
    expect(jumpToRef).not.toHaveBeenCalled();
  });
});
