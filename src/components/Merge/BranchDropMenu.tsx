import { useEffect } from "react";
import { useRepoStore } from "../../store/useRepoStore";

export default function BranchDropMenu() {
  const dropAction = useRepoStore((s) => s.dropAction);
  const repo = useRepoStore((s) => s.repo);
  const setDropAction = useRepoStore((s) => s.setDropAction);
  const runMerge = useRepoStore((s) => s.runMerge);
  const runRebase = useRepoStore((s) => s.runRebase);
  const openPrModal = useRepoStore((s) => s.openPrModal);

  useEffect(() => {
    if (!dropAction) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setDropAction(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [dropAction, setDropAction]);

  if (!dropAction) return null;

  const { source, sourceKind, target, targetKind, x, y } = dropAction;
  const currentBranch = repo?.head.branch ?? null;
  const targetIsLocal = targetKind === "local";
  const sourceIsLocal = sourceKind === "local";
  const isNonHeadMerge = targetIsLocal && target !== currentBranch;

  const left = Math.max(12, Math.min(x, window.innerWidth - 310));
  const top = Math.max(12, Math.min(y, window.innerHeight - 230));

  return (
    <div
      className="drop-menu-backdrop"
      onClick={() => setDropAction(null)}
      data-testid="branch-drop-menu"
    >
      <div
        className="drop-menu"
        style={{ left, top }}
        onClick={(e) => e.stopPropagation()}
        role="menu"
        aria-label="Branch drag and drop actions"
      >
        <div className="drop-menu-header">
          <span className="drop-branch-pill src">{source}</span>
          <span className="drop-arrow">→</span>
          <span className="drop-branch-pill tgt">{target}</span>
        </div>

        <button
          role="menuitem"
          className="drop-menu-item primary-action"
          disabled={!targetIsLocal}
          title={
            targetIsLocal
              ? isNonHeadMerge
                ? `Merge ${source} into ${target} without switching away from ${currentBranch ?? "HEAD"}`
                : `Merge ${source} into ${target}`
              : "Target must be a local branch to merge directly"
          }
          onClick={() => {
            setDropAction(null);
            void runMerge(source, target);
          }}
        >
          <span className="drop-item-icon">⑂</span>
          <span className="drop-item-body">
            <span className="drop-item-title">
              Merge <strong>{source}</strong> into <strong>{target}</strong>
            </span>
            {isNonHeadMerge && (
              <span className="drop-item-sub">
                Without switching branch (keeps {currentBranch ?? "HEAD"} untouched)
              </span>
            )}
            {!targetIsLocal && (
              <span className="drop-item-sub">Target is remote — checkout locally or create a PR</span>
            )}
          </span>
        </button>

        <button
          role="menuitem"
          className="drop-menu-item"
          disabled={!sourceIsLocal}
          onClick={() => {
            setDropAction(null);
            void runRebase(source, target);
          }}
        >
          <span className="drop-item-icon">⤴</span>
          <span className="drop-item-body">
            <span className="drop-item-title">
              Rebase <strong>{source}</strong> onto <strong>{target}</strong>
            </span>
            {sourceIsLocal && source !== currentBranch && (
              <span className="drop-item-sub">Rebases in background without switching branch</span>
            )}
          </span>
        </button>

        <button
          role="menuitem"
          className="drop-menu-item"
          onClick={() => {
            setDropAction(null);
            openPrModal(source, target);
          }}
        >
          <span className="drop-item-icon">⇄</span>
          <span className="drop-item-body">
            <span className="drop-item-title">
              Start a Pull Request from <strong>{source}</strong> to <strong>{target}</strong>
            </span>
            <span className="drop-item-sub">Pre-fills branches in Create Pull Request</span>
          </span>
        </button>

        <div className="drop-menu-footer">
          <button className="drop-cancel-btn" onClick={() => setDropAction(null)}>
            Cancel
          </button>
        </div>
      </div>
    </div>
  );
}
