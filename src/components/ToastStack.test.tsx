import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../api/git", () => ({
  openExternalUrl: vi.fn(async () => {}),
}));

import * as api from "../api/git";
import { useRepoStore } from "../store/useRepoStore";
import ToastStack from "./ToastStack";

describe("ToastStack", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();
    useRepoStore.getState().dismissToast();
  });

  afterEach(() => {
    vi.useRealTimers();
    useRepoStore.getState().dismissToast();
  });

  it("renders nothing when there are no toasts", () => {
    const { container } = render(<ToastStack />);
    expect(container.firstChild).toBeNull();
  });

  it("renders ok, info, warn, and error toasts with expected roles and content", () => {
    useRepoStore.getState().showToast("Checked out feat/ui", "ok", {
      description: "Working tree clean",
    });
    useRepoStore.getState().showToast("Merge conflicts in 2 file(s)", "warn");
    useRepoStore.getState().showToast("Push rejected", "error");

    render(<ToastStack placement="workspace" />);

    expect(screen.getByText("Checked out feat/ui")).toBeInTheDocument();
    expect(screen.getByText("Working tree clean")).toBeInTheDocument();
    expect(screen.getByText("Merge conflicts in 2 file(s)")).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent("Push rejected");
    expect(screen.getAllByRole("status")).toHaveLength(2);
  });

  it("caps visible toasts to 3 and keeps persistent errors over older non-error toasts", () => {
    const show = useRepoStore.getState().showToast;
    show("First ok", "ok");
    show("Critical error", "error");
    show("Second info", "info");
    show("Third warn", "warn");

    render(<ToastStack />);

    expect(screen.queryByText("First ok")).toBeNull();
    expect(screen.getByText("Critical error")).toBeInTheDocument();
    expect(screen.getByText("Second info")).toBeInTheDocument();
    expect(screen.getByText("Third warn")).toBeInTheDocument();
  });

  it("auto-dismisses non-error toasts and pauses timer while hovered", () => {
    useRepoStore.getState().showToast("Staged file.ts", "ok");
    render(<ToastStack />);

    const card = screen.getByRole("status");
    expect(card).toHaveTextContent("Staged file.ts");

    act(() => {
      vi.advanceTimersByTime(2500);
    });
    expect(screen.getByText("Staged file.ts")).toBeInTheDocument();

    fireEvent.mouseEnter(card);
    act(() => {
      vi.advanceTimersByTime(10000);
    });
    expect(screen.getByText("Staged file.ts")).toBeInTheDocument();

    fireEvent.mouseLeave(card);
    act(() => {
      vi.advanceTimersByTime(2100);
    });
    expect(screen.queryByText("Staged file.ts")).toBeNull();
  });

  it("keeps error toasts persistent until manually dismissed", () => {
    useRepoStore.getState().showToast("Authentication failed", "error");
    render(<ToastStack />);

    act(() => {
      vi.advanceTimersByTime(60000);
    });
    expect(screen.getByRole("alert")).toHaveTextContent("Authentication failed");

    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("supports action callbacks and backward-compatible PR URL links", () => {
    const onResolve = vi.fn();
    useRepoStore.getState().showToast("PR #12 created", "ok", "https://example.com/pr/12");
    useRepoStore.getState().showToast("Conflicts found", "warn", {
      action: { label: "Resolve", onClick: onResolve },
    });

    render(<ToastStack />);

    const prLink = screen.getByRole("link", { name: "Open PR ↗" });
    expect(prLink).toHaveAttribute("href", "https://example.com/pr/12");

    fireEvent.click(prLink);
    expect(api.openExternalUrl).toHaveBeenCalledWith("https://example.com/pr/12");
    expect(screen.queryByText("PR #12 created")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Resolve" }));
    expect(onResolve).toHaveBeenCalledTimes(1);
    expect(screen.queryByText("Conflicts found")).toBeNull();
  });

  it("renders description and clickable linkUrl opening via openExternalUrl", () => {
    useRepoStore.getState().showToast("Created Pull Request #1: Demo", "ok", {
      description: "feature/demo → main",
      linkUrl: "https://github.com/org/repo/pull/1",
      durationMs: 8000,
      action: { label: "Open PR ↗", href: "https://github.com/org/repo/pull/1" },
    });

    render(<ToastStack />);
    expect(screen.getByText("feature/demo → main")).toBeInTheDocument();
    const urlLink = screen.getByRole("link", { name: "https://github.com/org/repo/pull/1" });
    fireEvent.click(urlLink);
    expect(api.openExternalUrl).toHaveBeenCalledWith("https://github.com/org/repo/pull/1");
    expect(screen.queryByText("Created Pull Request #1: Demo")).toBeNull();
  });
});
