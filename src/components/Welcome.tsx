import { useEffect, useState } from "react";
import { describeError, listRecentRepos, pickFolder } from "../api/git";
import { useRepoStore } from "../store/useRepoStore";

export default function Welcome() {
  const openRepo = useRepoStore((s) => s.openRepo);
  const storeError = useRepoStore((s) => s.error);
  const providers = useRepoStore((s) => s.providers);
  const setSettingsOpen = useRepoStore((s) => s.setSettingsOpen);
  const setCloneModalOpen = useRepoStore((s) => s.setCloneModalOpen);

  const [recent, setRecent] = useState<string[]>([]);
  const [localError, setLocalError] = useState<string | null>(null);
  const [opening, setOpening] = useState(false);

  useEffect(() => {
    let alive = true;
    listRecentRepos()
      .then((r) => alive && setRecent(r))
      .catch((e) => alive && setLocalError(describeError(e)));
    return () => {
      alive = false;
    };
  }, []);

  const open = async (get: () => Promise<string | null>) => {
    if (opening) return;
    setOpening(true);
    try {
      const path = await get();
      if (path) await openRepo(path);
    } catch (e) {
      setLocalError(describeError(e));
    } finally {
      setOpening(false);
    }
  };
  const choose = () => open(pickFolder);

  const error = storeError ?? localError;
  const github = providers.find((p) => p.id === "github");
  const githubConnected = Boolean(github?.connected && github.account);

  return (
    <main className="welcome">
      <div className="welcome-logo">🐙</div>
      <h1>Kraken Clone</h1>
      <p className="dim">
        Visual Git client with drag-and-drop merges, 3-way conflict resolution, Pull Requests, and
        GitHub integration
      </p>

      <div className="welcome-actions">
        <button className="primary" disabled={opening} onClick={() => void choose()}>
          Open Repository
        </button>
        <button
          type="button"
          className="welcome-secondary-btn"
          disabled={opening}
          onClick={() => setCloneModalOpen(true)}
        >
          Clonar repositorio
        </button>
      </div>

      <section className="welcome-providers-card" aria-label="Proveedores">
        <div className="welcome-providers-head">
          <span className="welcome-providers-title">PROVEEDORES</span>
          <button
            type="button"
            className="link-btn"
            onClick={() => setSettingsOpen(true)}
          >
            Gestionar integraciones
          </button>
        </div>

        <div className="welcome-provider-row">
          <div className="welcome-provider-info">
            {githubConnected && github?.account?.avatar_url ? (
              <img
                src={github.account.avatar_url}
                alt={github.account.username}
                className="provider-avatar-sm"
              />
            ) : (
              <span className="welcome-provider-icon" aria-hidden="true">
                GH
              </span>
            )}
            <div>
              <div className="welcome-provider-name">
                <strong>GitHub</strong>
                {githubConnected ? (
                  <span className="status-chip ok">@{github?.account?.username}</span>
                ) : (
                  <span className="status-chip">No conectado</span>
                )}
              </div>
              <div className="dim welcome-provider-sub">
                {githubConnected
                  ? "Explorá y cloná repositorios públicos y privados directamente"
                  : "Conectá tu cuenta con OAuth, gh CLI o PAT"}
              </div>
            </div>
          </div>

          {githubConnected ? (
            <button
              type="button"
              className="primary-sm"
              onClick={() => setCloneModalOpen(true)}
            >
              Clonar desde GitHub
            </button>
          ) : (
            <button
              type="button"
              className="primary-sm"
              onClick={() => setSettingsOpen(true)}
            >
              Conectar GitHub
            </button>
          )}
        </div>
      </section>

      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      {recent.length > 0 && (
        <div className="recent-card">
          <h2>Recent Repositories</h2>
          <ul className="recent">
            {recent.map((p) => (
              <li key={p}>
                <button disabled={opening} onClick={() => void open(async () => p)}>
                  {p}
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </main>
  );
}
