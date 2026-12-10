import { useEffect } from "react";
import * as api from "../../api/git";
import type { RefInfo } from "../../api/types";
import { favoriteBranchKey, useRepoStore } from "../../store/useRepoStore";
import {
  CherryPickIcon,
  CopyIcon,
  LocalBranchIcon,
  MergeIcon,
  PinIcon,
  PullIcon,
  PullRequestIcon,
  ResetIcon,
  RevertIcon,
  StarIcon,
  TrashIcon,
} from "./GraphIcons";

export interface CommitContextMenuTarget {
  x: number;
  y: number;
  sha: string;
  headerSubtitle: string;
  refs: RefInfo[];
  /** When opened from the sidebar, pinning a branch also jumps to it in the graph. */
  jumpOnPin?: boolean;
}

interface Props {
  menu: CommitContextMenuTarget | null;
  onClose: () => void;
  onCreateBranch: (target: { sha: string; label: string }) => void;
  onRequestDeleteBranch: (branchName: string) => void;
}

export default function CommitContextMenu({
  menu,
  onClose,
  onCreateBranch,
  onRequestDeleteBranch,
}: Props) {
  const repo = useRepoStore((s) => s.repo);
  const pinnedHighlight = useRepoStore((s) => s.pinnedHighlight);
  const togglePinnedHighlight = useRepoStore((s) => s.togglePinnedHighlight);
  const favoriteBranches = useRepoStore((s) => s.favoriteBranches);
  const toggleFavoriteBranch = useRepoStore((s) => s.toggleFavoriteBranch);
  const jumpToRef = useRepoStore((s) => s.jumpToRef);
  const runCheckout = useRepoStore((s) => s.runCheckout);
  const runPullBranch = useRepoStore((s) => s.runPullBranch);
  const runMerge = useRepoStore((s) => s.runMerge);
  const runAction = useRepoStore((s) => s.runAction);
  const openPrModal = useRepoStore((s) => s.openPrModal);
  const showToast = useRepoStore((s) => s.showToast);

  useEffect(() => {
    if (!menu) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("click", onClose);
    window.addEventListener("keydown", handleKey);
    return () => {
      window.removeEventListener("click", onClose);
      window.removeEventListener("keydown", handleKey);
    };
  }, [menu, onClose]);

  if (!menu) return null;

  const currentBranch = repo?.head.branch ?? null;
  const branchRefs = menu.refs.filter((r) => r.kind === "local" || r.kind === "remote");
  const checkoutRefs = branchRefs.filter((r) => !r.is_head).slice(0, 2);
  const pullRefs = menu.refs.filter((r) => r.kind === "local").slice(0, 2);
  const mergeRefs = currentBranch
    ? branchRefs.filter((r) => r.name !== currentBranch).slice(0, 1)
    : [];
  const favoriteRefs = branchRefs.slice(0, 2);
  const deletableRefs = menu.refs
    .filter((r) => r.kind === "local" && !r.is_head)
    .slice(0, 2);
  const primaryBranch =
    branchRefs.find((r) => r.is_head) ??
    branchRefs.find((r) => r.kind === "local") ??
    branchRefs[0] ??
    null;
  const showCreatePr = menu.refs.length === 0 || branchRefs.length > 0;

  const refLabel = menu.refs[0]?.name ?? menu.sha.slice(0, 7);
  const isPinnedThis =
    pinnedHighlight?.sha === menu.sha && pinnedHighlight?.name === refLabel;

  const left = Math.max(8, Math.min(menu.x, window.innerWidth - 260));
  const top = Math.max(8, Math.min(menu.y, window.innerHeight - 400));

  return (
    <div
      className="context-menu"
      style={{ left, top }}
      onClick={(e) => e.stopPropagation()}
    >
      <div className="ctx-header">
        <code>{menu.sha.slice(0, 7)}</code> · {menu.headerSubtitle.slice(0, 28)}
      </div>

      {checkoutRefs.map((r) => (
        <button
          key={r.kind + r.name}
          className="ctx-item"
          onClick={() => {
            onClose();
            void runCheckout(r.name, r.kind === "remote");
          }}
        >
          <LocalBranchIcon size={14} />
          <span>Checkout {r.name}</span>
        </button>
      ))}

      {pullRefs.map((r) => (
        <button
          key={`pull-${r.name}`}
          className="ctx-item"
          onClick={() => {
            onClose();
            void runPullBranch(r.name);
          }}
        >
          <PullIcon size={14} />
          <span>Pull {r.name}</span>
        </button>
      ))}

      {mergeRefs.map((r) => (
        <button
          key={`merge-${r.name}`}
          className="ctx-item"
          onClick={() => {
            onClose();
            void runMerge(r.name, currentBranch!);
          }}
        >
          <MergeIcon size={14} />
          <span>
            Merge {r.name} into {currentBranch}
          </span>
        </button>
      ))}

      <button
        className="ctx-item"
        onClick={() => {
          const refName = menu.refs[0]?.name;
          const label = refName ? `${refName} (${menu.sha.slice(0, 7)})` : menu.sha.slice(0, 7);
          onClose();
          onCreateBranch({ sha: menu.sha, label });
        }}
      >
        <LocalBranchIcon size={14} />
        <span>Create branch here…</span>
      </button>

      <button
        className="ctx-item"
        onClick={() => {
          const sha = menu.sha;
          onClose();
          void runAction(
            "Cherry-picking…",
            () => api.cherryPick(sha),
            `Cherry-picked ${sha.slice(0, 7)}`,
          );
        }}
      >
        <CherryPickIcon size={14} />
        <span>Cherry-pick commit</span>
      </button>

      <button
        className="ctx-item"
        onClick={() => {
          const sha = menu.sha;
          onClose();
          void runAction(
            "Reverting…",
            () => api.revertCommit(sha),
            `Reverted ${sha.slice(0, 7)}`,
          );
        }}
      >
        <RevertIcon size={14} />
        <span>Revert commit</span>
      </button>

      <button
        className="ctx-item"
        onClick={() => {
          const sha = menu.sha;
          onClose();
          void runAction(
            "Resetting (mixed)…",
            () => api.resetBranch(sha, "mixed"),
            `Reset to ${sha.slice(0, 7)}`,
          );
        }}
      >
        <ResetIcon size={14} />
        <span>Reset current branch to here (Mixed)</span>
      </button>

      <div className="ctx-divider" />

      <button
        className="ctx-item"
        onClick={() => {
          const target = { sha: menu.sha, name: refLabel };
          const shouldJump = Boolean(menu.jumpOnPin && !isPinnedThis && menu.refs[0]);
          const jumpName = menu.refs[0]?.name;
          onClose();
          togglePinnedHighlight(target);
          if (shouldJump && jumpName) {
            void jumpToRef(jumpName);
          }
        }}
      >
        <PinIcon size={14} />
        <span>
          {isPinnedThis
            ? `Quitar resaltado de ${refLabel}`
            : `Fijar árbol de ${refLabel}`}
        </span>
      </button>

      {favoriteRefs.map((r) => {
        const isFav = favoriteBranches.includes(favoriteBranchKey(r.kind, r.name));
        return (
          <button
            key={`fav-${r.kind}-${r.name}`}
            className="ctx-item"
            onClick={() => {
              onClose();
              toggleFavoriteBranch(r.kind, r.name);
            }}
          >
            <StarIcon
              size={14}
              filled={isFav}
              className={isFav ? "ctx-star-active" : ""}
            />
            <span>
              {isFav
                ? `Quitar ${r.name} de favoritas`
                : `Agregar ${r.name} a favoritas`}
            </span>
          </button>
        );
      })}

      {showCreatePr && (
        <button
          className="ctx-item"
          onClick={() => {
            const branch = branchRefs[0]?.name;
            onClose();
            openPrModal(branch, currentBranch ?? undefined);
          }}
        >
          <PullRequestIcon size={14} />
          <span>Create Pull Request…</span>
        </button>
      )}

      {primaryBranch && (
        <button
          className="ctx-item"
          title={`Copy "${primaryBranch.name}"`}
          onClick={() => {
            const name = primaryBranch.name;
            onClose();
            void navigator.clipboard?.writeText(name);
            showToast(`Copied ${name}`, "info");
          }}
        >
          <CopyIcon size={14} />
          <span>Copy branch name</span>
        </button>
      )}

      <button
        className="ctx-item"
        onClick={() => {
          const sha = menu.sha;
          onClose();
          void navigator.clipboard?.writeText(sha);
          showToast(`Copied ${sha.slice(0, 7)}`, "info");
        }}
      >
        <CopyIcon size={14} />
        <span>Copy commit SHA</span>
      </button>

      {deletableRefs.length > 0 && (
        <>
          <div className="ctx-divider" />
          {deletableRefs.map((r) => (
            <button
              key={`delete-${r.name}`}
              className="ctx-item danger"
              onClick={() => {
                onClose();
                onRequestDeleteBranch(r.name);
              }}
            >
              <TrashIcon size={14} />
              <span>Delete {r.name}</span>
            </button>
          ))}
        </>
      )}
    </div>
  );
}
