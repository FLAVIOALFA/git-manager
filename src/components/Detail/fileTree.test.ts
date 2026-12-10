import { describe, expect, it } from "vitest";
import { buildCompactFileTree, splitFilePath } from "./fileTree";

const f = (path: string) => ({ path });

describe("buildCompactFileTree", () => {
  it("compacts single-child folder chains and branches at sibling folders/files", () => {
    const tree = buildCompactFileTree([
      f("src/_v2/modules/alignworks/ProfilePage.tsx"),
      f("src/_v2/modules/alignworks/routes.tsx"),
      f("src/_v2/modules/alignworks/components/Achievements/Card.tsx"),
      f("src/_v2/modules/alignworks/components/Achievements/assets/badge1.svg"),
      f("src/_v2/modules/alignworks/components/Achievements/assets/badge2.svg"),
      f("src/_v2/modules/alignworks/pages/AchievementsPage.tsx"),
    ]);

    expect(tree).toHaveLength(1);
    const root = tree[0];
    expect(root.kind).toBe("folder");
    if (root.kind !== "folder") return;

    expect(root.name).toBe("src/_v2/modules/alignworks");
    expect(root.fileCount).toBe(6);

    // Folders come first (sorted A-Z), then files (sorted A-Z)
    expect(root.children.map((c) => `${c.kind}:${c.name}`)).toEqual([
      "folder:components/Achievements",
      "folder:pages",
      "file:ProfilePage.tsx",
      "file:routes.tsx",
    ]);

    const ach = root.children[0];
    expect(ach.kind).toBe("folder");
    if (ach.kind === "folder") {
      expect(ach.fileCount).toBe(3);
      expect(ach.children.map((c) => `${c.kind}:${c.name}`)).toEqual([
        "folder:assets",
        "file:Card.tsx",
      ]);
      const assets = ach.children[0];
      if (assets.kind === "folder") {
        expect(assets.fileCount).toBe(2);
        expect(assets.allFiles.map((x) => x.path)).toEqual([
          "src/_v2/modules/alignworks/components/Achievements/assets/badge1.svg",
          "src/_v2/modules/alignworks/components/Achievements/assets/badge2.svg",
        ]);
      }
    }
  });

  it("keeps root-level files without folder wrappers", () => {
    const tree = buildCompactFileTree([f("README.md"), f("package.json")]);
    expect(tree.map((n) => `${n.kind}:${n.name}`)).toEqual([
      "file:package.json",
      "file:README.md",
    ]);
  });

  it("splits directory and filename cleanly", () => {
    expect(splitFilePath("a/b/c.ts")).toEqual({ dir: "a/b/", base: "c.ts" });
    expect(splitFilePath("root.ts")).toEqual({ dir: "", base: "root.ts" });
  });
});
