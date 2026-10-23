import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("./api/git", () => ({
  listRecentRepos: vi.fn(async () => ["/home/me/proj"]),
  pickFolder: vi.fn(),
  describeError: vi.fn(String),
  openRepo: vi.fn(),
  getRefs: vi.fn(),
  getGraph: vi.fn(),
}));

import App from "./App";
import { useRepoStore } from "./store/useRepoStore";

describe("App", () => {
  beforeEach(() => useRepoStore.getState().reset());

  it("shows the welcome screen with recent repos when no repo is open", async () => {
    render(<App />);
    expect(screen.getByText("Abrir repositorio")).toBeInTheDocument();
    expect(await screen.findByText("/home/me/proj")).toBeInTheDocument();
  });

  it("shows the sidebar layout once a repo is open", () => {
    useRepoStore.setState({
      repo: { path: "/r", name: "proj", head: { branch: "main", sha: "a" } },
    });
    render(<App />);
    expect(screen.getByText("proj")).toBeInTheDocument();
    expect(screen.getByText("LOCAL")).toBeInTheDocument();
  });
});
