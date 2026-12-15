import { useEffect, useMemo, useRef, useState } from "react";
import * as api from "../../api/git";
import type { WorkingFile } from "../../api/types";
import { useRepoStore } from "../../store/useRepoStore";
import {
  ChevronDownIcon,
  ChevronRightIcon,
  CloseIcon,
  ConflictIcon,
  FolderIcon,
  FolderOpenIcon,
  TrashIcon,
} from "../Graph/GraphIcons";
import {
  buildCompactFileTree,
  loadFileViewMode,
  saveFileViewMode,
  splitFilePath,
  type FileTreeNode,
} from "./fileTree";

function statusLabel(status: string): string {
  if (status === "?") return "A";
  return status || "M";
}

type DiscardTarget =
  | { kind: "file"; file: WorkingFile }
  | { kind: "folder"; folderPath: string; files: WorkingFile[] }
  | { kind: "all"; files: WorkingFile[] };

function collectVisibleFiles(
  files: WorkingFile[],
  viewMode: "path" | "tree",
  collapsedFolders: Set<string>,
): WorkingFile[] {
  if (viewMode === "path") return files;
  const out: WorkingFile[] = [];
  const walk = (nodes: FileTreeNode<WorkingFile>[]) => {
    for (const node of nodes) {
      if (node.kind === "file") {
        out.push(node.item);
      } else if (!collapsedFolders.has(node.path)) {
        walk(node.children);
      }
    }
  };
  walk(buildCompactFileTree(files));
  return out;
}

function FileListView({
  files,
  staged,
  viewMode,
  activePath,
  collapsed,
  pendingPaths,
  bulkPending,
  onToggleFolder,
  onOpen,
  onToggleStage,
  onToggleFolderStage,
  onRequestDiscard,
  onRequestDiscardFolder,
}: {
  files: WorkingFile[];
  staged: boolean;
  viewMode: "path" | "tree";
  activePath: string | null;
  collapsed: Set<string>;
  pendingPaths: Set<string>;
  bulkPending: boolean;
  onToggleFolder: (path: string) => void;
  onOpen: (file: WorkingFile) => void;
  onToggleStage: (file: WorkingFile) => void;
  onToggleFolderStage: (folderFiles: WorkingFile[]) => void;
  onRequestDiscard?: (file: WorkingFile) => void;
  onRequestDiscardFolder?: (folderPath: string, folderFiles: WorkingFile[]) => void;
}) {
  const tree = useMemo(
    () => (viewMode === "tree" ? buildCompactFileTree(files) : []),
    [files, viewMode],
  );

  const renderRow = (file: WorkingFile, depth = 0, labelOnly = false) => {
    const { dir, base } = splitFilePath(file.path);
    const isActive = activePath === file.path;
    const isPending = bulkPending || pendingPaths.has(file.path);
    const st = statusLabel(file.status);
    return (
      <li
        key={file.path}
        className={`wip-file-row${isActive ? " active" : ""}${isPending ? " is-pending" : ""}`}
        aria-busy={isPending || undefined}
        data-wip-file-key={`${staged ? "staged" : "unstaged"}:${file.path}`}
        style={depth > 0 ? { paddingLeft: 10 + depth * 14 } : undefined}
        onClick={() => {
          if (!isPending) onOpen(file);
        }}
        title={file.path}
      >
        <span className={`file-status status-${st}`}>{st}</span>
        <span className="wip-file-name">
          {!labelOnly && dir && <span className="wip-file-dir">{dir}</span>}
          <span className="wip-file-base">{base}</span>
        </span>
        <span className="wip-file-actions" onClick={(e) => e.stopPropagation()}>
          {!staged && onRequestDiscard && (
            <button
              type="button"
              className="wip-hover-btn danger"
              disabled={isPending}
              onClick={() => onRequestDiscard(file)}
              title="Descartar cambios"
              aria-label={`Discard ${base}`}
            >
              <CloseIcon size={11.5} />
            </button>
          )}
          <button
            type="button"
            className={`wip-hover-btn ${staged ? "unstage" : "stage"}`}
            disabled={isPending}
            onClick={() => onToggleStage(file)}
          >
            {isPending ? (staged ? "Unstaging…" : "Staging…") : staged ? "Unstage" : "Stage File"}
          </button>
        </span>
      </li>
    );
  };

  const renderTree = (nodes: FileTreeNode<WorkingFile>[], depth: number): React.ReactNode =>
    nodes.map((node) => {
      if (node.kind === "file") return renderRow(node.item, depth, true);
      const isCollapsed = collapsed.has(node.path);
      const folderPending =
        bulkPending || node.allFiles.some((f) => pendingPaths.has(f.path));
      return (
        <li key={node.path} className="wip-tree-folder">
          <div
            className={`wip-folder-row${folderPending ? " is-pending" : ""}`}
            style={{ paddingLeft: 8 + depth * 14 }}
            title={node.path}
          >
            <button
              type="button"
              className="wip-folder-toggle"
              aria-expanded={!isCollapsed}
              onClick={() => onToggleFolder(node.path)}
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
            <span className="wip-folder-actions" onClick={(e) => e.stopPropagation()}>
              {!staged && onRequestDiscardFolder && (
                <button
                  type="button"
                  className="wip-hover-btn danger"
                  disabled={folderPending}
                  onClick={() => onRequestDiscardFolder(node.path, node.allFiles)}
                  title={`Descartar cambios de ${node.path}`}
                  aria-label="Discard Folder"
                >
                  <TrashIcon size={11.5} />
                </button>
              )}
              <button
                type="button"
                className={`wip-hover-btn ${staged ? "unstage" : "stage"}`}
                disabled={folderPending}
                onClick={() => onToggleFolderStage(node.allFiles)}
              >
                {folderPending
                  ? staged
                    ? "Unstaging…"
                    : "Staging…"
                  : staged
                    ? "Unstage Folder"
                    : "Stage Folder"}
              </button>
            </span>
          </div>
          {!isCollapsed && (
            <ul className="wip-file-list wip-tree-children">
              {renderTree(node.children, depth + 1)}
            </ul>
          )}
        </li>
      );
    });

  if (files.length === 0) {
    return <div className="wip-empty-section">No {staged ? "staged" : "unstaged"} files</div>;
  }

  return (
    <ul className="wip-file-list">
      {viewMode === "path" ? files.map((f) => renderRow(f)) : renderTree(tree, 0)}
    </ul>
  );
}

interface WipPanelProps {
  width?: number;
}

export default function WipPanel({ width }: WipPanelProps) {
  const repo = useRepoStore((s) => s.repo);
  const working = useRepoStore((s) => s.working);
  const conflictState = useRepoStore((s) => s.conflictState);
  const activeDiff = useRepoStore((s) => s.activeDiff);
  const openDiff = useRepoStore((s) => s.openDiff);
  const setConflictViewOpen = useRepoStore((s) => s.setConflictViewOpen);
  const refreshWorking = useRepoStore((s) => s.refreshWorking);
  const refreshRepo = useRepoStore((s) => s.refreshRepo);
  const showToast = useRepoStore((s) => s.showToast);
  const aiConfig = useRepoStore((s) => s.aiConfig);
  const refreshAiConfig = useRepoStore((s) => s.refreshAiConfig);
  const setSettingsOpen = useRepoStore((s) => s.setSettingsOpen);

  const [viewMode, setViewMode] = useState<"path" | "tree">(() => loadFileViewMode());
  const [summary, setSummary] = useState("");
  const [description, setDescription] = useState("");
  const [amend, setAmend] = useState(false);
  const [committing, setCommitting] = useState(false);
  const [generatingAi, setGeneratingAi] = useState(false);
  const [previousDraft, setPreviousDraft] = useState<{
    summary: string;
    description: string;
  } | null>(null);
  const [unstagedCollapsed, setUnstagedCollapsed] = useState(false);
  const [stagedCollapsed, setStagedCollapsed] = useState(false);
  const [unstagedCollapsedFolders, setUnstagedCollapsedFolders] = useState<Set<string>>(() => new Set());
  const [stagedCollapsedFolders, setStagedCollapsedFolders] = useState<Set<string>>(() => new Set());
  const [pendingPaths, setPendingPaths] = useState<Set<string>>(() => new Set());
  const [bulkPending, setBulkPending] = useState(false);
  const [discardTarget, setDiscardTarget] = useState<DiscardTarget | null>(null);
  const [discarding, setDiscarding] = useState(false);
  const cancelDiscardRef = useRef<HTMLButtonElement>(null);
  const sectionsRef = useRef<HTMLDivElement>(null);

  const toggleFolderIn = (
    setter: React.Dispatch<React.SetStateAction<Set<string>>>,
    path: string,
  ) => {
    setter((prev) => {
      const next = new Set(prev);
      if (!next.delete(path)) next.add(path);
      return next;
    });
  };

  const changeViewMode = (mode: "path" | "tree") => {
    setViewMode(mode);
    saveFileViewMode(mode);
  };

  const unstaged = working?.unstaged ?? [];
  const staged = working?.staged ?? [];
  const conflicted = working?.conflicted ?? [];
  const totalChanges = unstaged.length + staged.length + conflicted.length;
  const branchName = repo?.head.branch ?? "HEAD";

  useEffect(() => {
    if (aiConfig === null) {
      void refreshAiConfig();
    }
  }, [aiConfig, refreshAiConfig]);

  useEffect(() => {
    if (!amend) return;
    api
      .getLastCommitMessage()
      .then((parts) => {
        if (!summary) setSummary(parts.summary);
        if (!description) setDescription(parts.description);
      })
      .catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [amend]);

  // Discard modal focus & Escape key handling
  useEffect(() => {
    if (!discardTarget) return;
    cancelDiscardRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !discarding) setDiscardTarget(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [discardTarget, discarding]);

  const withPendingPaths = async (paths: string[], fn: () => Promise<void>) => {
    setPendingPaths((prev) => {
      const next = new Set(prev);
      for (const p of paths) next.add(p);
      return next;
    });
    try {
      await fn();
    } finally {
      setPendingPaths((prev) => {
        const next = new Set(prev);
        for (const p of paths) next.delete(p);
        return next;
      });
    }
  };

  const handleStage = async (file: WorkingFile) => {
    if (bulkPending || pendingPaths.has(file.path)) return;
    await withPendingPaths([file.path], async () => {
      try {
        await api.stageFile(file.path);
        await refreshWorking();
      } catch (e) {
        showToast(api.describeError(e), "error");
      }
    });
  };

  const handleUnstage = async (file: WorkingFile) => {
    if (bulkPending || pendingPaths.has(file.path)) return;
    await withPendingPaths([file.path], async () => {
      try {
        await api.unstageFile(file.path);
        await refreshWorking();
      } catch (e) {
        showToast(api.describeError(e), "error");
      }
    });
  };

  const handleStageFolder = async (folderFiles: WorkingFile[]) => {
    if (bulkPending) return;
    const paths = folderFiles.map((f) => f.path);
    await withPendingPaths(paths, async () => {
      try {
        for (const f of folderFiles) {
          await api.stageFile(f.path);
        }
        await refreshWorking();
      } catch (e) {
        showToast(api.describeError(e), "error");
      }
    });
  };

  const handleUnstageFolder = async (folderFiles: WorkingFile[]) => {
    if (bulkPending) return;
    const paths = folderFiles.map((f) => f.path);
    await withPendingPaths(paths, async () => {
      try {
        for (const f of folderFiles) {
          await api.unstageFile(f.path);
        }
        await refreshWorking();
      } catch (e) {
        showToast(api.describeError(e), "error");
      }
    });
  };

  const handleStageAll = async () => {
    if (bulkPending) return;
    setBulkPending(true);
    try {
      await api.stageAll();
      await refreshWorking();
    } catch (e) {
      showToast(api.describeError(e), "error");
    } finally {
      setBulkPending(false);
    }
  };

  const handleUnstageAll = async () => {
    if (bulkPending) return;
    setBulkPending(true);
    try {
      await api.unstageAll();
      await refreshWorking();
    } catch (e) {
      showToast(api.describeError(e), "error");
    } finally {
      setBulkPending(false);
    }
  };

  const confirmDiscard = async () => {
    if (!discardTarget) return;
    const target = discardTarget;
    const files = target.kind === "file" ? [target.file] : target.files;
    const paths = files.map((f) => f.path);
    const discardedSet = new Set(paths);

    setDiscarding(true);
    if (target.kind === "all") setBulkPending(true);

    const run = async () => {
      let failed = false;
      try {
        for (const f of files) {
          await api.discardFile(f.path, f.is_untracked);
        }
      } catch (e) {
        failed = true;
        showToast(api.describeError(e), "error");
      } finally {
        await refreshWorking();
        if (
          activeDiff?.mode === "working" &&
          !activeDiff.staged &&
          discardedSet.has(activeDiff.path)
        ) {
          openDiff(null);
        }
      }
      if (!failed) {
        setDiscardTarget(null);
        if (target.kind === "file") {
          showToast(`Discarded ${target.file.path}`, "info");
        } else if (target.kind === "folder") {
          showToast(
            `Discarded ${files.length} ${files.length === 1 ? "file" : "files"} in ${target.folderPath}`,
            "info",
          );
        } else {
          showToast(
            `Discarded ${files.length} unstaged ${files.length === 1 ? "file" : "files"}`,
            "info",
          );
        }
      }
    };

    try {
      if (target.kind === "all") {
        await run();
      } else {
        await withPendingPaths(paths, run);
      }
    } finally {
      if (target.kind === "all") setBulkPending(false);
      setDiscarding(false);
    }
  };

  const handleGenerateAi = async () => {
    if (generatingAi || committing) return;
    let cfg = aiConfig;
    if (!cfg) {
      cfg = await refreshAiConfig();
    }
    if (cfg && !cfg.configured) {
      setSettingsOpen(true, "ai");
      showToast("Configurá un proveedor de IA para generar el mensaje de commit", "info");
      return;
    }

    const hadExisting = Boolean(summary.trim() || description.trim());
    const prev = hadExisting ? { summary, description } : null;

    setGeneratingAi(true);
    try {
      const parts = await api.generateAiCommitMessage(amend);
      setSummary(parts.summary);
      setDescription(parts.description);
      setPreviousDraft(prev);
      showToast("Mensaje de commit generado con IA", "ok");
    } catch (e) {
      const msg = api.describeError(e);
      if (/Falta la API key|Configurá/i.test(msg)) {
        setSettingsOpen(true, "ai");
      }
      showToast(msg, "error");
    } finally {
      setGeneratingAi(false);
    }
  };

  const handleUndoAiDraft = () => {
    if (!previousDraft) return;
    setSummary(previousDraft.summary);
    setDescription(previousDraft.description);
    setPreviousDraft(null);
  };

  const handleCommit = async () => {
    if (!summary.trim()) {
      showToast("Enter a commit summary first", "error");
      return;
    }
    setCommitting(true);
    try {
      if (staged.length === 0 && unstaged.length > 0 && !amend) {
        await api.stageAll();
      }
      await api.commitChanges(summary, description, amend);
      setSummary("");
      setDescription("");
      setPreviousDraft(null);
      setAmend(false);
      openDiff(null);
      await refreshRepo({ keepSelection: false });
      showToast(`Committed to ${branchName}`, "ok");
    } catch (e) {
      showToast(api.describeError(e), "error");
    } finally {
      setCommitting(false);
    }
  };

  const remainingChars = 72 - summary.length;
  const activeWorkingPath = activeDiff?.mode === "working" ? activeDiff.path : null;

  const visibleEntries = useMemo(() => {
    const entries: { file: WorkingFile; staged: boolean }[] = [];
    if (!unstagedCollapsed) {
      for (const file of collectVisibleFiles(unstaged, viewMode, unstagedCollapsedFolders)) {
        entries.push({ file, staged: false });
      }
    }
    if (!stagedCollapsed) {
      for (const file of collectVisibleFiles(staged, viewMode, stagedCollapsedFolders)) {
        entries.push({ file, staged: true });
      }
    }
    return entries;
  }, [
    unstaged,
    staged,
    viewMode,
    unstagedCollapsed,
    stagedCollapsed,
    unstagedCollapsedFolders,
    stagedCollapsedFolders,
  ]);

  const openWorkingFile = (file: WorkingFile, isStaged: boolean) => {
    openDiff({
      mode: "working",
      path: file.path,
      staged: isStaged,
      isUntracked: isStaged ? false : file.is_untracked,
      status: file.status,
    });
  };

  // Scroll newly selected file into view
  useEffect(() => {
    if (activeDiff?.mode !== "working" || !sectionsRef.current) return;
    const key = `${activeDiff.staged ? "staged" : "unstaged"}:${activeDiff.path}`;
    const el = sectionsRef.current.querySelector<HTMLElement>(
      `[data-wip-file-key="${CSS.escape ? CSS.escape(key) : key.replace(/"/g, '\\"')}"]`,
    );
    el?.scrollIntoView?.({ block: "nearest" });
  }, [activeDiff]);

  const handlePanelKeyDown = (e: React.KeyboardEvent) => {
    if (discardTarget) return;
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    const target = e.target as HTMLElement | null;
    if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable)) {
      return;
    }
    if (visibleEntries.length === 0) return;

    e.preventDefault();
    const curIdx =
      activeDiff?.mode === "working"
        ? visibleEntries.findIndex(
            (entry) => entry.file.path === activeDiff.path && entry.staged === activeDiff.staged,
          )
        : -1;

    let nextIdx: number;
    if (curIdx === -1) {
      nextIdx = e.key === "ArrowDown" ? 0 : visibleEntries.length - 1;
    } else {
      const delta = e.key === "ArrowDown" ? 1 : -1;
      nextIdx = Math.min(visibleEntries.length - 1, Math.max(0, curIdx + delta));
    }

    const next = visibleEntries[nextIdx];
    if (next) openWorkingFile(next.file, next.staged);
  };

  return (
    <aside
      className="detail-panel wip-panel"
      data-testid="wip-panel"
      style={width ? { width } : undefined}
      onKeyDown={handlePanelKeyDown}
    >
      <div className="wip-header">
        <div className="wip-title-row">
          <span className="wip-status-dot" aria-hidden="true" />
          <span className="wip-count-text">
            {totalChanges} {totalChanges === 1 ? "file change" : "file changes"} on
          </span>
          <span className="wip-branch-pill">{branchName}</span>
        </div>
        <div className="wip-view-toggle" role="group" aria-label="File list view mode">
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

      {(conflictState?.active || conflicted.length > 0) && (
        <div className="wip-conflict-callout">
          <div>
            <strong>Merge Conflicts Detected</strong>
            <div className="dim">
              {conflictState?.files.filter((f) => !f.resolved).length ?? conflicted.length} file(s)
              need resolution
            </div>
          </div>
          <button className="btn-conflict-open" onClick={() => setConflictViewOpen(true)}>
            Resolve Conflicts
          </button>
        </div>
      )}

      <div className="wip-sections" ref={sectionsRef} tabIndex={0} aria-label="Working tree files">
        <div
          className={`wip-section wip-section-unstaged${unstagedCollapsed ? " collapsed" : ""}${discardTarget ? " has-discard-modal" : ""}`}
          data-testid="section-unstaged"
        >
          <div className="wip-section-header">
            <button
              type="button"
              className="wip-section-toggle"
              aria-expanded={!unstagedCollapsed}
              onClick={() => setUnstagedCollapsed((c) => !c)}
            >
              <span className="caret">
                {unstagedCollapsed ? <ChevronRightIcon size={12} /> : <ChevronDownIcon size={12} />}
              </span>
              <span>Unstaged Files ({unstaged.length})</span>
            </button>
            {unstaged.length > 0 && (
              <div className="wip-section-actions">
                <button
                  type="button"
                  className="btn-discard-all"
                  disabled={bulkPending || pendingPaths.size > 0 || discarding}
                  onClick={() => {
                    setUnstagedCollapsed(false);
                    setDiscardTarget({ kind: "all", files: unstaged });
                  }}
                  title="Descartar todos los cambios sin stage"
                >
                  <TrashIcon size={11.5} />
                  <span>Discard All</span>
                </button>
                <button
                  type="button"
                  className="btn-stage-all"
                  disabled={bulkPending || pendingPaths.size > 0 || discarding}
                  onClick={() => void handleStageAll()}
                >
                  {bulkPending ? "Staging…" : "Stage All Changes"}
                </button>
              </div>
            )}
          </div>
          {!unstagedCollapsed && (
            <div className="wip-section-body">
              <FileListView
                files={unstaged}
                staged={false}
                viewMode={viewMode}
                activePath={
                  activeDiff?.mode === "working" && !activeDiff.staged ? activeWorkingPath : null
                }
                collapsed={unstagedCollapsedFolders}
                pendingPaths={pendingPaths}
                bulkPending={bulkPending}
                onToggleFolder={(p) => toggleFolderIn(setUnstagedCollapsedFolders, p)}
                onOpen={(f) => {
                  sectionsRef.current?.focus();
                  openWorkingFile(f, false);
                }}
                onToggleStage={handleStage}
                onToggleFolderStage={handleStageFolder}
                onRequestDiscard={(f) => {
                  setUnstagedCollapsed(false);
                  setDiscardTarget({ kind: "file", file: f });
                }}
                onRequestDiscardFolder={(folderPath, folderFiles) => {
                  setUnstagedCollapsed(false);
                  setDiscardTarget({ kind: "folder", folderPath, files: folderFiles });
                }}
              />
            </div>
          )}

          {/* Confirm Discard Modal (scoped inside Unstaged Files box) */}
          {discardTarget && (() => {
            const targetFiles =
              discardTarget.kind === "file" ? [discardTarget.file] : discardTarget.files;
            const untrackedCount = targetFiles.filter((f) => f.is_untracked).length;
            const title =
              discardTarget.kind === "file"
                ? "Descartar cambios"
                : discardTarget.kind === "folder"
                  ? "Descartar cambios de la carpeta"
                  : "Descartar todos los cambios";
            const body =
              discardTarget.kind === "file"
                ? discardTarget.file.is_untracked
                  ? "Vas a eliminar este archivo sin seguimiento del disco. Esta acción no se puede deshacer."
                  : "Vas a perder los cambios locales de este archivo. Esta acción no se puede deshacer."
                : discardTarget.kind === "folder"
                  ? `Vas a perder los cambios locales de ${targetFiles.length} ${targetFiles.length === 1 ? "archivo" : "archivos"} en esta carpeta${untrackedCount > 0 ? ` (incluye ${untrackedCount} sin seguimiento)` : ""}. Esta acción no se puede deshacer.`
                  : `Vas a perder todos los cambios sin stage (${targetFiles.length} ${targetFiles.length === 1 ? "archivo" : "archivos"}${untrackedCount > 0 ? `, incluye ${untrackedCount} sin seguimiento` : ""}). Los archivos en Staged no se verán afectados. Esta acción no se puede deshacer.`;
            const pathSummary =
              discardTarget.kind === "file"
                ? discardTarget.file.path
                : discardTarget.kind === "folder"
                  ? `${discardTarget.folderPath} (${targetFiles.length} ${targetFiles.length === 1 ? "archivo" : "archivos"})`
                  : `${targetFiles.length} ${targetFiles.length === 1 ? "archivo sin stage" : "archivos sin stage"}`;

            return (
              <div
                className="wip-discard-backdrop"
                onClick={() => {
                  if (!discarding) setDiscardTarget(null);
                }}
              >
                <div
                  className="gk-popover gk-confirm-modal wip-discard-modal"
                  role="dialog"
                  aria-modal="true"
                  aria-labelledby="discard-modal-title"
                  onClick={(e) => e.stopPropagation()}
                >
                  <div className="gk-confirm-head">
                    <span className="gk-confirm-icon">
                      <ConflictIcon size={17} />
                    </span>
                    <div className="gk-confirm-copy">
                      <h3 id="discard-modal-title">{title}</h3>
                      <p>{body}</p>
                    </div>
                  </div>

                  <div className="gk-confirm-path">{pathSummary}</div>

                  <div className="gk-confirm-actions">
                    <button
                      ref={cancelDiscardRef}
                      type="button"
                      className="gk-btn-ghost"
                      disabled={discarding}
                      onClick={() => setDiscardTarget(null)}
                    >
                      Cancelar
                    </button>
                    <button
                      type="button"
                      className="gk-btn-danger"
                      disabled={discarding}
                      onClick={() => void confirmDiscard()}
                    >
                      {discarding ? "Descartando…" : "Descartar cambios"}
                    </button>
                  </div>
                </div>
              </div>
            );
          })()}
        </div>

        <div className={`wip-section wip-section-staged${stagedCollapsed ? " collapsed" : ""}`}>
          <div className="wip-section-header">
            <button
              type="button"
              className="wip-section-toggle"
              aria-expanded={!stagedCollapsed}
              onClick={() => setStagedCollapsed((c) => !c)}
            >
              <span className="caret">
                {stagedCollapsed ? <ChevronRightIcon size={12} /> : <ChevronDownIcon size={12} />}
              </span>
              <span>Staged Files ({staged.length})</span>
            </button>
            {staged.length > 0 && (
              <button
                className="btn-unstage-all"
                disabled={bulkPending || pendingPaths.size > 0}
                onClick={() => void handleUnstageAll()}
              >
                {bulkPending ? "Unstaging…" : "Unstage All"}
              </button>
            )}
          </div>
          {!stagedCollapsed && (
            <div className="wip-section-body">
              <FileListView
                files={staged}
                staged={true}
                viewMode={viewMode}
                activePath={
                  activeDiff?.mode === "working" && activeDiff.staged ? activeWorkingPath : null
                }
                collapsed={stagedCollapsedFolders}
                pendingPaths={pendingPaths}
                bulkPending={bulkPending}
                onToggleFolder={(p) => toggleFolderIn(setStagedCollapsedFolders, p)}
                onOpen={(f) => {
                  sectionsRef.current?.focus();
                  openWorkingFile(f, true);
                }}
                onToggleStage={handleUnstage}
                onToggleFolderStage={handleUnstageFolder}
              />
            </div>
          )}
        </div>
      </div>

      <div className="commit-box">
        <div className="commit-box-header">
          <div className="commit-box-title-group">
            <span className="commit-box-title">Commit</span>
            <button
              type="button"
              className={`btn-ai-generate${generatingAi ? " is-loading" : ""}`}
              data-testid="btn-ai-generate"
              disabled={
                generatingAi ||
                committing ||
                (!amend && staged.length === 0 && unstaged.length === 0)
              }
              onClick={() => void handleGenerateAi()}
              title={
                aiConfig?.configured
                  ? `Generar título y descripción con IA (${aiConfig.provider}: ${aiConfig.model})`
                  : "Configurar IA para generar título y descripción"
              }
              aria-label="Generar mensaje de commit con IA"
            >
              <span className="ai-sparkle" aria-hidden="true">
                ✨
              </span>
              <span>{generatingAi ? "Generando…" : "IA"}</span>
            </button>
          </div>
          <label className="amend-toggle">
            <input
              type="checkbox"
              checked={amend}
              disabled={generatingAi}
              onChange={(e) => setAmend(e.target.checked)}
            />
            Amend previous commit
          </label>
        </div>
        {previousDraft && (
          <div className="ai-undo-bar" data-testid="ai-undo-bar">
            <span>Mensaje generado con IA</span>
            <div className="ai-undo-actions">
              <button
                type="button"
                className="ai-undo-btn"
                onClick={handleUndoAiDraft}
              >
                Deshacer
              </button>
              <button
                type="button"
                className="ai-undo-dismiss"
                aria-label="Descartar aviso"
                onClick={() => setPreviousDraft(null)}
              >
                ✕
              </button>
            </div>
          </div>
        )}
        <div className="commit-summary-wrap">
          <input
            className="gk-input commit-summary-input"
            placeholder="Commit summary"
            aria-label="Commit summary"
            disabled={generatingAi}
            value={summary}
            onChange={(e) => setSummary(e.target.value)}
            onKeyDown={(e) => {
              if ((e.ctrlKey || e.metaKey) && e.key === "Enter") void handleCommit();
            }}
          />
          <span className={`char-counter${remainingChars < 0 ? " over" : ""}`}>
            {remainingChars}
          </span>
        </div>
        <textarea
          className="gk-input commit-desc-input"
          placeholder="Description"
          aria-label="Commit description"
          rows={3}
          disabled={generatingAi}
          value={description}
          onChange={(e) => setDescription(e.target.value)}
        />
        <button
          className="btn-commit-cta"
          disabled={
            committing ||
            generatingAi ||
            (!amend && staged.length === 0 && unstaged.length === 0)
          }
          onClick={() => void handleCommit()}
        >
          {committing
            ? "Committing…"
            : amend
              ? `Amend commit on ${branchName}`
              : staged.length > 0
                ? `Commit ${staged.length} ${staged.length === 1 ? "file" : "files"} to ${branchName}`
                : unstaged.length > 0
                  ? `Stage all & commit to ${branchName}`
                  : "Stage Changes to Commit"}
        </button>
      </div>
    </aside>
  );
}
