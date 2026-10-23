import { useEffect, useState } from "react";
import { describeError, getCommit, getDiff } from "../../api/git";
import type { CommitDetail as Detail, FileChange, FileDiff } from "../../api/types";
import { useRepoStore } from "../../store/useRepoStore";
import Avatar from "../Graph/Avatar";
import { formatRelativeDate } from "../Graph/formatRelativeDate";
import DiffView from "./DiffView";

type DetailState =
  | { sha: string; status: "loading" }
  | { sha: string; status: "error"; message: string }
  | { sha: string; status: "ready"; detail: Detail };

/** Loads the commit detail for `sha`; responses for a stale sha are discarded. */
function useCommitDetail(sha: string | null, epoch: number): DetailState | null {
  const [state, setState] = useState<DetailState | null>(null);
  useEffect(() => {
    if (!sha) {
      setState(null);
      return;
    }
    let cancelled = false;
    setState({ sha, status: "loading" });
    getCommit(sha).then(
      (detail) => {
        if (!cancelled) setState({ sha, status: "ready", detail });
      },
      (e) => {
        if (!cancelled) setState({ sha, status: "error", message: describeError(e) });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [sha, epoch]);
  return state && state.sha === sha ? state : null;
}

function Counts({ file }: { file: FileChange }) {
  if (file.additions === null || file.deletions === null) {
    return <span className="file-counts">—</span>;
  }
  return (
    <span className="file-counts">
      <span className="count-add">+{file.additions}</span>{" "}
      <span className="count-del">−{file.deletions}</span>
    </span>
  );
}

type DiffState =
  | { status: "loading" }
  | { status: "error"; message: string }
  | { status: "ready"; diff: FileDiff };

function FileRow({ sha, file }: { sha: string; file: FileChange }) {
  const [open, setOpen] = useState(false);
  const [diff, setDiff] = useState<DiffState | null>(null);

  function toggle() {
    const next = !open;
    setOpen(next);
    if (next && !diff) {
      setDiff({ status: "loading" });
      getDiff(sha, file.path).then(
        (d) => setDiff({ status: "ready", diff: d }),
        (e) => {
          setDiff({ status: "error", message: describeError(e) });
        },
      );
    }
  }

  const label = file.status === "R" && file.old_path ? `${file.old_path} → ${file.path}` : file.path;
  return (
    <li className="file-item">
      <button className="file-row" onClick={toggle} aria-expanded={open} title={label}>
        <span className={`file-status status-${file.status}`}>{file.status}</span>
        <span className="file-path">{label}</span>
        <Counts file={file} />
      </button>
      {open && diff && (
        <div className="file-diff">
          {diff.status === "loading" && <p className="dim">Cargando diff…</p>}
          {diff.status === "error" && (
            <p role="alert" className="error">
              {diff.message}
            </p>
          )}
          {diff.status === "ready" && <DiffView diff={diff.diff} />}
        </div>
      )}
    </li>
  );
}

function CopyButton({ sha }: { sha: string }) {
  const [copied, setCopied] = useState(false);
  async function copy() {
    try {
      await navigator.clipboard?.writeText(sha);
      setCopied(true);
      setTimeout(() => setCopied(false), 1200);
    } catch {
      /* clipboard unavailable */
    }
  }
  return (
    <button className="copy-btn" onClick={copy} aria-label="Copiar sha" title="Copiar sha">
      {copied ? "✓" : "⧉"}
    </button>
  );
}

export default function CommitDetail() {
  const selectedSha = useRepoStore((s) => s.selectedSha);
  const epoch = useRepoStore((s) => s.epoch);
  const rows = useRepoStore((s) => s.rows);
  const select = useRepoStore((s) => s.select);
  const state = useCommitDetail(selectedSha, epoch);

  if (!selectedSha) return <aside className="detail-panel empty">Selecciona un commit</aside>;
  if (!state || state.status === "loading") {
    return <aside className="detail-panel dim">Cargando…</aside>;
  }
  if (state.status === "error") {
    return (
      <aside className="detail-panel">
        <p role="alert" className="error">
          {state.message}
        </p>
      </aside>
    );
  }

  const { commit, body, files } = state.detail;
  const date = new Date(commit.date);
  const full = Number.isNaN(date.getTime()) ? commit.date : date.toLocaleString();
  return (
    <aside className="detail-panel">
      <h3 className="commit-subject">{commit.subject}</h3>
      {body && <div className="commit-body">{body}</div>}
      <div className="commit-author">
        <Avatar name={commit.author_name} email={commit.author_email} size={28} />
        <div>
          <div className="author-name">{commit.author_name}</div>
          <div className="dim" title={full}>
            {full} · {formatRelativeDate(commit.date, new Date())}
          </div>
        </div>
      </div>
      <div className="commit-sha">
        <code>{commit.sha.slice(0, 7)}</code>
        <CopyButton sha={commit.sha} />
      </div>
      {commit.parents.length > 0 && (
        <div className="commit-parents dim">
          Padres:{" "}
          {commit.parents.map((p) =>
            rows.some((r) => r.commit.sha === p) ? (
              <button key={p} className="link-btn" onClick={() => select(p)}>
                {p.slice(0, 7)}
              </button>
            ) : (
              <code key={p}>{p.slice(0, 7)}</code>
            ),
          )}
        </div>
      )}
      <h4 className="files-title">
        {files.length} {files.length === 1 ? "archivo" : "archivos"}
      </h4>
      <ul className="file-list">
        {files.map((f) => (
          <FileRow key={`${commit.sha}:${f.path}`} sha={commit.sha} file={f} />
        ))}
      </ul>
    </aside>
  );
}
