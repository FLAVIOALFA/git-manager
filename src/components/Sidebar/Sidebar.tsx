import { useEffect, useMemo, useState } from "react";
import type { RefInfo, RefKind } from "../../api/types";
import { useRepoStore } from "../../store/useRepoStore";
import { buildRefTree, filterRefTree, type RefNode } from "./refTree";

const SECTIONS: { title: string; kind: RefKind }[] = [
  { title: "LOCAL", kind: "local" },
  { title: "REMOTE", kind: "remote" },
  { title: "TAGS", kind: "tag" },
];

/** Keys of every folder on the path to the HEAD leaf, so the current branch is visible. */
function headFolders(refs: RefInfo[]): string[] {
  const head = refs.find((r) => r.is_head && r.kind === "local");
  if (!head) return [];
  const parts = head.name.split("/").slice(0, -1);
  return parts.map((_, i) => `local:${parts.slice(0, i + 1).join("/")}`);
}

function Tree({
  nodes,
  prefix,
  kind,
  depth,
  forceOpen,
  open,
  toggle,
  onPick,
}: {
  nodes: RefNode[];
  prefix: string;
  kind: RefKind;
  depth: number;
  forceOpen: boolean;
  open: Set<string>;
  toggle: (key: string) => void;
  onPick: (name: string) => void;
}) {
  return (
    <ul className="ref-list">
      {nodes.map((n) => {
        const path = prefix ? `${prefix}/${n.label}` : n.label;
        const indent = { paddingLeft: 8 + depth * 12 };
        if (n.fullName !== undefined) {
          return (
            <li key={path}>
              <button
                className={`ref-item${n.isHead ? " head" : ""}`}
                style={indent}
                title={n.fullName}
                onClick={() => onPick(n.fullName!)}
              >
                <span className="ref-label">{n.label}</span>
                {n.isHead && <span className="head-mark">✓</span>}
              </button>
            </li>
          );
        }
        const key = `${kind}:${path}`;
        const isOpen = forceOpen || open.has(key);
        return (
          <li key={path}>
            <button className="ref-folder" style={indent} aria-expanded={isOpen} onClick={() => toggle(key)}>
              <span className="caret">{isOpen ? "▾" : "▸"}</span>
              <span>{n.label}</span>
            </button>
            {isOpen && (
              <Tree
                nodes={n.children}
                prefix={path}
                kind={kind}
                depth={depth + 1}
                forceOpen={forceOpen}
                open={open}
                toggle={toggle}
                onPick={onPick}
              />
            )}
          </li>
        );
      })}
    </ul>
  );
}

export default function Sidebar() {
  const refs = useRepoStore((s) => s.refs);
  const filter = useRepoStore((s) => s.filter);
  const setFilter = useRepoStore((s) => s.setFilter);
  const jumpToRef = useRepoStore((s) => s.jumpToRef);
  const [open, setOpen] = useState<Set<string>>(() => new Set(headFolders(refs)));
  const [collapsed, setCollapsed] = useState<Set<RefKind>>(new Set());

  // Open the HEAD branch's folders whenever a new refs list arrives (adds only; never closes).
  useEffect(() => {
    const keys = headFolders(refs);
    setOpen((prev) => (keys.every((k) => prev.has(k)) ? prev : new Set([...prev, ...keys])));
  }, [refs]);

  const sections = useMemo(
    () =>
      SECTIONS.map((sec) => {
        const own = refs.filter((r) => r.kind === sec.kind);
        const tree = buildRefTree(own);
        return { ...sec, count: own.length, tree: filterRefTree(tree, filter) };
      }),
    [refs, filter],
  );

  const toggle = (key: string) =>
    setOpen((prev) => {
      const next = new Set(prev);
      if (!next.delete(key)) next.add(key);
      return next;
    });

  const searching = filter.trim() !== "";

  return (
    <aside className="sidebar">
      <input
        className="sidebar-search"
        placeholder="Filtrar ramas y tags"
        aria-label="Filtrar ramas y tags"
        value={filter}
        onChange={(e) => setFilter(e.target.value)}
      />
      {sections.map((sec) => {
        const isCollapsed = collapsed.has(sec.kind);
        return (
          <section key={sec.kind} data-testid={`section-${sec.title}`} aria-label={sec.title}>
            <button
              className="section-header"
              aria-expanded={!isCollapsed}
              onClick={() =>
                setCollapsed((prev) => {
                  const next = new Set(prev);
                  if (!next.delete(sec.kind)) next.add(sec.kind);
                  return next;
                })
              }
            >
              <span className="caret">{isCollapsed ? "▸" : "▾"}</span>
              <span>{sec.title}</span>
              <span className="count" data-testid="count">
                {sec.count}
              </span>
            </button>
            {!isCollapsed && (
              <Tree
                nodes={sec.tree}
                prefix=""
                kind={sec.kind}
                depth={0}
                forceOpen={searching}
                open={open}
                toggle={toggle}
                onPick={(name) => void jumpToRef(name)}
              />
            )}
          </section>
        );
      })}
    </aside>
  );
}
