import type { GraphRowDto } from "../../api/types";
import Avatar from "./Avatar";
import { formatRelativeDate } from "./formatRelativeDate";
import { LANE_WIDTH, ROW_HEIGHT, laneX, paletteColor, rowPaths } from "./laneGeometry";

interface Props {
  item: GraphRowDto;
  /** Highest lane seen so far; sets the graph column width. */
  maxLane: number;
  selected: boolean;
  onSelect: (sha: string) => void;
  now?: Date;
}

const NODE_R = 9;

export default function GraphRow({ item, maxLane, selected, onSelect, now }: Props) {
  const { commit, row, refs } = item;
  const color = paletteColor(row.color);
  const cx = laneX(row.lane);
  const cy = ROW_HEIGHT / 2;
  const width = (maxLane + 1) * LANE_WIDTH;

  return (
    <div
      className={"graph-row" + (selected ? " selected" : "")}
      style={{ height: ROW_HEIGHT, gridTemplateColumns: `180px ${width}px minmax(0, 1fr) 160px 110px` }}
      onClick={() => onSelect(commit.sha)}
      aria-selected={selected}
      role="row"
    >
      <div className="graph-refs">
        {refs.map((r) => (
          <span
            key={r.kind + r.name}
            className={`ref-label ref-${r.kind}`}
            data-head={r.is_head ? "true" : undefined}
            title={r.name}
          >
            {r.name}
          </span>
        ))}
      </div>
      <div className="graph-cell" style={{ width }}>
        <svg className="graph-svg" width={width} height={ROW_HEIGHT} viewBox={`0 0 ${width} ${ROW_HEIGHT}`}>
          {rowPaths(row).map((p, i) => (
            <path key={i} d={p.d} stroke={p.color} strokeWidth={2} fill="none" />
          ))}
          {row.is_merge ? (
            <circle data-merge="true" cx={cx} cy={cy} r={4} fill={color} stroke="var(--bg)" strokeWidth={1.5} />
          ) : (
            <circle cx={cx} cy={cy} r={NODE_R} fill="var(--bg)" stroke={color} strokeWidth={2} />
          )}
        </svg>
        {!row.is_merge && (
          <span className="graph-avatar" style={{ left: cx - 8, top: cy - 8 }}>
            <Avatar name={commit.author_name} email={commit.author_email} size={16} />
          </span>
        )}
      </div>
      <div className="graph-subject" title={commit.subject}>{commit.subject}</div>
      <div className="graph-author">{commit.author_name}</div>
      <div className="graph-date" title={commit.date}>{formatRelativeDate(commit.date, now ?? new Date())}</div>
    </div>
  );
}
