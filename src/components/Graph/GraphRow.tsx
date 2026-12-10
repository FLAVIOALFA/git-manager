import { useState } from "react";
import type { GraphRowDto, RefInfo } from "../../api/types";
import { avatarColor, initials } from "./avatarColor";
import { endBranchDrag, getActiveDrag, readDroppedBranch, startBranchDrag } from "./branchDrag";
import type { HighlightTarget, RowHighlight } from "./branchHighlight";
import { formatRelativeDate } from "./formatRelativeDate";
import {
  HeadIcon,
  LocalBranchIcon,
  MergeIcon,
  PinIcon,
  RemoteBranchIcon,
  TagIcon,
} from "./GraphIcons";
import type { TooltipPayload } from "./GraphTooltip";
import {
  GRAPH_STROKE_WIDTH,
  LANE_WIDTH,
  ROW_HEIGHT,
  laneX,
  paletteColor,
  rowPaths,
} from "./laneGeometry";
import { buildRefPills } from "./refPills";

interface Props {
  item: GraphRowDto;
  /** Highest lane seen so far; sets the graph SVG width. */
  maxLane: number;
  selected: boolean;
  onSelect: (sha: string) => void;
  onBranchDrop?: (
    source: { name: string; kind: RefInfo["kind"] },
    target: RefInfo,
    x: number,
    y: number,
  ) => void;
  onContextMenu?: (e: React.MouseEvent, item: GraphRowDto) => void;
  onBranchDoubleClick?: (ref: RefInfo) => void;
  onShowTooltip?: (payload: TooltipPayload, e: React.MouseEvent) => void;
  onMoveTooltip?: (e: React.MouseEvent) => void;
  onHideTooltip?: () => void;
  highlight?: RowHighlight;
  pinnedRefName?: string | null;
  onRefHoverStart?: (target: HighlightTarget) => void;
  onRefHoverEnd?: () => void;
  onRefTogglePin?: (target: HighlightTarget) => void;
  wipLine?: {
    lane: number;
    color: string;
    stopAtCenter: boolean;
    dimmed?: boolean;
    highlighted?: boolean;
  };
  gridTemplateColumns?: string;
  graphColWidth?: number;
  now?: Date;
}

const HEAD_NEON = "#53f3ff";
const NODE_R = 11.5;
const HEAD_NODE_R = 12;
const MERGE_NODE_R = 6;

export default function GraphRow({
  item,
  maxLane,
  selected,
  onSelect,
  onBranchDrop,
  onContextMenu,
  onBranchDoubleClick,
  onShowTooltip,
  onMoveTooltip,
  onHideTooltip,
  highlight,
  pinnedRefName,
  onRefHoverStart,
  onRefHoverEnd,
  onRefTogglePin,
  wipLine,
  gridTemplateColumns,
  graphColWidth,
  now,
}: Props) {
  const { commit, row, refs } = item;
  const color = paletteColor(row.color);
  const cx = laneX(row.lane);
  const cy = ROW_HEIGHT / 2;
  const svgWidth = (maxLane + 1) * LANE_WIDTH;
  const [dropTargetRef, setDropTargetRef] = useState<string | null>(null);

  const branchRefs = refs.filter((r) => r.kind === "local" || r.kind === "remote");
  const primaryBranch = branchRefs.find((r) => r.is_head) ?? branchRefs[0] ?? null;
  const isHeadRow = refs.some((r) => r.is_head);
  const hasRefs = refs.length > 0;

  const pills = buildRefPills(refs);
  const visiblePills = pills.slice(0, 2);
  const overflowCount = pills.length - visiblePills.length;
  const allRefNames = pills.flatMap((p) => [
    p.primary.name,
    ...p.syncedRemotes.map((rem) => rem.name),
  ]);

  const handleDragOver = (e: React.DragEvent, target: RefInfo | null) => {
    if (!target || !onBranchDrop) return;
    const dragging = getActiveDrag();
    if (dragging && dragging.name === target.name) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "move";
    setDropTargetRef(target.name);
  };

  const handleDrop = (e: React.DragEvent, target: RefInfo | null) => {
    setDropTargetRef(null);
    if (!target || !onBranchDrop) return;
    e.preventDefault();
    e.stopPropagation();
    const source = readDroppedBranch(e);
    endBranchDrag();
    if (!source || source.name === target.name) return;
    onBranchDrop(source, target, e.clientX, e.clientY);
  };

  const authorInitials = initials(commit.author_name);
  const authorBg = avatarColor(commit.author_email);
  const relDate = formatRelativeDate(commit.date, now ?? new Date());
  const nodeR = row.is_merge ? MERGE_NODE_R : isHeadRow ? HEAD_NODE_R : NODE_R;
  const ringColor = isHeadRow ? HEAD_NEON : color;

  let rowMaxLane = row.lane;
  for (const e of row.incoming) rowMaxLane = Math.max(rowMaxLane, e.lane);
  for (const e of row.outgoing) rowMaxLane = Math.max(rowMaxLane, e.lane);
  for (const l of row.through) rowMaxLane = Math.max(rowMaxLane, l.lane);
  if (wipLine) rowMaxLane = Math.max(rowMaxLane, wipLine.lane);
  const rowGraphContentWidth = laneX(rowMaxLane) + Math.max(nodeR, LANE_WIDTH / 2) + 8;
  const isGraphOverflowing = graphColWidth !== undefined && rowGraphContentWidth > graphColWidth;

  const rowStyle: React.CSSProperties = {
    height: ROW_HEIGHT,
    gridTemplateColumns:
      gridTemplateColumns ?? `235px ${svgWidth}px minmax(220px, 1fr) 155px 96px`,
    ...(hasRefs && !selected && !isHeadRow
      ? { background: `color-mix(in srgb, ${color} 7%, transparent)` }
      : {}),
  };

  const userNodePayload: TooltipPayload = {
    type: "userNode",
    author: commit.author_name,
    email: commit.author_email,
    initials: authorInitials,
    bg: authorBg,
    ringColor,
    sha: commit.sha,
    date: commit.date,
    isMerge: row.is_merge,
  };

  const isHighlightActive = Boolean(highlight);
  const isCommitLit = !highlight || highlight.commitLit;
  const isTargetCommit = Boolean(highlight?.isTarget);

  return (
    <div
      className={
        "graph-row" +
        (selected ? " selected" : "") +
        (isHeadRow ? " is-head-row" : "") +
        (dropTargetRef ? " drop-target" : "") +
        (isHighlightActive && !isCommitLit ? " hl-dimmed" : "") +
        (isHighlightActive && isCommitLit ? " hl-lit" : "") +
        (isTargetCommit ? " hl-target" : "")
      }
      data-highlighted={isHighlightActive ? (isCommitLit ? "true" : "false") : undefined}
      style={rowStyle}
      onClick={() => onSelect(commit.sha)}
      onContextMenu={(e) => onContextMenu?.(e, item)}
      onDragOver={(e) => handleDragOver(e, primaryBranch)}
      onDragLeave={() => setDropTargetRef(null)}
      onDrop={(e) => handleDrop(e, primaryBranch)}
      aria-selected={selected}
      role="row"
    >
      <div className="graph-refs">
        {visiblePills.map((pill) => {
          const r = pill.primary;
          const isBranch = r.kind === "local" || r.kind === "remote";
          const isSynced = pill.syncedRemotes.length > 0;
          const isTarget = dropTargetRef === r.name;
          const isPinnedPill = pinnedRefName === r.name;
          const remotesLabel = pill.remoteNames.join(", ");
          const kindLabel = r.is_head
            ? isSynced
              ? `HEAD · Sincronizada con ${remotesLabel}`
              : "Rama actual (HEAD)"
            : isSynced
              ? `Local · Sincronizada con ${remotesLabel}`
              : r.kind === "remote"
                ? remotesLabel
                  ? `Rama remota (${remotesLabel})`
                  : "Rama remota"
                : r.kind === "tag"
                  ? "Tag"
                  : "Rama local";

          return (
            <span
              key={r.kind + r.name}
              className={`ref-label ref-${r.kind}${isSynced ? " ref-synced" : ""}${isTarget ? " ref-drop-hover" : ""}${isPinnedPill ? " ref-hl-pinned" : ""}`}
              data-head={r.is_head ? "true" : undefined}
              data-synced={isSynced ? "true" : undefined}
              data-pinned={isPinnedPill ? "true" : undefined}
              data-drop-branch={isBranch ? r.name : undefined}
              data-drop-kind={isBranch ? r.kind : undefined}
              style={
                !r.is_head && isBranch
                  ? r.kind === "remote"
                    ? {
                        borderColor: `color-mix(in srgb, ${color} 42%, transparent)`,
                        backgroundColor: `color-mix(in srgb, ${color} 8%, #111620)`,
                      }
                    : {
                        borderColor: `color-mix(in srgb, ${color} 55%, transparent)`,
                        backgroundColor: `color-mix(in srgb, ${color} 15%, #141923)`,
                      }
                  : undefined
              }
              draggable={isBranch}
              onClick={(e) => {
                if (e.altKey && onRefTogglePin) {
                  e.stopPropagation();
                  e.preventDefault();
                  onRefTogglePin({ sha: commit.sha, name: r.name });
                }
              }}
              onMouseEnter={(e) => {
                onRefHoverStart?.({ sha: commit.sha, name: r.name });
                onShowTooltip?.(
                  {
                    type: "ref",
                    name: r.name,
                    kindLabel,
                    sha: commit.sha,
                    isHead: r.is_head,
                    syncedRemotes: isSynced
                      ? pill.syncedRemotes.map((rem) => rem.name)
                      : undefined,
                  },
                  e,
                );
              }}
              onMouseMove={(e) => onMoveTooltip?.(e)}
              onMouseLeave={() => {
                onRefHoverEnd?.();
                onHideTooltip?.();
              }}
              onDragStart={(e) => {
                if (!isBranch) return;
                e.stopPropagation();
                onRefHoverEnd?.();
                onHideTooltip?.();
                startBranchDrag(e, { name: r.name, kind: r.kind });
              }}
              onDragEnd={() => {
                endBranchDrag();
                setDropTargetRef(null);
              }}
              onDragOver={(e) => {
                if (isBranch) {
                  e.stopPropagation();
                  handleDragOver(e, r);
                }
              }}
              onDrop={(e) => {
                if (isBranch) handleDrop(e, r);
              }}
              onDoubleClick={(e) => {
                if (isBranch && onBranchDoubleClick) {
                  e.stopPropagation();
                  onBranchDoubleClick(r);
                }
              }}
            >
              <span className="ref-ico-group">
                {r.is_head ? (
                  <HeadIcon size={15} className="ref-ico ref-ico-head" />
                ) : r.kind === "remote" ? (
                  <RemoteBranchIcon size={14} className="ref-ico ref-ico-remote" />
                ) : r.kind === "tag" ? (
                  <TagIcon size={13.5} className="ref-ico" />
                ) : (
                  <LocalBranchIcon size={14} className="ref-ico" />
                )}
                {isSynced && (
                  <RemoteBranchIcon
                    size={13}
                    className={`ref-ico ref-ico-sync${r.is_head ? " on-head" : ""}`}
                  />
                )}
              </span>
              <span className="ref-name-text">{pill.displayName}</span>
              {onRefTogglePin && (
                <button
                  type="button"
                  className={`ref-pin-btn${isPinnedPill ? " active" : ""}`}
                  aria-label={isPinnedPill ? `Desfijar árbol de ${r.name}` : `Fijar árbol de ${r.name}`}
                  title={isPinnedPill ? "Desfijar árbol (Esc)" : "Fijar árbol (Alt+Click)"}
                  onMouseDown={(e) => e.stopPropagation()}
                  onDoubleClick={(e) => e.stopPropagation()}
                  onClick={(e) => {
                    e.stopPropagation();
                    onRefTogglePin({ sha: commit.sha, name: r.name });
                  }}
                >
                  <PinIcon size={11} />
                </button>
              )}
            </span>
          );
        })}
        {overflowCount > 0 && (
          <span
            className="ref-overflow"
            onMouseEnter={(e) =>
              onShowTooltip?.(
                { type: "overflow", refs: allRefNames },
                e,
              )
            }
            onMouseMove={(e) => onMoveTooltip?.(e)}
            onMouseLeave={() => onHideTooltip?.()}
          >
            +{overflowCount}
          </span>
        )}
      </div>

      <div className="graph-cell">
        <svg
          className="graph-svg"
          width={svgWidth}
          height={ROW_HEIGHT}
          viewBox={`0 0 ${svgWidth} ${ROW_HEIGHT}`}
        >
          {/* Continuous vertical dashed line from // WIP down to HEAD */}
          {wipLine && (
            <line
              data-wip-connector="true"
              x1={laneX(wipLine.lane)}
              y1={0}
              x2={laneX(wipLine.lane)}
              y2={wipLine.stopAtCenter ? cy - nodeR : ROW_HEIGHT}
              stroke={wipLine.color}
              strokeWidth={wipLine.highlighted ? GRAPH_STROKE_WIDTH + 0.7 : GRAPH_STROKE_WIDTH}
              strokeDasharray="3 3"
              strokeOpacity={wipLine.dimmed ? 0.16 : wipLine.highlighted ? 1 : 0.85}
            />
          )}

          {/* Horizontal connector from branch pill to commit node */}
          {hasRefs && (
            <line
              x1={-10}
              y1={cy}
              x2={cx - nodeR - 1}
              y2={cy}
              stroke={ringColor}
              strokeWidth={
                isHighlightActive && isCommitLit
                  ? isHeadRow
                    ? 2.1
                    : 1.8
                  : isHeadRow
                    ? 1.75
                    : 1.25
              }
              strokeOpacity={
                isHighlightActive
                  ? isCommitLit
                    ? 0.95
                    : 0.14
                  : isHeadRow
                    ? 0.9
                    : 0.55
              }
              strokeLinecap="round"
              style={
                isHeadRow || (isHighlightActive && isCommitLit)
                  ? { filter: `drop-shadow(0 0 4px ${ringColor})` }
                  : undefined
              }
            />
          )}

          {rowPaths(row).map((p, i) => {
            const pathLit =
              !highlight ||
              (p.kind === "through"
                ? highlight.throughLit.has(p.lane)
                : p.kind === "incoming"
                  ? highlight.incomingLit.has(p.lane)
                  : highlight.outgoingLit.has(p.lane));
            const strokeOpacity = isHighlightActive
              ? pathLit
                ? 1
                : 0.14
              : p.kind === "through"
                ? 0.72
                : 1;
            const strokeWidth =
              isHighlightActive && pathLit ? GRAPH_STROKE_WIDTH + 0.85 : GRAPH_STROKE_WIDTH;
            return (
              <path
                key={i}
                className="graph-edge-path"
                data-edge-lit={isHighlightActive ? (pathLit ? "true" : "false") : undefined}
                d={p.d}
                stroke={p.color}
                strokeWidth={strokeWidth}
                strokeOpacity={strokeOpacity}
                strokeLinecap="round"
                fill="none"
                style={
                  isHighlightActive && pathLit
                    ? { filter: `drop-shadow(0 0 3px ${p.color})` }
                    : undefined
                }
              />
            );
          })}

          {row.is_merge ? (
            <g
              className="commit-node-group"
              opacity={isHighlightActive && !isCommitLit ? 0.18 : 1}
              onMouseEnter={(e) => onShowTooltip?.(userNodePayload, e)}
              onMouseMove={(e) => onMoveTooltip?.(e)}
              onMouseLeave={() => onHideTooltip?.()}
            >
              {isTargetCommit && (
                <circle
                  cx={cx}
                  cy={cy}
                  r={MERGE_NODE_R + 4}
                  fill="none"
                  stroke={ringColor}
                  strokeWidth={1.5}
                  strokeOpacity={0.65}
                />
              )}
              <circle
                data-merge="true"
                cx={cx}
                cy={cy}
                r={MERGE_NODE_R}
                fill="var(--bg)"
                stroke={ringColor}
                strokeWidth={
                  isHighlightActive && isCommitLit
                    ? GRAPH_STROKE_WIDTH + 0.8
                    : GRAPH_STROKE_WIDTH + 0.3
                }
                style={
                  isHighlightActive && isCommitLit
                    ? { filter: `drop-shadow(0 0 4px ${ringColor})` }
                    : undefined
                }
              />
              <circle cx={cx} cy={cy} r={2.4} fill={ringColor} />
            </g>
          ) : (
            <g
              className="commit-node-group"
              opacity={isHighlightActive && !isCommitLit ? 0.18 : 1}
              onMouseEnter={(e) => onShowTooltip?.(userNodePayload, e)}
              onMouseMove={(e) => onMoveTooltip?.(e)}
              onMouseLeave={() => onHideTooltip?.()}
            >
              {isTargetCommit && (
                <circle
                  cx={cx}
                  cy={cy}
                  r={nodeR + 3.5}
                  fill="none"
                  stroke={ringColor}
                  strokeWidth={1.5}
                  strokeOpacity={0.65}
                />
              )}
              <circle
                cx={cx}
                cy={cy}
                r={nodeR}
                fill={authorBg}
                stroke={ringColor}
                strokeWidth={
                  isHeadRow
                    ? 1.9
                    : isHighlightActive && isCommitLit
                      ? GRAPH_STROKE_WIDTH + 0.6
                      : GRAPH_STROKE_WIDTH
                }
                style={
                  isHeadRow
                    ? { filter: "drop-shadow(0 0 6px rgba(83, 243, 255, 0.75))" }
                    : isHighlightActive && isCommitLit
                      ? { filter: `drop-shadow(0 0 5px ${ringColor})` }
                      : undefined
                }
              />
              <text
                x={cx}
                y={cy}
                dy="0.35em"
                textAnchor="middle"
                fill="#f3f7ff"
                fontSize={isHeadRow ? 10 : 9.5}
                fontWeight={650}
                letterSpacing="-0.02em"
                pointerEvents="none"
              >
                {authorInitials}
              </text>
            </g>
          )}
        </svg>
        {isGraphOverflowing && (
          <span
            className="graph-cell-ellipsis"
            data-testid="graph-overflow-ellipsis"
            aria-hidden="true"
          >
            …
          </span>
        )}
      </div>

      <div
        className={`graph-subject${row.is_merge ? " is-merge-subject" : ""}`}
        onMouseEnter={(e) =>
          onShowTooltip?.(
            {
              type: "commit",
              sha: commit.sha,
              subject: commit.subject,
              author: commit.author_name,
              date: commit.date,
              isMerge: row.is_merge,
            },
            e,
          )
        }
        onMouseMove={(e) => onMoveTooltip?.(e)}
        onMouseLeave={() => onHideTooltip?.()}
      >
        {row.is_merge && <MergeIcon size={13.5} className="subject-merge-ico" />}
        <span className="subject-text">{commit.subject}</span>
      </div>

      <div
        className="graph-author"
        onMouseEnter={(e) =>
          onShowTooltip?.(
            {
              type: "author",
              author: commit.author_name,
              email: commit.author_email,
            },
            e,
          )
        }
        onMouseMove={(e) => onMoveTooltip?.(e)}
        onMouseLeave={() => onHideTooltip?.()}
      >
        {commit.author_name}
      </div>

      <div
        className="graph-date"
        onMouseEnter={(e) =>
          onShowTooltip?.(
            { type: "date", rel: relDate, full: commit.date },
            e,
          )
        }
        onMouseMove={(e) => onMoveTooltip?.(e)}
        onMouseLeave={() => onHideTooltip?.()}
      >
        {relDate}
      </div>
    </div>
  );
}
