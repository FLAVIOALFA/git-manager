import { useEffect, useState } from "react";
import { describeError, listRecentRepos, pickFolder } from "../api/git";
import { useRepoStore } from "../store/useRepoStore";

export default function Welcome() {
  const openRepo = useRepoStore((s) => s.openRepo);
  const storeError = useRepoStore((s) => s.error);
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

  return (
    <main className="welcome">
      <h1>Kraken Clone</h1>
      <button className="primary" disabled={opening} onClick={() => void choose()}>
        Abrir repositorio
      </button>
      {error && <p role="alert" className="error">{error}</p>}
      {recent.length > 0 && (
        <>
          <h2>Recientes</h2>
          <ul className="recent">
            {recent.map((p) => (
              <li key={p}>
                <button disabled={opening} onClick={() => void open(async () => p)}>{p}</button>
              </li>
            ))}
          </ul>
        </>
      )}
    </main>
  );
}
