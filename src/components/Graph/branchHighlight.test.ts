import { describe, expect, it } from "vitest";
import type { GraphRowDto, LaneRef } from "../../api/types";
import { computeBranchHighlight } from "./branchHighlight";

/**
 * Minimal helper mirroring `LaneLayout::push` in Rust so test fixtures have
 * realistic `lane`, `incoming`, `outgoing`, and `through` fields.
 */
function buildRows(specs: Array<{ sha: string; parents: string[] }>): GraphRowDto[] {
  const lanes: Array<{ sha: string; color: number } | null> = [];
  let nextColor = 0;
  const freshColor = () => nextColor++ % 8;
  const freeSlot = () => {
    const idx = lanes.findIndex((l) => l === null);
    if (idx >= 0) return idx;
    lanes.push(null);
    return lanes.length - 1;
  };

  return specs.map(({ sha, parents }) => {
    const waiting: number[] = [];
    lanes.forEach((l, i) => {
      if (l && l.sha === sha) waiting.push(i);
    });
    const incoming: LaneRef[] = waiting.map((i) => ({ lane: i, color: lanes[i]!.color }));
    let lane: number;
    let color: number;
    if (waiting.length > 0) {
      lane = waiting[0];
      color = lanes[lane]!.color;
    } else {
      lane = freeSlot();
      color = freshColor();
    }
    for (const i of waiting) lanes[i] = null;

    const through: LaneRef[] = [];
    lanes.forEach((l, i) => {
      if (l && i !== lane) through.push({ lane: i, color: l.color });
    });

    const outgoing: LaneRef[] = [];
    if (parents.length > 0) {
      while (lanes.length <= lane) lanes.push(null);
      lanes[lane] = { sha: parents[0], color };
      outgoing.push({ lane, color });
    }
    for (const p of parents.slice(1)) {
      const existing = lanes.findIndex((l) => l && l.sha === p);
      if (existing >= 0) {
        outgoing.push({ lane: existing, color: lanes[existing]!.color });
      } else {
        const i = freeSlot();
        const c = freshColor();
        lanes[i] = { sha: p, color: c };
        outgoing.push({ lane: i, color: c });
      }
    }
    while (lanes.length > 0 && lanes[lanes.length - 1] === null) lanes.pop();

    return {
      commit: {
        sha,
        parents,
        author_name: "Dev",
        author_email: "dev@x.com",
        date: "2026-10-22T11:00:00Z",
        subject: sha,
      },
      row: {
        sha,
        lane,
        color,
        incoming,
        outgoing,
        through,
        is_merge: parents.length > 1,
      },
      refs: [],
    };
  });
}

describe("computeBranchHighlight", () => {
  it("highlights ancestors and descendants while excluding unrelated parallel branches", () => {
    // Topology:
    // m2 (main) merges m1 and a2
    // a2 (ALW-396) -> a1
    // u1 (feat/ui) -> m1 (unrelated!)
    // a1 -> m1
    // m1 -> m0
    const rows = buildRows([
      { sha: "m2", parents: ["m1", "a2"] },
      { sha: "a2", parents: ["a1"] },
      { sha: "u1", parents: ["m1"] },
      { sha: "a1", parents: ["m1"] },
      { sha: "m1", parents: ["m0"] },
      { sha: "m0", parents: [] },
    ]);

    const res = computeBranchHighlight(rows, { sha: "a2", name: "ALW-396" });

    expect(Array.from(res.commits).sort()).toEqual(["a1", "a2", "m0", "m1", "m2"]);
    expect(res.bySha.get("a2")?.isTarget).toBe(true);
    expect(res.bySha.get("a2")?.commitLit).toBe(true);
    expect(res.bySha.get("m2")?.commitLit).toBe(true);
    expect(res.bySha.get("u1")?.commitLit).toBe(false);

    // On dimmed row u1, ALW-396's lane and main's lane pass vertically (through) and MUST remain lit
    const u1Row = rows.find((r) => r.commit.sha === "u1")!;
    const u1Hl = res.bySha.get("u1")!;
    expect(u1Hl.outgoingLit.size).toBe(0);
    expect(u1Hl.incomingLit.size).toBe(0);
    // Both lane 0 (m2->m1) and lane 1 (a2->a1) pass through u1
    expect(u1Row.row.through.map((t) => t.lane).sort()).toEqual([0, 1]);
    expect(Array.from(u1Hl.throughLit).sort()).toEqual([0, 1]);
  });

  it("dims unrelated through-lanes passing across a highlighted row", () => {
    // u2 (unrelated) -> u1 -> m0
    // a1 (target) -> m0
    const rows = buildRows([
      { sha: "u2", parents: ["u1"] },
      { sha: "a1", parents: ["m0"] },
      { sha: "u1", parents: ["m0"] },
      { sha: "m0", parents: [] },
    ]);

    const res = computeBranchHighlight(rows, { sha: "a1", name: "ALW-396" });

    expect(Array.from(res.commits).sort()).toEqual(["a1", "m0"]);
    // Lane 0 (u2 -> u1) passes through a1, but u2 and u1 are not in ALW-396's tree
    const a1Hl = res.bySha.get("a1")!;
    expect(a1Hl.commitLit).toBe(true);
    expect(a1Hl.throughLit.size).toBe(0);
  });

  it("keeps outgoing edges lit when an ancestor's parent is beyond the loaded page", () => {
    const rows = buildRows([
      { sha: "a2", parents: ["a1"] },
      { sha: "a1", parents: ["unloaded-parent"] },
    ]);

    const res = computeBranchHighlight(rows, { sha: "a2", name: "ALW-396" });
    const a1Hl = res.bySha.get("a1")!;
    expect(a1Hl.commitLit).toBe(true);
    expect(a1Hl.outgoingLit.has(0)).toBe(true);
  });

  it("returns an empty highlight set if target sha is not in rows", () => {
    const rows = buildRows([{ sha: "m0", parents: [] }]);
    const res = computeBranchHighlight(rows, { sha: "missing", name: "ghost" });
    expect(res.commits.size).toBe(0);
    expect(res.bySha.get("m0")?.commitLit).toBe(false);
  });
});
