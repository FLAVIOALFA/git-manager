import type { GraphRowDto } from "../../api/types";

export interface HighlightTarget {
  sha: string;
  name: string;
}

export interface RowHighlight {
  /** True when the commit node & row belong to the causal tree. */
  commitLit: boolean;
  /** True when this row is the hovered/pinned target commit itself. */
  isTarget: boolean;
  /** Incoming lane indices that belong to highlighted edges. */
  incomingLit: Set<number>;
  /** Outgoing lane indices that belong to highlighted edges. */
  outgoingLit: Set<number>;
  /** Through lane indices that belong to highlighted edges. */
  throughLit: Set<number>;
}

export interface GraphHighlightResult {
  target: HighlightTarget;
  /** All commit SHAs in ancestors(target) ∪ descendants(target). */
  commits: Set<string>;
  /** Per-SHA highlight breakdown for SVG segments and row dimming. */
  bySha: Map<string, RowHighlight>;
}

interface ActiveLane {
  targetSha: string;
  childShas: Set<string>;
}

/**
 * Computes the causal tree (ancestors ∪ descendants) for `target.sha` over
 * the loaded `rows` (in top-down topological order) and determines which
 * `incoming`, `outgoing`, and `through` lane segments on each row belong to
 * highlighted edges.
 *
 * Complexity: O(N + E) in the number of loaded rows.
 */
export function computeBranchHighlight(
  rows: GraphRowDto[],
  target: HighlightTarget,
): GraphHighlightResult {
  const byCommitSha = new Map<string, GraphRowDto>();
  const childrenMap = new Map<string, string[]>();

  for (const r of rows) {
    const sha = r.commit.sha;
    byCommitSha.set(sha, r);
    for (const parent of r.commit.parents) {
      let list = childrenMap.get(parent);
      if (!list) {
        list = [];
        childrenMap.set(parent, list);
      }
      list.push(sha);
    }
  }

  // 1. Ancestors (walk down via parents)
  const ancestors = new Set<string>();
  if (byCommitSha.has(target.sha)) {
    ancestors.add(target.sha);
    const queue: string[] = [target.sha];
    let head = 0;
    while (head < queue.length) {
      const cur = queue[head++];
      const dto = byCommitSha.get(cur);
      if (!dto) continue;
      for (const p of dto.commit.parents) {
        if (!ancestors.has(p) && byCommitSha.has(p)) {
          ancestors.add(p);
          queue.push(p);
        }
      }
    }
  }

  // 2. Descendants (walk up via children)
  const descendants = new Set<string>();
  if (byCommitSha.has(target.sha)) {
    descendants.add(target.sha);
    const queue: string[] = [target.sha];
    let head = 0;
    while (head < queue.length) {
      const cur = queue[head++];
      const kids = childrenMap.get(cur);
      if (!kids) continue;
      for (const kid of kids) {
        if (!descendants.has(kid)) {
          descendants.add(kid);
          queue.push(kid);
        }
      }
    }
  }

  // Union of ancestors and descendants
  const commits = new Set<string>(ancestors);
  for (const d of descendants) commits.add(d);

  // An edge (child -> parent) is lit when both endpoints are in `commits`,
  // or when `parent` is beyond the currently loaded page and `child` is an
  // ancestor (all parents of an ancestor are guaranteed ancestors too).
  const isEdgeLit = (childSha: string, parentSha: string): boolean => {
    if (!commits.has(childSha)) return false;
    if (byCommitSha.has(parentSha)) return commits.has(parentSha);
    return ancestors.has(childSha);
  };

  // 3. Replay deterministic lane assignment from `src-tauri/src/graph/layout.rs`
  //    so each `incoming`, `outgoing`, and `through` lane maps to its active edges.
  const lanes: Array<ActiveLane | null> = [];
  const freeSlot = (): number => {
    const idx = lanes.findIndex((l) => l === null);
    if (idx >= 0) return idx;
    lanes.push(null);
    return lanes.length - 1;
  };

  const bySha = new Map<string, RowHighlight>();

  for (const dto of rows) {
    const sha = dto.commit.sha;
    const parents = dto.commit.parents;
    const lane = dto.row.lane;

    const incomingLit = new Set<number>();
    const outgoingLit = new Set<number>();
    const throughLit = new Set<number>();

    // Incoming: lanes waiting for `sha`
    for (let i = 0; i < lanes.length; i++) {
      const slot = lanes[i];
      if (slot && slot.targetSha === sha) {
        if (commits.has(sha)) {
          for (const ch of slot.childShas) {
            if (commits.has(ch)) {
              incomingLit.add(i);
              break;
            }
          }
        }
        lanes[i] = null;
      }
    }

    // Through: all other occupied lanes (computed before opening parent lanes)
    for (let i = 0; i < lanes.length; i++) {
      const slot = lanes[i];
      if (!slot || i === lane) continue;
      for (const ch of slot.childShas) {
        if (isEdgeLit(ch, slot.targetSha)) {
          throughLit.add(i);
          break;
        }
      }
    }

    // Outgoing: parents
    if (parents.length > 0) {
      const firstParent = parents[0];
      while (lanes.length <= lane) lanes.push(null);
      lanes[lane] = { targetSha: firstParent, childShas: new Set([sha]) };
      if (isEdgeLit(sha, firstParent)) {
        outgoingLit.add(lane);
      }
    }

    for (let pIdx = 1; pIdx < parents.length; pIdx++) {
      const parent = parents[pIdx];
      const existing = lanes.findIndex((l) => l !== null && l.targetSha === parent);
      if (existing >= 0) {
        lanes[existing]!.childShas.add(sha);
        if (isEdgeLit(sha, parent)) {
          outgoingLit.add(existing);
        }
      } else {
        const slotIdx = freeSlot();
        lanes[slotIdx] = { targetSha: parent, childShas: new Set([sha]) };
        if (isEdgeLit(sha, parent)) {
          outgoingLit.add(slotIdx);
        }
      }
    }

    while (lanes.length > 0 && lanes[lanes.length - 1] === null) {
      lanes.pop();
    }

    bySha.set(sha, {
      commitLit: commits.has(sha),
      isTarget: sha === target.sha,
      incomingLit,
      outgoingLit,
      throughLit,
    });
  }

  return { target, commits, bySha };
}
