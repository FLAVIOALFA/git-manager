import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../api/git", () => ({
  listProviders: vi.fn(),
  getProviderPreferences: vi.fn(async () => ({
    github_client_id: null,
    default_clone_dir: null,
    preferred_clone_protocol: "https",
  })),
  getPrContext: vi.fn(async () => ({
    remotes: [],
    detected_provider: "github",
    templates: [],
    gh_available: true,
    gh_authenticated: true,
    gh_user: "octocat",
    configured_tokens: { github: false, gitlab: false, bitbucket: false },
  })),
  connectProviderPat: vi.fn(),
  connectGithubGhCli: vi.fn(),
  startGithubDeviceFlow: vi.fn(),
  pollGithubDeviceFlow: vi.fn(),
  disconnectProvider: vi.fn(async () => {}),
  openExternalUrl: vi.fn(async () => {}),
  saveProviderToken: vi.fn(async () => {}),
  describeError: vi.fn((e: unknown) => (e instanceof Error ? e.message : String(e))),
}));

import * as api from "../../api/git";
import { useRepoStore } from "../../store/useRepoStore";
import ProviderSettingsModal from "./ProviderSettingsModal";

const disconnectedSummary = [
  {
    id: "github",
    name: "GitHub",
    supported: true,
    connected: false,
    account: null,
    gh_cli_available: true,
    gh_cli_authenticated: true,
    gh_cli_user: "octocat",
    has_oauth_client_id: false,
    oauth_client_id_source: null,
  },
];

const connectedAccount = {
  provider: "github",
  username: "octocat",
  display_name: "The Octocat",
  email: "octocat@github.com",
  avatar_url: "https://avatars.githubusercontent.com/u/583231",
  profile_url: "https://github.com/octocat",
  auth_method: "pat" as const,
  scopes: ["repo", "read:user"],
};

const connectedSummary = [
  {
    ...disconnectedSummary[0],
    connected: true,
    account: connectedAccount,
  },
];

describe("ProviderSettingsModal", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useRepoStore.setState({
      repo: null,
      settingsOpen: true,
      cloneModalOpen: false,
      providers: disconnectedSummary,
      toasts: [],
    });
    vi.mocked(api.listProviders).mockResolvedValue(disconnectedSummary);
  });

  it("connects GitHub using a Personal Access Token and refreshes providers", async () => {
    vi.mocked(api.connectProviderPat).mockResolvedValue(connectedAccount);
    vi.mocked(api.listProviders)
      .mockResolvedValueOnce(disconnectedSummary)
      .mockResolvedValueOnce(connectedSummary);

    render(<ProviderSettingsModal />);

    fireEvent.click(screen.getByRole("tab", { name: "Personal Access Token" }));
    fireEvent.change(screen.getByLabelText("GitHub Personal Access Token"), {
      target: { value: "ghp_live_token_123" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Conectar" }));

    await waitFor(() =>
      expect(api.connectProviderPat).toHaveBeenCalledWith("github", "ghp_live_token_123"),
    );
    expect(await screen.findByTestId("github-connected-card")).toBeInTheDocument();
    expect(screen.getByText("The Octocat")).toBeInTheDocument();
    expect(screen.getByText(/octocat@github\.com/)).toBeInTheDocument();
  });

  it("imports an active gh CLI session with one click", async () => {
    vi.mocked(api.connectGithubGhCli).mockResolvedValue({
      ...connectedAccount,
      auth_method: "gh_cli",
    });
    vi.mocked(api.listProviders)
      .mockResolvedValueOnce(disconnectedSummary)
      .mockResolvedValueOnce(connectedSummary);

    render(<ProviderSettingsModal />);

    fireEvent.click(screen.getByRole("tab", { name: "Importar gh CLI" }));
    fireEvent.click(screen.getByRole("button", { name: "Importar sesión de gh CLI" }));

    await waitFor(() => expect(api.connectGithubGhCli).toHaveBeenCalled());
    expect(await screen.findByTestId("github-connected-card")).toBeInTheDocument();
  });

  it("starts GitHub OAuth Device Flow and displays user code + open browser button", async () => {
    vi.mocked(api.startGithubDeviceFlow).mockResolvedValue({
      device_code: "dev_123",
      user_code: "WDJB-MJHT",
      verification_uri: "https://github.com/login/device",
      expires_in: 900,
      interval: 5,
    });

    render(<ProviderSettingsModal />);

    fireEvent.change(screen.getByLabelText(/GitHub OAuth App Client ID/i), {
      target: { value: "Ov23liTestClient" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Conectar con GitHub" }));

    expect(await screen.findByTestId("device-flow-box")).toBeInTheDocument();
    expect(screen.getByText("WDJB-MJHT")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Abrir GitHub/i }));
    expect(api.openExternalUrl).toHaveBeenCalledWith("https://github.com/login/device");
  });

  it("disconnects a connected GitHub account", async () => {
    useRepoStore.setState({ providers: connectedSummary });
    vi.mocked(api.listProviders)
      .mockResolvedValueOnce(connectedSummary)
      .mockResolvedValueOnce(disconnectedSummary);

    render(<ProviderSettingsModal />);

    expect(await screen.findByTestId("github-connected-card")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Desconectar" }));

    await waitFor(() => expect(api.disconnectProvider).toHaveBeenCalledWith("github"));
  });

  it("configures auto-fetch interval from the General tab", async () => {
    useRepoStore.getState().setAutoFetchIntervalSec(180);
    render(<ProviderSettingsModal />);

    fireEvent.click(screen.getByRole("tab", { name: "General" }));
    expect(screen.getByTestId("auto-fetch-settings")).toBeInTheDocument();

    const select = screen.getByLabelText("Intervalo de auto-fetch") as HTMLSelectElement;
    expect(select.value).toBe("180");

    fireEvent.change(select, { target: { value: "300" } });
    expect(useRepoStore.getState().autoFetchIntervalSec).toBe(300);
  });
});
