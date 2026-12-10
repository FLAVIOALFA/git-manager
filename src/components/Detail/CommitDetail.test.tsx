import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { CommitDetail as Detail } from "../../api/types";

vi.mock("../../api/git", () => ({
  getCommit: vi.fn(),
  getDiff: vi.fn(),
  describeError: vi.fn((e: unknown) => (e instanceof Error ? e.message : String(e))),
}));

import * as api from "../../api/git";
import { useRepoStore } from "../../store/useRepoStore";
import CommitDetail from "./CommitDetail";

const SHA_A = "a".repeat(40);
const SHA_B = "b".repeat(40);

function detail(sha: string, over: Partial<Detail> = {}): Detail {
  return {
    commit: {
      sha,
      parents: [],
      author_name: "Ada Lovelace",
      author_email: "ada@x.io",
      date: "2024-01-02T03:04:05+00:00",
      subject: `subject ${sha[0]}`,
    },
    body: "",
    files: [],
    ...over,
  };
}

function deferred<T>() {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
}

describe("CommitDetail", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useRepoStore.getState().reset();
  });

  it("shows empty state when nothing is selected", () => {
    render(<CommitDetail />);
    expect(screen.getByText("Select a commit or // WIP")).toBeInTheDocument();
  });

  it("lists files with status, counts, em dash for binary, and rename arrow", async () => {
    vi.mocked(api.getCommit).mockResolvedValue(
      detail(SHA_A, {
        files: [
          { path: "a.txt", old_path: null, status: "A", additions: 3, deletions: 0 },
          { path: "img.png", old_path: null, status: "M", additions: null, deletions: null },
          { path: "new.ts", old_path: "old.ts", status: "R", additions: 1, deletions: 2 },
          { path: "gone.ts", old_path: null, status: "D", additions: 0, deletions: 9 },
        ],
      }),
    );
    useRepoStore.setState({ selectedSha: SHA_A });
    render(<CommitDetail />);
    expect(await screen.findByText("a.txt")).toBeInTheDocument();
    expect(screen.getByText("old.ts → new.ts")).toBeInTheDocument();
    expect(screen.getByText("+3")).toBeInTheDocument();
    expect(screen.getByText("−9")).toBeInTheDocument();
    expect(screen.getByText("+1")).toBeInTheDocument();
    expect(screen.getByText("−2")).toBeInTheDocument();
    expect(screen.getByText("—")).toBeInTheDocument();
    for (const s of ["A", "M", "R", "D"]) {
      expect(screen.getByText(s, { selector: ".file-status" })).toBeInTheDocument();
    }
  });

  it("preserves multi-line body and shows author and short sha", async () => {
    vi.mocked(api.getCommit).mockResolvedValue(detail(SHA_A, { body: "line1\nline2\n\nline4" }));
    useRepoStore.setState({ selectedSha: SHA_A });
    render(<CommitDetail />);
    const body = await screen.findByText(/line1/);
    expect(body.textContent).toBe("line1\nline2\n\nline4");
    expect(body).toHaveClass("commit-body");
    expect(screen.getByText("Ada Lovelace")).toBeInTheDocument();
    expect(screen.getByText("aaaaaaa")).toBeInTheDocument();
  });

  it("copies the full sha to the clipboard", async () => {
    vi.mocked(api.getCommit).mockResolvedValue(detail(SHA_A));
    useRepoStore.setState({ selectedSha: SHA_A });
    const user = userEvent.setup();
    const spy = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue();
    render(<CommitDetail />);
    await user.click(await screen.findByRole("button", { name: /Copy SHA/ }));
    expect(spy).toHaveBeenCalledWith(SHA_A);
  });

  it("loads the diff for a clicked file and toggles it closed", async () => {
    vi.mocked(api.getCommit).mockResolvedValue(
      detail(SHA_A, {
        files: [{ path: "a.txt", old_path: null, status: "M", additions: 1, deletions: 0 }],
      }),
    );
    vi.mocked(api.getDiff).mockResolvedValue({ binary: false, text: "@@ -1 +1 @@\n+hello" });
    useRepoStore.setState({ selectedSha: SHA_A });
    const user = userEvent.setup();
    render(<CommitDetail />);
    await user.click(await screen.findByText("a.txt"));
    expect(api.getDiff).toHaveBeenCalledWith(SHA_A, "a.txt");
    expect((await screen.findByText("hello")).closest(".diff-line")).toHaveClass("diff-add");
    await user.click(screen.getByText("a.txt"));
    expect(screen.queryByText("hello")).not.toBeInTheDocument();
  });

  it("ignores a stale response (A resolves after B)", async () => {
    const a = deferred<Detail>();
    const b = deferred<Detail>();
    vi.mocked(api.getCommit).mockImplementation((sha) => (sha === SHA_A ? a.promise : b.promise));
    useRepoStore.setState({ selectedSha: SHA_A });
    render(<CommitDetail />);
    act(() => useRepoStore.getState().select(SHA_B));
    await act(async () => b.resolve(detail(SHA_B)));
    expect(await screen.findByText("subject b")).toBeInTheDocument();
    await act(async () => a.resolve(detail(SHA_A)));
    expect(screen.getByText("subject b")).toBeInTheDocument();
    expect(screen.queryByText("subject a")).not.toBeInTheDocument();
  });

  it("shows the described error", async () => {
    vi.mocked(api.getCommit).mockRejectedValue(new Error("boom"));
    useRepoStore.setState({ selectedSha: SHA_A });
    render(<CommitDetail />);
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("boom"));
  });
});
