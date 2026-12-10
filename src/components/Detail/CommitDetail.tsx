import { useEffect, useMemo, useState } from "react";
import { describeError, getCommit, getDiff } from "../../api/git";
import type { CommitDetail as Detail, FileChange, FileDiff } from "../../api/types";
import { WIP_SHA, useRepoStore } from "../../store/useRepoStore";
import Avatar from "../Graph/Avatar";
import { formatRelativeDate } from "../Graph/formatRelativeDate";
import {
  ChevronDownIcon,
  ChevronRightIcon,
  CopyIcon,
  ExpandIcon,
  FolderIcon,
  FolderOpenIcon,
  HeadIcon,
} from "../Graph/GraphIcons";
import DiffView from "./DiffView";
import WipPanel from "./WipPanel";
import {
  buildCompactFileTree,
  loadFileViewMode,
  saveFileViewMode,
  splitFilePath,
  type FileTreeNode,
} from "./fileTree";

type DetailState =
  | { sha: string; status: "loading" }
  | { sha: string; status: "error"; message: string }
  | { sha: string; status: "ready"; detail: Detail };

/** Loads the commit detail for `sha`; responses for a stale sha are discarded. */
function useCommitDetail(sha: string | null, epoch: number): DetailState | null {
  const [state, setState] = useState<DetailState | null>(null);
  useEffect(() => {
    if (!sha || sha === WIP_SHA) {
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

function FileRow({
  sha,
  file,
  depth = 0,
  labelOnly = false,
  onOpenOverlay,
}: {
  sha: string;
  file: FileChange;
  depth?: number;
  labelOnly?: boolean;
  onOpenOverlay: () => void;
}) {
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

  const fullLabel =
    file.status === "R" && file.old_path ? `${file.old_path} → ${file.path}` : file.path;
  const { dir, base } = splitFilePath(file.path);
  const renameDisplay =
    file.status === "R" && file.old_path
      ? `${labelOnly ? splitFilePath(file.old_path).base : file.old_path} → ${base}`
      : null;

  return (
    <li className={`file-item${open ? " is-open" : ""}`}>
      <div
        className="file-row-wrap"
        style={depth > 0 ? { paddingLeft: 6 + depth * 14 } : undefined}
      >
        <button className="file-row" onClick={toggle} aria-expanded={open} title={fullLabel}>
          <span className={`file-status status-${file.status}`}>{file.status}</span>
          <span className="file-path wip-file-name">
            {renameDisplay ? (
              <span className="wip-file-base">{renameDisplay}</span>
            ) : (
              <>
                {!labelOnly && dir && <span className="wip-file-dir">{dir}</span>}
                <span className="wip-file-base">{base}</span>
              </>
            )}
          </span>
          <Counts file={file} />
        </button>
        <button
          className="file-expand-btn"
          onClick={onOpenOverlay}
          title="Open side-by-side diff"
          aria-label={`Open full diff for ${file.path}`}
        >
          <ExpandIcon size={13} />
        </button>
      </div>
      {open && diff && (
        <div className="file-diff">
          {diff.status === "loading" && <p className="dim">Loading diff…</p>}
          {diff.status === "error" && (
            <p role="alert" className="error">
              {diff.message}
            </p>
          )}
          {diff.status === "ready" && (
            <DiffView diff={diff.diff} filePath={file.path} mode="hunk" />
          )}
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
    <button className="copy-btn" onClick={copy} aria-label="Copy SHA" title="Copy SHA">
      {copied ? <HeadIcon size={13.5} /> : <CopyIcon size={13.5} />}
      <span>{copied ? "Copied" : "Copy SHA"}</span>
    </button>
  );
}

interface CommitDetailProps {
  width?: number;
}

export default function CommitDetail({ width }: CommitDetailProps) {
  const selectedSha = useRepoStore((s) => s.selectedSha);
  const epoch = useRepoStore((s) => s.epoch);
  const rows = useRepoStore((s) => s.rows);
  const select = useRepoStore((s) => s.select);
  const openDiff = useRepoStore((s) => s.openDiff);
  const state = useCommitDetail(selectedSha, epoch);

  const [viewMode, setViewMode] = useState<"tree" | "path">(() => loadFileViewMode());
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set());

  const files = state?.status === "ready" ? state.detail.files : [];
  const tree = useMemo(
    () => (viewMode === "tree" ? buildCompactFileTree(files) : []),
    [files, viewMode],
  );

  const panelStyle = width ? { width } : undefined;

  if (selectedSha === WIP_SHA) return <WipPanel width={width} />;
  if (!selectedSha) {
    return (
      <aside className="detail-panel empty" style={panelStyle}>
        Select a commit or // WIP
      </aside>
    );
  }
  if (!state || state.status === "loading") {
    return (
      <aside className="detail-panel dim" style={panelStyle}>
        Loading…
      </aside>
    );
  }
  if (state.status === "error") {
    return (
      <aside className="detail-panel" style={panelStyle}>
        <p role="alert" className="error">
          {state.message}
        </p>
      </aside>
    );
  }

  const { commit, body } = state.detail;
  const date = new Date(commit.date);
  const full = Number.isNaN(date.getTime()) ? commit.date : date.toLocaleString();

  const changeViewMode = (mode: "tree" | "path") => {
    setViewMode(mode);
    saveFileViewMode(mode);
  };

  const toggleFolder = (path: string) => {
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (!next.delete(path)) next.add(path);
      return next;
    });
  };

  const renderTree = (nodes: FileTreeNode<FileChange>[], depth: number): React.ReactNode =>
    nodes.map((node) => {
      if (node.kind === "file") {
        const f = node.item;
        return (
          <FileRow
            key={`${commit.sha}:${f.path}`}
            sha={commit.sha}
            file={f}
            depth={depth}
            labelOnly={true}
            onOpenOverlay={() =>
              openDiff({
                mode: "commit",
                sha: commit.sha,
                path: f.path,
                oldPath: f.old_path,
                status: f.status,
              })
            }
          />
        );
      }
      const isCollapsed = collapsed.has(node.path);
      return (
        <li key={node.path} className="wip-tree-folder">
          <div
            className="wip-folder-row"
            style={{ paddingLeft: 4 + depth * 14 }}
            title={node.path}
          >
            <button
              type="button"
              className="wip-folder-toggle"
              aria-expanded={!isCollapsed}
              onClick={() => toggleFolder(node.path)}
            >
              <span className="caret">
                {isCollapsed ? <ChevronRightIcon size={12} /> : <ChevronDownIcon size={12} />}
              </span>
              <span className="folder-ico" aria-hidden="true">
                {isCollapsed ? <FolderIcon size={13.5} /> : <FolderOpenIcon size={13.5} />}
              </span>
              <span className="folder-name">{node.name}</span>
              <span className="folder-count">{node.fileCount}</span>
            </button>
          </div>
          {!isCollapsed && (
            <ul className="file-list wip-tree-children">{renderTree(node.children, depth + 1)}</ul>
          )}
        </li>
      );
    });

  return (
    <aside className="detail-panel" style={panelStyle}>
      <div className="detail-topbar">
        <div className="detail-topbar-left">
          <span className="detail-kicker">COMMIT DETAIL</span>
          <code className="detail-sha-pill">{commit.sha.slice(0, 7)}</code>
        </div>
        <CopyButton sha={commit.sha} />
      </div>

      <div className="detail-scroll">
        <div className="detail-commit-card">
          <h3 className="commit-subject">{commit.subject}</h3>
          {body && <div className="commit-body">{body}</div>}

          <div className="commit-author">
            <Avatar name={commit.author_name} email={commit.author_email} size={30} />
            <div className="commit-author-meta">
              <div className="author-name">{commit.author_name}</div>
              <div className="dim commit-date-line" title={full}>
                {full} · {formatRelativeDate(commit.date, new Date())}
              </div>
            </div>
          </div>

          {commit.parents.length > 0 && (
            <div className="commit-parents dim">
              <span>Parents:</span>
              {commit.parents.map((p) =>
                rows.some((r) => r.commit.sha === p) ? (
                  <button key={p} className="parent-sha-chip" onClick={() => select(p)}>
                    {p.slice(0, 7)}
                  </button>
                ) : (
                  <code key={p} className="parent-sha-chip">
                    {p.slice(0, 7)}
                  </code>
                ),
              )}
            </div>
          )}
        </div>

        <div className="files-header-row">
          <h4 className="files-title">
            {files.length} {files.length === 1 ? "file changed" : "files changed"}
          </h4>
          <div className="wip-view-toggle" role="group" aria-label="Commit file view mode">
            <button
              className={viewMode === "tree" ? "active" : ""}
              onClick={() => changeViewMode("tree")}
            >
              Tree
            </button>
            <button
              className={viewMode === "path" ? "active" : ""}
              onClick={() => changeViewMode("path")}
            >
              Path
            </button>
          </div>
        </div>
        <ul className="file-list">
          {viewMode === "tree"
            ? renderTree(tree, 0)
            : files.map((f) => (
                <FileRow
                  key={`${commit.sha}:${f.path}`}
                  sha={commit.sha}
                  file={f}
                  onOpenOverlay={() =>
                    openDiff({
                      mode: "commit",
                      sha: commit.sha,
                      path: f.path,
                      oldPath: f.old_path,
                      status: f.status,
                    })
                  }
                />
              ))}
        </ul>
      </div>
    </aside>
  );
}
