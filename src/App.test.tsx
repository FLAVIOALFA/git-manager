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
}));

import App from "./App";
import { useRepoStore } from "./store/useRepoStore";

const repo = { path: "/r", name: "proj", head: { branch: "main", sha: "a" } };

const realOpenRepo = useRepoStore.getState().openRepo;

describe("App", () => {
  beforeEach(() => {
    useRepoStore.setState({ openRepo: realOpenRepo });
    useRepoStore.getState().reset();
  });

  it("shows the welcome screen with recent repos when no repo is open", async () => {
    render(<App />);
    expect(screen.getByText("Abrir repositorio")).toBeInTheDocument();
    expect(await screen.findByText("/home/me/proj")).toBeInTheDocument();
  });

  it("shows the header and sidebar layout once a repo is open", async () => {
    useRepoStore.setState({ repo });
    render(<App />);
    expect(screen.getByText("proj")).toBeInTheDocument();
    expect(screen.getByText("main")).toBeInTheDocument();
    expect(screen.getByText("LOCAL")).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole("button", { name: "Cambiar repositorio" })).toBeInTheDocument());
  });

  it("'Cambiar repositorio' goes back to Welcome", async () => {
    useRepoStore.setState({ repo });
    render(<App />);
    fireEvent.click(screen.getByRole("button", { name: "Cambiar repositorio" }));
    expect(await screen.findByText("Abrir repositorio")).toBeInTheDocument();
  });

  it("shows the guided GitNotFound screen and retries", async () => {
    useRepoStore.setState({ repo, error: "No se encontró Git", errorCode: "GitNotFound" });
    const spy = vi.fn(async () => {});
    useRepoStore.setState({ openRepo: spy });
    render(<App />);
    expect(screen.getByText(/git-scm\.com/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Reintentar" }));
    expect(spy).toHaveBeenCalledWith("/r");
  });

  it("GitNotFound on Welcome (no repo) also shows the guided screen", () => {
    useRepoStore.setState({ repo: null, error: "x", errorCode: "GitNotFound" });
    render(<App />);
    expect(screen.getByText(/git-scm\.com/)).toBeInTheDocument();
  });

  it("keeps the user on Welcome showing NotARepo message", async () => {
    useRepoStore.setState({ repo: null, error: "La carpeta no es un repositorio Git", errorCode: "NotARepo" });
    render(<App />);
    expect(screen.getByText("Abrir repositorio")).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent("La carpeta no es un repositorio Git");
    await screen.findByText("/home/me/proj");
  });

  it("shows a dismissible banner for generic errors", async () => {
    useRepoStore.setState({ repo, error: "Git falló", errorCode: "GitFailed" });
    render(<App />);
    expect(screen.getByRole("alert")).toHaveTextContent("Git falló");
    fireEvent.click(screen.getByRole("button", { name: "Cerrar" }));
    expect(screen.queryByRole("alert")).toBeNull();
    expect(useRepoStore.getState().error).toBeNull();
    await waitFor(() => expect(useRepoStore.getState().errorCode).toBeNull());
  });
});
