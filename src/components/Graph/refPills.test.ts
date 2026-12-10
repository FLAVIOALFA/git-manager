import { describe, expect, it } from "vitest";
import type { RefInfo } from "../../api/types";
import { buildRefPills } from "./refPills";

const r = (name: string, kind: RefInfo["kind"], is_head = false): RefInfo => ({
  name,
  kind,
  sha: "abc1234",
  is_head,
});

describe("buildRefPills", () => {
  it("merges a local branch and its matching origin remote into a single synced pill", () => {
    const pills = buildRefPills([
      r("origin/pack/alw-397-iteration-9", "remote"),
      r("pack/alw-397-iteration-9", "local", true),
    ]);
    expect(pills).toHaveLength(1);
    expect(pills[0].primary.name).toBe("pack/alw-397-iteration-9");
    expect(pills[0].displayName).toBe("pack/alw-397-iteration-9");
    expect(pills[0].syncedRemotes.map((x) => x.name)).toEqual([
      "origin/pack/alw-397-iteration-9",
    ]);
    expect(pills[0].remoteNames).toEqual(["origin"]);
  });

  it("strips origin/ prefix from remote-only origin branches while keeping non-origin prefixes", () => {
    const pills = buildRefPills([
      r("origin/pack/RB2-2507", "remote"),
      r("upstream/pack/RB2-2507", "remote"),
    ]);
    expect(pills).toHaveLength(2);
    expect(pills[0].displayName).toBe("pack/RB2-2507");
    expect(pills[0].primary.name).toBe("origin/pack/RB2-2507");
    expect(pills[0].remoteNames).toEqual(["origin"]);

    expect(pills[1].displayName).toBe("upstream/pack/RB2-2507");
    expect(pills[1].remoteNames).toEqual(["upstream"]);
  });

  it("merges multiple matching remotes into the same local pill and frees slots for tags", () => {
    const pills = buildRefPills([
      r("v1.0", "tag"),
      r("origin/main", "remote"),
      r("upstream/main", "remote"),
      r("main", "local", true),
    ]);
    expect(pills).toHaveLength(2);
    expect(pills[0].primary.name).toBe("main");
    expect(pills[0].remoteNames).toEqual(["origin", "upstream"]);
    expect(pills[1].primary.name).toBe("v1.0");
  });

  it("keeps local-only branches with empty syncedRemotes", () => {
    const pills = buildRefPills([r("feat/local-only", "local")]);
    expect(pills).toHaveLength(1);
    expect(pills[0].syncedRemotes).toEqual([]);
    expect(pills[0].displayName).toBe("feat/local-only");
  });
});
