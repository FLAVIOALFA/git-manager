import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../api/git", () => ({
  getStatus: vi.fn(),
  getHead: vi.fn(),
}));

import { getHead, getStatus } from "../api/git";
import { useRepoStore } from "../store/useRepoStore";
import Header from "./Header";

const getStatusMock = vi.mocked(getStatus);
const getHeadMock = vi.mocked(getHead);

function setRepo(head: { branch: string | null; sha: string | null }) {
  useRepoStore.setState({ repo: { path: "/r", name: "proj", head } });
}

describe("Header", () => {
  beforeEach(() => {
    useRepoStore.getState().reset();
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
    expect(screen.getByText("HEAD desacoplado (abcdef1)")).toBeInTheDocument();
    await waitFor(() => expect(getStatusMock).toHaveBeenCalled());
  });

  it("shows 'Sin commits' when there is no sha", async () => {
    setRepo({ branch: null, sha: null });
    render(<Header />);
    expect(screen.getByText("Sin commits")).toBeInTheDocument();
    await waitFor(() => expect(getStatusMock).toHaveBeenCalled());
  });

  it("renders working-tree counts", async () => {
    getStatusMock.mockResolvedValue({ modified: 3, added: 1, deleted: 0 });
    setRepo({ branch: "main", sha: "a" });
    render(<Header />);
    expect(await screen.findByLabelText("Estado del working tree")).toHaveTextContent(
      "● 3 modificados + 1 nuevos − 0 eliminados",
    );
  });

  it("hides the summary when everything is zero", async () => {
    setRepo({ branch: "main", sha: "a" });
    render(<Header />);
    await waitFor(() => expect(getStatusMock).toHaveBeenCalled());
    expect(screen.queryByLabelText("Estado del working tree")).toBeNull();
  });

  it("does not crash when getStatus fails", async () => {
    getStatusMock.mockRejectedValue(new Error("boom"));
    setRepo({ branch: "main", sha: "a" });
    render(<Header />);
    await waitFor(() => expect(getStatusMock).toHaveBeenCalled());
    expect(screen.getByText("proj")).toBeInTheDocument();
    expect(screen.queryByLabelText("Estado del working tree")).toBeNull();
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
    expect(await screen.findByLabelText("Estado del working tree")).toHaveTextContent("5 modificados");
    await act(async () => {
      resolveFirst({ modified: 9, added: 0, deleted: 0 });
    });
    expect(screen.getByLabelText("Estado del working tree")).toHaveTextContent("5 modificados");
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

  it("'Cambiar repositorio' returns to a clean store", async () => {
    setRepo({ branch: "main", sha: "a" });
    useRepoStore.setState({ error: "x", selectedSha: "a" });
    render(<Header />);
    fireEvent.click(screen.getByRole("button", { name: "Cambiar repositorio" }));
    const s = useRepoStore.getState();
    expect(s.repo).toBeNull();
    expect(s.error).toBeNull();
    expect(s.selectedSha).toBeNull();
    await waitFor(() => expect(getStatusMock).toHaveBeenCalled());
  });
});
