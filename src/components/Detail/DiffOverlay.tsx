import { useEffect, useMemo, useRef, useState } from "react";
import * as api from "../../api/git";
import type { FileDiff } from "../../api/types";
import { useRepoStore } from "../../store/useRepoStore";
import { parseUnifiedDiff } from "./diffParser";
import DiffView, { type DiffViewMode } from "./DiffView";

const DIFF_MODE_STORAGE_KEY = "kraken-clone:diff-view-mode";

function loadDiffMode(): DiffViewMode {
  try {
    const saved = window.localStorage.getItem(DIFF_MODE_STORAGE_KEY);
    if (saved === "hunk" || saved === "unified" || saved === "split") return saved;
  } catch {
    /* ignore storage errors */
  }
  return "hunk";
}

function saveDiffMode(mode: DiffViewMode) {
  try {
    window.localStorage.setItem(DIFF_MODE_STORAGE_KEY, mode);
  } catch {
    /* ignore storage errors */
  }
}

export default function DiffOverlay() {
  const activeDiff = useRepoStore((s) => s.activeDiff);
  const openDiff = useRepoStore((s) => s.openDiff);
  const refreshWorking = useRepoStore((s) => s.refreshWorking);
  const showToast = useRepoStore((s) => s.showToast);

  const [mode, setMode] = useState<DiffViewMode>(() => loadDiffMode());
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [diff, setDiff] = useState<FileDiff | null>(null);
  const [reloadTick, setReloadTick] = useState(0);
  const [activeHunk, setActiveHunk] = useState(0);
  const bodyRef = useRef<HTMLDivElement | null>(null);

  const changeMode = (next: DiffViewMode) => {
    setMode(next);
    saveDiffMode(next);
  };

  useEffect(() => {
    if (!activeDiff) return;
    let cancelled = false;
    setLoading(true);
    setError(null);
    setActiveHunk(0);

    const req =
      activeDiff.mode === "commit"
        ? api.getDiff(activeDiff.sha, activeDiff.path)
        : api.getWorkingDiff(activeDiff.path, activeDiff.staged, activeDiff.isUntracked);

    req.then(
      (d) => {
        if (!cancelled) {
          setDiff(d);
          setLoading(false);
        }
      },
      (e) => {
        if (!cancelled) {
          setError(api.describeError(e));
          setLoading(false);
        }
      },
    );
    return () => {
      cancelled = true;
    };
  }, [activeDiff, reloadTick]);

  useEffect(() => {
    if (!activeDiff) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") openDiff(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [activeDiff, openDiff]);

  const hunkCount = useMemo(() => {
    if (!diff || diff.binary || !diff.text) return 0;
    return parseUnifiedDiff(diff.text).hunks.length;
  }, [diff]);

  const jumpToHunk = (delta: -1 | 1) => {
    if (hunkCount <= 0) return;
    const next = (activeHunk + delta + hunkCount) % hunkCount;
    setActiveHunk(next);
    const el = bodyRef.current?.querySelector(`[data-hunk-index="${next}"]`);
    if (el && "scrollIntoView" in el) {
      el.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  };

  if (!activeDiff) return null;

  const isWorking = activeDiff.mode === "working";
  const canStageHunk = isWorking && !activeDiff.isUntracked;
  const canDiscardHunk = isWorking && !activeDiff.staged && !activeDiff.isUntracked;

  const handleStageToggle = async () => {
    if (!isWorking) return;
    try {
      if (activeDiff.staged) {
        await api.unstageFile(activeDiff.path);
        showToast(`Unstaged ${activeDiff.path}`, "info");
      } else {
        await api.stageFile(activeDiff.path);
        showToast(`Staged ${activeDiff.path}`, "ok");
      }
      await refreshWorking();
      openDiff(null);
    } catch (e) {
      showToast(api.describeError(e), "error");
    }
  };

  const handleHunkAction = async (patch: string) => {
    if (!isWorking) return;
    try {
      await api.applyHunk(patch, activeDiff.staged);
      await refreshWorking();
      setReloadTick((t) => t + 1);
      showToast(activeDiff.staged ? "Unstaged hunk" : "Staged hunk", "ok");
    } catch (e) {
      showToast(api.describeError(e), "error");
    }
  };

  const handleDiscardHunk = async (patch: string) => {
    if (!canDiscardHunk) return;
    if (!window.confirm("Discard this hunk from the working tree? This cannot be undone.")) {
      return;
    }
    try {
      await api.discardHunk(patch);
      await refreshWorking();
      setReloadTick((t) => t + 1);
      showToast("Discarded hunk", "info");
    } catch (e) {
      showToast(api.describeError(e), "error");
    }
  };

  const statusBadge = activeDiff.status ?? (isWorking && activeDiff.isUntracked ? "?" : "M");

  return (
    <div className="diff-overlay" data-testid="diff-overlay">
      <div className="diff-overlay-header">
        <span className={`file-status status-${statusBadge}`}>{statusBadge}</span>
        <span className="diff-overlay-path" title={activeDiff.path}>
          {activeDiff.mode === "commit" && activeDiff.oldPath
            ? `${activeDiff.oldPath} → ${activeDiff.path}`
            : activeDiff.path}
        </span>
        {isWorking && (
          <span className={`diff-pill ${activeDiff.staged ? "staged" : "unstaged"}`}>
            {activeDiff.staged ? "Staged" : "Unstaged"}
          </span>
        )}
        <div className="diff-overlay-controls">
          {hunkCount > 1 && (
            <div className="diff-hunk-nav" role="group" aria-label="Hunk navigation">
              <button
                type="button"
                className="diff-nav-btn"
                onClick={() => jumpToHunk(-1)}
                title="Previous hunk"
                aria-label="Previous hunk"
              >
                ↑
              </button>
              <span className="diff-hunk-counter">
                {Math.min(activeHunk + 1, hunkCount)} / {hunkCount}
              </span>
              <button
                type="button"
                className="diff-nav-btn"
                onClick={() => jumpToHunk(1)}
                title="Next hunk"
                aria-label="Next hunk"
              >
                ↓
              </button>
            </div>
          )}
          <div className="segmented-control" role="group" aria-label="Diff view mode">
            <button
              type="button"
              className={mode === "hunk" ? "active" : ""}
              onClick={() => changeMode("hunk")}
            >
              Hunk
            </button>
            <button
              type="button"
              className={mode === "unified" ? "active" : ""}
              onClick={() => changeMode("unified")}
            >
              Inline
            </button>
            <button
              type="button"
              className={mode === "split" ? "active" : ""}
              onClick={() => changeMode("split")}
            >
              Split
            </button>
          </div>
          {isWorking && (
            <button
              type="button"
              className={`btn-stage-sm ${activeDiff.staged ? "unstage" : "stage"}`}
              onClick={() => void handleStageToggle()}
            >
              {activeDiff.staged ? "Unstage File" : "Stage File"}
            </button>
          )}
          <button
            type="button"
            className="diff-close-btn"
            onClick={() => openDiff(null)}
            aria-label="Close diff"
            title="Close diff (Esc)"
          >
            ✕
          </button>
        </div>
      </div>
      <div className="diff-overlay-body" ref={bodyRef}>
        {loading && <div className="diff-empty">Loading diff…</div>}
        {error && (
          <div role="alert" className="error" style={{ padding: 16 }}>
            {error}
          </div>
        )}
        {!loading && !error && diff && (
          <DiffView
            diff={diff}
            filePath={activeDiff.path}
            mode={mode}
            hunkActionLabel={
              canStageHunk
                ? activeDiff.mode === "working" && activeDiff.staged
                  ? "Unstage Hunk"
                  : "Stage Hunk"
                : undefined
            }
            hunkActionVariant={
              activeDiff.mode === "working" && activeDiff.staged ? "unstage" : "stage"
            }
            onHunkAction={canStageHunk ? handleHunkAction : undefined}
            discardHunkLabel={canDiscardHunk ? "Discard Hunk" : undefined}
            onDiscardHunk={canDiscardHunk ? handleDiscardHunk : undefined}
          />
        )}
      </div>
    </div>
  );
}
