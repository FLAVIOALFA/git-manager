import { listen } from "@tauri-apps/api/event";
import { useEffect, useMemo, useState } from "react";
import * as api from "../../api/git";
import type { ProviderAccount, RemoteRepository } from "../../api/types";
import { useRepoStore } from "../../store/useRepoStore";

type CloneTab = "github" | "url";
type OwnerFilter = "all" | "mine" | "orgs";
type VisibilityFilter = "all" | "private" | "public";

export function inferFolderNameFromUrl(url: string): string {
  const cleaned = url.trim().replace(/\/+$/, "").replace(/\.git$/i, "");
  if (!cleaned) return "";
  const slashIdx = Math.max(cleaned.lastIndexOf("/"), cleaned.lastIndexOf(":"));
  const segment = slashIdx >= 0 ? cleaned.slice(slashIdx + 1) : cleaned;
  return segment.replace(/[^a-zA-Z0-9._-]/g, "");
}

function formatShortDate(iso: string): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const diffDays = Math.floor((Date.now() - d.getTime()) / (1000 * 60 * 60 * 24));
  if (diffDays <= 0) return "hoy";
  if (diffDays === 1) return "ayer";
  if (diffDays < 30) return `hace ${diffDays}d`;
  return d.toLocaleDateString();
}

export default function CloneRepoModal() {
  const open = useRepoStore((s) => s.cloneModalOpen);
  const setOpen = useRepoStore((s) => s.setCloneModalOpen);
  const setSettingsOpen = useRepoStore((s) => s.setSettingsOpen);
  const providers = useRepoStore((s) => s.providers);
  const accounts = useRepoStore((s) => s.accounts);
  const refreshProviders = useRepoStore((s) => s.refreshProviders);
  const openRepo = useRepoStore((s) => s.openRepo);
  const showToast = useRepoStore((s) => s.showToast);

  const [tab, setTab] = useState<CloneTab>("github");
  const [repos, setRepos] = useState<RemoteRepository[]>([]);
  const [loadingRepos, setLoadingRepos] = useState(false);
  const [repoError, setRepoError] = useState<string | null>(null);

  const [search, setSearch] = useState("");
  const [ownerFilter, setOwnerFilter] = useState<OwnerFilter>("all");
  const [visFilter, setVisFilter] = useState<VisibilityFilter>("all");
  const [selectedRepoId, setSelectedRepoId] = useState<string | null>(null);
  const [selectedGithubAccountId, setSelectedGithubAccountId] = useState<string>("");
  const [manualAccountId, setManualAccountId] = useState<string>("");

  const [manualUrl, setManualUrl] = useState("");
  const [protocol, setProtocol] = useState<"https" | "ssh">("https");
  const [destParent, setDestParent] = useState("");
  const [folderName, setFolderName] = useState("");

  const [cloning, setCloning] = useState(false);
  const [progressLine, setProgressLine] = useState<string | null>(null);
  const [cloneError, setCloneError] = useState<string | null>(null);

  const github = providers.find((p) => p.id === "github");
  const githubAccounts: ProviderAccount[] =
    github?.accounts && github.accounts.length > 0
      ? github.accounts
      : github?.connected && github.account
        ? [github.account]
        : [];
  const githubConnected = githubAccounts.length > 0;
  const activeGithubAccount =
    githubAccounts.find((a) => a.id && a.id === selectedGithubAccountId) ??
    githubAccounts.find((a) => a.is_default) ??
    githubAccounts[0] ??
    null;

  const allAccounts: ProviderAccount[] =
    accounts.length > 0 ? accounts : githubAccounts;

  const loadGithubRepos = async (accountId?: string | null) => {
    setLoadingRepos(true);
    setRepoError(null);
    try {
      const list = accountId
        ? await api.listProviderRepos("github", accountId)
        : await api.listProviderRepos("github");
      setRepos(list);
    } catch (err) {
      setRepoError(api.describeError(err));
    } finally {
      setLoadingRepos(false);
    }
  };

  useEffect(() => {
    if (!open) return;
    setCloneError(null);
    setProgressLine(null);

    void refreshProviders();
    api
      .getProviderPreferences()
      .then((prefs) => {
        if (prefs.default_clone_dir) setDestParent(prefs.default_clone_dir);
        if (prefs.preferred_clone_protocol === "ssh" || prefs.preferred_clone_protocol === "https") {
          setProtocol(prefs.preferred_clone_protocol);
        }
      })
      .catch(() => {});
  }, [open, refreshProviders]);

  useEffect(() => {
    if (!open || tab !== "github" || !githubConnected) return;
    setSelectedRepoId(null);
    void loadGithubRepos(activeGithubAccount?.id ?? null);
  }, [open, tab, githubConnected, activeGithubAccount?.id]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !cloning) setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, cloning, setOpen]);

  useEffect(() => {
    if (!open || !cloning) return;
    let unlisten: (() => void) | null = null;
    listen<string>("clone-progress", (ev) => {
      if (typeof ev.payload === "string") setProgressLine(ev.payload);
    })
      .then((fn) => {
        unlisten = fn;
      })
      .catch(() => {
        // non-Tauri test environments do not have event IPC
      });
    return () => {
      if (unlisten) unlisten();
    };
  }, [open, cloning]);

  const filteredRepos = useMemo(() => {
    const q = search.trim().toLowerCase();
    return repos.filter((r) => {
      if (ownerFilter === "mine" && !r.is_owner) return false;
      if (ownerFilter === "orgs" && r.is_owner) return false;
      if (visFilter === "private" && !r.private) return false;
      if (visFilter === "public" && r.private) return false;
      if (!q) return true;
      return (
        r.full_name.toLowerCase().includes(q) ||
        (r.description ?? "").toLowerCase().includes(q) ||
        (r.language ?? "").toLowerCase().includes(q)
      );
    });
  }, [repos, search, ownerFilter, visFilter]);

  if (!open) return null;

  const selectedRepo = repos.find((r) => r.id === selectedRepoId) ?? null;

  const handleSelectRepo = (r: RemoteRepository) => {
    setSelectedRepoId(r.id);
    setFolderName(r.name);
    setCloneError(null);
  };

  const handleProtocolChange = (next: "https" | "ssh") => {
    setProtocol(next);
    void api.setClonePreferences(null, next).catch(() => {});
  };

  const handlePickFolder = async () => {
    const chosen = await api.pickFolder();
    if (chosen) {
      setDestParent(chosen);
      setCloneError(null);
    }
  };

  const effectiveUrl =
    tab === "github"
      ? selectedRepo
        ? protocol === "ssh"
          ? selectedRepo.ssh_url
          : selectedRepo.clone_url
        : ""
      : manualUrl.trim();

  const canClone =
    !cloning &&
    Boolean(effectiveUrl) &&
    Boolean(destParent.trim()) &&
    Boolean(folderName.trim());

  const handleClone = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canClone) return;
    setCloning(true);
    setCloneError(null);
    setProgressLine("Clonando repositorio…");
    try {
      const chosenAccountId =
        tab === "github"
          ? (activeGithubAccount?.id || undefined)
          : (manualAccountId || undefined);
      const reqPayload = {
        provider: tab === "github" ? "github" : null,
        ...(chosenAccountId ? { account_id: chosenAccountId } : {}),
        url: effectiveUrl,
        destination_parent: destParent.trim(),
        folder_name: folderName.trim(),
      };
      const result = await api.cloneRepository(reqPayload);
      setOpen(false);
      showToast(`Repositorio clonado: ${result.name}`, "ok");
      await openRepo(result.path);
    } catch (err) {
      setCloneError(api.describeError(err));
    } finally {
      setCloning(false);
      setProgressLine(null);
    }
  };

  const fullPreviewPath =
    destParent.trim() && folderName.trim()
      ? `${destParent.trim().replace(/[\\/]+$/, "")}\\${folderName.trim()}`
      : "";

  return (
    <div
      className="modal-backdrop"
      onClick={() => {
        if (!cloning) setOpen(false);
      }}
      data-testid="clone-modal"
    >
      <div
        className="clone-modal"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label="Clonar repositorio"
      >
        <div className="pr-modal-header">
          <div className="pr-modal-title">
            <span className="pr-icon">⬇</span>
            <span>Clonar repositorio</span>
          </div>
          <button
            className="diff-close-btn"
            disabled={cloning}
            onClick={() => setOpen(false)}
            aria-label="Close"
          >
            ✕
          </button>
        </div>

        <div className="clone-provider-tabs" role="tablist" aria-label="Fuente de clonado">
          <button
            type="button"
            role="tab"
            aria-selected={tab === "github"}
            className={`pr-provider-tab${tab === "github" ? " active" : ""}`}
            onClick={() => {
              setTab("github");
              setCloneError(null);
            }}
          >
            <span>GitHub.com</span>
            {githubConnected && <span className="provider-dot-ok" />}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === "url"}
            className={`pr-provider-tab${tab === "url" ? " active" : ""}`}
            onClick={() => {
              setTab("url");
              setCloneError(null);
            }}
          >
            <span>URL manual</span>
          </button>
        </div>

        <form className="clone-body" onSubmit={(e) => void handleClone(e)}>
          {tab === "github" ? (
            !githubConnected ? (
              <div className="clone-connect-empty" data-testid="clone-github-disconnected">
                <h3>Conectá tu cuenta de GitHub</h3>
                <p className="dim">
                  Iniciá sesión con OAuth, gh CLI o un Personal Access Token para listar tus
                  repositorios públicos y privados y clonarlos con un clic.
                </p>
                <button
                  type="button"
                  className="primary"
                  onClick={() => {
                    setOpen(false);
                    setSettingsOpen(true);
                  }}
                >
                  Conectar con GitHub
                </button>
              </div>
            ) : (
              <div className="clone-github-pane">
                <div className="clone-toolbar">
                  <div className="clone-account-pill">
                    {activeGithubAccount?.avatar_url && (
                      <img
                        src={activeGithubAccount.avatar_url}
                        alt={activeGithubAccount.username}
                        className="provider-avatar-xs"
                      />
                    )}
                    {githubAccounts.length > 1 ? (
                      <select
                        aria-label="Cuenta de GitHub"
                        className="clone-account-select"
                        value={activeGithubAccount?.id ?? ""}
                        onChange={(e) => setSelectedGithubAccountId(e.target.value)}
                      >
                        {githubAccounts.map((acc) => (
                          <option key={acc.id} value={acc.id}>
                            {acc.label ? `${acc.label} (@${acc.username})` : `@${acc.username}`}
                          </option>
                        ))}
                      </select>
                    ) : (
                      <span>
                        {activeGithubAccount?.label
                          ? `${activeGithubAccount.label} (@${activeGithubAccount.username})`
                          : `@${activeGithubAccount?.username}`}
                      </span>
                    )}
                    <span className="dim">· {repos.length} repos</span>
                  </div>

                  <div className="clone-protocol-toggle" role="group" aria-label="Protocolo">
                    <button
                      type="button"
                      className={`proto-btn${protocol === "https" ? " active" : ""}`}
                      onClick={() => handleProtocolChange("https")}
                    >
                      HTTPS
                    </button>
                    <button
                      type="button"
                      className={`proto-btn${protocol === "ssh" ? " active" : ""}`}
                      onClick={() => handleProtocolChange("ssh")}
                    >
                      SSH
                    </button>
                  </div>

                  <button
                    type="button"
                    className="btn-mini"
                    disabled={loadingRepos}
                    onClick={() => void loadGithubRepos(activeGithubAccount?.id ?? null)}
                  >
                    {loadingRepos ? "Cargando…" : "Actualizar"}
                  </button>
                </div>

                <div className="clone-search-row">
                  <input
                    type="text"
                    className="pr-input"
                    aria-label="Buscar repositorio"
                    placeholder="Buscar repositorio por nombre, organización o lenguaje…"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                  />
                </div>

                <div className="clone-filters-row">
                  <div className="clone-filter-group">
                    {(
                      [
                        ["all", "Todos"],
                        ["mine", "Propios"],
                        ["orgs", "Orgs / Collab"],
                      ] as const
                    ).map(([key, label]) => (
                      <button
                        key={key}
                        type="button"
                        className={`filter-chip${ownerFilter === key ? " active" : ""}`}
                        onClick={() => setOwnerFilter(key)}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                  <div className="clone-filter-group">
                    {(
                      [
                        ["all", "Todos"],
                        ["private", "Privados"],
                        ["public", "Públicos"],
                      ] as const
                    ).map(([key, label]) => (
                      <button
                        key={key}
                        type="button"
                        className={`filter-chip${visFilter === key ? " active" : ""}`}
                        onClick={() => setVisFilter(key)}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>

                {repoError && (
                  <div role="alert" className="pr-error">
                    {repoError}
                  </div>
                )}

                <div className="clone-repo-list" role="listbox" aria-label="Repositorios de GitHub">
                  {loadingRepos && repos.length === 0 ? (
                    <div className="clone-list-state dim">Cargando repositorios de GitHub…</div>
                  ) : filteredRepos.length === 0 ? (
                    <div className="clone-list-state dim">
                      No se encontraron repositorios con esos filtros.
                    </div>
                  ) : (
                    filteredRepos.map((r) => {
                      const selected = r.id === selectedRepoId;
                      return (
                        <button
                          key={r.id}
                          type="button"
                          role="option"
                          aria-selected={selected}
                          className={`clone-repo-item${selected ? " selected" : ""}`}
                          onClick={() => handleSelectRepo(r)}
                        >
                          <div className="clone-repo-head">
                            <span className="clone-repo-name">{r.full_name}</span>
                            <div className="clone-repo-badges">
                              <span className={`repo-vis-badge ${r.private ? "priv" : "pub"}`}>
                                {r.private ? "Privado" : "Público"}
                              </span>
                              {r.fork && <span className="repo-meta-badge">Fork</span>}
                              {r.archived && <span className="repo-meta-badge">Archivado</span>}
                            </div>
                          </div>
                          {r.description && (
                            <p className="clone-repo-desc">{r.description}</p>
                          )}
                          <div className="clone-repo-meta dim">
                            {r.language && <span>{r.language}</span>}
                            <span>★ {r.stargazers_count}</span>
                            <span>{r.default_branch}</span>
                            {r.updated_at && <span>Actualizado {formatShortDate(r.updated_at)}</span>}
                          </div>
                        </button>
                      );
                    })
                  )}
                </div>
              </div>
            )
          ) : (
            <div className="clone-url-pane">
              <div className="pr-field">
                <label className="pr-label" htmlFor="clone-manual-url">
                  URL del repositorio (HTTPS o SSH)
                </label>
                <input
                  id="clone-manual-url"
                  type="text"
                  className="pr-input"
                  placeholder="https://github.com/owner/repo.git o git@github.com:owner/repo.git"
                  value={manualUrl}
                  onChange={(e) => {
                    const next = e.target.value;
                    setManualUrl(next);
                    const inferred = inferFolderNameFromUrl(next);
                    if (inferred) setFolderName(inferred);
                  }}
                />
              </div>
              {allAccounts.length > 0 && (
                <div className="pr-field">
                  <label className="pr-label" htmlFor="clone-manual-account">
                    Cuenta para autenticar y vincular al repositorio
                  </label>
                  <select
                    id="clone-manual-account"
                    aria-label="Cuenta para clonar"
                    className="pr-input"
                    value={manualAccountId}
                    onChange={(e) => setManualAccountId(e.target.value)}
                  >
                    <option value="">Automática / por defecto</option>
                    {allAccounts.map((acc) => (
                      <option key={acc.id || acc.username} value={acc.id}>
                        {acc.label
                          ? `${acc.label} (${acc.provider === "github" ? `@${acc.username}` : acc.git_email || acc.username})`
                          : acc.provider === "github"
                            ? `@${acc.username}`
                            : `${acc.git_name || acc.username} (${acc.git_email || ""})`}
                      </option>
                    ))}
                  </select>
                </div>
              )}
              <p className="dim provider-hint">
                Si elegís una cuenta, se usará su token HTTPS o clave SSH para clonar y quedará
                vinculada automáticamente al repositorio resultante.
              </p>
            </div>
          )}

          <div className="clone-dest-section">
            <div className="clone-dest-grid">
              <div className="pr-field">
                <label className="pr-label" htmlFor="clone-dest-parent">
                  Carpeta destino
                </label>
                <div className="settings-input-row">
                  <input
                    id="clone-dest-parent"
                    type="text"
                    className="pr-input"
                    placeholder="C:\Users\...\repos"
                    value={destParent}
                    onChange={(e) => setDestParent(e.target.value)}
                  />
                  <button
                    type="button"
                    className="btn-mini"
                    disabled={cloning}
                    onClick={() => void handlePickFolder()}
                  >
                    Explorar…
                  </button>
                </div>
              </div>

              <div className="pr-field">
                <label className="pr-label" htmlFor="clone-folder-name">
                  Nombre de carpeta
                </label>
                <input
                  id="clone-folder-name"
                  type="text"
                  className="pr-input"
                  placeholder="mi-repositorio"
                  value={folderName}
                  onChange={(e) => setFolderName(e.target.value)}
                />
              </div>
            </div>

            {fullPreviewPath && (
              <div className="clone-path-preview dim">
                Se clonará en: <code>{fullPreviewPath}</code>
              </div>
            )}

            {progressLine && (
              <div className="clone-progress-bar" role="status">
                <span className="device-spinner" aria-hidden="true" />
                <span className="clone-progress-text">{progressLine}</span>
              </div>
            )}

            {cloneError && (
              <div role="alert" className="pr-error">
                {cloneError}
              </div>
            )}

            <div className="pr-footer">
              <button
                type="button"
                className="pr-btn-cancel"
                disabled={cloning}
                onClick={() => setOpen(false)}
              >
                Cancelar
              </button>
              <button type="submit" className="pr-btn-submit" disabled={!canClone}>
                {cloning ? "Clonando…" : "Clonar repositorio"}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
