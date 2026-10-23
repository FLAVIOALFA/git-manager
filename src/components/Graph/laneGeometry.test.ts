import { describe, expect, it } from "vitest";
import type { GraphRow } from "../../api/types";
import { LANE_WIDTH, ROW_HEIGHT, laneX, paletteColor, rowPaths } from "./laneGeometry";

const base: GraphRow = {
  sha: "a", lane: 0, color: 0, incoming: [], outgoing: [], through: [], is_merge: false,
};

describe("laneGeometry", () => {
  it("constants and laneX", () => {
    expect(ROW_HEIGHT).toBe(28);
    expect(LANE_WIDTH).toBe(18);
    expect(laneX(0)).toBe(9);
    expect(laneX(2)).toBe(45);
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
      { d: "M 9 0 L 9 14", color: paletteColor(3) },
      { d: "M 9 14 L 9 28", color: paletteColor(3) },
    ]);
  });

  it("through lanes are full-height verticals with their own color", () => {
    const paths = rowPaths({ ...base, through: [{ lane: 2, color: 5 }] });
    expect(paths).toEqual([{ d: "M 45 0 L 45 28", color: paletteColor(5) }]);
  });

  it("incoming from another lane is a curve to the node", () => {
    const [p] = rowPaths({ ...base, lane: 0, incoming: [{ lane: 1, color: 2 }] });
    expect(p).toEqual({ d: "M 27 0 C 27 5, 9 9, 9 14", color: paletteColor(2) });
  });

  it("merge row: one path per outgoing, colored by the LaneRef", () => {
    const paths = rowPaths({
      ...base, is_merge: true, color: 0,
      outgoing: [{ lane: 0, color: 0 }, { lane: 1, color: 4 }],
    });
    expect(paths).toEqual([
      { d: "M 9 14 L 9 28", color: paletteColor(0) },
      { d: "M 9 14 C 9 19, 27 23, 27 28", color: paletteColor(4) },
    ]);
  });

  it("a lane in both through and outgoing draws both paths", () => {
    const paths = rowPaths({
      ...base, is_merge: true,
      through: [{ lane: 1, color: 4 }],
      outgoing: [{ lane: 0, color: 0 }, { lane: 1, color: 4 }],
    });
    expect(paths).toHaveLength(3);
    expect(paths).toContainEqual({ d: "M 27 0 L 27 28", color: paletteColor(4) });
    expect(paths).toContainEqual({ d: "M 9 14 C 9 19, 27 23, 27 28", color: paletteColor(4) });
  });
});
