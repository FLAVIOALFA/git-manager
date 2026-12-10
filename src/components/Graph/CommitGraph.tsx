import { useVirtualizer } from "@tanstack/react-virtual";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import * as api from "../../api/git";
import type { GraphRowDto, RefInfo } from "../../api/types";
import { WIP_SHA, useRepoStore } from "../../store/useRepoStore";
import { computeBranchHighlight, type HighlightTarget } from "./branchHighlight";
import CommitContextMenu, { type CommitContextMenuTarget } from "./CommitContextMenu";
import CreateBranchPopover from "./CreateBranchPopover";
import DeleteBranchModal from "./DeleteBranchModal";
import {
  ChevronDownIcon,
  CloseIcon,
  ConflictIcon,
  LocalBranchIcon,
  PinIcon,
  SearchIcon,
  WipIcon,
} from "./GraphIcons";
import GraphRow from "./GraphRow";
import GraphTooltip, { type TooltipPayload, type TooltipState } from "./GraphTooltip";
import {
  GRAPH_STROKE_WIDTH,
  LANE_WIDTH,
  ROW_HEIGHT,
  laneX,
} from "./laneGeometry";

const LOAD_AHEAD = 20;
const HIGHLIGHT_HOVER_DELAY_MS = 100;
const COL_STORAGE_KEY = "kraken-clone:graph-col-widths:v1";

type FilterMode = "all" | "branches" | "tags" | "merges";

interface ColumnWidths {
  refs: number;
  graph: number;
  author: number;
  date: number;
}

const DEFAULT_COL_WIDTHS: ColumnWidths = {
  refs: 235,
  graph: 198,
  author: 155,
  date: 96,
};

const COL_BOUNDS: Record<keyof ColumnWidths, [number, number]> = {
  refs: [80, 560],
  graph: [56, 600],
  author: [60, 360],
  date: [52, 200],
};

function loadColumnWidths(): ColumnWidths {
  try {
    const raw = window.localStorage.getItem(COL_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_COL_WIDTHS };
    const parsed = JSON.parse(raw) as Partial<ColumnWidths>;
    return {
      refs: clampCol("refs", parsed.refs ?? DEFAULT_COL_WIDTHS.refs),
      graph: clampCol("graph", parsed.graph ?? DEFAULT_COL_WIDTHS.graph),
      author: clampCol("author", parsed.author ?? DEFAULT_COL_WIDTHS.author),
      date: clampCol("date", parsed.date ?? DEFAULT_COL_WIDTHS.date),
    };
  } catch {
    return { ...DEFAULT_COL_WIDTHS };
  }
}

function clampCol(key: keyof ColumnWidths, value: number): number {
  const [min, max] = COL_BOUNDS[key];
  return Math.min(max, Math.max(min, Math.round(value)));
}

interface BranchPopoverTarget {
  sha?: string;
  label: string;
}

export default function CommitGraph() {
  const rows = useRepoStore((s) => s.rows);
  const done = useRepoStore((s) => s.done);
  const loading = useRepoStore((s) => s.loading);
  const repo = useRepoStore((s) => s.repo);
  const working = useRepoStore((s) => s.working);
  const conflictState = useRepoStore((s) => s.conflictState);
  const selectedSha = useRepoStore((s) => s.selectedSha);
  const scrollToSha = useRepoStore((s) => s.scrollToSha);
  const scrollNonce = useRepoStore((s) => s.scrollNonce);
  const select = useRepoStore((s) => s.select);
  const loadMore = useRepoStore((s) => s.loadMore);
  const setDropAction = useRepoStore((s) => s.setDropAction);
  const setConflictViewOpen = useRepoStore((s) => s.setConflictViewOpen);
  const runCheckout = useRepoStore((s) => s.runCheckout);
  const runDeleteBranch = useRepoStore((s) => s.runDeleteBranch);
  const runAction = useRepoStore((s) => s.runAction);
  const pinnedHighlight = useRepoStore((s) => s.pinnedHighlight);
  const setPinnedHighlight = useRepoStore((s) => s.setPinnedHighlight);
  const togglePinnedHighlight = useRepoStore((s) => s.togglePinnedHighlight);

  const containerRef = useRef<HTMLDivElement>(null);
  const parentRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const tipTimerRef = useRef<number | null>(null);
  const hlTimerRef = useRef<number | null>(null);

  const [ctxMenu, setCtxMenu] = useState<CommitContextMenuTarget | null>(null);
  const [branchPopover, setBranchPopover] = useState<BranchPopoverTarget | null>(null);
  const [deleteConfirmBranch, setDeleteConfirmBranch] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [filterMode, setFilterMode] = useState<FilterMode>("all");
  const [authorFilter, setAuthorFilter] = useState("");
  const [colWidths, setColWidths] = useState<ColumnWidths>(loadColumnWidths);
  const [resizeGuideX, setResizeGuideX] = useState<number | null>(null);
  const [activeResizer, setActiveResizer] = useState<string | null>(null);
  const [tooltip, setTooltip] = useState<TooltipState | null>(null);
  const [hoveredHighlight, setHoveredHighlight] = useState<HighlightTarget | null>(null);

  // Persist column widths
  useEffect(() => {
    try {
      window.localStorage.setItem(COL_STORAGE_KEY, JSON.stringify(colWidths));
    } catch {
      // ignore storage quota errors
    }
  }, [colWidths]);

  // Global Ctrl+K shortcut to focus graph search
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        searchInputRef.current?.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // Cleanup timers on unmount
  useEffect(() => {
    return () => {
      if (tipTimerRef.current !== null) window.clearTimeout(tipTimerRef.current);
      if (hlTimerRef.current !== null) window.clearTimeout(hlTimerRef.current);
    };
  }, []);

  // Clear hovered highlight when switching repositories
  useEffect(() => {
    setHoveredHighlight(null);
  }, [repo?.path]);

  // Press Escape to clear a pinned branch tree highlight
  useEffect(() => {
    if (!pinnedHighlight || deleteConfirmBranch) return;
    const onEsc = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setPinnedHighlight(null);
      }
    };
    window.addEventListener("keydown", onEsc);
    return () => window.removeEventListener("keydown", onEsc);
  }, [pinnedHighlight, deleteConfirmBranch, setPinnedHighlight]);

  const handleRefHoverStart = useCallback((target: HighlightTarget) => {
    if (hlTimerRef.current !== null) window.clearTimeout(hlTimerRef.current);
    hlTimerRef.current = window.setTimeout(() => {
      setHoveredHighlight(target);
      hlTimerRef.current = null;
    }, HIGHLIGHT_HOVER_DELAY_MS);
  }, []);

  const handleRefHoverEnd = useCallback(() => {
    if (hlTimerRef.current !== null) {
      window.clearTimeout(hlTimerRef.current);
      hlTimerRef.current = null;
    }
    setHoveredHighlight(null);
  }, []);

  const handleRefTogglePin = useCallback(
    (target: HighlightTarget) => {
      togglePinnedHighlight(target);
    },
    [togglePinnedHighlight],
  );

  const activeHighlightTarget = hoveredHighlight ?? pinnedHighlight;
  const highlightResult = useMemo(
    () => (activeHighlightTarget ? computeBranchHighlight(rows, activeHighlightTarget) : null),
    [rows, activeHighlightTarget],
  );

  const showTooltip = useCallback((payload: TooltipPayload, e: React.MouseEvent) => {
    if (tipTimerRef.current !== null) window.clearTimeout(tipTimerRef.current);
    const x = e.clientX;
    const y = e.clientY;
    tipTimerRef.current = window.setTimeout(() => {
      setTooltip({ x, y, payload });
    }, 160);
  }, []);

  const moveTooltip = useCallback((e: React.MouseEvent) => {
    setTooltip((cur) => (cur ? { ...cur, x: e.clientX, y: e.clientY } : null));
  }, []);

  const hideTooltip = useCallback(() => {
    if (tipTimerRef.current !== null) {
      window.clearTimeout(tipTimerRef.current);
      tipTimerRef.current = null;
    }
    setTooltip(null);
  }, []);

  // Unique authors for filter dropdown
  const authors = useMemo(() => {
    const set = new Set<string>();
    for (const r of rows) {
      if (r.commit.author_name) set.add(r.commit.author_name);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [rows]);

  // Filtered rows
  const isFiltering = Boolean(searchQuery.trim() || filterMode !== "all" || authorFilter);
  const filteredRows = useMemo(() => {
    if (!isFiltering) return rows;
    const q = searchQuery.trim().toLowerCase();
    return rows.filter((r) => {
      if (filterMode === "branches" && !r.refs.some((rf) => rf.kind === "local" || rf.kind === "remote")) {
        return false;
      }
      if (filterMode === "tags" && !r.refs.some((rf) => rf.kind === "tag")) {
        return false;
      }
      if (filterMode === "merges" && !r.row.is_merge) {
        return false;
      }
      if (authorFilter && r.commit.author_name !== authorFilter) {
        return false;
      }
      if (q) {
        const hay = [
          r.commit.sha,
          r.commit.subject,
          r.commit.author_name,
          ...r.refs.map((rf) => rf.name),
        ]
          .join(" ")
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [rows, isFiltering, searchQuery, filterMode, authorFilter]);

  const virtualizer = useVirtualizer({
    count: filteredRows.length,
    getScrollElement: () => parentRef.current,
    estimateSize: () => ROW_HEIGHT,
    overscan: 10,
    getItemKey: (i) => filteredRows[i]?.commit.sha ?? i,
  });
  const items = virtualizer.getVirtualItems();
  const lastIndex = items.length ? items[items.length - 1].index : -1;

  // Graph column minimum width based on max lane seen so far
  const maxLaneRef = useRef(0);
  const maxLane = useMemo(() => {
    let m = 0;
    for (const r of rows) {
      const g = r.row;
      m = Math.max(m, g.lane);
      for (const l of g.incoming) m = Math.max(m, l.lane);
      for (const l of g.outgoing) m = Math.max(m, l.lane);
      for (const l of g.through) m = Math.max(m, l.lane);
    }
    maxLaneRef.current = Math.max(maxLaneRef.current, m);
    return maxLaneRef.current;
  }, [rows]);

  // Near the end -> ask for more (the store guards single-flight).
  useEffect(() => {
    if (!done && !isFiltering && rows.length > 0 && lastIndex >= rows.length - LOAD_AHEAD) {
      void loadMore();
    }
  }, [lastIndex, rows.length, done, isFiltering, loadMore]);

  // Scroll only when the nonce changes (not on mount).
  const seenNonce = useRef(scrollNonce);
  useEffect(() => {
    if (seenNonce.current === scrollNonce) return;
    seenNonce.current = scrollNonce;
    const idx = filteredRows.findIndex((r) => r.commit.sha === scrollToSha);
    if (idx >= 0) virtualizer.scrollToIndex(idx, { align: "center" });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scrollNonce]);

  const startResize = (
    e: React.MouseEvent,
    target: keyof ColumnWidths | "subject-author" | "author-date",
  ) => {
    e.preventDefault();
    e.stopPropagation();
    const startX = e.clientX;
    const startWidths = { ...colWidths };
    const containerRect = containerRef.current?.getBoundingClientRect();
    setActiveResizer(target);
    if (containerRect) setResizeGuideX(e.clientX - containerRect.left);
    document.body.style.cursor = "col-resize";

    const onMove = (ev: MouseEvent) => {
      const dx = ev.clientX - startX;
      if (containerRect) setResizeGuideX(ev.clientX - containerRect.left);
      setColWidths((prev) => {
        if (target === "subject-author") {
          return { ...prev, author: clampCol("author", startWidths.author - dx) };
        }
        if (target === "author-date") {
          return { ...prev, date: clampCol("date", startWidths.date - dx) };
        }
        return { ...prev, [target]: clampCol(target, startWidths[target] + dx) };
      });
    };

    const onUp = () => {
      setActiveResizer(null);
      setResizeGuideX(null);
      document.body.style.cursor = "";
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };

    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  };

  const resetCol = (key: keyof ColumnWidths) => {
    setColWidths((prev) => ({ ...prev, [key]: DEFAULT_COL_WIDTHS[key] }));
  };

  if (done && rows.length === 0) {
    return <div className="graph-empty">This repository has no commits yet</div>;
  }

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    e.preventDefault();
    const cur = filteredRows.findIndex((r) => r.commit.sha === selectedSha);
    const next = Math.min(
      filteredRows.length - 1,
      Math.max(0, cur + (e.key === "ArrowDown" ? 1 : -1)),
    );
    if (filteredRows[next]) {
      select(filteredRows[next].commit.sha);
      virtualizer.scrollToIndex(next);
    }
  };

  const wipCount =
    (working?.unstaged.length ?? 0) +
    (working?.staged.length ?? 0) +
    (working?.conflicted.length ?? 0);
  const hasConflicts = Boolean(conflictState?.active) || (working?.conflicted.length ?? 0) > 0;
  const showWipRow = wipCount > 0 || hasConflicts;

  // Find HEAD's lane so the // WIP node sits directly above HEAD with a continuous dashed line
  const headIndex = filteredRows.findIndex((r) => r.refs.some((rf) => rf.is_head));
  const headRow = headIndex >= 0 ? filteredRows[headIndex] : rows.find((r) => r.refs.some((rf) => rf.is_head));
  const wipLane = headRow?.row.lane ?? 0;
  const wipColor = hasConflicts ? "#ff6b6b" : "#53f3ff";
  const showContinuousWipLine = showWipRow && !isFiltering && headIndex >= 0;
  const isWipLit = !highlightResult || (headRow ? highlightResult.commits.has(headRow.commit.sha) : false);
  const svgWidth = (maxLane + 1) * LANE_WIDTH;
  const graphColWidth = colWidths.graph;
  const gridTemplateColumns = `${colWidths.refs}px ${graphColWidth}px minmax(120px, 1fr) ${colWidths.author}px ${colWidths.date}px`;
  const wipCx = laneX(wipLane);
  const isWipGraphOverflowing = wipCx + 20 > graphColWidth;
  const cy = ROW_HEIGHT / 2;

  const handleBranchDrop = (
    source: { name: string; kind: RefInfo["kind"] },
    target: RefInfo,
    x: number,
    y: number,
  ) => {
    setDropAction({
      source: source.name,
      sourceKind: source.kind,
      target: target.name,
      targetKind: target.kind,
      x,
      y,
    });
  };

  const handleBranchDoubleClick = (ref: RefInfo) => {
    if (ref.is_head) return;
    void runCheckout(ref.name, ref.kind === "remote");
  };

  const now = new Date();
  const currentBranch = repo?.head.branch ?? null;

  const openNewBranchPopoverFor = (item?: GraphRowDto) => {
    if (item) {
      const refName = item.refs[0]?.name;
      setBranchPopover({
        sha: item.commit.sha,
        label: refName ? `${refName} (${item.commit.sha.slice(0, 7)})` : item.commit.sha.slice(0, 7),
      });
    } else {
      const selectedRow = rows.find((r) => r.commit.sha === selectedSha);
      setBranchPopover({
        sha: selectedRow?.commit.sha,
        label: currentBranch ?? selectedRow?.commit.sha.slice(0, 7) ?? "HEAD",
      });
    }
  };

  return (
    <div className="commit-graph-container" ref={containerRef}>
      {/* Modern Search & Filter Toolbar */}
      <div className="graph-filter-bar">
        <div className="gk-search-wrap">
          <SearchIcon size={15} className="gk-search-ico" />
          <input
            ref={searchInputRef}
            type="text"
            className="gk-input gk-search-input"
            placeholder="Buscar commit, rama, autor o SHA…"
            aria-label="Buscar commits"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
          />
          {searchQuery && (
            <button
              type="button"
              className="gk-search-clear"
              onClick={() => {
                setSearchQuery("");
                searchInputRef.current?.focus();
              }}
              aria-label="Limpiar búsqueda"
            >
              <CloseIcon size={13} />
            </button>
          )}
          <kbd className="gk-kbd">Ctrl K</kbd>
        </div>

        <div className="gk-filter-group" role="group" aria-label="Filtrar commits">
          {(
            [
              ["all", "Todos"],
              ["branches", "Con ramas"],
              ["tags", "Tags"],
              ["merges", "Merges"],
            ] as const
          ).map(([mode, label]) => (
            <button
              key={mode}
              type="button"
              className={`gk-filter-chip${filterMode === mode ? " active" : ""}`}
              onClick={() => setFilterMode(mode)}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="gk-select-wrap">
          <select
            className="gk-input gk-select"
            aria-label="Filtrar por autor"
            value={authorFilter}
            onChange={(e) => setAuthorFilter(e.target.value)}
          >
            <option value="">Autor: Todos</option>
            {authors.map((a) => (
              <option key={a} value={a}>
                {a}
              </option>
            ))}
          </select>
          <ChevronDownIcon size={14} className="gk-select-caret" />
        </div>

        {pinnedHighlight && (
          <div className="gk-hl-chip" data-testid="pinned-highlight-chip">
            <PinIcon size={12} className="gk-hl-chip-ico" />
            <span className="gk-hl-chip-label">Árbol: {pinnedHighlight.name}</span>
            <button
              type="button"
              className="gk-hl-chip-clear"
              onClick={() => setPinnedHighlight(null)}
              aria-label="Limpiar resaltado de árbol"
              title="Limpiar (Esc)"
            >
              <CloseIcon size={12} />
            </button>
          </div>
        )}

        <div className="gk-new-branch-wrap">
          <button
            type="button"
            className="gk-btn-accent-soft"
            onClick={(e) => {
              e.stopPropagation();
              if (branchPopover) setBranchPopover(null);
              else openNewBranchPopoverFor();
            }}
          >
            <LocalBranchIcon size={14} />
            <span>Nueva rama</span>
          </button>

          {branchPopover && (
            <CreateBranchPopover
              baseLabel={branchPopover.label}
              baseSha={branchPopover.sha}
              onClose={() => setBranchPopover(null)}
              onSubmit={(name, checkout) => {
                const startPoint = branchPopover.sha;
                setBranchPopover(null);
                void runAction(
                  `Creating ${name}…`,
                  () => api.createBranch(name, startPoint, checkout),
                  `Created branch ${name}`,
                );
              }}
            />
          )}
        </div>
      </div>

      {/* Resizable Header Bar */}
      <div className="graph-header-bar" style={{ gridTemplateColumns }}>
        <div className="graph-header-cell">
          <span>BRANCH / TAG</span>
          <div
            className={`col-resizer${activeResizer === "refs" ? " active" : ""}`}
            onMouseDown={(e) => startResize(e, "refs")}
            onDoubleClick={() => resetCol("refs")}
            title="Arrastrá para ajustar · Doble click para resetear"
          />
        </div>
        <div className="graph-header-cell">
          <span>GRAPH</span>
          <div
            className={`col-resizer${activeResizer === "graph" ? " active" : ""}`}
            onMouseDown={(e) => startResize(e, "graph")}
            onDoubleClick={() => resetCol("graph")}
            title="Arrastrá para ajustar · Doble click para resetear"
          />
        </div>
        <div className="graph-header-cell">
          <span>COMMIT MESSAGE</span>
          <div
            className={`col-resizer${activeResizer === "subject-author" ? " active" : ""}`}
            onMouseDown={(e) => startResize(e, "subject-author")}
            onDoubleClick={() => resetCol("author")}
            title="Arrastrá para ajustar · Doble click para resetear"
          />
        </div>
        <div className="graph-header-cell">
          <span>AUTHOR</span>
          <div
            className={`col-resizer${activeResizer === "author-date" ? " active" : ""}`}
            onMouseDown={(e) => startResize(e, "author-date")}
            onDoubleClick={() => resetCol("date")}
            title="Arrastrá para ajustar · Doble click para resetear"
          />
        </div>
        <div className="graph-header-cell graph-header-date">
          <span>DATE</span>
        </div>
      </div>

      {/* Work In Progress Row with Pulse Node */}
      {showWipRow && (
        <div
          className={
            "graph-row wip-graph-row" +
            (selectedSha === WIP_SHA ? " selected" : "") +
            (hasConflicts ? " wip-conflict-row" : "") +
            (highlightResult && !isWipLit ? " hl-dimmed" : "")
          }
          style={{ height: ROW_HEIGHT, gridTemplateColumns }}
          onClick={() => {
            if (hasConflicts) setConflictViewOpen(true);
            else select(WIP_SHA);
          }}
          role="row"
          data-testid="wip-row"
        >
          <div className="graph-refs">
            {hasConflicts ? (
              <span className="wip-pill conflict">
                <ConflictIcon size={13.5} />
                <span>MERGE CONFLICTS</span>
              </span>
            ) : (
              <span className="wip-pill">
                <WipIcon size={13.5} />
                <span>// WIP</span>
              </span>
            )}
          </div>
          <div className="graph-cell">
            <svg className="graph-svg" width={svgWidth} height={ROW_HEIGHT}>
              <line
                x1={wipCx}
                y1={cy}
                x2={wipCx}
                y2={ROW_HEIGHT}
                stroke={hasConflicts ? "#ff6b6b" : wipColor}
                strokeWidth={
                  highlightResult && isWipLit ? GRAPH_STROKE_WIDTH + 0.7 : GRAPH_STROKE_WIDTH
                }
                strokeDasharray="3 3"
                strokeOpacity={highlightResult && !isWipLit ? 0.16 : 1}
              />
              <g
                className="commit-node-group"
                opacity={highlightResult && !isWipLit ? 0.18 : 1}
                onMouseEnter={(e) =>
                  showTooltip(
                    {
                      type: "userNode",
                      author: currentBranch ?? "HEAD",
                      email: hasConflicts
                        ? "Conflictos pendientes de resolver"
                        : `${wipCount} archivo(s) con cambios en el working tree`,
                      initials: "WIP",
                      bg: hasConflicts ? "#7f1d1d" : "#1e3a5f",
                      ringColor: hasConflicts ? "#ff6b6b" : wipColor,
                      sha: "WIP",
                      date: now.toISOString(),
                      isWip: true,
                    },
                    e,
                  )
                }
                onMouseMove={moveTooltip}
                onMouseLeave={hideTooltip}
              >
                <circle
                  className="wip-pulse-ring"
                  cx={wipCx}
                  cy={cy}
                  r={9.5}
                  fill={hasConflicts ? "#ff6b6b" : wipColor}
                  fillOpacity={0.16}
                  stroke={hasConflicts ? "#ff6b6b" : wipColor}
                  strokeWidth={1.4}
                />
                <circle
                  cx={wipCx}
                  cy={cy}
                  r={9.5}
                  fill="var(--bg)"
                  stroke={hasConflicts ? "#ff6b6b" : wipColor}
                  strokeWidth={GRAPH_STROKE_WIDTH}
                  strokeDasharray="3 2.5"
                />
                <circle
                  className="wip-pulse-dot"
                  cx={wipCx}
                  cy={cy}
                  r={3}
                  fill={hasConflicts ? "#ff6b6b" : wipColor}
                />
              </g>
            </svg>
            {isWipGraphOverflowing && (
              <span className="graph-cell-ellipsis" aria-hidden="true">
                …
              </span>
            )}
          </div>
          <div className="graph-subject wip-subject">
            {hasConflicts ? (
              <span className="wip-conflict-text">
                Resolve{" "}
                {conflictState?.files.filter((f) => !f.resolved).length ??
                  working?.conflicted.length}{" "}
                conflicted file(s) — Click to open 3-way editor
              </span>
            ) : (
              <>
                <span className="wip-label-muted">// WIP</span>
                <span className="wip-edit-badge">
                  <WipIcon size={12.5} />
                  <span>{wipCount}</span>
                </span>
              </>
            )}
          </div>
          <div className="graph-author dim">{currentBranch ?? "HEAD"}</div>
          <div className="graph-date dim">now</div>
        </div>
      )}

      {/* Virtualized Commit Rows */}
      <div className="commit-graph" ref={parentRef} tabIndex={0} role="grid" onKeyDown={onKeyDown}>
        {filteredRows.length === 0 && isFiltering ? (
          <div className="graph-empty">
            No se encontraron commits para el filtro actual.
          </div>
        ) : (
          <div style={{ height: virtualizer.getTotalSize(), position: "relative" }}>
            {items.map((v) => {
              const item = filteredRows[v.index];
              if (!item) return null;
              return (
                <div
                  key={item.commit.sha}
                  style={{
                    position: "absolute",
                    top: 0,
                    left: 0,
                    right: 0,
                    transform: `translateY(${v.start}px)`,
                  }}
                >
                  <GraphRow
                    item={item}
                    maxLane={maxLane}
                    selected={item.commit.sha === selectedSha}
                    onSelect={select}
                    onBranchDrop={handleBranchDrop}
                    onBranchDoubleClick={handleBranchDoubleClick}
                    onShowTooltip={showTooltip}
                    onMoveTooltip={moveTooltip}
                    onHideTooltip={hideTooltip}
                    highlight={highlightResult?.bySha.get(item.commit.sha)}
                    pinnedRefName={
                      pinnedHighlight && pinnedHighlight.sha === item.commit.sha
                        ? pinnedHighlight.name
                        : null
                    }
                    onRefHoverStart={handleRefHoverStart}
                    onRefHoverEnd={handleRefHoverEnd}
                    onRefTogglePin={handleRefTogglePin}
                    wipLine={
                      showContinuousWipLine && v.index <= headIndex
                        ? {
                            lane: wipLane,
                            color: wipColor,
                            stopAtCenter: v.index === headIndex,
                            dimmed: Boolean(highlightResult && !isWipLit),
                            highlighted: Boolean(highlightResult && isWipLit),
                          }
                        : undefined
                    }
                    gridTemplateColumns={gridTemplateColumns}
                    graphColWidth={graphColWidth}
                    onContextMenu={(e, rowItem) => {
                      e.preventDefault();
                      hideTooltip();
                      handleRefHoverEnd();
                      setCtxMenu({
                        x: e.clientX,
                        y: e.clientY,
                        sha: rowItem.commit.sha,
                        headerSubtitle: rowItem.commit.subject,
                        refs: rowItem.refs,
                      });
                    }}
                    now={now}
                  />
                </div>
              );
            })}
          </div>
        )}
        {loading && <div className="graph-loading">Loading…</div>}
      </div>

      {/* Vertical Resize Guide Line */}
      {resizeGuideX !== null && (
        <div className="resize-guide" style={{ left: resizeGuideX }} />
      )}

      {/* Rich Floating Glass Tooltip */}
      <GraphTooltip tooltip={tooltip} />

      {/* Modern Context Menu */}
      <CommitContextMenu
        menu={ctxMenu}
        onClose={() => setCtxMenu(null)}
        onCreateBranch={(target) => setBranchPopover(target)}
        onRequestDeleteBranch={(name) => setDeleteConfirmBranch(name)}
      />

      {/* Confirm Delete Branch Modal */}
      <DeleteBranchModal
        branchName={deleteConfirmBranch}
        onClose={() => setDeleteConfirmBranch(null)}
        onConfirm={(target) => void runDeleteBranch(target)}
      />
    </div>
  );
}
