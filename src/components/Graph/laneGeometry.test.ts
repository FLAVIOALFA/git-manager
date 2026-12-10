import { describe, expect, it } from "vitest";
import type { GraphRow } from "../../api/types";
import {
  GRAPH_STROKE_WIDTH,
  LANE_WIDTH,
  ROW_HEIGHT,
  laneX,
  paletteColor,
  rowPaths,
} from "./laneGeometry";

const base: GraphRow = {
  sha: "a", lane: 0, color: 0, incoming: [], outgoing: [], through: [], is_merge: false,
};

describe("laneGeometry", () => {
  it("constants and laneX", () => {
    expect(ROW_HEIGHT).toBe(38);
    expect(LANE_WIDTH).toBe(26);
    expect(GRAPH_STROKE_WIDTH).toBe(1.5);
    expect(laneX(0)).toBe(13);
    expect(laneX(2)).toBe(65);
  });

  it("paletteColor wraps modulo 8 and is stable", () => {
    expect(paletteColor(0)).toBe(paletteColor(8));
    expect(paletteColor(1)).not.toBe(paletteColor(2));
  });

  it("linear row: incoming + outgoing on lane 0 yield two short segments meeting at the node", () => {
    const paths = rowPaths({
      ...base, color: 3, incoming: [{ lane: 0, color: 3 }], outgoing: [{ lane: 0, color: 3 }],
    });
    expect(paths).toEqual([
      { d: "M 13 0 L 13 19", color: paletteColor(3), kind: "incoming", lane: 0 },
      { d: "M 13 19 L 13 38", color: paletteColor(3), kind: "outgoing", lane: 0 },
    ]);
  });

  it("through lanes are full-height verticals with their own color", () => {
    const paths = rowPaths({ ...base, through: [{ lane: 2, color: 5 }] });
    expect(paths).toEqual([{ d: "M 65 0 L 65 38", color: paletteColor(5), kind: "through", lane: 2 }]);
  });

  it("incoming from another lane is a curve to the node", () => {
    const [p] = rowPaths({ ...base, lane: 0, incoming: [{ lane: 1, color: 2 }] });
    expect(p).toEqual({ d: "M 39 0 C 39 9, 13 10, 13 19", color: paletteColor(2), kind: "incoming", lane: 1 });
  });

  it("merge row: one path per outgoing, colored by the LaneRef", () => {
    const paths = rowPaths({
      ...base, is_merge: true, color: 0,
      outgoing: [{ lane: 0, color: 0 }, { lane: 1, color: 4 }],
    });
    expect(paths).toEqual([
      { d: "M 13 19 L 13 38", color: paletteColor(0), kind: "outgoing", lane: 0 },
      { d: "M 13 19 C 13 28, 39 29, 39 38", color: paletteColor(4), kind: "outgoing", lane: 1 },
    ]);
  });

  it("a lane in both through and outgoing draws both paths", () => {
    const paths = rowPaths({
      ...base, is_merge: true,
      through: [{ lane: 1, color: 4 }],
      outgoing: [{ lane: 0, color: 0 }, { lane: 1, color: 4 }],
    });
    expect(paths).toHaveLength(3);
    expect(paths).toContainEqual({ d: "M 39 0 L 39 38", color: paletteColor(4), kind: "through", lane: 1 });
    expect(paths).toContainEqual({ d: "M 13 19 C 13 28, 39 29, 39 38", color: paletteColor(4), kind: "outgoing", lane: 1 });
  });
});
