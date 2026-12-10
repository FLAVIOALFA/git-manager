import type { RefInfo } from "../../api/types";

export interface RefPill {
  /** Primary ref (local branch when synced, otherwise the standalone ref). */
  primary: RefInfo;
  /** Matching remote refs pointing to the same commit (non-empty only for local branches). */
  syncedRemotes: RefInfo[];
  /** Label rendered inside the pill (strips "origin/" for remote-only origin branches). */
  displayName: string;
  /** Remote names associated with this pill (e.g. ["origin"]). */
  remoteNames: string[];
}

export function parseRemoteRef(name: string): { remote: string; branch: string } | null {
  const idx = name.indexOf("/");
  if (idx <= 0 || idx === name.length - 1) return null;
  return { remote: name.slice(0, idx), branch: name.slice(idx + 1) };
}

/**
 * Groups refs on a single commit into visual pills:
 * - Matching local + remote refs (e.g. `pack/foo` + `origin/pack/foo`) merge into one pill.
 * - Remote-only `origin/<branch>` pills omit the redundant `origin/` prefix in `displayName`
 *   (non-origin remotes like `upstream/<branch>` keep their prefix).
 * - Order: HEAD first, then local, then remote-only, then tag.
 */
export function buildRefPills(refs: RefInfo[]): RefPill[] {
  const sorted = [...refs].sort((a, b) => {
    if (a.is_head !== b.is_head) return a.is_head ? -1 : 1;
    const rank = { local: 0, remote: 1, tag: 2 };
    return rank[a.kind] - rank[b.kind];
  });

  const localNames = new Set(sorted.filter((r) => r.kind === "local").map((r) => r.name));
  const syncedByLocal = new Map<string, RefInfo[]>();
  const matchedRemotes = new Set<string>();

  for (const r of sorted) {
    if (r.kind !== "remote") continue;
    const parsed = parseRemoteRef(r.name);
    if (!parsed) continue;
    if (localNames.has(parsed.branch)) {
      const list = syncedByLocal.get(parsed.branch) ?? [];
      list.push(r);
      syncedByLocal.set(parsed.branch, list);
      matchedRemotes.add(r.name);
    }
  }

  const pills: RefPill[] = [];
  for (const r of sorted) {
    if (r.kind === "remote" && matchedRemotes.has(r.name)) {
      continue;
    }
    if (r.kind === "local") {
      const syncedRemotes = syncedByLocal.get(r.name) ?? [];
      const remoteNames = syncedRemotes
        .map((rem) => parseRemoteRef(rem.name)?.remote)
        .filter((x): x is string => Boolean(x));
      pills.push({
        primary: r,
        syncedRemotes,
        displayName: r.name,
        remoteNames,
      });
    } else if (r.kind === "remote") {
      const parsed = parseRemoteRef(r.name);
      const displayName = parsed && parsed.remote === "origin" ? parsed.branch : r.name;
      pills.push({
        primary: r,
        syncedRemotes: [],
        displayName,
        remoteNames: parsed ? [parsed.remote] : [],
      });
    } else {
      pills.push({
        primary: r,
        syncedRemotes: [],
        displayName: r.name,
        remoteNames: [],
      });
    }
  }

  return pills;
}
