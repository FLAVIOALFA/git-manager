import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { RefInfo } from "../../api/types";

vi.mock("../../api/git");

import { useRepoStore } from "../../store/useRepoStore";
import Sidebar from "./Sidebar";

const r = (name: string, kind: RefInfo["kind"], is_head = false): RefInfo => ({
  name,
  kind,
  sha: "b".repeat(40),
  is_head,
});

describe("Sidebar", () => {
  beforeEach(() => {
    useRepoStore.getState().reset();
    useRepoStore.setState({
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
    await userEvent.type(screen.getByPlaceholderText("Filtrar ramas y tags"), "rb2");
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
