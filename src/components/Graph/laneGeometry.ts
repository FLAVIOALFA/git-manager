import type { GraphRow } from "../../api/types";

export const ROW_HEIGHT = 38;
export const LANE_WIDTH = 26;
export const GRAPH_STROKE_WIDTH = 1.5;

const MID = ROW_HEIGHT / 2;
const C1_IN = Math.round(MID * 0.45);
const C2_IN = Math.round(MID * 0.55);
const C1_OUT = MID + C1_IN;
const C2_OUT = MID + C2_IN;

const PALETTE = [
  "#38a3f1", "#34d399", "#f59e0b", "#a78bfa",
  "#f43f5e", "#06b6d4", "#eab308", "#ec4899",
];

export function laneX(lane: number): number {
  return lane * LANE_WIDTH + LANE_WIDTH / 2;
}

export function paletteColor(index: number): string {
  return PALETTE[((index % PALETTE.length) + PALETTE.length) % PALETTE.length];
}

export interface RowPath {
  d: string;
  color: string;
  kind: "through" | "incoming" | "outgoing";
  lane: number;
}

/**
 * Paths for one row (viewBox height ROW_HEIGHT). Lists are not assumed disjoint:
 * a lane may be in `through` and `outgoing` at once; both are drawn.
 */
export function rowPaths(row: GraphRow): RowPath[] {
  const paths: RowPath[] = [];
  const nx = laneX(row.lane);
  for (const t of row.through) {
    const x = laneX(t.lane);
    paths.push({
      d: `M ${x} 0 L ${x} ${ROW_HEIGHT}`,
      color: paletteColor(t.color),
      kind: "through",
      lane: t.lane,
    });
  }
  for (const i of row.incoming) {
    const x = laneX(i.lane);
    const d =
      x === nx
        ? `M ${x} 0 L ${nx} ${MID}`
        : `M ${x} 0 C ${x} ${C1_IN}, ${nx} ${C2_IN}, ${nx} ${MID}`;
    paths.push({ d, color: paletteColor(i.color), kind: "incoming", lane: i.lane });
  }
  for (const o of row.outgoing) {
    const x = laneX(o.lane);
    const d =
      x === nx
        ? `M ${nx} ${MID} L ${x} ${ROW_HEIGHT}`
        : `M ${nx} ${MID} C ${nx} ${C1_OUT}, ${x} ${C2_OUT}, ${x} ${ROW_HEIGHT}`;
    paths.push({ d, color: paletteColor(o.color), kind: "outgoing", lane: o.lane });
  }
  return paths;
}
