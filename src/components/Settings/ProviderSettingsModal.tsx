import { useEffect, useRef, useState } from "react";
import * as api from "../../api/git";
import type {
  AiConfigUpdate,
  AiConfigView,
  DeviceFlowStart,
  PrContext,
  ProviderAccount,
  ProviderSummary,
  SshKeyCandidate,
} from "../../api/types";
import {
  AUTO_FETCH_OPTIONS,
  formatAutoFetchInterval,
  type SettingsTab,
  useRepoStore,
} from "../../store/useRepoStore";

type ProviderTab = SettingsTab;
type GithubAuthTab = "oauth" | "gh" | "pat";

const AI_PROVIDER_META: Record<
  string,
  {
    label: string;
    defaultModel: string;
    suggestedModels: string[];
    defaultBaseUrl?: string;
    needsBaseUrl?: boolean;
    needsApiKey: boolean;
    envHint?: string;
    keyPlaceholder?: string;
  }
> = {
  openai: {
    label: "OpenAI",
    defaultModel: "gpt-4o-mini",
    suggestedModels: ["gpt-4o-mini", "gpt-4o", "gpt-4.1-mini", "gpt-4.1"],
    needsApiKey: true,
    envHint: "OPENAI_API_KEY",
    keyPlaceholder: "sk-••••••••••••",
  },
  gemini: {
    label: "Google Gemini",
    defaultModel: "gemini-2.5-flash",
    suggestedModels: ["gemini-2.5-flash", "gemini-2.5-pro", "gemini-2.0-flash"],
    needsApiKey: true,
    envHint: "GEMINI_API_KEY",
    keyPlaceholder: "AIza••••••••••••",
  },
  anthropic: {
    label: "Anthropic (Claude)",
    defaultModel: "claude-3-5-haiku-latest",
    suggestedModels: [
      "claude-3-5-haiku-latest",
      "claude-sonnet-4-20250514",
      "claude-3-7-sonnet-latest",
    ],
    needsApiKey: true,
    envHint: "ANTHROPIC_API_KEY",
    keyPlaceholder: "sk-ant-••••••••••••",
  },
  ollama: {
    label: "Ollama (Local)",
    defaultModel: "llama3.2",
    suggestedModels: ["llama3.2", "qwen2.5-coder:7b", "mistral", "deepseek-coder-v2"],
    defaultBaseUrl: "http://localhost:11434",
    needsBaseUrl: true,
    needsApiKey: false,
  },
  openai_compatible: {
    label: "OpenAI-compatible (Groq, OpenRouter, LM Studio…)",
    defaultModel: "gpt-4o-mini",
    suggestedModels: ["llama-3.3-70b-versatile", "openai/gpt-4o-mini", "deepseek-chat"],
    defaultBaseUrl: "https://api.groq.com/openai/v1",
    needsBaseUrl: true,
    needsApiKey: false,
    envHint: "OPENAI_API_KEY",
    keyPlaceholder: "API key (opcional según servidor)",
  },
};

const AUTH_METHOD_LABELS: Record<string, string> = {
  oauth_device: "OAuth Device Flow",
  pat: "Personal Access Token",
  gh_cli: "gh CLI",
  local: "Perfil Git / SSH",
};

const ACCOUNT_COLORS = [
  "#38bdf8",
  "#22c55e",
  "#a855f7",
  "#f59e0b",
  "#f43f5e",
  "#14b8a6",
];

function sshKeyBasename(path: string): string {
  const parts = path.replace(/[\\/]+$/, "").split(/[\\/]/);
  return parts[parts.length - 1] || path;
}

export default function ProviderSettingsModal() {
  const open = useRepoStore((s) => s.settingsOpen);
  const settingsTab = useRepoStore((s) => s.settingsTab);
  const setOpen = useRepoStore((s) => s.setSettingsOpen);
  const aiConfig = useRepoStore((s) => s.aiConfig);
  const refreshAiConfig = useRepoStore((s) => s.refreshAiConfig);
  const setCloneModalOpen = useRepoStore((s) => s.setCloneModalOpen);
  const repo = useRepoStore((s) => s.repo);
  const providers = useRepoStore((s) => s.providers);
  const accounts = useRepoStore((s) => s.accounts);
  const refreshProviders = useRepoStore((s) => s.refreshProviders);
  const refreshPullRequests = useRepoStore((s) => s.refreshPullRequests);
  const showToast = useRepoStore((s) => s.showToast);
  const autoFetchIntervalSec = useRepoStore((s) => s.autoFetchIntervalSec);
  const setAutoFetchIntervalSec = useRepoStore((s) => s.setAutoFetchIntervalSec);
  const autoFetching = useRepoStore((s) => s.autoFetching);
  const lastFetchedAt = useRepoStore((s) => s.lastFetchedAt);
  const autoFetch = useRepoStore((s) => s.autoFetch);

  const [activeTab, setActiveTab] = useState<ProviderTab>("github");
  const [ghAuthTab, setGhAuthTab] = useState<GithubAuthTab>("oauth");
  const [showAddGithub, setShowAddGithub] = useState(false);

  // GitHub OAuth Device Flow state
  const [clientId, setClientId] = useState("");
  const [deviceFlow, setDeviceFlow] = useState<DeviceFlowStart | null>(null);
  const [deviceStatus, setDeviceStatus] = useState<string | null>(null);
  const [copiedCode, setCopiedCode] = useState(false);
  const pollTimerRef = useRef<number | null>(null);

  // GitHub PAT & gh CLI state
  const [patInput, setPatInput] = useState("");
  const [selectedGhUser, setSelectedGhUser] = useState<string>("");

  // Account profile inline editor state
  const [editingAccountId, setEditingAccountId] = useState<string | null>(null);
  const [editLabel, setEditLabel] = useState("");
  const [editColor, setEditColor] = useState("");
  const [editGitName, setEditGitName] = useState("");
  const [editGitEmail, setEditGitEmail] = useState("");
  const [editSshKeyPath, setEditSshKeyPath] = useState("");

  // Generic/SSH account creation state
  const [newLabel, setNewLabel] = useState("");
  const [newColor, setNewColor] = useState(ACCOUNT_COLORS[0]);
  const [newGitName, setNewGitName] = useState("");
  const [newGitEmail, setNewGitEmail] = useState("");
  const [newSshKeyPath, setNewSshKeyPath] = useState("");
  const [newIsDefault, setNewIsDefault] = useState(false);

  // Detected SSH keys in ~/.ssh
  const [sshKeys, setSshKeys] = useState<SshKeyCandidate[]>([]);

  // Legacy GitLab / Bitbucket PR tokens
  const [prCtx, setPrCtx] = useState<PrContext | null>(null);
  const [gitlabToken, setGitlabToken] = useState("");
  const [bitbucketToken, setBitbucketToken] = useState("");

  // AI Commit Generator settings
  const [aiProvider, setAiProvider] = useState("openai");
  const [aiModel, setAiModel] = useState("gpt-4o-mini");
  const [aiBaseUrl, setAiBaseUrl] = useState("");
  const [aiApiKey, setAiApiKey] = useState("");
  const [aiStyle, setAiStyle] = useState("conventional");
  const [aiLanguage, setAiLanguage] = useState("auto");
  const [aiCustomInstructions, setAiCustomInstructions] = useState("");
  const [aiTesting, setAiTesting] = useState(false);
  const [aiTestMsg, setAiTestMsg] = useState<string | null>(null);
  const aiFormDirtyRef = useRef(false);

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const stopPolling = () => {
    if (pollTimerRef.current !== null) {
      window.clearTimeout(pollTimerRef.current);
      pollTimerRef.current = null;
    }
  };

  useEffect(() => {
    if (!open) {
      stopPolling();
      setDeviceFlow(null);
      setDeviceStatus(null);
      setError(null);
      setEditingAccountId(null);
      setShowAddGithub(false);
      setAiTestMsg(null);
      setAiApiKey("");
      aiFormDirtyRef.current = false;
      return;
    }

    setActiveTab(settingsTab);
    void refreshProviders();
    void refreshAiConfig().then((cfg: AiConfigView | null) => {
      if (!cfg || aiFormDirtyRef.current) return;
      setAiProvider(cfg.provider || "openai");
      setAiModel(cfg.model || AI_PROVIDER_META[cfg.provider]?.defaultModel || "gpt-4o-mini");
      setAiBaseUrl(cfg.base_url ?? "");
      setAiStyle(cfg.style || "conventional");
      setAiLanguage(cfg.language || "auto");
      setAiCustomInstructions(cfg.custom_instructions ?? "");
    });
    api
      .getProviderPreferences()
      .then((prefs) => {
        if (prefs.github_client_id) setClientId(prefs.github_client_id);
      })
      .catch(() => {});

    if (typeof api.listSshKeys === "function") {
      api
        .listSshKeys()
        .then((keys) => {
          if (Array.isArray(keys)) setSshKeys(keys);
        })
        .catch(() => {});
    }

    if (repo) {
      api
        .getPrContext()
        .then((c) => setPrCtx(c))
        .catch(() => {});
    } else {
      setPrCtx(null);
    }
  }, [open, repo, settingsTab, refreshProviders, refreshAiConfig]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, setOpen]);

  useEffect(() => () => stopPolling(), []);

  if (!open) return null;

  const githubSummary: ProviderSummary | undefined = providers.find((p) => p.id === "github");
  const githubAccounts: ProviderAccount[] =
    githubSummary?.accounts && githubSummary.accounts.length > 0
      ? githubSummary.accounts
      : githubSummary?.connected && githubSummary.account
        ? [githubSummary.account]
        : [];
  const genericAccounts: ProviderAccount[] = accounts.filter((a) => a.provider === "generic");
  const githubConnected = githubAccounts.length > 0;
  const ghCliAccounts = githubSummary?.gh_cli_accounts ?? [];

  const onAfterProviderChange = async (toastMsg: string) => {
    await refreshProviders();
    if (repo) {
      void refreshPullRequests();
      api
        .getPrContext()
        .then((c) => setPrCtx(c))
        .catch(() => {});
    }
    showToast(toastMsg, "ok");
  };

  const openEditorFor = (acc: ProviderAccount) => {
    setEditingAccountId(acc.id);
    setEditLabel(acc.label ?? "");
    setEditColor(acc.color ?? ACCOUNT_COLORS[0]);
    setEditGitName(acc.git_name ?? acc.display_name ?? acc.username);
    setEditGitEmail(acc.git_email ?? acc.email ?? "");
    setEditSshKeyPath(acc.ssh_key_path ?? "");
    setError(null);
  };

  const handleSaveProfile = async (e: React.FormEvent, accountId: string) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      await api.updateAccountProfile(accountId, {
        label: editLabel.trim(),
        color: editColor.trim(),
        git_name: editGitName.trim(),
        git_email: editGitEmail.trim(),
        ssh_key_path: editSshKeyPath.trim(),
      });
      setEditingAccountId(null);
      await onAfterProviderChange("Perfil de cuenta actualizado");
    } catch (err) {
      setError(api.describeError(err));
    } finally {
      setBusy(false);
    }
  };

  const handleSetDefault = async (accountId: string) => {
    setError(null);
    setBusy(true);
    try {
      await api.setDefaultAccount(accountId);
      await onAfterProviderChange("Cuenta marcada como predeterminada");
    } catch (err) {
      setError(api.describeError(err));
    } finally {
      setBusy(false);
    }
  };

  const handlePickSshKey = async (setter: (path: string) => void) => {
    if (typeof api.pickFile !== "function") return;
    const chosen = await api.pickFile();
    if (chosen) setter(chosen);
  };

  const handleStartDeviceFlow = async () => {
    setError(null);
    setBusy(true);
    stopPolling();
    try {
      const flow = await api.startGithubDeviceFlow(clientId.trim() || null);
      setDeviceFlow(flow);
      setDeviceStatus("Esperando autorización en GitHub…");
      setCopiedCode(false);

      const schedulePoll = (delaySec: number, code: string, cid: string | null) => {
        pollTimerRef.current = window.setTimeout(async () => {
          try {
            const res = await api.pollGithubDeviceFlow(code, cid);
            if (res.status === "authorized" && res.account) {
              stopPolling();
              setDeviceFlow(null);
              setDeviceStatus(null);
              setShowAddGithub(false);
              await onAfterProviderChange(`Conectado a GitHub como @${res.account.username}`);
            } else if (res.status === "pending") {
              schedulePoll(delaySec, code, cid);
            } else if (res.status === "slow_down") {
              schedulePoll(res.interval ?? delaySec + 5, code, cid);
            } else {
              stopPolling();
              setDeviceFlow(null);
              setDeviceStatus(null);
              setError(res.message || "La autorización OAuth no se completó.");
            }
          } catch (err) {
            stopPolling();
            setDeviceFlow(null);
            setDeviceStatus(null);
            setError(api.describeError(err));
          }
        }, Math.max(2, delaySec) * 1000);
      };

      schedulePoll(flow.interval || 5, flow.device_code, clientId.trim() || null);
    } catch (err) {
      setError(api.describeError(err));
    } finally {
      setBusy(false);
    }
  };

  const handleCancelDeviceFlow = () => {
    stopPolling();
    setDeviceFlow(null);
    setDeviceStatus(null);
  };

  const handleCopyCode = async (code: string) => {
    try {
      await navigator.clipboard.writeText(code);
      setCopiedCode(true);
      setTimeout(() => setCopiedCode(false), 2000);
    } catch {
      // clipboard API may be unavailable in tests
    }
  };

  const handleImportGhCli = async () => {
    setError(null);
    setBusy(true);
    try {
      const targetUser = selectedGhUser.trim() || undefined;
      const account = targetUser
        ? await api.connectGithubGhCli(targetUser)
        : await api.connectGithubGhCli();
      setShowAddGithub(false);
      await onAfterProviderChange(`Conectado a GitHub como @${account.username} (gh CLI)`);
    } catch (err) {
      setError(api.describeError(err));
    } finally {
      setBusy(false);
    }
  };

  const handleConnectPat = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!patInput.trim()) return;
    setError(null);
    setBusy(true);
    try {
      const account = await api.connectProviderPat("github", patInput.trim());
      setPatInput("");
      setShowAddGithub(false);
      await onAfterProviderChange(`Conectado a GitHub como @${account.username}`);
    } catch (err) {
      setError(api.describeError(err));
    } finally {
      setBusy(false);
    }
  };

  const handleDisconnectAccount = async (acc: ProviderAccount) => {
    setError(null);
    setBusy(true);
    try {
      if (acc.provider === "generic" && typeof api.removeAccount === "function") {
        await api.removeAccount(acc.id);
      } else if (acc.id) {
        await api.disconnectProvider(acc.provider, acc.id);
      } else {
        await api.disconnectProvider(acc.provider);
      }
      if (editingAccountId === acc.id) setEditingAccountId(null);
      await onAfterProviderChange(
        `Cuenta ${acc.label || `@${acc.username}`} desconectada`,
      );
    } catch (err) {
      setError(api.describeError(err));
    } finally {
      setBusy(false);
    }
  };

  const handleCreateGenericAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newLabel.trim() || !newGitName.trim() || !newGitEmail.trim()) return;
    setError(null);
    setBusy(true);
    try {
      const created = await api.createGenericAccount({
        label: newLabel.trim(),
        color: newColor,
        git_name: newGitName.trim(),
        git_email: newGitEmail.trim(),
        ssh_key_path: newSshKeyPath.trim() || null,
        is_default: newIsDefault,
      });
      setNewLabel("");
      setNewGitName("");
      setNewGitEmail("");
      setNewSshKeyPath("");
      setNewIsDefault(false);
      await onAfterProviderChange(`Perfil "${created.label || created.username}" creado`);
    } catch (err) {
      setError(api.describeError(err));
    } finally {
      setBusy(false);
    }
  };

  const handleAiProviderChange = (nextProvider: string) => {
    aiFormDirtyRef.current = true;
    setAiProvider(nextProvider);
    setAiApiKey("");
    setAiTestMsg(null);
    setError(null);
    const meta = AI_PROVIDER_META[nextProvider];
    if (meta) {
      setAiModel(meta.defaultModel);
      if (meta.defaultBaseUrl && !aiBaseUrl.trim()) {
        setAiBaseUrl(meta.defaultBaseUrl);
      } else if (!meta.needsBaseUrl) {
        setAiBaseUrl("");
      }
    }
  };

  const buildAiUpdate = (): AiConfigUpdate => ({
    provider: aiProvider,
    model: aiModel.trim() || AI_PROVIDER_META[aiProvider]?.defaultModel || "gpt-4o-mini",
    base_url: aiBaseUrl.trim() || null,
    style: aiStyle,
    language: aiLanguage,
    custom_instructions: aiCustomInstructions.trim() || null,
    api_key: aiApiKey.trim() ? aiApiKey.trim() : null,
  });

  const handleSaveAiConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setAiTestMsg(null);
    try {
      const saved = await api.saveAiConfig(buildAiUpdate());
      setAiApiKey("");
      setAiModel(saved.model);
      setAiBaseUrl(saved.base_url ?? "");
      await refreshAiConfig();
      showToast("Configuración de IA guardada", "ok");
    } catch (err) {
      setError(api.describeError(err));
    } finally {
      setBusy(false);
    }
  };

  const handleClearAiKey = async () => {
    setBusy(true);
    setError(null);
    setAiTestMsg(null);
    try {
      await api.clearAiApiKey(aiProvider);
      setAiApiKey("");
      await refreshAiConfig();
      showToast(`API key de ${AI_PROVIDER_META[aiProvider]?.label ?? aiProvider} eliminada`, "info");
    } catch (err) {
      setError(api.describeError(err));
    } finally {
      setBusy(false);
    }
  };

  const handleTestAiConfig = async () => {
    setAiTesting(true);
    setError(null);
    setAiTestMsg(null);
    try {
      const msg = await api.testAiConfig(buildAiUpdate());
      setAiTestMsg(msg);
      showToast(msg, "ok");
    } catch (err) {
      setError(api.describeError(err));
    } finally {
      setAiTesting(false);
    }
  };

  const saveLegacyToken = async (provider: "gitlab" | "bitbucket", token: string) => {
    setBusy(true);
    setError(null);
    try {
      await api.saveProviderToken(provider, token.trim() || null);
      if (repo) {
        const updated = await api.getPrContext();
        setPrCtx(updated);
        void refreshPullRequests();
      }
      showToast(
        token.trim() ? `Token de ${provider} guardado` : `Token de ${provider} eliminado`,
        "ok",
      );
    } catch (err) {
      setError(api.describeError(err));
    } finally {
      setBusy(false);
    }
  };

  const renderAccountCard = (acc: ProviderAccount, isGithub: boolean) => {
    const isEditing = editingAccountId === acc.id;
    const displayTitle = acc.label || acc.display_name || acc.username;
    return (
      <div
        key={acc.id || acc.username}
        className="provider-account-card"
        data-testid={isGithub ? "github-connected-card" : "generic-account-card"}
      >
        <div className="provider-account-top">
          {acc.avatar_url ? (
            <img src={acc.avatar_url} alt={acc.username} className="provider-avatar-lg" />
          ) : (
            <div
              className="provider-avatar-fallback"
              style={acc.color ? { borderColor: acc.color, color: acc.color } : undefined}
            >
              {displayTitle.slice(0, 2).toUpperCase()}
            </div>
          )}
          <div className="provider-account-meta">
            <div className="provider-account-name-row">
              {acc.color && (
                <span
                  className="account-color-dot"
                  style={{ backgroundColor: acc.color }}
                  aria-hidden="true"
                />
              )}
              <strong>{displayTitle}</strong>
              {acc.is_default && <span className="status-chip ok">Por defecto</span>}
              {!acc.is_default && isGithub && <span className="status-chip">Conectado</span>}
            </div>
            <div className="dim">
              {isGithub ? `@${acc.username}` : acc.git_name || acc.display_name}
              {acc.git_email || acc.email ? ` · ${acc.git_email || acc.email}` : ""}
            </div>
            <div className="provider-account-badges">
              <span className="provider-badge">
                {AUTH_METHOD_LABELS[acc.auth_method] ?? acc.auth_method}
              </span>
              {acc.ssh_key_path && (
                <span className="provider-badge" title={acc.ssh_key_path}>
                  🔑 {sshKeyBasename(acc.ssh_key_path)}
                </span>
              )}
              {isGithub && (
                <span className="provider-badge muted">
                  🔒 Windows Credential Manager
                </span>
              )}
            </div>
          </div>
        </div>

        {isEditing ? (
          <form
            className="account-edit-form"
            onSubmit={(e) => void handleSaveProfile(e, acc.id)}
          >
            <div className="account-edit-grid">
              <div className="pr-field">
                <label className="pr-label" htmlFor={`edit-label-${acc.id}`}>
                  Etiqueta (ej. Trabajo, Personal)
                </label>
                <input
                  id={`edit-label-${acc.id}`}
                  type="text"
                  className="pr-input"
                  placeholder="Opcional"
                  value={editLabel}
                  onChange={(e) => setEditLabel(e.target.value)}
                />
              </div>
              <div className="pr-field">
                <span className="pr-label">Color</span>
                <div className="account-color-picker">
                  {ACCOUNT_COLORS.map((hex) => (
                    <button
                      key={hex}
                      type="button"
                      className={`account-color-swatch${editColor === hex ? " active" : ""}`}
                      style={{ backgroundColor: hex }}
                      aria-label={`Color ${hex}`}
                      onClick={() => setEditColor(hex)}
                    />
                  ))}
                </div>
              </div>
              <div className="pr-field">
                <label className="pr-label" htmlFor={`edit-name-${acc.id}`}>
                  Git user.name
                </label>
                <input
                  id={`edit-name-${acc.id}`}
                  type="text"
                  className="pr-input"
                  value={editGitName}
                  onChange={(e) => setEditGitName(e.target.value)}
                />
              </div>
              <div className="pr-field">
                <label className="pr-label" htmlFor={`edit-email-${acc.id}`}>
                  Git user.email
                </label>
                <input
                  id={`edit-email-${acc.id}`}
                  type="email"
                  className="pr-input"
                  value={editGitEmail}
                  onChange={(e) => setEditGitEmail(e.target.value)}
                />
              </div>
            </div>
            <div className="pr-field">
              <label className="pr-label" htmlFor={`edit-ssh-${acc.id}`}>
                Clave privada SSH (opcional)
              </label>
              <div className="settings-input-row">
                <input
                  id={`edit-ssh-${acc.id}`}
                  type="text"
                  className="pr-input"
                  placeholder="C:\Users\...\.ssh\id_ed25519"
                  value={editSshKeyPath}
                  onChange={(e) => setEditSshKeyPath(e.target.value)}
                />
                {sshKeys.length > 0 && (
                  <select
                    aria-label="Seleccionar clave de ~/.ssh"
                    className="pr-input account-ssh-select"
                    value=""
                    onChange={(e) => {
                      if (e.target.value) setEditSshKeyPath(e.target.value);
                    }}
                  >
                    <option value="">~/.ssh…</option>
                    {sshKeys.map((k) => (
                      <option key={k.path} value={k.path}>
                        {k.name}
                      </option>
                    ))}
                  </select>
                )}
                <button
                  type="button"
                  className="btn-mini"
                  onClick={() => void handlePickSshKey(setEditSshKeyPath)}
                >
                  Explorar…
                </button>
              </div>
            </div>
            <div className="provider-account-actions">
              <button type="submit" className="primary-sm" disabled={busy}>
                Guardar perfil
              </button>
              <button
                type="button"
                className="btn-mini"
                onClick={() => setEditingAccountId(null)}
              >
                Cancelar
              </button>
            </div>
          </form>
        ) : (
          <div className="provider-account-actions">
            {isGithub && (
              <button
                type="button"
                className="primary-sm"
                onClick={() => {
                  setOpen(false);
                  setCloneModalOpen(true);
                }}
              >
                Clonar repos
              </button>
            )}
            <button
              type="button"
              className="btn-mini"
              disabled={busy}
              onClick={() => openEditorFor(acc)}
            >
              Editar perfil
            </button>
            {!acc.is_default && acc.id && (
              <button
                type="button"
                className="btn-mini"
                disabled={busy}
                onClick={() => void handleSetDefault(acc.id)}
              >
                Usar por defecto
              </button>
            )}
            <button
              type="button"
              className="btn-danger-outline"
              disabled={busy}
              onClick={() => void handleDisconnectAccount(acc)}
            >
              {isGithub ? "Desconectar" : "Eliminar"}
            </button>
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="modal-backdrop" onClick={() => setOpen(false)} data-testid="settings-modal">
      <div
        className="settings-modal provider-modal"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label="Integraciones y Proveedores"
      >
        <div className="pr-modal-header">
          <div className="pr-modal-title">
            <span className="pr-icon">⚡</span>
            <span>Cuentas e Integraciones</span>
          </div>
          <button className="diff-close-btn" onClick={() => setOpen(false)} aria-label="Close">
            ✕
          </button>
        </div>

        <div className="pr-provider-tabs" role="tablist" aria-label="Proveedores">
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "github"}
            className={`pr-provider-tab${activeTab === "github" ? " active" : ""}`}
            onClick={() => {
              setActiveTab("github");
              setError(null);
            }}
          >
            <span>GitHub{githubAccounts.length > 0 ? ` (${githubAccounts.length})` : ""}</span>
            {githubConnected && <span className="provider-dot-ok" aria-label="Conectado" />}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "generic"}
            className={`pr-provider-tab${activeTab === "generic" ? " active" : ""}`}
            onClick={() => {
              setActiveTab("generic");
              setError(null);
            }}
          >
            <span>
              Perfiles Git / SSH{genericAccounts.length > 0 ? ` (${genericAccounts.length})` : ""}
            </span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "gitlab"}
            className={`pr-provider-tab${activeTab === "gitlab" ? " active" : ""}`}
            onClick={() => {
              setActiveTab("gitlab");
              setError(null);
            }}
          >
            <span>GitLab</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "bitbucket"}
            className={`pr-provider-tab${activeTab === "bitbucket" ? " active" : ""}`}
            onClick={() => {
              setActiveTab("bitbucket");
              setError(null);
            }}
          >
            <span>Bitbucket</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "ai"}
            className={`pr-provider-tab${activeTab === "ai" ? " active" : ""}`}
            onClick={() => {
              setActiveTab("ai");
              setError(null);
            }}
          >
            <span>✨ IA</span>
            {aiConfig?.configured && <span className="provider-dot-ok" aria-label="Configurado" />}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "general"}
            className={`pr-provider-tab${activeTab === "general" ? " active" : ""}`}
            onClick={() => {
              setActiveTab("general");
              setError(null);
            }}
          >
            <span>General</span>
          </button>
        </div>

        <div className="settings-body">
          {activeTab === "github" && (
            <>
              {githubAccounts.length > 0 && (
                <div className="accounts-list">
                  {githubAccounts.map((acc) => renderAccountCard(acc, true))}
                  {!showAddGithub && (
                    <button
                      type="button"
                      className="btn-add-account"
                      onClick={() => {
                        setShowAddGithub(true);
                        setError(null);
                      }}
                    >
                      + Agregar otra cuenta de GitHub
                    </button>
                  )}
                </div>
              )}

              {(!githubConnected || showAddGithub) && (
                <div className="settings-card">
                  <div className="settings-card-head">
                    <strong>
                      {githubConnected
                        ? "Agregar otra cuenta de GitHub"
                        : "Conectar cuenta de GitHub"}
                    </strong>
                    {githubConnected ? (
                      <button
                        type="button"
                        className="link-btn"
                        onClick={() => setShowAddGithub(false)}
                      >
                        Ocultar
                      </button>
                    ) : (
                      <span className="status-chip">No conectado</span>
                    )}
                  </div>
                  <p className="dim">
                    Podés conectar varias cuentas de GitHub (ej. personal y trabajo) y asignar cada
                    una a repositorios distintos. Los tokens se guardan en Windows Credential
                    Manager.
                  </p>

                  <div className="provider-subtabs" role="tablist" aria-label="Método de conexión">
                    <button
                      type="button"
                      role="tab"
                      aria-selected={ghAuthTab === "oauth"}
                      className={`provider-subtab${ghAuthTab === "oauth" ? " active" : ""}`}
                      onClick={() => {
                        setGhAuthTab("oauth");
                        setError(null);
                      }}
                    >
                      OAuth Device Flow
                    </button>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={ghAuthTab === "gh"}
                      className={`provider-subtab${ghAuthTab === "gh" ? " active" : ""}`}
                      onClick={() => {
                        setGhAuthTab("gh");
                        setError(null);
                      }}
                    >
                      Importar gh CLI
                    </button>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={ghAuthTab === "pat"}
                      className={`provider-subtab${ghAuthTab === "pat" ? " active" : ""}`}
                      onClick={() => {
                        setGhAuthTab("pat");
                        setError(null);
                      }}
                    >
                      Personal Access Token
                    </button>
                  </div>

                  {ghAuthTab === "oauth" && (
                    <div className="provider-auth-pane">
                      {!deviceFlow ? (
                        <>
                          <label className="pr-label" htmlFor="gh-client-id">
                            GitHub OAuth App Client ID
                            {githubSummary?.oauth_client_id_source === "env" && (
                              <span className="provider-env-pill">desde KRAKEN_GITHUB_CLIENT_ID</span>
                            )}
                          </label>
                          <div className="settings-input-row">
                            <input
                              id="gh-client-id"
                              type="text"
                              className="pr-input"
                              placeholder="Ov23li•••••••••••• (o configurá KRAKEN_GITHUB_CLIENT_ID)"
                              value={clientId}
                              onChange={(e) => setClientId(e.target.value)}
                            />
                            <button
                              type="button"
                              className="primary-sm"
                              disabled={busy || (!clientId.trim() && !githubSummary?.has_oauth_client_id)}
                              onClick={() => void handleStartDeviceFlow()}
                            >
                              {busy ? "Iniciando…" : "Conectar con GitHub"}
                            </button>
                          </div>
                          <p className="dim provider-hint">
                            Creá una OAuth App en GitHub (Settings → Developer settings → OAuth Apps)
                            con <strong>Device Flow</strong> habilitado y pegá su Client ID.
                          </p>
                        </>
                      ) : (
                        <div className="device-flow-box" data-testid="device-flow-box">
                          <p className="device-flow-step">
                            1. Copiá este código e ingresalo en GitHub para autorizar la app:
                          </p>
                          <div className="device-code-row">
                            <code className="device-user-code">{deviceFlow.user_code}</code>
                            <button
                              type="button"
                              className="btn-mini"
                              onClick={() => void handleCopyCode(deviceFlow.user_code)}
                            >
                              {copiedCode ? "✓ Copiado" : "Copiar código"}
                            </button>
                            <button
                              type="button"
                              className="primary-sm"
                              onClick={() => void api.openExternalUrl(deviceFlow.verification_uri)}
                            >
                              Abrir GitHub ↗
                            </button>
                          </div>
                          <div className="device-flow-status">
                            <span className="device-spinner" aria-hidden="true" />
                            <span>{deviceStatus ?? "Esperando autorización…"}</span>
                            <button
                              type="button"
                              className="link-btn"
                              onClick={handleCancelDeviceFlow}
                            >
                              Cancelar
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  )}

                  {ghAuthTab === "gh" && (
                    <div className="provider-auth-pane">
                      <div className="gh-cli-status-row">
                        <span>
                          {githubSummary?.gh_cli_authenticated
                            ? `Sesión activa en gh CLI (${githubSummary.gh_cli_user ? `@${githubSummary.gh_cli_user}` : "autenticado"})`
                            : githubSummary?.gh_cli_available
                              ? "gh CLI instalado, pero sin sesión activa. Ejecutá `gh auth login`."
                              : "No se detectó gh CLI instalado en el sistema."}
                        </span>
                      </div>
                      <div className="settings-input-row">
                        {ghCliAccounts.length > 1 && (
                          <select
                            aria-label="Cuenta de gh CLI a importar"
                            className="pr-input"
                            value={selectedGhUser}
                            onChange={(e) => setSelectedGhUser(e.target.value)}
                          >
                            <option value="">Cuenta activa (@{githubSummary?.gh_cli_user})</option>
                            {ghCliAccounts.map((a) => (
                              <option key={a.username} value={a.username}>
                                @{a.username}
                                {a.active ? " (activa)" : ""}
                              </option>
                            ))}
                          </select>
                        )}
                        <button
                          type="button"
                          className="primary-sm"
                          disabled={busy || !githubSummary?.gh_cli_authenticated}
                          onClick={() => void handleImportGhCli()}
                        >
                          {busy ? "Importando…" : "Importar sesión de gh CLI"}
                        </button>
                      </div>
                    </div>
                  )}

                  {ghAuthTab === "pat" && (
                    <form className="provider-auth-pane" onSubmit={(e) => void handleConnectPat(e)}>
                      <p className="dim">
                        Pegá un Personal Access Token con permisos <code>repo</code> y{" "}
                        <code>read:user</code> (opcionalmente <code>read:org</code> para repos de
                        organizaciones).
                      </p>
                      <div className="settings-input-row">
                        <input
                          type="password"
                          className="pr-input"
                          aria-label="GitHub Personal Access Token"
                          placeholder="ghp_•••••••••••• o github_pat_••••••••"
                          value={patInput}
                          onChange={(e) => setPatInput(e.target.value)}
                        />
                        <button
                          type="submit"
                          className="primary-sm"
                          disabled={busy || !patInput.trim()}
                        >
                          {busy ? "Validando…" : "Conectar"}
                        </button>
                      </div>
                    </form>
                  )}
                </div>
              )}
            </>
          )}

          {activeTab === "generic" && (
            <>
              {genericAccounts.length > 0 && (
                <div className="accounts-list">
                  {genericAccounts.map((acc) => renderAccountCard(acc, false))}
                </div>
              )}

              <form className="settings-card" onSubmit={(e) => void handleCreateGenericAccount(e)}>
                <div className="settings-card-head">
                  <strong>Nuevo perfil Git / SSH</strong>
                  <span className="status-chip">Sin proveedor</span>
                </div>
                <p className="dim">
                  Creá perfiles independientes con su propio <code>user.name</code>,{" "}
                  <code>user.email</code> y clave SSH (ideal para servidores propios, GitLab/Azure
                  por SSH o clientes corporativos).
                </p>

                <div className="account-edit-grid">
                  <div className="pr-field">
                    <label className="pr-label" htmlFor="generic-label">
                      Etiqueta
                    </label>
                    <input
                      id="generic-label"
                      type="text"
                      className="pr-input"
                      placeholder="Ej. Trabajo, Cliente X"
                      value={newLabel}
                      onChange={(e) => setNewLabel(e.target.value)}
                      required
                    />
                  </div>
                  <div className="pr-field">
                    <span className="pr-label">Color</span>
                    <div className="account-color-picker">
                      {ACCOUNT_COLORS.map((hex) => (
                        <button
                          key={hex}
                          type="button"
                          className={`account-color-swatch${newColor === hex ? " active" : ""}`}
                          style={{ backgroundColor: hex }}
                          aria-label={`Color ${hex}`}
                          onClick={() => setNewColor(hex)}
                        />
                      ))}
                    </div>
                  </div>
                  <div className="pr-field">
                    <label className="pr-label" htmlFor="generic-git-name">
                      Git user.name
                    </label>
                    <input
                      id="generic-git-name"
                      type="text"
                      className="pr-input"
                      placeholder="Flavio Dev"
                      value={newGitName}
                      onChange={(e) => setNewGitName(e.target.value)}
                      required
                    />
                  </div>
                  <div className="pr-field">
                    <label className="pr-label" htmlFor="generic-git-email">
                      Git user.email
                    </label>
                    <input
                      id="generic-git-email"
                      type="email"
                      className="pr-input"
                      placeholder="flavio@empresa.com"
                      value={newGitEmail}
                      onChange={(e) => setNewGitEmail(e.target.value)}
                      required
                    />
                  </div>
                </div>

                <div className="pr-field">
                  <label className="pr-label" htmlFor="generic-ssh-key">
                    Clave privada SSH (opcional)
                  </label>
                  <div className="settings-input-row">
                    <input
                      id="generic-ssh-key"
                      type="text"
                      className="pr-input"
                      placeholder="C:\Users\...\.ssh\id_ed25519_work"
                      value={newSshKeyPath}
                      onChange={(e) => setNewSshKeyPath(e.target.value)}
                    />
                    {sshKeys.length > 0 && (
                      <select
                        aria-label="Seleccionar clave de ~/.ssh"
                        className="pr-input account-ssh-select"
                        value=""
                        onChange={(e) => {
                          if (e.target.value) setNewSshKeyPath(e.target.value);
                        }}
                      >
                        <option value="">~/.ssh…</option>
                        {sshKeys.map((k) => (
                          <option key={k.path} value={k.path}>
                            {k.name}
                          </option>
                        ))}
                      </select>
                    )}
                    <button
                      type="button"
                      className="btn-mini"
                      onClick={() => void handlePickSshKey(setNewSshKeyPath)}
                    >
                      Explorar…
                    </button>
                  </div>
                </div>

                <label className="account-checkbox-row">
                  <input
                    type="checkbox"
                    checked={newIsDefault}
                    onChange={(e) => setNewIsDefault(e.target.checked)}
                  />
                  <span>Establecer como cuenta por defecto</span>
                </label>

                <div>
                  <button
                    type="submit"
                    className="primary-sm"
                    disabled={busy || !newLabel.trim() || !newGitName.trim() || !newGitEmail.trim()}
                  >
                    {busy ? "Creando…" : "Crear perfil"}
                  </button>
                </div>
              </form>
            </>
          )}

          {activeTab === "gitlab" && (
            <div className="settings-card">
              <div className="settings-card-head">
                <strong>GitLab</strong>
                <span className={`status-chip ${prCtx?.configured_tokens.gitlab ? "ok" : ""}`}>
                  {prCtx?.configured_tokens.gitlab ? "PAT configurado" : "Próximamente OAuth"}
                </span>
              </div>
              <p className="dim">
                La exploración y clonado integrado de GitLab llegará pronto. Por ahora podés guardar
                un Personal Access Token (scope <code>api</code>) para Merge Requests:
              </p>
              <div className="settings-input-row">
                <input
                  type="password"
                  className="pr-input"
                  placeholder="glpat-••••••••••••"
                  value={gitlabToken}
                  onChange={(e) => setGitlabToken(e.target.value)}
                />
                <button
                  className="primary-sm"
                  disabled={busy}
                  onClick={() => void saveLegacyToken("gitlab", gitlabToken)}
                >
                  Guardar
                </button>
                {prCtx?.configured_tokens.gitlab && (
                  <button
                    className="btn-mini"
                    disabled={busy}
                    onClick={() => {
                      setGitlabToken("");
                      void saveLegacyToken("gitlab", "");
                    }}
                  >
                    Limpiar
                  </button>
                )}
              </div>
            </div>
          )}

          {activeTab === "bitbucket" && (
            <div className="settings-card">
              <div className="settings-card-head">
                <strong>Bitbucket</strong>
                <span className={`status-chip ${prCtx?.configured_tokens.bitbucket ? "ok" : ""}`}>
                  {prCtx?.configured_tokens.bitbucket ? "Token configurado" : "Próximamente OAuth"}
                </span>
              </div>
              <p className="dim">
                La exploración y clonado integrado de Bitbucket llegará pronto. Por ahora podés
                guardar un Repository o Workspace Access Token para Pull Requests:
              </p>
              <div className="settings-input-row">
                <input
                  type="password"
                  className="pr-input"
                  placeholder="ATBB••••••••••••"
                  value={bitbucketToken}
                  onChange={(e) => setBitbucketToken(e.target.value)}
                />
                <button
                  className="primary-sm"
                  disabled={busy}
                  onClick={() => void saveLegacyToken("bitbucket", bitbucketToken)}
                >
                  Guardar
                </button>
                {prCtx?.configured_tokens.bitbucket && (
                  <button
                    className="btn-mini"
                    disabled={busy}
                    onClick={() => {
                      setBitbucketToken("");
                      void saveLegacyToken("bitbucket", "");
                    }}
                  >
                    Limpiar
                  </button>
                )}
              </div>
            </div>
          )}

          {activeTab === "ai" && (() => {
            const meta = AI_PROVIDER_META[aiProvider] ?? AI_PROVIDER_META.openai;
            const currentKeySource = aiConfig?.provider_keys?.[aiProvider] ?? null;
            return (
              <form
                className="settings-card"
                data-testid="ai-settings-form"
                onSubmit={(e) => void handleSaveAiConfig(e)}
              >
                <div className="settings-card-head">
                  <strong>Generación de commits con IA</strong>
                  <span className={`status-chip ${aiConfig?.configured ? "ok" : ""}`}>
                    {aiConfig?.configured ? "Listo" : "Sin configurar"}
                  </span>
                </div>
                <p className="dim">
                  Analiza tus cambios (staged, unstaged o amend) y genera automáticamente el título
                  y la descripción del commit. Las API keys se guardan en Windows Credential
                  Manager.
                </p>

                <div className="pr-field">
                  <label className="pr-label" htmlFor="ai-provider-select">
                    Proveedor
                  </label>
                  <select
                    id="ai-provider-select"
                    className="pr-input"
                    value={aiProvider}
                    onChange={(e) => handleAiProviderChange(e.target.value)}
                  >
                    {Object.entries(AI_PROVIDER_META).map(([id, m]) => (
                      <option key={id} value={id}>
                        {m.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="pr-field">
                  <label className="pr-label" htmlFor="ai-model-input">
                    Modelo
                  </label>
                  <input
                    id="ai-model-input"
                    type="text"
                    className="pr-input"
                    list="ai-model-suggestions"
                    placeholder={meta.defaultModel}
                    value={aiModel}
                    onChange={(e) => {
                      aiFormDirtyRef.current = true;
                      setAiModel(e.target.value);
                    }}
                  />
                  <datalist id="ai-model-suggestions">
                    {meta.suggestedModels.map((m) => (
                      <option key={m} value={m} />
                    ))}
                  </datalist>
                </div>

                {(meta.needsBaseUrl || aiProvider === "openai") && (
                  <div className="pr-field">
                    <label className="pr-label" htmlFor="ai-base-url-input">
                      URL base{meta.needsBaseUrl ? "" : " (opcional)"}
                    </label>
                    <input
                      id="ai-base-url-input"
                      type="text"
                      className="pr-input"
                      placeholder={meta.defaultBaseUrl ?? "https://api.openai.com/v1"}
                      value={aiBaseUrl}
                      onChange={(e) => {
                        aiFormDirtyRef.current = true;
                        setAiBaseUrl(e.target.value);
                      }}
                    />
                  </div>
                )}

                {aiProvider !== "ollama" && (
                  <div className="pr-field">
                    <label className="pr-label" htmlFor="ai-api-key-input">
                      API Key{meta.needsApiKey ? "" : " (opcional)"}
                      {currentKeySource === "keyring" && (
                        <span className="provider-env-pill">🔒 Guardada en Credential Manager</span>
                      )}
                      {currentKeySource === "env" && meta.envHint && (
                        <span className="provider-env-pill">desde {meta.envHint}</span>
                      )}
                    </label>
                    <div className="settings-input-row">
                      <input
                        id="ai-api-key-input"
                        type="password"
                        className="pr-input"
                        placeholder={
                          currentKeySource
                            ? "Dejá vacío para mantener la clave actual"
                            : (meta.keyPlaceholder ?? "API key")
                        }
                        value={aiApiKey}
                        onChange={(e) => {
                          aiFormDirtyRef.current = true;
                          setAiApiKey(e.target.value);
                        }}
                      />
                      {currentKeySource === "keyring" && (
                        <button
                          type="button"
                          className="btn-mini"
                          disabled={busy || aiTesting}
                          onClick={() => void handleClearAiKey()}
                        >
                          Limpiar
                        </button>
                      )}
                    </div>
                  </div>
                )}

                <div className="account-edit-grid">
                  <div className="pr-field">
                    <label className="pr-label" htmlFor="ai-style-select">
                      Estilo del commit
                    </label>
                    <select
                      id="ai-style-select"
                      className="pr-input"
                      value={aiStyle}
                      onChange={(e) => {
                        aiFormDirtyRef.current = true;
                        setAiStyle(e.target.value);
                      }}
                    >
                      <option value="conventional">Conventional Commits (feat/fix…)</option>
                      <option value="simple">Simple imperativo</option>
                      <option value="free">Libre conciso</option>
                    </select>
                  </div>
                  <div className="pr-field">
                    <label className="pr-label" htmlFor="ai-language-select">
                      Idioma
                    </label>
                    <select
                      id="ai-language-select"
                      className="pr-input"
                      value={aiLanguage}
                      onChange={(e) => {
                        aiFormDirtyRef.current = true;
                        setAiLanguage(e.target.value);
                      }}
                    >
                      <option value="auto">Auto (según historial)</option>
                      <option value="es">Español</option>
                      <option value="en">English</option>
                    </select>
                  </div>
                </div>

                <div className="pr-field">
                  <label className="pr-label" htmlFor="ai-custom-instructions">
                    Instrucciones personalizadas (opcional)
                  </label>
                  <textarea
                    id="ai-custom-instructions"
                    className="pr-input"
                    rows={2}
                    placeholder="Ej.: Incluir scope cuando sea claro, mencionar tickets si aparecen en la rama…"
                    value={aiCustomInstructions}
                    onChange={(e) => {
                      aiFormDirtyRef.current = true;
                      setAiCustomInstructions(e.target.value);
                    }}
                  />
                </div>

                {aiTestMsg && (
                  <div className="ai-test-ok" role="status">
                    ✓ {aiTestMsg}
                  </div>
                )}

                <div className="provider-account-actions">
                  <button type="submit" className="primary-sm" disabled={busy || aiTesting}>
                    {busy ? "Guardando…" : "Guardar configuración"}
                  </button>
                  <button
                    type="button"
                    className="btn-mini"
                    disabled={busy || aiTesting}
                    onClick={() => void handleTestAiConfig()}
                  >
                    {aiTesting ? "Probando…" : "Probar conexión"}
                  </button>
                </div>
              </form>
            );
          })()}

          {activeTab === "general" && (
            <div className="settings-card" data-testid="auto-fetch-settings">
              <div className="settings-card-head">
                <strong>Auto-fetch de remotos (origin)</strong>
                <span className={`status-chip ${autoFetchIntervalSec > 0 ? "ok" : ""}`}>
                  {formatAutoFetchInterval(autoFetchIntervalSec)}
                </span>
              </div>
              <p className="dim">
                Ejecuta <code>git fetch --all --prune</code> automáticamente en segundo plano
                mientras la ventana está activa, para mantener actualizados los contadores
                ahead/behind y las ramas remotas sin interrumpir tus operaciones.
              </p>
              <div className="settings-input-row">
                <select
                  aria-label="Intervalo de auto-fetch"
                  className="pr-input"
                  value={String(autoFetchIntervalSec)}
                  onChange={(e) => {
                    const sec = Number(e.target.value);
                    setAutoFetchIntervalSec(sec);
                    showToast(
                      sec > 0
                        ? `Auto-fetch configurado: ${formatAutoFetchInterval(sec)}`
                        : "Auto-fetch desactivado",
                      "ok",
                    );
                  }}
                >
                  {AUTO_FETCH_OPTIONS.map((opt) => (
                    <option key={opt.value} value={String(opt.value)}>
                      {opt.label}
                    </option>
                  ))}
                </select>
                {repo && (
                  <button
                    type="button"
                    className="btn-mini"
                    disabled={autoFetching}
                    onClick={() => void autoFetch()}
                  >
                    {autoFetching ? "Fetching…" : "Fetch ahora"}
                  </button>
                )}
              </div>
              {repo && lastFetchedAt && (
                <p className="dim">
                  Último fetch:{" "}
                  {new Date(lastFetchedAt).toLocaleTimeString([], {
                    hour: "2-digit",
                    minute: "2-digit",
                    second: "2-digit",
                  })}
                </p>
              )}
            </div>
          )}

          {error && (
            <div role="alert" className="pr-error">
              {error}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
