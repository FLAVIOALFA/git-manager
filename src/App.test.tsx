import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("./api/git", () => ({
  listRecentRepos: vi.fn(async () => ["/home/me/proj"]),
  pickFolder: vi.fn(),
  describeError: vi.fn(String),
  openRepo: vi.fn(),
  getRefs: vi.fn(),
  getGraph: vi.fn(),
  getStatus: vi.fn(async () => ({ modified: 0, added: 0, deleted: 0 })),
  getHead: vi.fn(async () => ({ branch: "main", sha: "a" })),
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
  getConflictState: vi.fn(async () => ({
    active: false,
    mode: "none",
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
  listPullRequests: vi.fn(async () => []),
  listProviders: vi.fn(async () => []),
}));

import App from "./App";
import { OPEN_TABS_STORAGE_KEY, useRepoStore } from "./store/useRepoStore";

const repo = { path: "/r", name: "proj", head: { branch: "main", sha: "a" } };

const realOpenRepo = useRepoStore.getState().openRepo;
const realRetry = useRepoStore.getState().retry;
const realAutoFetch = useRepoStore.getState().autoFetch;

describe("App", () => {
  beforeEach(() => {
    vi.useRealTimers();
    window.localStorage.clear();
    useRepoStore.setState({
      openRepo: realOpenRepo,
      retry: realRetry,
      autoFetch: realAutoFetch,
      tabs: [],
    });
    useRepoStore.getState().reset();
  });

  it("shows the welcome screen with recent repos when no repo is open", async () => {
    render(<App />);
    expect(screen.getByText("Open Repository")).toBeInTheDocument();
    expect(await screen.findByText("/home/me/proj")).toBeInTheDocument();
  });

  it("shows the header and sidebar layout once a repo is open", async () => {
    useRepoStore.setState({ repo });
    render(<App />);
    expect(screen.getByText("proj")).toBeInTheDocument();
    expect(screen.getByText("main")).toBeInTheDocument();
    expect(screen.getByText("LOCAL")).toBeInTheDocument();
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Switch Repo" })).toBeInTheDocument(),
    );
  });

  it("'Switch Repo' goes back to Welcome", async () => {
    useRepoStore.setState({ repo });
    render(<App />);
    fireEvent.click(screen.getByRole("button", { name: "Switch Repo" }));
    expect(await screen.findByText("Open Repository")).toBeInTheDocument();
  });

  it("shows the guided GitNotFound screen and retries", async () => {
    useRepoStore.setState({ repo, error: "Git not found", errorCode: "GitNotFound" });
    const spy = vi.fn(async () => {});
    useRepoStore.setState({ openRepo: spy });
    render(<App />);
    expect(screen.getByText(/git-scm\.com/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(spy).toHaveBeenCalledWith("/r");
  });

  it("GitNotFound on Welcome (no repo) also shows the guided screen", () => {
    useRepoStore.setState({ repo: null, error: "x", errorCode: "GitNotFound" });
    render(<App />);
    expect(screen.getByText(/git-scm\.com/)).toBeInTheDocument();
  });

  it("keeps the user on Welcome showing NotARepo message", async () => {
    useRepoStore.setState({
      repo: null,
      error: "This folder is not a Git repository",
      errorCode: "NotARepo",
    });
    render(<App />);
    expect(screen.getByText("Open Repository")).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent("This folder is not a Git repository");
    await screen.findByText("/home/me/proj");
  });

  it("shows a dismissible banner for generic errors", async () => {
    useRepoStore.setState({ repo, error: "Git failed", errorCode: "GitFailed" });
    render(<App />);
    expect(screen.getByRole("alert")).toHaveTextContent("Git failed");
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("alert")).toBeNull();
    expect(useRepoStore.getState().error).toBeNull();
    await waitFor(() => expect(useRepoStore.getState().errorCode).toBeNull());
  });

  it("generic error banner has Retry that reloads the open repo", async () => {
    const retry = vi.fn(async () => {});
    useRepoStore.setState({ repo, error: "Git failed", errorCode: "GitFailed", retry });
    render(<App />);
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(retry).toHaveBeenCalledTimes(1);
  });

  it("recovers a blank graph (empty rows + error) through Retry", async () => {
    const api = await import("./api/git");
    vi.mocked(api.openRepo).mockResolvedValue(repo);
    vi.mocked(api.getRefs).mockResolvedValue([]);
    vi.mocked(api.getGraph).mockResolvedValue({ rows: [], next_offset: 0, done: true });
    useRepoStore.setState({
      repo,
      rows: [],
      done: false,
      error: "Git failed",
      errorCode: "GitFailed",
    });
    render(<App />);
    expect(screen.getByRole("alert")).toHaveTextContent("Git failed");
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(useRepoStore.getState().error).toBeNull());
    expect(api.openRepo).toHaveBeenCalledWith("/r");
    expect(api.getGraph).toHaveBeenCalled();
  });

  it("runs periodic autoFetch while a repo is open and stops when disabled", () => {
    vi.useFakeTimers();
    const autoFetchSpy = vi.fn(async () => true);
    useRepoStore.setState({
      repo,
      autoFetchIntervalSec: 60,
      autoFetch: autoFetchSpy,
    });

    const { unmount } = render(<App />);
    vi.advanceTimersByTime(59_000);
    expect(autoFetchSpy).not.toHaveBeenCalled();

    vi.advanceTimersByTime(1_000);
    expect(autoFetchSpy).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(60_000);
    expect(autoFetchSpy).toHaveBeenCalledTimes(2);

    unmount();

    autoFetchSpy.mockClear();
    useRepoStore.setState({ autoFetchIntervalSec: 0 });
    render(<App />);
    vi.advanceTimersByTime(180_000);
    expect(autoFetchSpy).not.toHaveBeenCalled();
  });

  it("restores persisted tabs and opens the last active repository on startup", async () => {
    const openRepoSpy = vi.fn(async () => {});
    useRepoStore.setState({ openRepo: openRepoSpy });
    window.localStorage.setItem(
      OPEN_TABS_STORAGE_KEY,
      JSON.stringify({
        tabs: [
          { path: "/repos/front", name: "front" },
          { path: "/repos/scripts", name: "scripts" },
        ],
        activePath: "/repos/scripts",
      }),
    );

    render(<App />);
    await waitFor(() => expect(openRepoSpy).toHaveBeenCalledWith("/repos/scripts"));
    expect(useRepoStore.getState().tabs).toEqual([
      { path: "/repos/front", name: "front" },
      { path: "/repos/scripts", name: "scripts" },
    ]);
  });
});
