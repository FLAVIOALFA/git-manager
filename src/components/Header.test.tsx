import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../api/git", () => ({
  getStatus: vi.fn(),
  getHead: vi.fn(),
  getRefs: vi.fn(async () => []),
  getGraph: vi.fn(async () => ({ rows: [], next_offset: 0, done: true })),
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
  listRecentRepos: vi.fn(async () => []),
  getConflictState: vi.fn(async () => ({
    active: false,
    mode: "merge",
    source_label: "",
    target_label: "",
    used_worktree: false,
    files: [],
  })),
  getUndoState: vi.fn(async () => ({
    can_undo: false,
    can_redo: false,
    undo_label: null,
    redo_label: null,
  })),
  pullCurrent: vi.fn(async () => "ok"),
  pushCurrent: vi.fn(async () => "ok"),
  pickFolder: vi.fn(),
  describeError: vi.fn((e: unknown) => (e instanceof Error ? e.message : String(e))),
}));

import {
  getConflictState,
  getHead,
  getStatus,
  listRecentRepos,
  pickFolder,
  pullCurrent,
  pushCurrent,
} from "../api/git";
import { FAVORITE_REPOS_STORAGE_KEY, useRepoStore } from "../store/useRepoStore";
import Header from "./Header";

const getStatusMock = vi.mocked(getStatus);
const getHeadMock = vi.mocked(getHead);
const getConflictStateMock = vi.mocked(getConflictState);
const listRecentReposMock = vi.mocked(listRecentRepos);
const pullCurrentMock = vi.mocked(pullCurrent);
const pushCurrentMock = vi.mocked(pushCurrent);
const pickFolderMock = vi.mocked(pickFolder);

function setRepo(head: { branch: string | null; sha: string | null }) {
  useRepoStore.setState({ repo: { path: "/r", name: "proj", head } });
}

describe("Header", () => {
  beforeEach(() => {
    window.localStorage.clear();
    useRepoStore.getState().reset();
    useRepoStore.setState({
      refreshWorking: vi.fn(async () => {}),
      favoriteRepos: [],
      tabs: [],
    });
    listRecentReposMock.mockReset();
    listRecentReposMock.mockResolvedValue([]);
    getStatusMock.mockReset();
    getStatusMock.mockResolvedValue({ modified: 0, added: 0, deleted: 0 });
    getHeadMock.mockReset();
    getHeadMock.mockImplementation(async () => useRepoStore.getState().repo!.head);
  });

  it("shows repo name and branch", async () => {
    setRepo({ branch: "main", sha: "abcdef1234567" });
    render(<Header />);
    expect(screen.getByText("proj")).toBeInTheDocument();
    expect(screen.getByText("main")).toBeInTheDocument();
    await waitFor(() => expect(getStatusMock).toHaveBeenCalled());
  });

  it("shows detached HEAD with short sha", async () => {
    setRepo({ branch: null, sha: "abcdef1234567" });
    render(<Header />);
    expect(screen.getByText("Detached HEAD (abcdef1)")).toBeInTheDocument();
    await waitFor(() => expect(getStatusMock).toHaveBeenCalled());
  });

  it("shows 'No commits' when there is no sha", async () => {
    setRepo({ branch: null, sha: null });
    render(<Header />);
    expect(screen.getByText("No commits")).toBeInTheDocument();
    await waitFor(() => expect(getStatusMock).toHaveBeenCalled());
  });

  it("renders working-tree counts", async () => {
    getStatusMock.mockResolvedValue({ modified: 3, added: 1, deleted: 0 });
    setRepo({ branch: "main", sha: "a" });
    render(<Header />);
    expect(await screen.findByLabelText("Working tree status")).toHaveTextContent("● 3 +1 −0");
  });

  it("hides the summary when everything is zero", async () => {
    setRepo({ branch: "main", sha: "a" });
    render(<Header />);
    await waitFor(() => expect(getStatusMock).toHaveBeenCalled());
    expect(screen.queryByLabelText("Working tree status")).toBeNull();
  });

  it("does not crash when getStatus fails", async () => {
    getStatusMock.mockRejectedValue(new Error("boom"));
    setRepo({ branch: "main", sha: "a" });
    render(<Header />);
    await waitFor(() => expect(getStatusMock).toHaveBeenCalled());
    expect(screen.getByText("proj")).toBeInTheDocument();
    expect(screen.queryByLabelText("Working tree status")).toBeNull();
  });

  it("refreshes on window focus and ignores stale responses", async () => {
    let resolveFirst!: (v: { modified: number; added: number; deleted: number }) => void;
    getStatusMock.mockReturnValueOnce(new Promise((r) => (resolveFirst = r)));
    getStatusMock.mockResolvedValueOnce({ modified: 5, added: 0, deleted: 0 });
    setRepo({ branch: "main", sha: "a" });
    render(<Header />);
    await act(async () => {
      window.dispatchEvent(new Event("focus"));
    });
    expect(await screen.findByLabelText("Working tree status")).toHaveTextContent("● 5");
    await act(async () => {
      resolveFirst({ modified: 9, added: 0, deleted: 0 });
    });
    expect(screen.getByLabelText("Working tree status")).toHaveTextContent("● 5");
  });

  it("updates the branch label on focus after an external checkout", async () => {
    setRepo({ branch: "main", sha: "a" });
    render(<Header />);
    await waitFor(() => expect(getStatusMock).toHaveBeenCalled());
    expect(screen.getByText("main")).toBeInTheDocument();
    getHeadMock.mockResolvedValue({ branch: "feature/x", sha: "b" });
    await act(async () => {
      window.dispatchEvent(new Event("focus"));
    });
    expect(await screen.findByText("feature/x")).toBeInTheDocument();
    expect(screen.queryByText("main")).toBeNull();
  });

  it("ignores a stale getHead response", async () => {
    setRepo({ branch: "main", sha: "a" });
    let resolveFirst!: (v: { branch: string | null; sha: string | null }) => void;
    getHeadMock.mockReset();
    getHeadMock.mockReturnValueOnce(new Promise((r) => (resolveFirst = r)));
    getHeadMock.mockResolvedValueOnce({ branch: "new", sha: "c" });
    render(<Header />);
    await act(async () => {
      window.dispatchEvent(new Event("focus"));
      window.dispatchEvent(new Event("focus"));
    });
    expect(await screen.findByText("new")).toBeInTheDocument();
    await act(async () => {
      resolveFirst({ branch: "old", sha: "z" });
    });
    expect(screen.getByText("new")).toBeInTheDocument();
  });

  it("'Switch Repo' returns to a clean store", async () => {
    setRepo({ branch: "main", sha: "a" });
    useRepoStore.setState({ error: "x", selectedSha: "a" });
    render(<Header />);
    fireEvent.click(screen.getByRole("button", { name: "Switch Repo" }));
    const s = useRepoStore.getState();
    expect(s.repo).toBeNull();
    expect(s.error).toBeNull();
    expect(s.selectedSha).toBeNull();
    await waitFor(() => expect(getStatusMock).toHaveBeenCalled());
  });

  it("asks for confirmation before pushing a local branch that does not exist on origin", async () => {
    pushCurrentMock.mockClear();
    const runAction = vi.fn(async (_label: string, fn: () => Promise<unknown>) => {
      await fn();
      return true;
    });
    setRepo({ branch: "feat/new-branch", sha: "a" });
    useRepoStore.setState({
      refs: [{ name: "feat/new-branch", kind: "local", sha: "a", is_head: true }],
      runAction,
    });
    render(<Header />);

    fireEvent.click(screen.getByRole("button", { name: "Push" }));
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(screen.getByText("origin/feat/new-branch")).toBeInTheDocument();
    expect(pushCurrentMock).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Subir a origin" }));
    await waitFor(() => expect(pushCurrentMock).toHaveBeenCalledWith(false));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("pushes directly without confirmation when origin/<branch> already exists", async () => {
    pushCurrentMock.mockClear();
    const runAction = vi.fn(async (_label: string, fn: () => Promise<unknown>) => {
      await fn();
      return true;
    });
    setRepo({ branch: "main", sha: "a" });
    useRepoStore.setState({
      refs: [
        { name: "main", kind: "local", sha: "a", is_head: true },
        { name: "origin/main", kind: "remote", sha: "a", is_head: false },
      ],
      runAction,
    });
    render(<Header />);

    fireEvent.click(screen.getByRole("button", { name: "Push" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    await waitFor(() => expect(pushCurrentMock).toHaveBeenCalledWith(false));
  });

  it("opens the '+' add-repo menu in a portal and opens another local repository", async () => {
    const openRepoSpy = vi.fn(async () => {});
    pickFolderMock.mockResolvedValueOnce("/r2");
    setRepo({ branch: "main", sha: "a" });
    useRepoStore.setState({
      tabs: [{ path: "/r", name: "proj" }],
      openRepo: openRepoSpy,
    });
    render(<Header />);

    fireEvent.click(screen.getByRole("button", { name: "Open repository in new tab" }));
    const menu = await screen.findByRole("menu");
    expect(menu.parentElement).toBe(document.body);

    fireEvent.click(screen.getByRole("menuitem", { name: "Abrir repositorio local…" }));
    await waitFor(() => expect(pickFolderMock).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(openRepoSpy).toHaveBeenCalledWith("/r2"));
  });

  it("proactively opens push-behind modal when behind > 0 and runs pull + push", async () => {
    pushCurrentMock.mockClear();
    pullCurrentMock.mockClear();
    setRepo({ branch: "pack/alw-397", sha: "a" });
    useRepoStore.setState({
      refs: [
        { name: "pack/alw-397", kind: "local", sha: "a", is_head: true },
        { name: "origin/pack/alw-397", kind: "remote", sha: "b", is_head: false },
      ],
      working: {
        unstaged: [],
        staged: [],
        conflicted: [],
        ahead: 1,
        behind: 2,
        merge_in_progress: false,
        rebase_in_progress: false,
        cherry_pick_in_progress: false,
      },
    });
    render(<Header />);

    fireEvent.click(screen.getByRole("button", { name: "Push" }));
    expect(
      screen.getByRole("dialog", { name: "La rama remota tiene cambios más nuevos" }),
    ).toBeInTheDocument();
    expect(pushCurrentMock).not.toHaveBeenCalled();

    fireEvent.click(
      screen.getByRole("button", { name: /Pull \(fast-forward if possible\) y Push/i }),
    );
    await waitFor(() => expect(pullCurrentMock).toHaveBeenCalledWith(false));
    await waitFor(() => expect(pushCurrentMock).toHaveBeenCalledWith(false));
  });

  it("reactively opens push-behind modal on non-fast-forward push rejection without showing error toast", async () => {
    pushCurrentMock.mockReset();
    pullCurrentMock.mockReset();
    pushCurrentMock
      .mockRejectedValueOnce(
        new Error(
          "! [rejected] main -> main (non-fast-forward) hint: Updates were rejected because the tip of your current branch is behind",
        ),
      )
      .mockResolvedValueOnce("ok");
    pullCurrentMock.mockResolvedValueOnce("ok");

    setRepo({ branch: "main", sha: "a" });
    useRepoStore.setState({
      refs: [
        { name: "main", kind: "local", sha: "a", is_head: true },
        { name: "origin/main", kind: "remote", sha: "a", is_head: false },
      ],
    });
    render(<Header />);

    fireEvent.click(screen.getByRole("button", { name: "Push" }));
    expect(
      await screen.findByRole("dialog", { name: "La rama remota tiene cambios más nuevos" }),
    ).toBeInTheDocument();
    expect(useRepoStore.getState().error).toBeNull();
    expect(useRepoStore.getState().toasts.filter((t) => t.kind === "error")).toHaveLength(0);

    fireEvent.click(screen.getByRole("button", { name: /Pull \(rebase\) y Push/i }));
    await waitFor(() => expect(pullCurrentMock).toHaveBeenCalledWith(true));
    await waitFor(() => expect(pushCurrentMock).toHaveBeenCalledTimes(2));
  });

  it("stops push and opens Conflict Editor if pull produces conflicts", async () => {
    pushCurrentMock.mockReset();
    pullCurrentMock.mockReset();
    pullCurrentMock.mockRejectedValueOnce(new Error("CONFLICT (content): Merge conflict in a.ts"));
    getConflictStateMock.mockResolvedValueOnce({
      active: true,
      mode: "merge",
      source_label: "origin/main",
      target_label: "main",
      used_worktree: false,
      files: [{ path: "a.ts", resolved: false }],
    });

    setRepo({ branch: "main", sha: "a" });
    useRepoStore.setState({
      refs: [
        { name: "main", kind: "local", sha: "a", is_head: true },
        { name: "origin/main", kind: "remote", sha: "b", is_head: false },
      ],
      working: {
        unstaged: [],
        staged: [],
        conflicted: [],
        ahead: 1,
        behind: 1,
        merge_in_progress: false,
        rebase_in_progress: false,
        cherry_pick_in_progress: false,
      },
    });
    render(<Header />);

    fireEvent.click(screen.getByRole("button", { name: "Push" }));
    fireEvent.click(
      screen.getByRole("button", { name: /Pull \(fast-forward if possible\) y Push/i }),
    );

    await waitFor(() => expect(useRepoStore.getState().conflictViewOpen).toBe(true));
    expect(pushCurrentMock).not.toHaveBeenCalled();
  });

  it("shows recent repos in '+' menu, supports filtering, favorites, keyboard open, and Ctrl+O", async () => {
    const openRepoSpy = vi.fn(async () => {});
    listRecentReposMock.mockResolvedValue([
      "D:\\works\\mbv.cms.front",
      "D:\\works\\mbv.cms.scripts",
      "D:\\works\\mbv.cms.api",
    ]);
    useRepoStore.setState({
      repo: {
        path: "D:\\works\\mbv.cms.front",
        name: "mbv.cms.front",
        head: { branch: "main", sha: "a" },
      },
      tabs: [
        { path: "D:\\works\\mbv.cms.front", name: "mbv.cms.front" },
        { path: "D:\\works\\mbv.cms.api", name: "mbv.cms.api" },
      ],
      openRepo: openRepoSpy,
    });
    render(<Header />);

    // Open via Ctrl+O
    fireEvent.keyDown(window, { key: "o", ctrlKey: true });
    expect(await screen.findByText("mbv.cms.scripts")).toBeInTheDocument();
    expect(screen.getByText("Activo")).toBeInTheDocument();
    expect(screen.getByText("Abierto")).toBeInTheDocument();

    // Star mbv.cms.scripts as favorite
    const scriptsRow = screen.getByText("mbv.cms.scripts").closest("li")!;
    const starBtn = scriptsRow.querySelector("button.repo-switcher-star") as HTMLButtonElement;
    fireEvent.click(starBtn);
    expect(useRepoStore.getState().favoriteRepos).toEqual(["D:\\works\\mbv.cms.scripts"]);
    expect(JSON.parse(window.localStorage.getItem(FAVORITE_REPOS_STORAGE_KEY) || "[]")).toEqual([
      "D:\\works\\mbv.cms.scripts",
    ]);

    // Filter and press Enter to open
    const searchInput = screen.getByLabelText("Filtrar repositorios");
    fireEvent.change(searchInput, { target: { value: "scripts" } });
    fireEvent.keyDown(searchInput, { key: "Enter" });
    expect(openRepoSpy).toHaveBeenCalledWith("D:\\works\\mbv.cms.scripts");
  });

  it("opens the repo account quick-switcher and switches or syncs the active account", async () => {
    const setRepoAccountSpy = vi.fn(async () => {});
    const syncSpy = vi.fn(async () => {});
    const personal = {
      id: "github:flavio-personal",
      provider: "github",
      username: "flavio-personal",
      display_name: "Flavio Personal",
      email: "flavio@personal.dev",
      avatar_url: null,
      profile_url: null,
      auth_method: "pat",
      scopes: ["repo"],
      label: "Personal",
      color: "#22c55e",
      git_name: "Flavio Personal",
      git_email: "flavio@personal.dev",
      is_default: true,
    };
    const work = {
      id: "github:flavio-work",
      provider: "github",
      username: "flavio-work",
      display_name: "Flavio Work",
      email: "flavio@work.com",
      avatar_url: null,
      profile_url: null,
      auth_method: "pat",
      scopes: ["repo"],
      label: "Trabajo",
      color: "#a855f7",
      git_name: "Flavio Work",
      git_email: "flavio@work.com",
      is_default: false,
    };

    setRepo({ branch: "main", sha: "abc" });
    useRepoStore.setState({
      accounts: [personal, work],
      repoAccount: {
        account: personal,
        source: "default",
        local_git_name: "Other",
        local_git_email: "other@local.dev",
      },
      setRepoAccount: setRepoAccountSpy,
      syncRepoAccountToGitConfig: syncSpy,
    });

    render(<Header />);

    const pill = screen.getByTestId("repo-account-pill");
    expect(pill).toHaveTextContent("Personal");
    expect(pill).toHaveTextContent("Def");

    fireEvent.click(pill);
    expect(screen.getByTestId("account-switcher-popover")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("menuitem", { name: /Trabajo/i }));
    expect(setRepoAccountSpy).toHaveBeenCalledWith("github:flavio-work", false);

    // Reopen and sync to .git/config
    fireEvent.click(pill);
    fireEvent.click(screen.getByRole("button", { name: /Sincronizar con \.git\/config/i }));
    expect(syncSpy).toHaveBeenCalledTimes(1);
  });
});
