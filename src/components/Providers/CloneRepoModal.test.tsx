import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn(async () => () => {}),
}));

vi.mock("../../api/git", () => ({
  listProviders: vi.fn(),
  getProviderPreferences: vi.fn(async () => ({
    github_client_id: null,
    default_clone_dir: "D:\\repos",
    preferred_clone_protocol: "https",
  })),
  setClonePreferences: vi.fn(async () => {}),
  listProviderRepos: vi.fn(),
  cloneRepository: vi.fn(),
  pickFolder: vi.fn(async () => "D:\\work"),
  describeError: vi.fn((e: unknown) => (e instanceof Error ? e.message : String(e))),
}));

import * as api from "../../api/git";
import { useRepoStore } from "../../store/useRepoStore";
import CloneRepoModal, { inferFolderNameFromUrl } from "./CloneRepoModal";

const sampleRepos = [
  {
    id: "1",
    name: "kraken-clone",
    full_name: "flavio/kraken-clone",
    owner: "flavio",
    owner_avatar_url: null,
    owner_type: "User",
    description: "Visual Git client",
    private: true,
    fork: false,
    archived: false,
    default_branch: "main",
    clone_url: "https://github.com/flavio/kraken-clone.git",
    ssh_url: "git@github.com:flavio/kraken-clone.git",
    html_url: "https://github.com/flavio/kraken-clone",
    language: "TypeScript",
    stargazers_count: 12,
    updated_at: "2026-12-01T10:00:00Z",
    is_owner: true,
  },
  {
    id: "2",
    name: "platform-api",
    full_name: "acme-org/platform-api",
    owner: "acme-org",
    owner_avatar_url: null,
    owner_type: "Organization",
    description: "Backend API",
    private: false,
    fork: false,
    archived: false,
    default_branch: "main",
    clone_url: "https://github.com/acme-org/platform-api.git",
    ssh_url: "git@github.com:acme-org/platform-api.git",
    html_url: "https://github.com/acme-org/platform-api",
    language: "Rust",
    stargazers_count: 5,
    updated_at: "2026-11-28T10:00:00Z",
    is_owner: false,
  },
];

const connectedProviders = [
  {
    id: "github",
    name: "GitHub",
    supported: true,
    connected: true,
    account: {
      id: "github:flavio",
      provider: "github",
      username: "flavio",
      display_name: "Flavio",
      email: null,
      avatar_url: null,
      profile_url: null,
      auth_method: "pat",
      scopes: ["repo"],
      is_default: true,
    },
    accounts: [
      {
        id: "github:flavio",
        provider: "github",
        username: "flavio",
        display_name: "Flavio",
        email: null,
        avatar_url: null,
        profile_url: null,
        auth_method: "pat",
        scopes: ["repo"],
        is_default: true,
      },
    ],
    gh_cli_available: false,
    gh_cli_authenticated: false,
    gh_cli_user: null,
    has_oauth_client_id: false,
    oauth_client_id_source: null,
  },
];

describe("CloneRepoModal", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useRepoStore.setState({
      cloneModalOpen: true,
      settingsOpen: false,
      providers: connectedProviders,
      openRepo: vi.fn(async () => {}),
    });
    vi.mocked(api.listProviders).mockResolvedValue(connectedProviders);
    vi.mocked(api.listProviderRepos).mockResolvedValue(sampleRepos);
  });

  it("infers folder names from HTTPS and SSH git URLs", () => {
    expect(inferFolderNameFromUrl("https://github.com/flavio/kraken-clone.git")).toBe(
      "kraken-clone",
    );
    expect(inferFolderNameFromUrl("git@github.com:acme/service.git")).toBe("service");
    expect(inferFolderNameFromUrl("https://github.com/flavio/my-app/")).toBe("my-app");
  });

  it("prompts to connect GitHub when disconnected", async () => {
    const disconnected = [{ ...connectedProviders[0], connected: false, account: null, accounts: [] }];
    useRepoStore.setState({ providers: disconnected, accounts: [] });
    vi.mocked(api.listProviders).mockResolvedValue(disconnected);

    render(<CloneRepoModal />);

    expect(await screen.findByTestId("clone-github-disconnected")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Conectar con GitHub" }));
    expect(useRepoStore.getState().settingsOpen).toBe(true);
    expect(useRepoStore.getState().cloneModalOpen).toBe(false);
  });

  it("lists GitHub repos, filters them, switches protocol, clones and opens repo", async () => {
    const openRepoSpy = vi.fn(async () => {});
    useRepoStore.setState({ openRepo: openRepoSpy });
    vi.mocked(api.cloneRepository).mockResolvedValue({
      path: "D:\\repos\\kraken-clone",
      name: "kraken-clone",
    });

    render(<CloneRepoModal />);

    expect(await screen.findByText("flavio/kraken-clone")).toBeInTheDocument();
    expect(screen.getByText("acme-org/platform-api")).toBeInTheDocument();

    // Filter to private repos
    fireEvent.click(screen.getByRole("button", { name: "Privados" }));
    expect(screen.getByText("flavio/kraken-clone")).toBeInTheDocument();
    expect(screen.queryByText("acme-org/platform-api")).toBeNull();

    // Switch to SSH and select repo
    fireEvent.click(screen.getByRole("button", { name: "SSH" }));
    fireEvent.click(screen.getByRole("option", { name: /flavio\/kraken-clone/i }));

    // Submit clone
    fireEvent.click(screen.getByRole("button", { name: "Clonar repositorio" }));

    await waitFor(() =>
      expect(api.cloneRepository).toHaveBeenCalledWith({
        provider: "github",
        account_id: "github:flavio",
        url: "git@github.com:flavio/kraken-clone.git",
        destination_parent: "D:\\repos",
        folder_name: "kraken-clone",
      }),
    );
    expect(openRepoSpy).toHaveBeenCalledWith("D:\\repos\\kraken-clone");
  });

  it("switches between multiple GitHub accounts when listing and cloning repos", async () => {
    const workAccount = {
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
      is_default: false,
    };
    const multiProviders = [
      {
        ...connectedProviders[0],
        accounts: [connectedProviders[0].accounts[0], workAccount],
      },
    ];
    useRepoStore.setState({ providers: multiProviders });
    vi.mocked(api.listProviders).mockResolvedValue(multiProviders);

    render(<CloneRepoModal />);

    const selector = await screen.findByLabelText("Cuenta de GitHub");
    fireEvent.change(selector, { target: { value: "github:flavio-work" } });

    await waitFor(() =>
      expect(api.listProviderRepos).toHaveBeenCalledWith("github", "github:flavio-work"),
    );
  });

  it("supports cloning from manual URL tab", async () => {
    const openRepoSpy = vi.fn(async () => {});
    useRepoStore.setState({ openRepo: openRepoSpy });
    vi.mocked(api.cloneRepository).mockResolvedValue({
      path: "D:\\repos\\demo-app",
      name: "demo-app",
    });

    render(<CloneRepoModal />);

    fireEvent.click(screen.getByRole("tab", { name: "URL manual" }));
    fireEvent.change(screen.getByLabelText(/URL del repositorio/i), {
      target: { value: "https://github.com/org/demo-app.git" },
    });

    await waitFor(() =>
      expect(screen.getByLabelText("Nombre de carpeta")).toHaveValue("demo-app"),
    );

    fireEvent.click(screen.getByRole("button", { name: "Clonar repositorio" }));

    await waitFor(() =>
      expect(api.cloneRepository).toHaveBeenCalledWith({
        provider: null,
        url: "https://github.com/org/demo-app.git",
        destination_parent: "D:\\repos",
        folder_name: "demo-app",
      }),
    );
    expect(openRepoSpy).toHaveBeenCalledWith("D:\\repos\\demo-app");
  });
});
