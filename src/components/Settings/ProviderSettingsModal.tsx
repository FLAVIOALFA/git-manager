import { useEffect, useRef, useState } from "react";
import * as api from "../../api/git";
import type { DeviceFlowStart, PrContext, ProviderSummary } from "../../api/types";
import {
  AUTO_FETCH_OPTIONS,
  formatAutoFetchInterval,
  useRepoStore,
} from "../../store/useRepoStore";

type ProviderTab = "github" | "gitlab" | "bitbucket" | "general";
type GithubAuthTab = "oauth" | "gh" | "pat";

const AUTH_METHOD_LABELS: Record<string, string> = {
  oauth_device: "OAuth Device Flow",
  pat: "Personal Access Token",
  gh_cli: "gh CLI",
};

export default function ProviderSettingsModal() {
  const open = useRepoStore((s) => s.settingsOpen);
  const setOpen = useRepoStore((s) => s.setSettingsOpen);
  const setCloneModalOpen = useRepoStore((s) => s.setCloneModalOpen);
  const repo = useRepoStore((s) => s.repo);
  const providers = useRepoStore((s) => s.providers);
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

  // GitHub OAuth Device Flow state
  const [clientId, setClientId] = useState("");
  const [deviceFlow, setDeviceFlow] = useState<DeviceFlowStart | null>(null);
  const [deviceStatus, setDeviceStatus] = useState<string | null>(null);
  const [copiedCode, setCopiedCode] = useState(false);
  const pollTimerRef = useRef<number | null>(null);

  // GitHub PAT state
  const [patInput, setPatInput] = useState("");

  // Legacy GitLab / Bitbucket PR tokens
  const [prCtx, setPrCtx] = useState<PrContext | null>(null);
  const [gitlabToken, setGitlabToken] = useState("");
  const [bitbucketToken, setBitbucketToken] = useState("");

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
      return;
    }

    void refreshProviders();
    api
      .getProviderPreferences()
      .then((prefs) => {
        if (prefs.github_client_id) setClientId(prefs.github_client_id);
      })
      .catch(() => {});

    if (repo) {
      api
        .getPrContext()
        .then((c) => setPrCtx(c))
        .catch(() => {});
    } else {
      setPrCtx(null);
    }
  }, [open, repo, refreshProviders]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, setOpen]);

  // Cleanup polling timer on unmount
  useEffect(() => () => stopPolling(), []);

  if (!open) return null;

  const githubSummary: ProviderSummary | undefined = providers.find((p) => p.id === "github");
  const githubConnected = Boolean(githubSummary?.connected && githubSummary.account);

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
      const account = await api.connectGithubGhCli();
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
      await onAfterProviderChange(`Conectado a GitHub como @${account.username}`);
    } catch (err) {
      setError(api.describeError(err));
    } finally {
      setBusy(false);
    }
  };

  const handleDisconnectGithub = async () => {
    setError(null);
    setBusy(true);
    try {
      await api.disconnectProvider("github");
      await onAfterProviderChange("Cuenta de GitHub desconectada");
    } catch (err) {
      setError(api.describeError(err));
    } finally {
      setBusy(false);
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
            <span>Integraciones y Proveedores</span>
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
            <span>GitHub</span>
            {githubConnected && <span className="provider-dot-ok" aria-label="Conectado" />}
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
              {githubConnected && githubSummary?.account ? (
                <div className="provider-account-card" data-testid="github-connected-card">
                  <div className="provider-account-top">
                    {githubSummary.account.avatar_url ? (
                      <img
                        src={githubSummary.account.avatar_url}
                        alt={githubSummary.account.username}
                        className="provider-avatar-lg"
                      />
                    ) : (
                      <div className="provider-avatar-fallback">
                        {githubSummary.account.username.slice(0, 2).toUpperCase()}
                      </div>
                    )}
                    <div className="provider-account-meta">
                      <div className="provider-account-name-row">
                        <strong>
                          {githubSummary.account.display_name || githubSummary.account.username}
                        </strong>
                        <span className="status-chip ok">Conectado</span>
                      </div>
                      <div className="dim">
                        @{githubSummary.account.username}
                        {githubSummary.account.email ? ` · ${githubSummary.account.email}` : ""}
                      </div>
                      <div className="provider-account-badges">
                        <span className="provider-badge">
                          {AUTH_METHOD_LABELS[githubSummary.account.auth_method] ??
                            githubSummary.account.auth_method}
                        </span>
                        <span className="provider-badge muted">
                          🔒 Guardado en Windows Credential Manager
                        </span>
                      </div>
                    </div>
                  </div>

                  {githubSummary.account.scopes.length > 0 && (
                    <div className="provider-scopes">
                      <span className="dim">Permisos:</span>
                      {githubSummary.account.scopes.map((sc) => (
                        <code key={sc} className="provider-scope-chip">
                          {sc}
                        </code>
                      ))}
                    </div>
                  )}

                  <div className="provider-account-actions">
                    <button
                      type="button"
                      className="primary-sm"
                      onClick={() => {
                        setOpen(false);
                        setCloneModalOpen(true);
                      }}
                    >
                      Explorar y clonar repositorios
                    </button>
                    <button
                      type="button"
                      className="btn-danger-outline"
                      disabled={busy}
                      onClick={() => void handleDisconnectGithub()}
                    >
                      Desconectar
                    </button>
                  </div>
                </div>
              ) : (
                <div className="settings-card">
                  <div className="settings-card-head">
                    <strong>Conectar cuenta de GitHub</strong>
                    <span className="status-chip">No conectado</span>
                  </div>
                  <p className="dim">
                    Conectá tu cuenta para explorar y clonar repositorios públicos y privados, y crear
                    Pull Requests automáticamente. El token se guarda de forma segura en Windows
                    Credential Manager.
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
                      <div>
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
