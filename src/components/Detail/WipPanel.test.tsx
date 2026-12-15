import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../api/git", () => ({
  stageFile: vi.fn(async () => {}),
  unstageFile: vi.fn(async () => {}),
  stageAll: vi.fn(async () => {}),
  unstageAll: vi.fn(async () => {}),
  discardFile: vi.fn(async () => {}),
  commitChanges: vi.fn(async () => "abc"),
  getLastCommitMessage: vi.fn(async () => ({ summary: "", description: "" })),
  getWorkingDetail: vi.fn(async () => ({
    unstaged: [],
    staged: [],
    conflicted: [],
    ahead: 0,
    behind: 0,
    merge_in_progress: false,
    rebase_in_progress: false,
    cherry_pick_in_progress: false,
  })),
  listStashes: vi.fn(async () => []),
  getUndoState: vi.fn(async () => ({
    can_undo: false,
    can_redo: false,
    undo_label: null,
    redo_label: null,
  })),
  getHead: vi.fn(async () => ({ branch: "main", sha: "1" })),
  getAiConfig: vi.fn(async () => ({
    provider: "openai",
    model: "gpt-4o-mini",
    base_url: null,
    style: "conventional",
    language: "auto",
    custom_instructions: null,
    has_api_key: true,
    api_key_source: "keyring",
    configured: true,
    provider_keys: { openai: "keyring" },
  })),
  generateAiCommitMessage: vi.fn(async () => ({
    summary: "feat: add AI commit generation",
    description: "- Analyze staged changes\n- Fill summary and description",
  })),
  describeError: vi.fn(String),
}));

import * as api from "../../api/git";
import { useRepoStore } from "../../store/useRepoStore";
import WipPanel from "./WipPanel";

describe("WipPanel folder grouping", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    window.localStorage.clear();
    useRepoStore.getState().reset();
    useRepoStore.setState({
      repo: { path: "/r", name: "mbv.cms.front", head: { branch: "main", sha: "1" } },
      working: {
        unstaged: [
          {
            path: "src/_v2/modules/alignworks/ProfilePage.tsx",
            old_path: null,
            status: "M",
            is_untracked: false,
          },
          {
            path: "src/_v2/modules/alignworks/components/Achievements/assets/badge1.svg",
            old_path: null,
            status: "?",
            is_untracked: true,
          },
          {
            path: "src/_v2/modules/alignworks/components/Achievements/assets/badge2.svg",
            old_path: null,
            status: "?",
            is_untracked: true,
          },
        ],
        staged: [],
        conflicted: [],
        ahead: 0,
        behind: 0,
        merge_in_progress: false,
        rebase_in_progress: false,
        cherry_pick_in_progress: false,
      },
    });
  });

  it("defaults to compacted Tree mode showing folder groups and crisp filenames", () => {
    render(<WipPanel />);
    expect(screen.getByText("src/_v2/modules/alignworks")).toBeInTheDocument();
    expect(screen.getByText("components/Achievements/assets")).toBeInTheDocument();
    expect(screen.getByText("ProfilePage.tsx")).toBeInTheDocument();
    expect(screen.getByText("badge1.svg")).toBeInTheDocument();
    expect(screen.getByText("badge2.svg")).toBeInTheDocument();
  });

  it("collapses and expands a folder on click", async () => {
    render(<WipPanel />);
    const assetsBtn = screen.getByRole("button", { name: /components\/Achievements\/assets/ });
    expect(screen.getByText("badge1.svg")).toBeInTheDocument();
    await userEvent.click(assetsBtn);
    expect(screen.queryByText("badge1.svg")).not.toBeInTheDocument();
    await userEvent.click(assetsBtn);
    expect(screen.getByText("badge1.svg")).toBeInTheDocument();
  });

  it("stages all files inside a folder when clicking Stage Folder", async () => {
    render(<WipPanel />);
    const stageFolderButtons = screen.getAllByRole("button", { name: "Stage Folder" });
    // Second folder is components/Achievements/assets (2 files)
    await userEvent.click(stageFolderButtons[1]);
    await waitFor(() => expect(api.stageFile).toHaveBeenCalledTimes(2));
    expect(api.stageFile).toHaveBeenCalledWith(
      "src/_v2/modules/alignworks/components/Achievements/assets/badge1.svg",
    );
    expect(api.stageFile).toHaveBeenCalledWith(
      "src/_v2/modules/alignworks/components/Achievements/assets/badge2.svg",
    );
  });

  it("opens a confirmation modal before discarding file changes", async () => {
    render(<WipPanel />);
    const discardBtn = screen.getByRole("button", {
      name: "Discard ProfilePage.tsx",
    });
    await userEvent.click(discardBtn);
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(api.discardFile).not.toHaveBeenCalled();

    await userEvent.click(screen.getByRole("button", { name: "Descartar cambios" }));
    await waitFor(() =>
      expect(api.discardFile).toHaveBeenCalledWith(
        "src/_v2/modules/alignworks/ProfilePage.tsx",
        false,
      ),
    );
  });

  it("collapses and expands Unstaged Files and Staged Files sections independently", async () => {
    render(<WipPanel />);
    const unstagedToggle = screen.getByRole("button", { name: /Unstaged Files \(3\)/ });
    const stagedToggle = screen.getByRole("button", { name: /Staged Files \(0\)/ });

    expect(unstagedToggle).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText("ProfilePage.tsx")).toBeInTheDocument();

    await userEvent.click(unstagedToggle);
    expect(unstagedToggle).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByText("ProfilePage.tsx")).not.toBeInTheDocument();

    await userEvent.click(stagedToggle);
    expect(stagedToggle).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByText("No staged files")).not.toBeInTheDocument();
  });

  it("navigates across Unstaged and Staged files with ArrowDown and ArrowUp", async () => {
    useRepoStore.setState({
      working: {
        unstaged: [
          { path: "a.ts", old_path: null, status: "M", is_untracked: false },
          { path: "b.ts", old_path: null, status: "M", is_untracked: false },
        ],
        staged: [
          { path: "c.ts", old_path: null, status: "A", is_untracked: false },
        ],
        conflicted: [],
        ahead: 0,
        behind: 0,
        merge_in_progress: false,
        rebase_in_progress: false,
        cherry_pick_in_progress: false,
      },
    });
    render(<WipPanel />);

    // Click first unstaged file, then arrow down into second unstaged and into staged
    await userEvent.click(screen.getByText("a.ts"));
    expect(useRepoStore.getState().activeDiff).toMatchObject({ mode: "working", path: "a.ts", staged: false });

    await userEvent.keyboard("{ArrowDown}");
    expect(useRepoStore.getState().activeDiff).toMatchObject({ mode: "working", path: "b.ts", staged: false });

    await userEvent.keyboard("{ArrowDown}");
    expect(useRepoStore.getState().activeDiff).toMatchObject({ mode: "working", path: "c.ts", staged: true });

    await userEvent.keyboard("{ArrowUp}");
    expect(useRepoStore.getState().activeDiff).toMatchObject({ mode: "working", path: "b.ts", staged: false });

    // Typing inside Commit summary does not hijack arrows
    const summary = screen.getByLabelText("Commit summary");
    await userEvent.click(summary);
    await userEvent.keyboard("{ArrowDown}");
    expect(useRepoStore.getState().activeDiff).toMatchObject({ mode: "working", path: "b.ts", staged: false });
  });

  it("disables a file row and its action button while staging is in progress", async () => {
    let resolveStage!: () => void;
    vi.mocked(api.stageFile).mockImplementationOnce(
      () => new Promise<void>((r) => (resolveStage = r)),
    );
    useRepoStore.setState({
      working: {
        unstaged: [{ path: "slow.ts", old_path: null, status: "M", is_untracked: false }],
        staged: [],
        conflicted: [],
        ahead: 0,
        behind: 0,
        merge_in_progress: false,
        rebase_in_progress: false,
        cherry_pick_in_progress: false,
      },
    });
    render(<WipPanel />);

    const stageBtn = screen.getByRole("button", { name: "Stage File" });
    await userEvent.click(stageBtn);

    const pendingBtn = await screen.findByRole("button", { name: "Staging…" });
    expect(pendingBtn).toBeDisabled();
    expect(pendingBtn.closest(".wip-file-row")).toHaveClass("is-pending");

    resolveStage();
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: "Staging…" })).not.toBeInTheDocument(),
    );
  });

  it("opens confirmation modal and discards all files in a folder", async () => {
    render(<WipPanel />);
    const discardFolderBtns = screen.getAllByRole("button", { name: "Discard Folder" });
    // Second folder is components/Achievements/assets (2 files)
    const discardFolderBtn = discardFolderBtns[1];
    await userEvent.click(discardFolderBtn);

    const dialog = within(screen.getByTestId("section-unstaged")).getByRole("dialog", {
      name: "Descartar cambios de la carpeta",
    });
    expect(dialog).toHaveTextContent(
      "src/_v2/modules/alignworks/components/Achievements/assets (2 archivos)",
    );
    expect(api.discardFile).not.toHaveBeenCalled();

    // Cancel closes without discarding
    await userEvent.click(screen.getByRole("button", { name: "Cancelar" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(api.discardFile).not.toHaveBeenCalled();

    // Confirm discards both untracked files in that folder
    await userEvent.click(discardFolderBtn);
    await userEvent.click(screen.getByRole("button", { name: "Descartar cambios" }));
    await waitFor(() => expect(api.discardFile).toHaveBeenCalledTimes(2));
    expect(api.discardFile).toHaveBeenCalledWith(
      "src/_v2/modules/alignworks/components/Achievements/assets/badge1.svg",
      true,
    );
    expect(api.discardFile).toHaveBeenCalledWith(
      "src/_v2/modules/alignworks/components/Achievements/assets/badge2.svg",
      true,
    );
  });

  it("opens confirmation modal on Discard All, discards all unstaged files, and clears activeDiff", async () => {
    useRepoStore.setState({
      activeDiff: {
        mode: "working",
        path: "src/_v2/modules/alignworks/ProfilePage.tsx",
        staged: false,
        isUntracked: false,
        status: "M",
      },
    });
    render(<WipPanel />);

    // Collapse Unstaged Files first; clicking Discard All should auto-expand and show modal inside it
    const unstagedToggle = screen.getByRole("button", { name: /Unstaged Files \(3\)/ });
    await userEvent.click(unstagedToggle);
    expect(unstagedToggle).toHaveAttribute("aria-expanded", "false");

    await userEvent.click(screen.getByRole("button", { name: "Discard All" }));
    expect(unstagedToggle).toHaveAttribute("aria-expanded", "true");
    expect(
      within(screen.getByTestId("section-unstaged")).getByRole("dialog", {
        name: "Descartar todos los cambios",
      }),
    ).toBeInTheDocument();
    expect(api.discardFile).not.toHaveBeenCalled();

    await userEvent.click(screen.getByRole("button", { name: "Descartar cambios" }));
    await waitFor(() => expect(api.discardFile).toHaveBeenCalledTimes(3));
    expect(api.discardFile).toHaveBeenCalledWith(
      "src/_v2/modules/alignworks/ProfilePage.tsx",
      false,
    );
    expect(api.discardFile).toHaveBeenCalledWith(
      "src/_v2/modules/alignworks/components/Achievements/assets/badge1.svg",
      true,
    );
    expect(api.discardFile).toHaveBeenCalledWith(
      "src/_v2/modules/alignworks/components/Achievements/assets/badge2.svg",
      true,
    );
    expect(useRepoStore.getState().activeDiff).toBeNull();
  });

  it("does not render discard buttons in Staged Files section", () => {
    useRepoStore.setState({
      working: {
        unstaged: [],
        staged: [
          { path: "src/app/index.ts", old_path: null, status: "M", is_untracked: false },
        ],
        conflicted: [],
        ahead: 0,
        behind: 0,
        merge_in_progress: false,
        rebase_in_progress: false,
        cherry_pick_in_progress: false,
      },
    });
    render(<WipPanel />);
    expect(screen.queryByRole("button", { name: "Discard All" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Discard Folder" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Discard / })).not.toBeInTheDocument();
  });

  it("generates summary and description with AI and allows undoing overwritten draft", async () => {
    render(<WipPanel />);

    const summaryInput = screen.getByLabelText("Commit summary") as HTMLInputElement;
    const descInput = screen.getByLabelText("Commit description") as HTMLTextAreaElement;

    await userEvent.type(summaryInput, "draft title");
    await userEvent.type(descInput, "draft body");

    await userEvent.click(screen.getByTestId("btn-ai-generate"));

    await waitFor(() =>
      expect(api.generateAiCommitMessage).toHaveBeenCalledWith(false),
    );
    expect(summaryInput.value).toBe("feat: add AI commit generation");
    expect(descInput.value).toBe("- Analyze staged changes\n- Fill summary and description");
    expect(screen.getByTestId("ai-undo-bar")).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Deshacer" }));
    expect(summaryInput.value).toBe("draft title");
    expect(descInput.value).toBe("draft body");
    expect(screen.queryByTestId("ai-undo-bar")).not.toBeInTheDocument();
  });

  it("opens Settings on the IA tab when AI provider is not configured", async () => {
    vi.mocked(api.getAiConfig).mockResolvedValueOnce({
      provider: "openai",
      model: "gpt-4o-mini",
      base_url: null,
      style: "conventional",
      language: "auto",
      custom_instructions: null,
      has_api_key: false,
      api_key_source: null,
      configured: false,
      provider_keys: {},
    });
    useRepoStore.setState({ aiConfig: null, settingsOpen: false, settingsTab: "github" });

    render(<WipPanel />);
    await userEvent.click(screen.getByTestId("btn-ai-generate"));

    await waitFor(() => {
      expect(useRepoStore.getState().settingsOpen).toBe(true);
      expect(useRepoStore.getState().settingsTab).toBe("ai");
    });
    expect(api.generateAiCommitMessage).not.toHaveBeenCalled();
  });
});
