import type { GraphRow } from "../../api/types";

export const ROW_HEIGHT = 28;
export const LANE_WIDTH = 18;

const MID = ROW_HEIGHT / 2;

const PALETTE = [
  "#4aa3ff", "#3ddc84", "#ff9f43", "#c77dff",
  "#ff6b6b", "#2ec4b6", "#ffd166", "#f78fb3",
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
    paths.push({ d: `M ${x} 0 L ${x} ${ROW_HEIGHT}`, color: paletteColor(t.color) });
  }
  for (const i of row.incoming) {
    const x = laneX(i.lane);
    const d =
      x === nx
        ? `M ${x} 0 L ${nx} ${MID}`
        : `M ${x} 0 C ${x} 5, ${nx} 9, ${nx} ${MID}`;
    paths.push({ d, color: paletteColor(i.color) });
  }
  for (const o of row.outgoing) {
    const x = laneX(o.lane);
    const d =
      x === nx
        ? `M ${nx} ${MID} L ${x} ${ROW_HEIGHT}`
        : `M ${nx} ${MID} C ${nx} 19, ${x} 23, ${x} ${ROW_HEIGHT}`;
    paths.push({ d, color: paletteColor(o.color) });
  }
  return paths;
}
