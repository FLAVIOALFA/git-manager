import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import * as api from "../../api/git";
import type { ConflictCommitInfo, ConflictFileDetail, ConflictSegment } from "../../api/types";
import { useRepoStore } from "../../store/useRepoStore";
import {
  detectLanguage,
  highlightCodeLines,
  type SyntaxToken,
} from "../Detail/syntaxHighlight";

export interface HunkChoice {
  takeOurs: boolean;
  takeTheirs: boolean;
  order: "ours-first" | "theirs-first";
  discarded?: boolean;
  manualText?: string | null;
}

export interface OutputLine {
  text: string;
  source: "common" | "ours" | "theirs" | "edited";
}

export function isHunkDecided(c?: HunkChoice): boolean {
  return Boolean(c && (c.manualText != null || c.takeOurs || c.takeTheirs || c.discarded));
}

export function computeHunkDefaultLines(
  seg: Extract<ConflictSegment, { kind: "conflict" }>,
  c: HunkChoice,
): OutputLine[] {
  const out: OutputLine[] = [];
  const pushOurs = () => {
    for (const line of seg.ours) out.push({ text: line, source: "ours" });
  };
  const pushTheirs = () => {
    for (const line of seg.theirs) out.push({ text: line, source: "theirs" });
  };
  if (c.order === "ours-first") {
    if (c.takeOurs) pushOurs();
    if (c.takeTheirs) pushTheirs();
  } else {
    if (c.takeTheirs) pushTheirs();
    if (c.takeOurs) pushOurs();
  }
  return out;
}

export function composeOutputLines(
  segments: ConflictSegment[],
  choices: Record<number, HunkChoice>,
  commonEdits?: Record<number, string>,
): OutputLine[] {
  const out: OutputLine[] = [];
  segments.forEach((seg, segIdx) => {
    if (seg.kind === "common") {
      const edited = commonEdits?.[segIdx];
      const lines = edited !== undefined ? edited.split("\n") : seg.lines;
      for (const line of lines) out.push({ text: line, source: "common" });
    } else {
      const c = choices[seg.id] ?? { takeOurs: false, takeTheirs: false, order: "ours-first" };
      if (c.manualText != null) {
        if (c.manualText.length > 0) {
          for (const line of c.manualText.split("\n")) {
            out.push({ text: line, source: "edited" });
          }
        }
      } else if (!c.discarded) {
        out.push(...computeHunkDefaultLines(seg, c));
      }
    }
  });
  return out;
}

function cleanBranchLabel(raw: string, fallback: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return fallback;
  const mergeMatch = trimmed.match(/^Merge (?:remote-tracking )?branch ['"]([^'"]+)['"]/i);
  if (mergeMatch) return mergeMatch[1];
  if (/^[0-9a-f]{20,40}$/i.test(trimmed)) return trimmed.slice(0, 7);
  return trimmed;
}

function initialsOf(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  return parts
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() ?? "")
    .join("");
}

function formatCommitDate(iso: string): { relative: string; exact: string } {
  if (!iso) return { relative: "", exact: "" };
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return { relative: iso, exact: iso };

  const exact = parsed.toLocaleString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });

  const diffSec = Math.round((Date.now() - parsed.getTime()) / 1000);
  const abs = Math.abs(diffSec);
  let relative: string;
  if (abs < 60) relative = "just now";
  else if (abs < 3600) relative = `${Math.floor(abs / 60)}m ago`;
  else if (abs < 86400) relative = `${Math.floor(abs / 3600)}h ago`;
  else if (abs < 86400 * 30) relative = `${Math.floor(abs / 86400)}d ago`;
  else if (abs < 86400 * 365) relative = `${Math.floor(abs / (86400 * 30))}mo ago`;
  else relative = `${Math.floor(abs / (86400 * 365))}y ago`;

  return { relative, exact };
}

function SyntaxLine({ tokens, fallback }: { tokens?: SyntaxToken[]; fallback: string }) {
  if (!tokens || tokens.length === 0) {
    return <>{fallback || " "}</>;
  }
  return (
    <>
      {tokens.map((tok, i) =>
        tok.className ? (
          <span key={i} className={tok.className}>
            {tok.text}
          </span>
        ) : (
          <span key={i}>{tok.text}</span>
        ),
      )}
    </>
  );
}

function AttributionBar({
  commit,
  side,
  onInspect,
}: {
  commit: ConflictCommitInfo;
  side: "ours" | "theirs";
  onInspect: (commit: ConflictCommitInfo) => void;
}) {
  const { relative, exact } = formatCommitDate(commit.date);
  const tooltip = [
    `${commit.author_name}${commit.author_email ? ` <${commit.author_email}>` : ""}`,
    `Commit: ${commit.sha}`,
    exact ? `Date: ${exact} (${relative})` : "",
    commit.subject ? `Message: ${commit.subject}` : "",
  ]
    .filter(Boolean)
    .join("\n");

  return (
    <button
      type="button"
      className={`cf-attr-bar ${side}`}
      title={tooltip}
      onClick={() => onInspect(commit)}
    >
      <span className={`cf-attr-avatar ${side}`}>{initialsOf(commit.author_name)}</span>
      <span className="cf-attr-author">{commit.author_name}</span>
      <span className="cf-attr-sha">{commit.short_sha}</span>
      <span className="cf-attr-subject">{commit.subject}</span>
      {relative && (
        <span className="cf-attr-date" title={exact}>
          {relative}
        </span>
      )}
    </button>
  );
}

function HighlightedCodeEditor({
  value,
  language,
  ariaLabel,
  textareaRef,
  onChange,
}: {
  value: string;
  language: string | null;
  ariaLabel: string;
  textareaRef?: (el: HTMLTextAreaElement | null) => void;
  onChange: (next: string) => void;
}) {
  const lines = useMemo(() => value.split("\n"), [value]);
  const highlighted = useMemo(() => highlightCodeLines(lines, language), [lines, language]);
  const heightPx = Math.max(lines.length, 1) * 20;

  return (
    <div className="cf-editor-stack" style={{ height: `${heightPx}px` }}>
      <div className="cf-editor-highlight" aria-hidden="true">
        {lines.map((line, idx) => (
          <div key={idx} className="cf-editor-hl-line">
            <SyntaxLine tokens={highlighted[idx]} fallback={line} />
          </div>
        ))}
      </div>
      <textarea
        ref={textareaRef}
        className="cf-editor-textarea"
        aria-label={ariaLabel}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        spellCheck={false}
      />
    </div>
  );
}

export default function ConflictResolver() {
  const conflictState = useRepoStore((s) => s.conflictState);
  const conflictViewOpen = useRepoStore((s) => s.conflictViewOpen);
  const setConflictViewOpen = useRepoStore((s) => s.setConflictViewOpen);
  const refreshConflicts = useRepoStore((s) => s.refreshConflicts);
  const refreshRepo = useRepoStore((s) => s.refreshRepo);
  const showToast = useRepoStore((s) => s.showToast);

  const [selectedPath, setSelectedPath] = useState<string | null>(null);
  const [detail, setDetail] = useState<ConflictFileDetail | null>(null);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [finishing, setFinishing] = useState(false);
  const [choices, setChoices] = useState<Record<number, HunkChoice>>({});
  const [commonEdits, setCommonEdits] = useState<Record<number, string>>({});
  const [commitMsg, setCommitMsg] = useState("");

  // UI state
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [showBlame, setShowBlame] = useState(true);
  const [focusedHunkId, setFocusedHunkId] = useState<number | null>(null);
  const [topHeightPct, setTopHeightPct] = useState(52);
  const [isResizing, setIsResizing] = useState(false);
  const [showUnresolvedWarn, setShowUnresolvedWarn] = useState(false);

  // Refs for scroll sync, resizing, and hunk focus
  const paneARef = useRef<HTMLDivElement | null>(null);
  const paneBRef = useRef<HTMLDivElement | null>(null);
  const splitContainerRef = useRef<HTMLDivElement | null>(null);
  const syncingScrollRef = useRef(false);
  const hunkARefs = useRef<Record<number, HTMLDivElement | null>>({});
  const outHunkRefs = useRef<Record<number, HTMLDivElement | null>>({});
  const outTextareaRefs = useRef<Record<number, HTMLTextAreaElement | null>>({});

  const files = conflictState?.files ?? [];
  const resolvedCount = files.filter((f) => f.resolved).length;
  const allResolved = files.length > 0 && resolvedCount === files.length;

  // Auto-select first unresolved file whenever the modal opens or file list changes
  useEffect(() => {
    if (!conflictViewOpen || !conflictState?.active) return;
    if (!selectedPath || !files.some((f) => f.path === selectedPath)) {
      const firstUnresolved = files.find((f) => !f.resolved) ?? files[0];
      setSelectedPath(firstUnresolved?.path ?? null);
    }
  }, [conflictViewOpen, conflictState, files, selectedPath]);

  // Load 3-way conflict file detail when selectedPath changes
  useEffect(() => {
    if (!conflictViewOpen || !selectedPath) return;
    let cancelled = false;
    setLoading(true);
    setShowUnresolvedWarn(false);
    api
      .getConflictFile(selectedPath)
      .then((d) => {
        if (cancelled) return;
        setDetail(d);
        const initChoices: Record<number, HunkChoice> = {};
        let firstConflictId: number | null = null;
        for (const seg of d.segments) {
          if (seg.kind === "conflict") {
            if (firstConflictId === null) firstConflictId = seg.id;
            initChoices[seg.id] = {
              takeOurs: false,
              takeTheirs: false,
              order: "ours-first",
              discarded: false,
              manualText: null,
            };
          }
        }
        setChoices(initChoices);
        setCommonEdits({});
        setFocusedHunkId(firstConflictId);
        setLoading(false);
      })
      .catch((e) => {
        if (!cancelled) {
          setLoading(false);
          showToast(api.describeError(e), "error");
        }
      });
    return () => {
      cancelled = true;
    };
  }, [conflictViewOpen, selectedPath, showToast]);

  const language = useMemo(
    () => (detail ? detectLanguage(detail.path) : null),
    [detail],
  );

  // Precompute syntax tokens for Pane A and Pane B as full contiguous documents
  const { oursTokensBySeg, theirsTokensBySeg, lineStartsBySeg } = useMemo(() => {
    const oursMap = new Map<number, SyntaxToken[][]>();
    const theirsMap = new Map<number, SyntaxToken[][]>();
    const startsMap = new Map<number, { oursStart: number; theirsStart: number }>();
    if (!detail || detail.is_binary) {
      return { oursTokensBySeg: oursMap, theirsTokensBySeg: theirsMap, lineStartsBySeg: startsMap };
    }

    const oursAllLines: string[] = [];
    const theirsAllLines: string[] = [];
    const oursRanges: Array<{ segIdx: number; start: number; len: number }> = [];
    const theirsRanges: Array<{ segIdx: number; start: number; len: number }> = [];

    let oursLn = 1;
    let theirsLn = 1;

    detail.segments.forEach((seg, segIdx) => {
      startsMap.set(segIdx, { oursStart: oursLn, theirsStart: theirsLn });
      if (seg.kind === "common") {
        oursRanges.push({ segIdx, start: oursAllLines.length, len: seg.lines.length });
        theirsRanges.push({ segIdx, start: theirsAllLines.length, len: seg.lines.length });
        oursAllLines.push(...seg.lines);
        theirsAllLines.push(...seg.lines);
        oursLn += seg.lines.length;
        theirsLn += seg.lines.length;
      } else {
        oursRanges.push({ segIdx, start: oursAllLines.length, len: seg.ours.length });
        theirsRanges.push({ segIdx, start: theirsAllLines.length, len: seg.theirs.length });
        oursAllLines.push(...seg.ours);
        theirsAllLines.push(...seg.theirs);
        oursLn += seg.ours.length;
        theirsLn += seg.theirs.length;
      }
    });

    const oursHighlighted = highlightCodeLines(oursAllLines, language);
    const theirsHighlighted = highlightCodeLines(theirsAllLines, language);

    for (const r of oursRanges) {
      oursMap.set(r.segIdx, oursHighlighted.slice(r.start, r.start + r.len));
    }
    for (const r of theirsRanges) {
      theirsMap.set(r.segIdx, theirsHighlighted.slice(r.start, r.start + r.len));
    }

    return { oursTokensBySeg: oursMap, theirsTokensBySeg: theirsMap, lineStartsBySeg: startsMap };
  }, [detail, language]);

  const outputLines = useMemo(
    () => (detail ? composeOutputLines(detail.segments, choices, commonEdits) : []),
    [detail, choices, commonEdits],
  );

  const composedText = useMemo(
    () => (outputLines.length > 0 ? outputLines.map((l) => l.text).join("\n") + "\n" : ""),
    [outputLines],
  );

  const conflictIds = useMemo(
    () =>
      detail
        ? detail.segments
            .filter((s): s is Extract<ConflictSegment, { kind: "conflict" }> => s.kind === "conflict")
            .map((s) => s.id)
        : [],
    [detail],
  );

  const undecidedIds = useMemo(
    () => conflictIds.filter((id) => !isHunkDecided(choices[id])),
    [conflictIds, choices],
  );

  const focusHunk = useCallback((id: number) => {
    setFocusedHunkId(id);
    const elA = hunkARefs.current[id];
    if (elA && typeof elA.scrollIntoView === "function") {
      elA.scrollIntoView({ behavior: "smooth", block: "center" });
    }
    const elOut = outHunkRefs.current[id];
    if (elOut && typeof elOut.scrollIntoView === "function") {
      elOut.scrollIntoView({ behavior: "smooth", block: "nearest" });
    }
  }, []);

  const stepHunk = useCallback(
    (dir: -1 | 1) => {
      if (conflictIds.length === 0) return;
      const curIdx = focusedHunkId !== null ? conflictIds.indexOf(focusedHunkId) : -1;
      const nextIdx =
        curIdx < 0 ? 0 : (curIdx + dir + conflictIds.length) % conflictIds.length;
      focusHunk(conflictIds[nextIdx]);
    },
    [conflictIds, focusedHunkId, focusHunk],
  );

  // Keyboard shortcuts: Alt+ArrowUp / Alt+ArrowDown for conflict navigation
  useEffect(() => {
    if (!conflictViewOpen || !conflictState?.active) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.altKey && e.key === "ArrowUp") {
        e.preventDefault();
        stepHunk(-1);
      } else if (e.altKey && e.key === "ArrowDown") {
        e.preventDefault();
        stepHunk(1);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [conflictViewOpen, conflictState?.active, stepHunk]);

  // Synchronized scrolling between Pane A and Pane B
  const handlePaneScroll = useCallback((source: "a" | "b") => {
    if (syncingScrollRef.current) return;
    const from = source === "a" ? paneARef.current : paneBRef.current;
    const to = source === "a" ? paneBRef.current : paneARef.current;
    if (!from || !to) return;
    syncingScrollRef.current = true;
    to.scrollTop = from.scrollTop;
    to.scrollLeft = from.scrollLeft;
    requestAnimationFrame(() => {
      syncingScrollRef.current = false;
    });
  }, []);

  // Draggable horizontal split resizer
  const handleResizerMouseDown = useCallback((e: React.MouseEvent) => {
    e.preventDefault();
    const container = splitContainerRef.current;
    if (!container) return;
    setIsResizing(true);
    const rect = container.getBoundingClientRect();

    const onMove = (ev: MouseEvent) => {
      if (rect.height <= 0) return;
      const pct = ((ev.clientY - rect.top) / rect.height) * 100;
      setTopHeightPct(Math.min(Math.max(pct, 22), 78));
    };
    const onUp = () => {
      setIsResizing(false);
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  }, []);

  if (!conflictViewOpen || !conflictState?.active) return null;

  const updateChoice = (id: number, patch: Partial<HunkChoice>) => {
    setChoices((prev) => ({
      ...prev,
      [id]: {
        ...(prev[id] ?? {
          takeOurs: false,
          takeTheirs: false,
          order: "ours-first",
          discarded: false,
          manualText: null,
        }),
        discarded: false,
        manualText: null,
        ...patch,
      },
    }));
    setFocusedHunkId(id);
  };

  const applyAll = (takeOurs: boolean, takeTheirs: boolean) => {
    const next: Record<number, HunkChoice> = {};
    for (const id of conflictIds) {
      next[id] = {
        takeOurs,
        takeTheirs,
        order: "ours-first",
        discarded: false,
        manualText: null,
      };
    }
    setChoices(next);
  };

  const performSaveFile = async () => {
    if (!selectedPath) return;
    setShowUnresolvedWarn(false);
    setSaving(true);
    try {
      await api.resolveConflictFile(selectedPath, composedText);
      await refreshConflicts();
      showToast(`Resolved ${selectedPath}`, "ok");
      const updated = useRepoStore.getState().conflictState?.files ?? [];
      const nextUnresolved = updated.find((f) => !f.resolved && f.path !== selectedPath);
      if (nextUnresolved) setSelectedPath(nextUnresolved.path);
    } catch (e) {
      showToast(api.describeError(e), "error");
    } finally {
      setSaving(false);
    }
  };

  const handleSaveClick = () => {
    if (undecidedIds.length > 0) {
      setShowUnresolvedWarn(true);
      return;
    }
    void performSaveFile();
  };

  const handleBinaryResolve = async (side: "ours" | "theirs") => {
    if (!selectedPath) return;
    setSaving(true);
    try {
      await api.resolveConflictBinary(selectedPath, side);
      await refreshConflicts();
      showToast(`Resolved binary ${selectedPath} (${side})`, "ok");
    } catch (e) {
      showToast(api.describeError(e), "error");
    } finally {
      setSaving(false);
    }
  };

  const handleCompleteMerge = async () => {
    setFinishing(true);
    try {
      await api.completeMerge(commitMsg.trim() || null);
      setConflictViewOpen(false);
      await refreshRepo({ keepSelection: false });
      showToast(
        `Completed ${conflictState.mode}: ${conflictState.source_label} → ${conflictState.target_label}`,
        "ok",
      );
    } catch (e) {
      showToast(api.describeError(e), "error");
    } finally {
      setFinishing(false);
    }
  };

  const handleAbort = async () => {
    setFinishing(true);
    try {
      await api.abortMerge();
      setConflictViewOpen(false);
      await refreshRepo({ keepSelection: true });
      showToast(`Aborted ${conflictState.mode}`, "info");
    } catch (e) {
      showToast(api.describeError(e), "error");
    } finally {
      setFinishing(false);
    }
  };

  const handleInspectCommit = (commit: ConflictCommitInfo) => {
    const { exact } = formatCommitDate(commit.date);
    showToast(
      `${commit.short_sha} · ${commit.author_name}${exact ? ` (${exact})` : ""} — ${commit.subject}`,
      "info",
    );
  };

  const rawTargetName = conflictState.target_label || "Current (A)";
  const rawSourceName = conflictState.source_label || "Incoming (B)";
  const targetName = cleanBranchLabel(rawTargetName, "Current (A)");
  const sourceName = cleanBranchLabel(rawSourceName, "Incoming (B)");
  const progressPct = files.length > 0 ? Math.round((resolvedCount / files.length) * 100) : 0;
  const focusedNavIdx = focusedHunkId !== null ? conflictIds.indexOf(focusedHunkId) : -1;

  // Running line number for Output blocks
  let outputLineCursor = 1;

  return (
    <div className="conflict-overlay" data-testid="conflict-resolver">
      <div className="conflict-topbar">
        <div className="conflict-topbar-left">
          <button
            type="button"
            className={`conflict-rail-toggle${sidebarOpen ? " active" : ""}`}
            onClick={() => setSidebarOpen((v) => !v)}
            title={sidebarOpen ? "Hide conflicted files list" : "Show conflicted files list"}
            aria-label="Toggle conflicted files sidebar"
          >
            ☰
          </button>
          <span className="conflict-badge">⚠ MERGE CONFLICTS</span>
          <span className="conflict-title">
            {conflictState.mode === "rebase" ? "Rebasing" : "Merging"}{" "}
            <strong className="cf-branch-theirs" title={rawSourceName}>
              {sourceName}
            </strong>{" "}
            into{" "}
            <strong className="cf-branch-ours" title={rawTargetName}>
              {targetName}
            </strong>
          </span>
          {conflictState.used_worktree && (
            <span
              className="worktree-safe-badge"
              title="Resolving inside an isolated worktree — your checked-out branch and WIP files are untouched"
            >
              Isolated Worktree (Current branch safe)
            </span>
          )}
        </div>
        <div className="conflict-topbar-right">
          <div className="conflict-progress-wrap">
            <div className="conflict-progress-track" aria-hidden="true">
              <div className="conflict-progress-fill" style={{ width: `${progressPct}%` }} />
            </div>
            <span className="conflict-progress">
              {resolvedCount} / {files.length} files resolved
            </span>
          </div>
          <button
            className="btn-danger-outline"
            disabled={finishing}
            onClick={() => void handleAbort()}
          >
            Abort {conflictState.mode === "rebase" ? "Rebase" : "Merge"}
          </button>
          <button
            className="btn-commit-merge"
            disabled={!allResolved || finishing}
            onClick={() => void handleCompleteMerge()}
          >
            {finishing ? "Completing…" : "Commit & Complete Merge"}
          </button>
          <button
            className="diff-close-btn"
            onClick={() => setConflictViewOpen(false)}
            title="Minimize conflict editor"
            aria-label="Minimize conflict editor"
          >
            ✕
          </button>
        </div>
      </div>

      <div className="conflict-body">
        {sidebarOpen && (
          <aside className="conflict-file-rail">
            <div className="conflict-rail-header">
              <span>CONFLICTED FILES ({files.length})</span>
              <span className="conflict-rail-hint">Alt+↑/↓</span>
            </div>
            <ul className="conflict-file-list">
              {files.map((f) => {
                const parts = f.path.split("/");
                const fileName = parts[parts.length - 1] || f.path;
                const dirName = parts.slice(0, -1).join("/");
                return (
                  <li key={f.path}>
                    <button
                      className={`conflict-file-btn${f.path === selectedPath ? " active" : ""}${f.resolved ? " resolved" : ""}`}
                      onClick={() => setSelectedPath(f.path)}
                      title={f.path}
                    >
                      <span className={`conflict-file-icon ${f.resolved ? "ok" : "warn"}`}>
                        {f.resolved ? "✓" : "!"}
                      </span>
                      <span className="conflict-file-meta">
                        <span className="conflict-file-name">{fileName}</span>
                        {dirName && <span className="conflict-file-dir">{dirName}</span>}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>

            {allResolved && (
              <div className="conflict-complete-box">
                <label className="conflict-msg-label">Merge commit message (optional)</label>
                <input
                  className="conflict-msg-input"
                  placeholder={`Merge branch '${sourceName}' into ${targetName}`}
                  value={commitMsg}
                  onChange={(e) => setCommitMsg(e.target.value)}
                />
              </div>
            )}
          </aside>
        )}

        <section className="conflict-editor-main">
          {!selectedPath && <div className="diff-empty">Select a conflicted file</div>}
          {loading && <div className="diff-empty">Loading 3-way conflict view…</div>}

          {!loading && detail && detail.is_binary && (
            <div className="binary-conflict-box">
              <h3>Binary file conflict: {detail.path}</h3>
              <p className="dim">Choose which version of this binary file to keep:</p>
              <div className="binary-conflict-actions">
                <button
                  className="btn-ours"
                  disabled={saving}
                  onClick={() => void handleBinaryResolve("ours")}
                >
                  Keep Current ({targetName})
                </button>
                <button
                  className="btn-theirs"
                  disabled={saving}
                  onClick={() => void handleBinaryResolve("theirs")}
                >
                  Keep Incoming ({sourceName})
                </button>
              </div>
            </div>
          )}

          {!loading && detail && !detail.is_binary && (
            <>
              <div className="conflict-file-toolbar">
                <span className="conflict-active-path" title={detail.path}>
                  {detail.path}
                </span>
                <span
                  className={`conflict-hunk-stat${undecidedIds.length === 0 ? " all-decided" : ""}`}
                >
                  {detail.conflict_count === 0
                    ? "No conflict markers"
                    : undecidedIds.length === 0
                      ? `${detail.conflict_count} conflict(s) · all decided ✓`
                      : `${detail.conflict_count} conflict(s) · ${undecidedIds.length} unresolved`}
                </span>

                {conflictIds.length > 0 && (
                  <div className="conflict-nav-group">
                    <button
                      type="button"
                      className="conflict-nav-btn"
                      onClick={() => stepHunk(-1)}
                      title="Previous conflict (Alt+↑)"
                      aria-label="Previous conflict"
                    >
                      ↑
                    </button>
                    <span className="conflict-nav-counter">
                      {focusedNavIdx >= 0 ? focusedNavIdx + 1 : 1} / {conflictIds.length}
                    </span>
                    <button
                      type="button"
                      className="conflict-nav-btn"
                      onClick={() => stepHunk(1)}
                      title="Next conflict (Alt+↓)"
                      aria-label="Next conflict"
                    >
                      ↓
                    </button>
                  </div>
                )}

                <div className="conflict-quick-actions">
                  <button
                    type="button"
                    className={`btn-mini blame-toggle${showBlame ? " active" : ""}`}
                    onClick={() => setShowBlame((v) => !v)}
                    title="Show or hide per-hunk commit author, SHA and date"
                  >
                    Autoría
                  </button>
                  <span className="conflict-toolbar-sep" aria-hidden="true" />
                  <button className="btn-mini ours" onClick={() => applyAll(true, false)}>
                    Take All Current (A)
                  </button>
                  <button className="btn-mini theirs" onClick={() => applyAll(false, true)}>
                    Take All Incoming (B)
                  </button>
                  <button className="btn-mini" onClick={() => applyAll(true, true)}>
                    Take Both
                  </button>
                  <button
                    className="btn-save-resolved"
                    disabled={saving}
                    onClick={handleSaveClick}
                  >
                    {saving ? "Saving…" : "Save & Mark Resolved"}
                  </button>
                </div>
              </div>

              <div
                ref={splitContainerRef}
                className={`conflict-workspace-split${isResizing ? " is-resizing" : ""}`}
              >
                {/* TOP HALF: Synchronized & Aligned Side-by-Side Current (A) vs Incoming (B) */}
                <div
                  className="conflict-panes-split"
                  style={{ height: `${topHeightPct}%` }}
                >
                  {/* PANE A: CURRENT */}
                  <div className="conflict-pane-col">
                    <div className="conflict-pane-header ours" title={rawTargetName}>
                      <span className="pane-letter">A</span>
                      <span className="pane-branch-label">Current · {targetName}</span>
                      <span className="pane-ref-tag">HEAD</span>
                    </div>
                    <div
                      ref={paneARef}
                      className="conflict-pane-code"
                      onScroll={() => handlePaneScroll("a")}
                    >
                      {detail.segments.map((seg, segIdx) => {
                        const starts = lineStartsBySeg.get(segIdx) ?? { oursStart: 1, theirsStart: 1 };
                        const segTokens = oursTokensBySeg.get(segIdx) ?? [];

                        if (seg.kind === "common") {
                          return (
                            <div key={`c-a-${segIdx}`} className="cf-common-block">
                              {seg.lines.map((l, li) => (
                                <div key={li} className="cf-code-row">
                                  <span className="cf-ln">{starts.oursStart + li}</span>
                                  <span className="cf-code-text">
                                    <SyntaxLine tokens={segTokens[li]} fallback={l} />
                                  </span>
                                </div>
                              ))}
                            </div>
                          );
                        }

                        const choice = choices[seg.id] ?? {
                          takeOurs: false,
                          takeTheirs: false,
                          order: "ours-first",
                        };
                        const maxLines = Math.max(seg.ours.length, seg.theirs.length, 1);
                        const padCount = maxLines - Math.max(seg.ours.length, 1);
                        const isFocused = focusedHunkId === seg.id;

                        return (
                          <div
                            key={`h-a-${seg.id}`}
                            ref={(el) => {
                              hunkARefs.current[seg.id] = el;
                            }}
                            className={`cf-hunk ours${choice.takeOurs ? " chosen" : ""}${isFocused ? " focused" : ""}`}
                            onClick={() => setFocusedHunkId(seg.id)}
                          >
                            <div className="cf-hunk-bar">
                              <label className="cf-check-label">
                                <input
                                  type="checkbox"
                                  checked={choice.takeOurs}
                                  onChange={(e) =>
                                    updateChoice(seg.id, { takeOurs: e.target.checked })
                                  }
                                />
                                <span>
                                  Conflict #{seg.id + 1} · Current (
                                  {cleanBranchLabel(seg.ours_label, targetName)})
                                </span>
                              </label>
                              <div className="cf-hunk-bar-right">
                                {choice.manualText != null && (
                                  <span className="cf-hunk-edited-pill">Edited below</span>
                                )}
                                {choice.takeOurs && choice.takeTheirs && choice.manualText == null && (
                                  <button
                                    type="button"
                                    className="cf-order-btn"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      updateChoice(seg.id, {
                                        order:
                                          choice.order === "ours-first"
                                            ? "theirs-first"
                                            : "ours-first",
                                      });
                                    }}
                                  >
                                    {choice.order === "ours-first"
                                      ? "Order: A → B"
                                      : "Order: B → A"}
                                  </button>
                                )}
                              </div>
                            </div>
                            {showBlame && seg.ours_commit && (
                              <AttributionBar
                                commit={seg.ours_commit}
                                side="ours"
                                onInspect={handleInspectCommit}
                              />
                            )}
                            {seg.ours.length === 0 ? (
                              <div className="cf-code-row cf-empty-row">
                                <span className="cf-ln">·</span>
                                <span className="cf-code-text dim italic">(empty)</span>
                              </div>
                            ) : (
                              seg.ours.map((l, li) => (
                                <div key={li} className="cf-code-row">
                                  <span className="cf-ln">{starts.oursStart + li}</span>
                                  <span className="cf-code-text">
                                    <SyntaxLine tokens={segTokens[li]} fallback={l} />
                                  </span>
                                </div>
                              ))
                            )}
                            {Array.from({ length: padCount }).map((_, pi) => (
                              <div key={`pad-a-${pi}`} className="cf-align-spacer" aria-hidden="true" />
                            ))}
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  {/* PANE B: INCOMING */}
                  <div className="conflict-pane-col">
                    <div className="conflict-pane-header theirs" title={rawSourceName}>
                      <span className="pane-letter">B</span>
                      <span className="pane-branch-label">Incoming · {sourceName}</span>
                    </div>
                    <div
                      ref={paneBRef}
                      className="conflict-pane-code"
                      onScroll={() => handlePaneScroll("b")}
                    >
                      {detail.segments.map((seg, segIdx) => {
                        const starts = lineStartsBySeg.get(segIdx) ?? { oursStart: 1, theirsStart: 1 };
                        const segTokens = theirsTokensBySeg.get(segIdx) ?? [];

                        if (seg.kind === "common") {
                          return (
                            <div key={`c-b-${segIdx}`} className="cf-common-block">
                              {seg.lines.map((l, li) => (
                                <div key={li} className="cf-code-row">
                                  <span className="cf-ln">{starts.theirsStart + li}</span>
                                  <span className="cf-code-text">
                                    <SyntaxLine tokens={segTokens[li]} fallback={l} />
                                  </span>
                                </div>
                              ))}
                            </div>
                          );
                        }

                        const choice = choices[seg.id] ?? {
                          takeOurs: false,
                          takeTheirs: false,
                          order: "ours-first",
                        };
                        const maxLines = Math.max(seg.ours.length, seg.theirs.length, 1);
                        const padCount = maxLines - Math.max(seg.theirs.length, 1);
                        const isFocused = focusedHunkId === seg.id;

                        return (
                          <div
                            key={`h-b-${seg.id}`}
                            className={`cf-hunk theirs${choice.takeTheirs ? " chosen" : ""}${isFocused ? " focused" : ""}`}
                            onClick={() => setFocusedHunkId(seg.id)}
                          >
                            <div className="cf-hunk-bar">
                              <label className="cf-check-label">
                                <input
                                  type="checkbox"
                                  checked={choice.takeTheirs}
                                  onChange={(e) =>
                                    updateChoice(seg.id, { takeTheirs: e.target.checked })
                                  }
                                />
                                <span>
                                  Conflict #{seg.id + 1} · Incoming (
                                  {cleanBranchLabel(seg.theirs_label, sourceName)})
                                </span>
                              </label>
                              <button
                                type="button"
                                className="cf-order-btn"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  updateChoice(seg.id, { takeOurs: true, takeTheirs: true });
                                }}
                                title="Apply both Current (A) and Incoming (B), then edit in Output"
                              >
                                A + B
                              </button>
                            </div>
                            {showBlame && seg.theirs_commit && (
                              <AttributionBar
                                commit={seg.theirs_commit}
                                side="theirs"
                                onInspect={handleInspectCommit}
                              />
                            )}
                            {seg.theirs.length === 0 ? (
                              <div className="cf-code-row cf-empty-row">
                                <span className="cf-ln">·</span>
                                <span className="cf-code-text dim italic">(empty)</span>
                              </div>
                            ) : (
                              seg.theirs.map((l, li) => (
                                <div key={li} className="cf-code-row">
                                  <span className="cf-ln">{starts.theirsStart + li}</span>
                                  <span className="cf-code-text">
                                    <SyntaxLine tokens={segTokens[li]} fallback={l} />
                                  </span>
                                </div>
                              ))
                            )}
                            {Array.from({ length: padCount }).map((_, pi) => (
                              <div key={`pad-b-${pi}`} className="cf-align-spacer" aria-hidden="true" />
                            ))}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </div>

                {/* DRAGGABLE HORIZONTAL RESIZER */}
                <div
                  className={`conflict-resizer-h${isResizing ? " dragging" : ""}`}
                  onMouseDown={handleResizerMouseDown}
                  role="separator"
                  aria-orientation="horizontal"
                  title="Drag to resize A/B and Output panes"
                >
                  <div className="conflict-resizer-pill" />
                </div>

                {/* BOTTOM HALF: ALWAYS-EDITABLE PER-BLOCK OUTPUT WITH SYNTAX HIGHLIGHTING */}
                <div className="conflict-output-pane">
                  <div className="conflict-pane-header output">
                    <span>OUTPUT · {detail.path.split("/").pop()}</span>
                    <span className="cf-out-editable-badge">Editable directly</span>
                    <div className="cf-out-legend">
                      <span>
                        <strong className="cf-branch-ours">A</strong> Current
                      </span>
                      <span>
                        <strong className="cf-branch-theirs">B</strong> Incoming
                      </span>
                      <span>
                        <strong className="cf-branch-edited">✎</strong> Edited
                      </span>
                    </div>
                  </div>

                  <div className="conflict-output-code">
                    {detail.segments.map((seg, segIdx) => {
                      if (seg.kind === "common") {
                        const text =
                          commonEdits[segIdx] !== undefined
                            ? commonEdits[segIdx]
                            : seg.lines.join("\n");
                        const lineCount = text.split("\n").length;
                        const startLn = outputLineCursor;
                        outputLineCursor += lineCount;

                        return (
                          <div key={`out-c-${segIdx}`} className="cf-out-block common">
                            <div className="cf-out-gutter-col" aria-hidden="true">
                              {Array.from({ length: lineCount }).map((_, i) => (
                                <div key={i} className="cf-out-gutter-row">
                                  <span className="cf-out-tag" />
                                  <span className="cf-out-ln">{startLn + i}</span>
                                </div>
                              ))}
                            </div>
                            <HighlightedCodeEditor
                              value={text}
                              language={language}
                              ariaLabel={`Output common block ${segIdx + 1}`}
                              onChange={(next) =>
                                setCommonEdits((prev) => ({ ...prev, [segIdx]: next }))
                              }
                            />
                          </div>
                        );
                      }

                      const c = choices[seg.id] ?? {
                        takeOurs: false,
                        takeTheirs: false,
                        order: "ours-first",
                        discarded: false,
                        manualText: null,
                      };

                      // Unresolved placeholder
                      if (!isHunkDecided(c)) {
                        return (
                          <div
                            key={`out-h-${seg.id}`}
                            ref={(el) => {
                              outHunkRefs.current[seg.id] = el;
                            }}
                            className={`cf-out-placeholder${focusedHunkId === seg.id ? " focused" : ""}`}
                          >
                            <button
                              type="button"
                              className="cf-out-placeholder-jump"
                              onClick={() => focusHunk(seg.id)}
                            >
                              <span>⚠ Conflict #{seg.id + 1} unresolved</span>
                              <span className="cf-out-placeholder-hint">
                                (choose above or quick-apply here)
                              </span>
                            </button>
                            <div className="cf-out-placeholder-actions">
                              <button
                                type="button"
                                className="btn-mini ours"
                                onClick={() =>
                                  updateChoice(seg.id, { takeOurs: true, takeTheirs: false })
                                }
                              >
                                Take A
                              </button>
                              <button
                                type="button"
                                className="btn-mini theirs"
                                onClick={() =>
                                  updateChoice(seg.id, { takeOurs: false, takeTheirs: true })
                                }
                              >
                                Take B
                              </button>
                              <button
                                type="button"
                                className="btn-mini"
                                onClick={() => {
                                  updateChoice(seg.id, { takeOurs: true, takeTheirs: true });
                                  setTimeout(() => outTextareaRefs.current[seg.id]?.focus(), 20);
                                }}
                              >
                                A + B (Edit)
                              </button>
                              <button
                                type="button"
                                className="btn-mini cf-discard-btn"
                                onClick={() =>
                                  updateChoice(seg.id, {
                                    takeOurs: false,
                                    takeTheirs: false,
                                    discarded: true,
                                  })
                                }
                              >
                                Discard
                              </button>
                            </div>
                          </div>
                        );
                      }

                      // Explicitly discarded
                      if (c.discarded && c.manualText == null) {
                        return (
                          <div
                            key={`out-h-${seg.id}`}
                            ref={(el) => {
                              outHunkRefs.current[seg.id] = el;
                            }}
                            className="cf-out-discarded"
                          >
                            <span>Conflict #{seg.id + 1} · Discarded (0 lines)</span>
                            <button
                              type="button"
                              className="cf-link-btn"
                              onClick={() => updateChoice(seg.id, { discarded: false })}
                            >
                              Undo
                            </button>
                          </div>
                        );
                      }

                      // Resolved / Editable block
                      const isManual = c.manualText != null;
                      const defaultLines = computeHunkDefaultLines(seg, c);
                      const rawText = isManual
                        ? c.manualText!
                        : defaultLines.map((l) => l.text).join("\n");
                      const currentLines = rawText.split("\n");
                      const startLn = outputLineCursor;
                      outputLineCursor += currentLines.length;

                      const blockTone = isManual
                        ? "edited"
                        : c.takeOurs && !c.takeTheirs
                          ? "ours"
                          : !c.takeOurs && c.takeTheirs
                            ? "theirs"
                            : "both";

                      const badgeLabel = isManual
                        ? "✎ Edited"
                        : c.takeOurs && c.takeTheirs
                          ? c.order === "ours-first"
                            ? "A + B"
                            : "B + A"
                          : c.takeOurs
                            ? "A · Current"
                            : "B · Incoming";

                      return (
                        <div
                          key={`out-h-${seg.id}`}
                          ref={(el) => {
                            outHunkRefs.current[seg.id] = el;
                          }}
                          className={`cf-out-hunk-wrap ${blockTone}`}
                        >
                          <div className="cf-out-hunk-bar">
                            <span className="cf-out-hunk-title">Conflict #{seg.id + 1}</span>
                            <span className={`cf-out-source-pill ${blockTone}`}>{badgeLabel}</span>
                            <span className="cf-out-hunk-tip">Click below to edit or trim lines</span>
                            {isManual && (
                              <button
                                type="button"
                                className="cf-link-btn cf-reset-btn"
                                onClick={() =>
                                  setChoices((prev) => ({
                                    ...prev,
                                    [seg.id]: { ...prev[seg.id], manualText: null },
                                  }))
                                }
                              >
                                Reset to A/B
                              </button>
                            )}
                          </div>
                          <div className="cf-out-block">
                            <div className="cf-out-gutter-col" aria-hidden="true">
                              {currentLines.map((_, i) => {
                                const src = isManual
                                  ? "edited"
                                  : (defaultLines[i]?.source ?? "common");
                                const tag =
                                  src === "edited"
                                    ? "✎"
                                    : src === "ours"
                                      ? "A"
                                      : src === "theirs"
                                        ? "B"
                                        : "";
                                return (
                                  <div key={i} className={`cf-out-gutter-row src-${src}`}>
                                    <span className="cf-out-tag">{tag}</span>
                                    <span className="cf-out-ln">{startLn + i}</span>
                                  </div>
                                );
                              })}
                            </div>
                            <HighlightedCodeEditor
                              value={rawText}
                              language={language}
                              ariaLabel={`Output conflict ${seg.id + 1}`}
                              textareaRef={(el) => {
                                outTextareaRefs.current[seg.id] = el;
                              }}
                              onChange={(next) =>
                                setChoices((prev) => ({
                                  ...prev,
                                  [seg.id]: {
                                    ...(prev[seg.id] ?? c),
                                    manualText: next,
                                  },
                                }))
                              }
                            />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>
            </>
          )}
        </section>
      </div>

      {/* GUARDRAIL MODAL FOR UNRESOLVED HUNKS */}
      {showUnresolvedWarn && (
        <div className="modal-backdrop" role="dialog" aria-modal="true">
          <div className="cf-warn-modal">
            <div className="cf-warn-title">⚠ Unresolved conflicts remaining</div>
            <p className="cf-warn-body">
              There {undecidedIds.length === 1 ? "is" : "are"}{" "}
              <strong>{undecidedIds.length}</strong> undecided conflict hunk(s) in this file (
              {undecidedIds.map((id) => `#${id + 1}`).join(", ")}). Saving now will omit those
              blocks from the final file.
            </p>
            <div className="cf-warn-actions">
              <button
                type="button"
                className="btn-mini active"
                onClick={() => {
                  setShowUnresolvedWarn(false);
                  if (undecidedIds[0] !== undefined) focusHunk(undecidedIds[0]);
                }}
              >
                Jump to unresolved
              </button>
              <button
                type="button"
                className="btn-mini"
                onClick={() => void performSaveFile()}
              >
                Save anyway
              </button>
              <button
                type="button"
                className="btn-mini"
                onClick={() => setShowUnresolvedWarn(false)}
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
