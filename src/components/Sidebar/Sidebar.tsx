import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import * as api from "../../api/git";
import type { RefInfo, RefKind } from "../../api/types";
import { favoriteBranchKey, useRepoStore } from "../../store/useRepoStore";
import { endBranchDrag, getActiveDrag, readDroppedBranch } from "../Graph/branchDrag";
import CommitContextMenu, { type CommitContextMenuTarget } from "../Graph/CommitContextMenu";
import CreateBranchPopover from "../Graph/CreateBranchPopover";
import DeleteBranchModal from "../Graph/DeleteBranchModal";
import {
  ChevronDownIcon,
  ChevronRightIcon,
  CloseIcon,
  ExternalLinkIcon,
  FolderIcon,
  FolderOpenIcon,
  HeadIcon,
  LocalBranchIcon,
  PlusIcon,
  PullRequestIcon,
  RefreshIcon,
  RemoteBranchIcon,
  SearchIcon,
  StarIcon,
  StashIcon,
  TagIcon,
} from "../Graph/GraphIcons";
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

function KindIcon({ kind, isHead }: { kind: RefKind; isHead?: boolean }) {
  if (isHead) return <HeadIcon size={14} className="sb-ico sb-ico-head" />;
  if (kind === "remote") return <RemoteBranchIcon size={13.5} className="sb-ico sb-ico-remote" />;
  if (kind === "tag") return <TagIcon size={13} className="sb-ico sb-ico-tag" />;
  return <LocalBranchIcon size={13.5} className="sb-ico sb-ico-local" />;
}

interface BranchRowProps {
  label: string;
  fullName: string;
  sha: string;
  kind: RefKind;
  isHead?: boolean;
  paddingLeft: number;
  isFavorite: boolean;
  isDragging: boolean;
  isDropHover: boolean;
  onPick: (name: string) => void;
  onDoubleClick: (name: string, kind: RefKind, isHead?: boolean) => void;
  onToggleFavorite: (kind: RefKind, name: string) => void;
  onContextMenu: (e: React.MouseEvent, ref: RefInfo) => void;
  onPointerDragStart: (e: React.PointerEvent, source: { name: string; kind: RefKind }) => void;
  onDragHoverChange: (targetKey: string | null) => void;
  onDropBranch: (
    source: { name: string; kind: RefKind },
    targetName: string,
    targetKind: RefKind,
    x: number,
    y: number,
  ) => void;
}

function BranchRow({
  label,
  fullName,
  sha,
  kind,
  isHead,
  paddingLeft,
  isFavorite,
  isDragging,
  isDropHover,
  onPick,
  onDoubleClick,
  onToggleFavorite,
  onContextMenu,
  onPointerDragStart,
  onDragHoverChange,
  onDropBranch,
}: BranchRowProps) {
  const isBranchKind = kind === "local" || kind === "remote";
  const refInfo: RefInfo = { name: fullName, kind, sha, is_head: Boolean(isHead) };
  const rowKey = `${kind}:${fullName}`;

  return (
    <div className={`ref-row${isFavorite ? " is-favorite" : ""}`}>
      <button
        className={`ref-item${isHead ? " head" : ""}${isDragging ? " is-dragging" : ""}${isDropHover ? " ref-drop-hover" : ""}${isBranchKind ? " has-star" : ""}`}
        style={{ paddingLeft }}
        data-drop-branch={isBranchKind ? fullName : undefined}
        data-drop-kind={isBranchKind ? kind : undefined}
        title={
          isBranchKind
            ? `${fullName} — Click to jump, double-click to checkout, right-click for actions, drag onto another branch to Merge / Rebase / PR`
            : `${fullName} — Click to jump, right-click for actions`
        }
        onClick={() => onPick(fullName)}
        onDoubleClick={() => {
          if (isBranchKind) onDoubleClick(fullName, kind, isHead);
        }}
        onContextMenu={(e) => onContextMenu(e, refInfo)}
        onPointerDown={(e) => {
          if (!isBranchKind || e.button !== 0) return;
          onPointerDragStart(e, { name: fullName, kind });
        }}
        onDragOver={(e) => {
          if (!isBranchKind) return;
          const dragging = getActiveDrag();
          if (dragging && dragging.name === fullName) return;
          e.preventDefault();
          e.dataTransfer.dropEffect = "move";
          onDragHoverChange(rowKey);
        }}
        onDragLeave={(e) => {
          if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
          onDragHoverChange(null);
        }}
        onDrop={(e) => {
          onDragHoverChange(null);
          if (!isBranchKind) return;
          e.preventDefault();
          const source = readDroppedBranch(e);
          endBranchDrag();
          if (!source || source.name === fullName) return;
          onDropBranch(source, fullName, kind, e.clientX, e.clientY);
        }}
      >
        <KindIcon kind={kind} isHead={isHead} />
        <span className="ref-label">{label}</span>
        {isHead && <span className="sr-only">✓</span>}
      </button>
      {isBranchKind && (
        <button
          type="button"
          className={`ref-star-btn${isFavorite ? " active" : ""}`}
          title={isFavorite ? `Quitar ${fullName} de favoritas` : `Agregar ${fullName} a favoritas`}
          aria-label={isFavorite ? "Quitar de favoritas" : "Marcar como favorita"}
          aria-pressed={isFavorite}
          onClick={(e) => {
            e.stopPropagation();
            onToggleFavorite(kind, fullName);
          }}
        >
          <StarIcon size={12.5} filled={isFavorite} />
        </button>
      )}
    </div>
  );
}

function Tree({
  nodes,
  prefix,
  kind,
  depth,
  forceOpen,
  open,
  favoriteSet,
  draggingKey,
  dropHoverKey,
  toggle,
  onPick,
  onDoubleClick,
  onToggleFavorite,
  onContextMenu,
  onPointerDragStart,
  onDragHoverChange,
  onDropBranch,
}: {
  nodes: RefNode[];
  prefix: string;
  kind: RefKind;
  depth: number;
  forceOpen: boolean;
  open: Set<string>;
  favoriteSet: Set<string>;
  draggingKey: string | null;
  dropHoverKey: string | null;
  toggle: (key: string) => void;
  onPick: (name: string) => void;
  onDoubleClick: (name: string, kind: RefKind, isHead?: boolean) => void;
  onToggleFavorite: (kind: RefKind, name: string) => void;
  onContextMenu: (e: React.MouseEvent, ref: RefInfo) => void;
  onPointerDragStart: (e: React.PointerEvent, source: { name: string; kind: RefKind }) => void;
  onDragHoverChange: (targetKey: string | null) => void;
  onDropBranch: (
    source: { name: string; kind: RefKind },
    targetName: string,
    targetKind: RefKind,
    x: number,
    y: number,
  ) => void;
}) {
  return (
    <ul className="ref-list">
      {nodes.map((n) => {
        const path = prefix ? `${prefix}/${n.label}` : n.label;
        const paddingLeft = 10 + depth * 12;
        if (n.fullName !== undefined) {
          const fullName = n.fullName;
          const rowKey = `${kind}:${fullName}`;
          const isFavorite = favoriteSet.has(favoriteBranchKey(kind, fullName));
          return (
            <li key={path}>
              <BranchRow
                label={n.label}
                fullName={fullName}
                sha={n.sha ?? ""}
                kind={kind}
                isHead={n.isHead}
                paddingLeft={paddingLeft}
                isFavorite={isFavorite}
                isDragging={draggingKey === rowKey}
                isDropHover={dropHoverKey === rowKey}
                onPick={onPick}
                onDoubleClick={onDoubleClick}
                onToggleFavorite={onToggleFavorite}
                onContextMenu={onContextMenu}
                onPointerDragStart={onPointerDragStart}
                onDragHoverChange={onDragHoverChange}
                onDropBranch={onDropBranch}
              />
            </li>
          );
        }
        const key = `${kind}:${path}`;
        const isOpen = forceOpen || open.has(key);
        return (
          <li key={path}>
            <button
              className="ref-folder"
              style={{ paddingLeft }}
              data-drop-folder={!isOpen ? key : undefined}
              aria-expanded={isOpen}
              onClick={() => toggle(key)}
            >
              <span className="caret">
                {isOpen ? <ChevronDownIcon size={12} /> : <ChevronRightIcon size={12} />}
              </span>
              {isOpen ? (
                <FolderOpenIcon size={13.5} className="sb-folder-ico" />
              ) : (
                <FolderIcon size={13.5} className="sb-folder-ico" />
              )}
              <span className="ref-folder-name">{n.label}</span>
            </button>
            {isOpen && (
              <Tree
                nodes={n.children}
                prefix={path}
                kind={kind}
                depth={depth + 1}
                forceOpen={forceOpen}
                open={open}
                favoriteSet={favoriteSet}
                draggingKey={draggingKey}
                dropHoverKey={dropHoverKey}
                toggle={toggle}
                onPick={onPick}
                onDoubleClick={onDoubleClick}
                onToggleFavorite={onToggleFavorite}
                onContextMenu={onContextMenu}
                onPointerDragStart={onPointerDragStart}
                onDragHoverChange={onDragHoverChange}
                onDropBranch={onDropBranch}
              />
            )}
          </li>
        );
      })}
    </ul>
  );
}

interface SidebarProps {
  width?: number;
}

export default function Sidebar({ width }: SidebarProps) {
  const refs = useRepoStore((s) => s.refs);
  const rows = useRepoStore((s) => s.rows);
  const stashes = useRepoStore((s) => s.stashes);
  const pullRequests = useRepoStore((s) => s.pullRequests);
  const prLoading = useRepoStore((s) => s.prLoading);
  const filter = useRepoStore((s) => s.filter);
  const setFilter = useRepoStore((s) => s.setFilter);
  const jumpToRef = useRepoStore((s) => s.jumpToRef);
  const runCheckout = useRepoStore((s) => s.runCheckout);
  const runDeleteBranch = useRepoStore((s) => s.runDeleteBranch);
  const runAction = useRepoStore((s) => s.runAction);
  const setDropAction = useRepoStore((s) => s.setDropAction);
  const openPrModal = useRepoStore((s) => s.openPrModal);
  const refreshPullRequests = useRepoStore((s) => s.refreshPullRequests);
  const favoriteBranches = useRepoStore((s) => s.favoriteBranches);
  const toggleFavoriteBranch = useRepoStore((s) => s.toggleFavoriteBranch);
  const repo = useRepoStore((s) => s.repo);

  const [open, setOpen] = useState<Set<string>>(() => new Set(headFolders(refs)));
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [dropHoverKey, setDropHoverKey] = useState<string | null>(null);
  const [pointerDrag, setPointerDrag] = useState<{
    source: { name: string; kind: RefKind };
    x: number;
    y: number;
    target: { name: string; kind: RefKind } | null;
  } | null>(null);
  const suppressClickRef = useRef(false);
  const folderExpandTimerRef = useRef<{ key: string; id: number } | null>(null);
  const [ctxMenu, setCtxMenu] = useState<CommitContextMenuTarget | null>(null);
  const [branchPopover, setBranchPopover] = useState<{ sha: string; label: string } | null>(null);
  const [deleteConfirmBranch, setDeleteConfirmBranch] = useState<string | null>(null);

  useEffect(() => {
    const keys = headFolders(refs);
    setOpen((prev) => (keys.every((k) => prev.has(k)) ? prev : new Set([...prev, ...keys])));
  }, [refs]);

  const favoriteSet = useMemo(() => new Set(favoriteBranches), [favoriteBranches]);

  const existingFavorites = useMemo(() => {
    if (favoriteSet.size === 0) return [];
    return refs
      .filter((r) => (r.kind === "local" || r.kind === "remote") && favoriteSet.has(favoriteBranchKey(r.kind, r.name)))
      .sort((a, b) => a.name.localeCompare(b.name) || a.kind.localeCompare(b.kind));
  }, [refs, favoriteSet]);

  const filteredFavorites = useMemo(() => {
    const q = filter.trim().toLowerCase();
    if (!q) return existingFavorites;
    return existingFavorites.filter((r) => r.name.toLowerCase().includes(q));
  }, [existingFavorites, filter]);

  const sections = useMemo(
    () =>
      SECTIONS.map((sec) => {
        const own = refs.filter((r) => r.kind === sec.kind);
        const tree = buildRefTree(own);
        return { ...sec, count: own.length, tree: filterRefTree(tree, filter) };
      }),
    [refs, filter],
  );

  const filteredPrs = useMemo(() => {
    const q = filter.trim().toLowerCase();
    if (!q) return pullRequests;
    return pullRequests.filter(
      (pr) =>
        pr.title.toLowerCase().includes(q) ||
        pr.head_branch.toLowerCase().includes(q) ||
        `#${pr.number}`.includes(q),
    );
  }, [pullRequests, filter]);

  const toggle = (key: string) =>
    setOpen((prev) => {
      const next = new Set(prev);
      if (!next.delete(key)) next.add(key);
      return next;
    });

  const toggleSection = (key: string) =>
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (!next.delete(key)) next.add(key);
      return next;
    });

  const handleRefContextMenu = useCallback(
    (e: React.MouseEvent, ref: RefInfo) => {
      e.preventDefault();
      e.stopPropagation();
      const loadedRow = rows.find((r) => r.commit.sha === ref.sha);
      setCtxMenu({
        x: e.clientX,
        y: e.clientY,
        sha: ref.sha,
        headerSubtitle: loadedRow?.commit.subject ?? ref.name,
        refs: [ref],
        jumpOnPin: true,
      });
    },
    [rows],
  );

  const handleDropBranch = useCallback(
    (
      source: { name: string; kind: RefKind },
      targetName: string,
      targetKind: RefKind,
      x: number,
      y: number,
    ) => {
      setDropAction({
        source: source.name,
        sourceKind: source.kind,
        target: targetName,
        targetKind,
        x,
        y,
      });
    },
    [setDropAction],
  );

  const handleDoubleClick = useCallback(
    (name: string, kind: RefKind, isHead?: boolean) => {
      if (!isHead) void runCheckout(name, kind === "remote");
    },
    [runCheckout],
  );

  const handlePick = useCallback(
    (name: string) => {
      if (suppressClickRef.current) {
        suppressClickRef.current = false;
        return;
      }
      void jumpToRef(name);
    },
    [jumpToRef],
  );

  const clearFolderExpandTimer = useCallback(() => {
    if (folderExpandTimerRef.current !== null) {
      window.clearTimeout(folderExpandTimerRef.current.id);
      folderExpandTimerRef.current = null;
    }
  }, []);

  const handlePointerDragStart = useCallback(
    (e: React.PointerEvent, source: { name: string; kind: RefKind }) => {
      const startX = e.clientX;
      const startY = e.clientY;
      let dragging = false;
      let latestTarget: { name: string; kind: RefKind } | null = null;

      const findTarget = (x: number, y: number): { name: string; kind: RefKind } | null => {
        if (typeof document.elementFromPoint !== "function") return null;
        const el = document.elementFromPoint(x, y);
        const folderEl = el?.closest<HTMLElement>("[data-drop-folder]");
        if (folderEl) {
          const folderKey = folderEl.dataset.dropFolder;
          if (folderKey && folderExpandTimerRef.current?.key !== folderKey) {
            clearFolderExpandTimer();
            const id = window.setTimeout(() => {
              setOpen((prev) => (prev.has(folderKey) ? prev : new Set([...prev, folderKey])));
              folderExpandTimerRef.current = null;
            }, 420);
            folderExpandTimerRef.current = { key: folderKey, id };
          }
        } else {
          clearFolderExpandTimer();
        }
        const dropEl = el?.closest<HTMLElement>("[data-drop-branch]");
        if (!dropEl) return null;
        const name = dropEl.dataset.dropBranch;
        const kind = dropEl.dataset.dropKind as RefKind | undefined;
        if (!name || (kind !== "local" && kind !== "remote")) return null;
        if (name === source.name && kind === source.kind) return null;
        return { name, kind };
      };

      const cleanup = () => {
        clearFolderExpandTimer();
        document.body.style.userSelect = "";
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp);
        window.removeEventListener("pointercancel", onCancel);
        window.removeEventListener("keydown", onKeyDown);
      };

      const onMove = (ev: PointerEvent) => {
        if (!dragging) {
          if (Math.hypot(ev.clientX - startX, ev.clientY - startY) < 6) return;
          dragging = true;
          document.body.style.userSelect = "none";
        }
        latestTarget = findTarget(ev.clientX, ev.clientY);
        setDropHoverKey(latestTarget ? `${latestTarget.kind}:${latestTarget.name}` : null);
        setPointerDrag({ source, x: ev.clientX, y: ev.clientY, target: latestTarget });
      };

      const onUp = (ev: PointerEvent) => {
        cleanup();
        if (!dragging) return;
        suppressClickRef.current = true;
        window.setTimeout(() => {
          suppressClickRef.current = false;
        }, 0);
        const finalTarget = findTarget(ev.clientX, ev.clientY) ?? latestTarget;
        setPointerDrag(null);
        setDropHoverKey(null);
        if (finalTarget && finalTarget.name !== source.name) {
          handleDropBranch(source, finalTarget.name, finalTarget.kind, ev.clientX, ev.clientY);
        }
      };

      const onCancel = () => {
        cleanup();
        setPointerDrag(null);
        setDropHoverKey(null);
      };

      const onKeyDown = (ev: KeyboardEvent) => {
        if (ev.key === "Escape") onCancel();
      };

      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
      window.addEventListener("pointercancel", onCancel);
      window.addEventListener("keydown", onKeyDown);
    },
    [clearFolderExpandTimer, handleDropBranch],
  );

  const draggingKey = pointerDrag
    ? `${pointerDrag.source.kind}:${pointerDrag.source.name}`
    : null;

  const searching = filter.trim() !== "";

  return (
    <aside className="sidebar" style={width ? { width } : undefined}>
      <div className="sidebar-search-wrap">
        <SearchIcon size={14} className="sidebar-search-ico" />
        <input
          className="gk-input sidebar-search"
          placeholder="Filter branches, tags, PRs"
          aria-label="Filter branches and tags"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
        />
        {filter && (
          <button
            className="sidebar-search-clear"
            aria-label="Clear filter"
            onClick={() => setFilter("")}
          >
            <CloseIcon size={12} />
          </button>
        )}
      </div>

      <div className="sidebar-scroll">
        {/* FAVORITES section (hidden when empty) */}
        {existingFavorites.length > 0 && (
          <section
            className="sb-section sb-section-favorites"
            data-testid="section-FAVORITES"
            aria-label="FAVORITES"
          >
            <button
              className="section-header"
              aria-expanded={!collapsed.has("favorites")}
              onClick={() => toggleSection("favorites")}
            >
              <span className="caret">
                {collapsed.has("favorites") ? (
                  <ChevronRightIcon size={12} />
                ) : (
                  <ChevronDownIcon size={12} />
                )}
              </span>
              <StarIcon size={13} filled className="section-ico sb-ico-star" />
              <span>FAVORITES</span>
              <span className="count" data-testid="count">
                {existingFavorites.length}
              </span>
            </button>
            {!collapsed.has("favorites") && (
              <ul className="ref-list">
                {filteredFavorites.map((ref) => {
                  const key = favoriteBranchKey(ref.kind, ref.name);
                  return (
                    <li key={key}>
                      <BranchRow
                        label={ref.name}
                        fullName={ref.name}
                        sha={ref.sha}
                        kind={ref.kind}
                        isHead={ref.is_head}
                        paddingLeft={10}
                        isFavorite
                        isDragging={draggingKey === key}
                        isDropHover={dropHoverKey === key}
                        onPick={handlePick}
                        onDoubleClick={handleDoubleClick}
                        onToggleFavorite={toggleFavoriteBranch}
                        onContextMenu={handleRefContextMenu}
                        onPointerDragStart={handlePointerDragStart}
                        onDragHoverChange={setDropHoverKey}
                        onDropBranch={handleDropBranch}
                      />
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        )}

        {sections.slice(0, 2).map((sec) => {
          const isCollapsed = collapsed.has(sec.kind);
          return (
            <section
              key={sec.kind}
              className="sb-section"
              data-testid={`section-${sec.title}`}
              aria-label={sec.title}
            >
              <button
                className="section-header"
                aria-expanded={!isCollapsed}
                onClick={() => toggleSection(sec.kind)}
              >
                <span className="caret">
                  {isCollapsed ? <ChevronRightIcon size={12} /> : <ChevronDownIcon size={12} />}
                </span>
                {sec.kind === "local" ? (
                  <LocalBranchIcon size={13.5} className="section-ico" />
                ) : (
                  <RemoteBranchIcon size={13.5} className="section-ico" />
                )}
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
                  favoriteSet={favoriteSet}
                  draggingKey={draggingKey}
                  dropHoverKey={dropHoverKey}
                  toggle={toggle}
                  onPick={handlePick}
                  onDoubleClick={handleDoubleClick}
                  onToggleFavorite={toggleFavoriteBranch}
                  onContextMenu={handleRefContextMenu}
                  onPointerDragStart={handlePointerDragStart}
                  onDragHoverChange={setDropHoverKey}
                  onDropBranch={handleDropBranch}
                />
              )}
            </section>
          );
        })}

        {/* PULL REQUESTS section */}
        <section
          className="sb-section"
          data-testid="section-PULL REQUESTS"
          aria-label="PULL REQUESTS"
        >
          <div className="section-header-row">
            <button
              className="section-header"
              aria-expanded={!collapsed.has("prs")}
              onClick={() => toggleSection("prs")}
            >
              <span className="caret">
                {collapsed.has("prs") ? (
                  <ChevronRightIcon size={12} />
                ) : (
                  <ChevronDownIcon size={12} />
                )}
              </span>
              <PullRequestIcon size={13.5} className="section-ico" />
              <span>PULL REQUESTS</span>
              <span className="count">{pullRequests.length}</span>
            </button>
            <button
              className="section-add-btn"
              title="Create Pull Request"
              aria-label="Create Pull Request"
              onClick={() => openPrModal(repo?.head.branch ?? undefined, undefined)}
            >
              <PlusIcon size={13.5} />
            </button>
            <button
              className="section-add-btn"
              title="Refresh Pull Requests"
              aria-label="Refresh Pull Requests"
              onClick={() => void refreshPullRequests()}
            >
              <RefreshIcon size={13} />
            </button>
          </div>
          {!collapsed.has("prs") && (
            <div className="sidebar-sublist">
              {prLoading && <div className="sidebar-empty">Loading PRs…</div>}
              {!prLoading && filteredPrs.length === 0 && (
                <div className="sidebar-empty">No open pull requests</div>
              )}
              {filteredPrs.map((pr) => (
                <div
                  key={pr.number}
                  className="pr-sidebar-item"
                  title={`${pr.head_branch} → ${pr.base_branch}`}
                >
                  <div className="pr-sidebar-top">
                    <span className={`pr-num${pr.is_draft ? " draft" : ""}`}>#{pr.number}</span>
                    <span className="pr-title">{pr.title}</span>
                    {pr.is_draft && <span className="pr-draft-tag">Draft</span>}
                  </div>
                  <div className="pr-sidebar-meta">
                    <span className="pr-branch-pair">
                      {pr.head_branch} → {pr.base_branch}
                    </span>
                    <span className="pr-sidebar-actions">
                      <button
                        className="pr-mini-btn"
                        title={`Checkout ${pr.head_branch}`}
                        onClick={() => void runCheckout(`origin/${pr.head_branch}`, true)}
                      >
                        Checkout
                      </button>
                      {pr.url && (
                        <a
                          className="pr-mini-btn"
                          href={pr.url}
                          title="Open in browser"
                          onClick={(e) => {
                            e.preventDefault();
                            if (typeof api.openExternalUrl === "function") {
                              void api.openExternalUrl(pr.url).catch(() => {
                                window.open(pr.url, "_blank", "noopener,noreferrer");
                              });
                            } else {
                              window.open(pr.url, "_blank", "noopener,noreferrer");
                            }
                          }}
                        >
                          <ExternalLinkIcon size={11} />
                        </a>
                      )}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* STASHES section */}
        <section className="sb-section" data-testid="section-STASHES" aria-label="STASHES">
          <button
            className="section-header"
            aria-expanded={!collapsed.has("stashes")}
            onClick={() => toggleSection("stashes")}
          >
            <span className="caret">
              {collapsed.has("stashes") ? (
                <ChevronRightIcon size={12} />
              ) : (
                <ChevronDownIcon size={12} />
              )}
            </span>
            <StashIcon size={13.5} className="section-ico" />
            <span>STASHES</span>
            <span className="count">{stashes.length}</span>
          </button>
          {!collapsed.has("stashes") && (
            <div className="sidebar-sublist">
              {stashes.length === 0 ? (
                <div className="sidebar-empty">No stashes</div>
              ) : (
                stashes.map((st) => (
                  <div key={st.sha + st.index} className="stash-item" title={st.message}>
                    <StashIcon size={13} className="sb-ico sb-ico-stash" />
                    <span className="stash-msg">{st.message}</span>
                    <span className="stash-actions">
                      <button
                        className="pr-mini-btn"
                        title="Pop stash"
                        onClick={() =>
                          void runAction(
                            "Popping stash…",
                            () => api.stashPop(st.index),
                            "Stash popped",
                          )
                        }
                      >
                        Pop
                      </button>
                      <button
                        className="pr-mini-btn danger"
                        title="Drop stash"
                        onClick={() =>
                          void runAction(
                            "Dropping stash…",
                            () => api.stashDrop(st.index),
                            "Stash dropped",
                          )
                        }
                      >
                        <CloseIcon size={11} />
                      </button>
                    </span>
                  </div>
                ))
              )}
            </div>
          )}
        </section>

        {/* TAGS section */}
        {sections.slice(2).map((sec) => {
          const isCollapsed = collapsed.has(sec.kind);
          return (
            <section
              key={sec.kind}
              className="sb-section"
              data-testid={`section-${sec.title}`}
              aria-label={sec.title}
            >
              <button
                className="section-header"
                aria-expanded={!isCollapsed}
                onClick={() => toggleSection(sec.kind)}
              >
                <span className="caret">
                  {isCollapsed ? <ChevronRightIcon size={12} /> : <ChevronDownIcon size={12} />}
                </span>
                <TagIcon size={13} className="section-ico" />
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
                  favoriteSet={favoriteSet}
                  draggingKey={null}
                  dropHoverKey={null}
                  toggle={toggle}
                  onPick={handlePick}
                  onDoubleClick={() => {}}
                  onToggleFavorite={() => {}}
                  onContextMenu={handleRefContextMenu}
                  onPointerDragStart={() => {}}
                  onDragHoverChange={() => {}}
                  onDropBranch={() => {}}
                />
              )}
            </section>
          );
        })}
      </div>

      <CommitContextMenu
        menu={ctxMenu}
        onClose={() => setCtxMenu(null)}
        onCreateBranch={(target) => setBranchPopover(target)}
        onRequestDeleteBranch={(name) => setDeleteConfirmBranch(name)}
      />

      {branchPopover && (
        <CreateBranchPopover
          asModal
          baseLabel={branchPopover.label}
          baseSha={branchPopover.sha}
          onClose={() => setBranchPopover(null)}
          onSubmit={(name, checkout) => {
            const startPoint = branchPopover.sha;
            setBranchPopover(null);
            void runAction(
              `Creating ${name}…`,
              () => api.createBranch(name, startPoint, checkout),
              `Created branch ${name}`,
            );
          }}
        />
      )}

      <DeleteBranchModal
        branchName={deleteConfirmBranch}
        onClose={() => setDeleteConfirmBranch(null)}
        onConfirm={(target) => void runDeleteBranch(target)}
      />

      {pointerDrag && (
        <div
          className={`branch-drag-ghost${pointerDrag.target ? " has-target" : ""}`}
          style={{ left: pointerDrag.x + 14, top: pointerDrag.y + 12 }}
          aria-hidden="true"
        >
          <KindIcon kind={pointerDrag.source.kind} />
          <span className="branch-drag-src">{pointerDrag.source.name}</span>
          {pointerDrag.target && (
            <>
              <span className="branch-drag-arrow">→</span>
              <span className="branch-drag-tgt">{pointerDrag.target.name}</span>
            </>
          )}
        </div>
      )}
    </aside>
  );
}
