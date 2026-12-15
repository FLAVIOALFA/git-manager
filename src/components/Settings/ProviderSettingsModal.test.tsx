import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../api/git", () => ({
  listProviders: vi.fn(),
  listAccounts: vi.fn(async () => []),
  listSshKeys: vi.fn(async () => [{ name: "id_work", path: "C:\\Users\\Me\\.ssh\\id_work" }]),
  createGenericAccount: vi.fn(),
  updateAccountProfile: vi.fn(),
  setDefaultAccount: vi.fn(async () => {}),
  removeAccount: vi.fn(async () => {}),
  pickFile: vi.fn(async () => null),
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
  getAiConfig: vi.fn(async () => ({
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
  })),
  saveAiConfig: vi.fn(async (update) => ({
    provider: update.provider,
    model: update.model,
    base_url: update.base_url ?? null,
    style: update.style,
    language: update.language,
    custom_instructions: update.custom_instructions ?? null,
    has_api_key: Boolean(update.api_key),
    api_key_source: update.api_key ? "keyring" : null,
    configured: true,
    provider_keys: update.api_key ? { [update.provider]: "keyring" } : {},
  })),
  clearAiApiKey: vi.fn(async () => ({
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
  })),
  testAiConfig: vi.fn(async () => "Conexión exitosa con gemini (gemini-2.5-flash)"),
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
  id: "github:octocat",
  provider: "github",
  username: "octocat",
  display_name: "The Octocat",
  email: "octocat@github.com",
  avatar_url: "https://avatars.githubusercontent.com/u/583231",
  profile_url: "https://github.com/octocat",
  auth_method: "pat" as const,
  scopes: ["repo", "read:user"],
  git_name: "The Octocat",
  git_email: "octocat@github.com",
  is_default: true,
};

const connectedSummary = [
  {
    ...disconnectedSummary[0],
    connected: true,
    account: connectedAccount,
    accounts: [connectedAccount],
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

    await waitFor(() =>
      expect(api.disconnectProvider).toHaveBeenCalledWith("github", "github:octocat"),
    );
  });

  it("creates a generic Git / SSH account profile from the Perfiles Git / SSH tab", async () => {
    vi.mocked(api.createGenericAccount).mockResolvedValue({
      id: "generic:trabajo",
      provider: "generic",
      username: "dev@empresa.com",
      display_name: "Flavio Corp",
      email: "dev@empresa.com",
      avatar_url: null,
      profile_url: null,
      auth_method: "local",
      scopes: [],
      label: "Trabajo",
      color: "#38bdf8",
      git_name: "Flavio Corp",
      git_email: "dev@empresa.com",
      ssh_key_path: "C:\\Users\\Me\\.ssh\\id_work",
      is_default: false,
    });

    render(<ProviderSettingsModal />);

    fireEvent.click(screen.getByRole("tab", { name: /Perfiles Git \/ SSH/i }));
    fireEvent.change(screen.getByLabelText("Etiqueta"), { target: { value: "Trabajo" } });
    fireEvent.change(screen.getByLabelText("Git user.name"), { target: { value: "Flavio Corp" } });
    fireEvent.change(screen.getByLabelText("Git user.email"), {
      target: { value: "dev@empresa.com" },
    });
    fireEvent.change(screen.getByLabelText("Clave privada SSH (opcional)"), {
      target: { value: "C:\\Users\\Me\\.ssh\\id_work" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Crear perfil" }));

    await waitFor(() =>
      expect(api.createGenericAccount).toHaveBeenCalledWith({
        label: "Trabajo",
        color: "#38bdf8",
        git_name: "Flavio Corp",
        git_email: "dev@empresa.com",
        ssh_key_path: "C:\\Users\\Me\\.ssh\\id_work",
        is_default: false,
      }),
    );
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

  it("saves and tests AI provider configuration from the IA tab", async () => {
    render(<ProviderSettingsModal />);

    fireEvent.click(screen.getByRole("tab", { name: /IA/i }));
    expect(screen.getByTestId("ai-settings-form")).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("Proveedor"), { target: { value: "gemini" } });
    fireEvent.change(screen.getByLabelText(/API Key/i), { target: { value: "AIza-test-key" } });
    fireEvent.change(screen.getByLabelText("Idioma"), { target: { value: "es" } });

    fireEvent.click(screen.getByRole("button", { name: "Probar conexión" }));
    await waitFor(() => expect(api.testAiConfig).toHaveBeenCalled());
    expect(screen.getByRole("status")).toHaveTextContent("Conexión exitosa con gemini");

    fireEvent.click(screen.getByRole("button", { name: "Guardar configuración" }));
    await waitFor(() =>
      expect(api.saveAiConfig).toHaveBeenCalledWith({
        provider: "gemini",
        model: "gemini-2.5-flash",
        base_url: null,
        style: "conventional",
        language: "es",
        custom_instructions: null,
        api_key: "AIza-test-key",
      }),
    );
  });
});
