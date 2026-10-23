import type { RefInfo, RefKind } from "../../api/types";

export interface RefNode {
  label: string;
  fullName?: string;
  sha?: string;
  kind?: RefKind;
  isHead?: boolean;
  children: RefNode[];
}

function sortNodes(nodes: RefNode[]) {
  // Folders first, then leaves, each alphabetical.
  nodes.sort((a, b) => {
    const fa = a.fullName === undefined ? 0 : 1;
    const fb = b.fullName === undefined ? 0 : 1;
    return fa - fb || a.label.localeCompare(b.label);
  });
  for (const n of nodes) sortNodes(n.children);
}

/** Groups refs by `/`. Remote names (`origin/...`) naturally become the first folder level. */
export function buildRefTree(refs: RefInfo[]): RefNode[] {
  const roots: RefNode[] = [];
  for (const ref of refs) {
    const parts = ref.name.split("/");
    let level = roots;
    parts.forEach((part, i) => {
      const last = i === parts.length - 1;
      let node = last
        ? undefined
        : level.find((n) => n.label === part && n.fullName === undefined);
      if (!node) {
        node = { label: part, children: [] };
        level.push(node);
      }
      if (last) {
        node.fullName = ref.name;
        node.sha = ref.sha;
        node.kind = ref.kind;
        node.isHead = ref.is_head;
      }
      level = node.children;
    });
  }
  sortNodes(roots);
  return roots;
}

/** Case-insensitive; keeps the ancestors of matches. A matching folder keeps its whole subtree. */
export function filterRefTree(nodes: RefNode[], query: string): RefNode[] {
  const q = query.trim().toLowerCase();
  if (!q) return nodes;
  const walk = (list: RefNode[]): RefNode[] => {
    const out: RefNode[] = [];
    for (const n of list) {
      const self = n.label.toLowerCase().includes(q) || (n.fullName?.toLowerCase().includes(q) ?? false);
      if (n.children.length === 0) {
        if (self) out.push(n);
        continue;
      }
      const kids = walk(n.children);
      if (kids.length > 0) out.push({ ...n, children: kids });
      else if (self) out.push(n);
    }
    return out;
  };
  return walk(nodes);
}
