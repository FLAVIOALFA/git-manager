import { useEffect, useMemo, useState } from "react";
import * as api from "../../api/git";
import type { ConflictFileDetail, ConflictSegment } from "../../api/types";
import { useRepoStore } from "../../store/useRepoStore";

export interface HunkChoice {
  takeOurs: boolean;
  takeTheirs: boolean;
  order: "ours-first" | "theirs-first";
}

export interface OutputLine {
  text: string;
  source: "common" | "ours" | "theirs";
}

export function composeOutputLines(
  segments: ConflictSegment[],
  choices: Record<number, HunkChoice>,
): OutputLine[] {
  const out: OutputLine[] = [];
  for (const seg of segments) {
    if (seg.kind === "common") {
      for (const line of seg.lines) out.push({ text: line, source: "common" });
    } else {
      const c = choices[seg.id] ?? { takeOurs: false, takeTheirs: false, order: "ours-first" };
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
    }
  }
  return out;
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
  const [manualMode, setManualMode] = useState(false);
  const [manualText, setManualText] = useState("");
  const [commitMsg, setCommitMsg] = useState("");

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
    setManualMode(false);
    api
      .getConflictFile(selectedPath)
      .then((d) => {
        if (cancelled) return;
        setDetail(d);
        const initChoices: Record<number, HunkChoice> = {};
        for (const seg of d.segments) {
          if (seg.kind === "conflict") {
            initChoices[seg.id] = { takeOurs: false, takeTheirs: false, order: "ours-first" };
          }
        }
        setChoices(initChoices);
        setManualText(d.working_text);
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

  const outputLines = useMemo(
    () => (detail ? composeOutputLines(detail.segments, choices) : []),
    [detail, choices],
  );

  const composedText = useMemo(
    () => (outputLines.length > 0 ? outputLines.map((l) => l.text).join("\n") + "\n" : ""),
    [outputLines],
  );

  if (!conflictViewOpen || !conflictState?.active) return null;

  const conflictIds = detail
    ? detail.segments.filter((s) => s.kind === "conflict").map((s) => s.id)
    : [];
  const undecidedCount = conflictIds.filter((id) => {
    const c = choices[id];
    return !c || (!c.takeOurs && !c.takeTheirs);
  }).length;

  const updateChoice = (id: number, patch: Partial<HunkChoice>) => {
    setChoices((prev) => ({
      ...prev,
      [id]: {
        ...(prev[id] ?? { takeOurs: false, takeTheirs: false, order: "ours-first" }),
        ...patch,
      },
    }));
  };

  const applyAll = (takeOurs: boolean, takeTheirs: boolean) => {
    const next: Record<number, HunkChoice> = {};
    for (const id of conflictIds) {
      next[id] = { takeOurs, takeTheirs, order: "ours-first" };
    }
    setChoices(next);
    setManualMode(false);
  };

  const handleSaveFile = async () => {
    if (!selectedPath) return;
    setSaving(true);
    try {
      const content = manualMode ? manualText : composedText;
      await api.resolveConflictFile(selectedPath, content);
      await refreshConflicts();
      showToast(`Resolved ${selectedPath}`, "ok");
      // Auto-advance to next unresolved file
      const updated = useRepoStore.getState().conflictState?.files ?? [];
      const nextUnresolved = updated.find((f) => !f.resolved && f.path !== selectedPath);
      if (nextUnresolved) setSelectedPath(nextUnresolved.path);
    } catch (e) {
      showToast(api.describeError(e), "error");
    } finally {
      setSaving(false);
    }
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

  const targetName = conflictState.target_label || "Current (A)";
  const sourceName = conflictState.source_label || "Incoming (B)";

  return (
    <div className="conflict-overlay" data-testid="conflict-resolver">
      <div className="conflict-topbar">
        <div className="conflict-topbar-left">
          <span className="conflict-badge">⚠ MERGE CONFLICTS</span>
          <span className="conflict-title">
            {conflictState.mode === "rebase" ? "Rebasing" : "Merging"}{" "}
            <strong>{sourceName}</strong> into <strong>{targetName}</strong>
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
          <span className="conflict-progress">
            {resolvedCount} / {files.length} files resolved
          </span>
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
        <aside className="conflict-file-rail">
          <div className="conflict-rail-header">CONFLICTED FILES ({files.length})</div>
          <ul className="conflict-file-list">
            {files.map((f) => (
              <li key={f.path}>
                <button
                  className={`conflict-file-btn${f.path === selectedPath ? " active" : ""}${f.resolved ? " resolved" : ""}`}
                  onClick={() => setSelectedPath(f.path)}
                  title={f.path}
                >
                  <span className={`conflict-file-icon ${f.resolved ? "ok" : "warn"}`}>
                    {f.resolved ? "✓" : "!"}
                  </span>
                  <span className="conflict-file-path">{f.path}</span>
                </button>
              </li>
            ))}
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
                <span className="conflict-active-path">{detail.path}</span>
                <span className="conflict-hunk-stat">
                  {detail.conflict_count === 0
                    ? "No conflict markers"
                    : `${detail.conflict_count} conflict hunk(s) · ${undecidedCount} unselected`}
                </span>
                <div className="conflict-quick-actions">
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
                    className={`btn-mini${manualMode ? " active" : ""}`}
                    onClick={() => {
                      if (!manualMode) setManualText(composedText);
                      setManualMode((v) => !v);
                    }}
                  >
                    {manualMode ? "Visual Mode" : "Edit Output"}
                  </button>
                  <button
                    className="btn-save-resolved"
                    disabled={saving}
                    onClick={() => void handleSaveFile()}
                  >
                    {saving ? "Saving…" : "Save & Mark Resolved"}
                  </button>
                </div>
              </div>

              {/* TOP HALF: Side-by-Side Current (A) vs Incoming (B) */}
              <div className="conflict-panes-split">
                <div className="conflict-pane-col">
                  <div className="conflict-pane-header ours">
                    <span className="pane-letter">A</span> Current: {targetName}
                  </div>
                  <div className="conflict-pane-code">
                    {detail.segments.map((seg, idx) => {
                      if (seg.kind === "common") {
                        return (
                          <div key={`c-a-${idx}`} className="cf-common-block">
                            {seg.lines.map((l, li) => (
                              <div key={li} className="cf-line">
                                {l || " "}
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
                      return (
                        <div
                          key={`h-a-${seg.id}`}
                          className={`cf-hunk ours${choice.takeOurs ? " chosen" : ""}`}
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
                              <span>Current ({seg.ours_label || targetName})</span>
                            </label>
                            {choice.takeOurs && choice.takeTheirs && (
                              <button
                                className="cf-order-btn"
                                onClick={() =>
                                  updateChoice(seg.id, {
                                    order:
                                      choice.order === "ours-first"
                                        ? "theirs-first"
                                        : "ours-first",
                                  })
                                }
                              >
                                {choice.order === "ours-first" ? "Order: A → B" : "Order: B → A"}
                              </button>
                            )}
                          </div>
                          {seg.ours.length === 0 ? (
                            <div className="cf-line dim italic">(empty)</div>
                          ) : (
                            seg.ours.map((l, li) => (
                              <div key={li} className="cf-line">
                                {l || " "}
                              </div>
                            ))
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>

                <div className="conflict-pane-col">
                  <div className="conflict-pane-header theirs">
                    <span className="pane-letter">B</span> Incoming: {sourceName}
                  </div>
                  <div className="conflict-pane-code">
                    {detail.segments.map((seg, idx) => {
                      if (seg.kind === "common") {
                        return (
                          <div key={`c-b-${idx}`} className="cf-common-block">
                            {seg.lines.map((l, li) => (
                              <div key={li} className="cf-line">
                                {l || " "}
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
                      return (
                        <div
                          key={`h-b-${seg.id}`}
                          className={`cf-hunk theirs${choice.takeTheirs ? " chosen" : ""}`}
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
                              <span>Incoming ({seg.theirs_label || sourceName})</span>
                            </label>
                          </div>
                          {seg.theirs.length === 0 ? (
                            <div className="cf-line dim italic">(empty)</div>
                          ) : (
                            seg.theirs.map((l, li) => (
                              <div key={li} className="cf-line">
                                {l || " "}
                              </div>
                            ))
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>

              {/* BOTTOM HALF: Live Output Preview / Editable Output */}
              <div className="conflict-output-pane">
                <div className="conflict-pane-header output">
                  <span>Output ({detail.path})</span>
                  <span className="dim" style={{ marginLeft: "auto", fontWeight: 400 }}>
                    {manualMode
                      ? "Editing output directly"
                      : "Live preview — check Current (A) and/or Incoming (B) blocks above"}
                  </span>
                </div>
                {manualMode ? (
                  <textarea
                    className="conflict-manual-editor"
                    aria-label="Manual conflict output editor"
                    value={manualText}
                    onChange={(e) => setManualText(e.target.value)}
                    spellCheck={false}
                  />
                ) : (
                  <div className="conflict-output-code">
                    {outputLines.map((line, i) => (
                      <div key={i} className={`cf-out-line src-${line.source}`}>
                        <span className="cf-out-gutter">
                          {line.source === "ours" ? "A" : line.source === "theirs" ? "B" : ""}
                        </span>
                        <span className="cf-out-ln">{i + 1}</span>
                        <span className="cf-out-text">{line.text || " "}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </>
          )}
        </section>
      </div>
    </div>
  );
}
