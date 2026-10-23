import { useEffect, useRef, useState } from "react";
import { getHead, getStatus } from "../api/git";
import type { HeadState, WorkingStatus } from "../api/types";
import { useRepoStore } from "../store/useRepoStore";

export default function Header() {
  const repo = useRepoStore((s) => s.repo);
  const reset = useRepoStore((s) => s.reset);
  const [status, setStatus] = useState<WorkingStatus | null>(null);
  const [head, setHead] = useState<HeadState | null>(null);
  const seq = useRef(0);
  const headSeq = useRef(0);

  useEffect(() => {
    if (!repo) return;
    const refresh = () => {
      const mine = ++seq.current;
      getStatus()
        .then((st) => {
          if (seq.current === mine) setStatus(st);
        })
        .catch(() => {
          if (seq.current === mine) setStatus(null);
        });
    };
    // An external `git checkout` changes the branch: re-read HEAD too.
    const refreshHead = () => {
      const mine = ++headSeq.current;
      getHead()
        .then((h) => {
          if (headSeq.current === mine) setHead(h);
        })
        .catch(() => {}); // keep the last known label
    };
    const onFocus = () => {
      refresh();
      refreshHead();
    };
    setStatus(null);
    setHead(null);
    refresh();
    window.addEventListener("focus", onFocus);
    return () => {
      seq.current++; // invalidate in-flight responses
      headSeq.current++;
      window.removeEventListener("focus", onFocus);
    };
  }, [repo]);

  if (!repo) return null;

  const { branch, sha } = head ?? repo.head;
  const branchLabel = branch ?? (sha ? `HEAD desacoplado (${sha.slice(0, 7)})` : "Sin commits");
  const dirty = status && (status.modified || status.added || status.deleted);

  return (
    <header className="app-header">
      <h2 className="repo-title">{repo.name}</h2>
      <span className="branch-label">{branchLabel}</span>
      {dirty && status ? (
        <span className="wt-summary" aria-label="Estado del working tree">
          <span className="wt-mod">● {status.modified} modificados</span>{" "}
          <span className="wt-add">+ {status.added} nuevos</span>{" "}
          <span className="wt-del">− {status.deleted} eliminados</span>
        </span>
      ) : null}
      <button className="switch-repo" onClick={reset}>
        Cambiar repositorio
      </button>
    </header>
  );
}
