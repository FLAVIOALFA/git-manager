import { describe, expect, it } from "vitest";
import type { RefInfo } from "../../api/types";
import { buildRefTree, filterRefTree } from "./refTree";

const ref = (name: string, kind: RefInfo["kind"] = "local", is_head = false): RefInfo => ({
  name,
  kind,
  sha: "a".repeat(40),
  is_head,
});

describe("buildRefTree", () => {
  it("groups pack/* in a folder and keeps main as a leaf (folders first)", () => {
    const tree = buildRefTree([ref("main", "local", true), ref("pack/RB2-1"), ref("pack/RB2-2")]);
    expect(tree.map((n) => n.label)).toEqual(["pack", "main"]);
    const pack = tree[0];
    expect(pack.fullName).toBeUndefined();
    expect(pack.children.map((c) => c.label)).toEqual(["RB2-1", "RB2-2"]);
    expect(pack.children[0].fullName).toBe("pack/RB2-1");
    expect(tree[1]).toMatchObject({ fullName: "main", isHead: true, kind: "local", children: [] });
  });

  it("nests remote refs by remote name first: origin > alw > x", () => {
    const tree = buildRefTree([ref("origin/alw/x", "remote"), ref("origin/main", "remote")]);
    expect(tree).toHaveLength(1);
    expect(tree[0].label).toBe("origin");
    const alw = tree[0].children[0];
    expect(alw.label).toBe("alw");
    expect(alw.children[0]).toMatchObject({ label: "x", fullName: "origin/alw/x" });
    expect(tree[0].children[1]).toMatchObject({ label: "main", fullName: "origin/main" });
  });
});

describe("filterRefTree", () => {
  const tree = buildRefTree([ref("main"), ref("pack/RB2-1"), ref("pack/other"), ref("pack/RB2-2")]);

  it("keeps ancestors of matches, case-insensitively", () => {
    const out = filterRefTree(tree, "rb2");
    expect(out.map((n) => n.label)).toEqual(["pack"]);
    expect(out[0].children.map((c) => c.label)).toEqual(["RB2-1", "RB2-2"]);
  });

  it("returns everything for an empty query and nothing for no match", () => {
    expect(filterRefTree(tree, "  ")).toBe(tree);
    expect(filterRefTree(tree, "zzz")).toEqual([]);
  });

  it("keeps the whole subtree of a matching folder", () => {
    expect(filterRefTree(tree, "PACK")[0].children).toHaveLength(3);
  });
});
