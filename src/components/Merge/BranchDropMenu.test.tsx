import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../api/git");

import { useRepoStore } from "../../store/useRepoStore";
import BranchDropMenu from "./BranchDropMenu";

describe("BranchDropMenu", () => {
  beforeEach(() => {
    useRepoStore.getState().reset();
    useRepoStore.setState({
      repo: { path: "/r", name: "proj", head: { branch: "work/wip", sha: "aaa" } },
      dropAction: {
        source: "feature/login",
        sourceKind: "local",
        target: "main",
        targetKind: "local",
        x: 200,
        y: 200,
      },
    });
  });

  it("offers zero-checkout merge when target is not HEAD and invokes runMerge", async () => {
    const runMerge = vi.fn(async () => null);
    useRepoStore.setState({ runMerge });
    render(<BranchDropMenu />);
    expect(screen.getByText(/untouched/i)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("menuitem", { name: /Merge feature\/login into main/i }));
    expect(runMerge).toHaveBeenCalledWith("feature/login", "main");
    expect(useRepoStore.getState().dropAction).toBeNull();
  });

  it("opens Create Pull Request modal pre-filled with source and target branches", async () => {
    render(<BranchDropMenu />);
    await userEvent.click(
      screen.getByRole("menuitem", { name: /Start a Pull Request from feature\/login to main/i }),
    );
    expect(useRepoStore.getState().prModal).toEqual({
      open: true,
      fromBranch: "feature/login",
      toBranch: "main",
    });
  });
});
