import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import * as api from "../api/git";
import type { HeadState, WorkingStatus } from "../api/types";
import { formatAutoFetchInterval, useRepoStore } from "../store/useRepoStore";
import CreateBranchPopover from "./Graph/CreateBranchPopover";
import {
  CloseIcon,
  ConflictIcon,
  FolderOpenIcon,
  HeadIcon,
  LocalBranchIcon,
  PlusIcon,
  PopStashIcon,
  PullIcon,
  PullRequestIcon,
  PushIcon,
  RedoIcon,
  RefreshIcon,
  RemoteBranchIcon,
  RepoIcon,
  SearchIcon,
  SettingsIcon,
  StarIcon,
  StashIcon,
  UndoIcon,
} from "./Graph/GraphIcons";

function repoNameFromPath(path: string): string {
  const cleaned = path.replace(/[\\/]+$/, "");
  const parts = cleaned.split(/[\\/]/).filter(Boolean);
  return parts[parts.length - 1] ?? path;
}

export default function Header() {
  const repo = useRepoStore((s) => s.repo);
  const refs = useRepoStore((s) => s.refs);
  const tabs = useRepoStore((s) => s.tabs);
  const openRepo = useRepoStore((s) => s.openRepo);
  const closeTab = useRepoStore((s) => s.closeTab);
  const reset = useRepoStore((s) => s.reset);
  const working = useRepoStore((s) => s.working);
  const stashes = useRepoStore((s) => s.stashes);
  const undoState = useRepoStore((s) => s.undoState);
  const busyAction = useRepoStore((s) => s.busyAction);
  const conflictState = useRepoStore((s) => s.conflictState);
  const setConflictViewOpen = useRepoStore((s) => s.setConflictViewOpen);
  const openPrModal = useRepoStore((s) => s.openPrModal);
  const setSettingsOpen = useRepoStore((s) => s.setSettingsOpen);
  const setCloneModalOpen = useRepoStore((s) => s.setCloneModalOpen);
  const providers = useRepoStore((s) => s.providers);
  const accounts = useRepoStore((s) => s.accounts);
  const repoAccount = useRepoStore((s) => s.repoAccount);
  const setRepoAccount = useRepoStore((s) => s.setRepoAccount);
  const syncRepoAccountToGitConfig = useRepoStore((s) => s.syncRepoAccountToGitConfig);
  const favoriteRepos = useRepoStore((s) => s.favoriteRepos);
  const toggleFavoriteRepo = useRepoStore((s) => s.toggleFavoriteRepo);
  const runAction = useRepoStore((s) => s.runAction);
  const runPushCurrent = useRepoStore((s) => s.runPushCurrent);
  const runPullAndPush = useRepoStore((s) => s.runPullAndPush);
  const autoFetchIntervalSec = useRepoStore((s) => s.autoFetchIntervalSec);
  const autoFetching = useRepoStore((s) => s.autoFetching);
  const lastFetchedAt = useRepoStore((s) => s.lastFetchedAt);
  const markFetched = useRepoStore((s) => s.markFetched);

  const [status, setStatus] = useState<WorkingStatus | null>(null);
  const [head, setHead] = useState<HeadState | null>(null);
  const [branchPrompt, setBranchPrompt] = useState(false);
  const [addRepoMenuOpen, setAddRepoMenuOpen] = useState(false);
  const [addMenuPos, setAddMenuPos] = useState<{ top: number; left: number } | null>(null);
  const [accountMenuOpen, setAccountMenuOpen] = useState(false);
  const [accountMenuPos, setAccountMenuPos] = useState<{ top: number; right: number } | null>(null);
  const [recentRepos, setRecentRepos] = useState<string[]>([]);
  const [repoFilter, setRepoFilter] = useState("");
  const [repoActiveIdx, setRepoActiveIdx] = useState(0);
  const [pushConfirmBranch, setPushConfirmBranch] = useState<string | null>(null);
  const [pushBehindModal, setPushBehindModal] = useState<{
    branch: string;
    behind: number;
    ahead: number;
    reason: "behind" | "rejected";
  } | null>(null);
  const [spinning, setSpinning] = useState(false);
  const seq = useRef(0);
  const headSeq = useRef(0);
  const confirmPushBtnRef = useRef<HTMLButtonElement>(null);
  const pullPushBtnRef = useRef<HTMLButtonElement>(null);
  const addButtonRef = useRef<HTMLButtonElement>(null);
  const addMenuPopoverRef = useRef<HTMLDivElement>(null);
  const accountButtonRef = useRef<HTMLButtonElement>(null);
  const accountMenuPopoverRef = useRef<HTMLDivElement>(null);
  const repoSearchInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!repo) return;
    const onShortcut = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "o") {
        e.preventDefault();
        setAddRepoMenuOpen((v) => !v);
      }
    };
    window.addEventListener("keydown", onShortcut);
    return () => window.removeEventListener("keydown", onShortcut);
  }, [repo]);

  useEffect(() => {
    if (!addRepoMenuOpen) return;
    setRepoFilter("");
    setRepoActiveIdx(0);
    let alive = true;
    if (typeof api.listRecentRepos === "function") {
      api
        .listRecentRepos()
        .then((list) => {
          if (alive && Array.isArray(list)) setRecentRepos(list);
        })
        .catch(() => {});
    }
    const updatePos = () => {
      const rect = addButtonRef.current?.getBoundingClientRect();
      const menuWidth = 340;
      if (!rect) {
        setAddMenuPos({ top: 44, left: 16 });
        return;
      }
      const left = Math.max(8, Math.min(rect.left, window.innerWidth - menuWidth - 8));
      setAddMenuPos({ top: rect.bottom + 4, left });
    };
    updatePos();
    const focusTimer = window.setTimeout(() => {
      repoSearchInputRef.current?.focus();
    }, 0);
    const onOutside = (e: MouseEvent) => {
      const target = e.target as Node;
      if (
        !addButtonRef.current?.contains(target) &&
        !addMenuPopoverRef.current?.contains(target)
      ) {
        setAddRepoMenuOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setAddRepoMenuOpen(false);
    };
    window.addEventListener("mousedown", onOutside);
    window.addEventListener("keydown", onKey);
    window.addEventListener("resize", updatePos);
    return () => {
      alive = false;
      window.clearTimeout(focusTimer);
      window.removeEventListener("mousedown", onOutside);
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("resize", updatePos);
    };
  }, [addRepoMenuOpen]);

  useEffect(() => {
    if (!accountMenuOpen) return;
    const updatePos = () => {
      const rect = accountButtonRef.current?.getBoundingClientRect();
      if (!rect) {
        setAccountMenuPos({ top: 44, right: 16 });
        return;
      }
      const right = Math.max(8, window.innerWidth - rect.right);
      setAccountMenuPos({ top: rect.bottom + 4, right });
    };
    updatePos();
    const onOutside = (e: MouseEvent) => {
      const target = e.target as Node;
      if (
        !accountButtonRef.current?.contains(target) &&
        !accountMenuPopoverRef.current?.contains(target)
      ) {
        setAccountMenuOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setAccountMenuOpen(false);
    };
    window.addEventListener("mousedown", onOutside);
    window.addEventListener("keydown", onKey);
    window.addEventListener("resize", updatePos);
    return () => {
      window.removeEventListener("mousedown", onOutside);
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("resize", updatePos);
    };
  }, [accountMenuOpen]);

  const suggestedRepos = useMemo(() => {
    const seen = new Set<string>();
    const combined: { path: string; name: string; favorite: boolean }[] = [];
    for (const p of favoriteRepos) {
      if (!seen.has(p)) {
        seen.add(p);
        combined.push({ path: p, name: repoNameFromPath(p), favorite: true });
      }
    }
    for (const p of recentRepos) {
      if (!seen.has(p)) {
        seen.add(p);
        combined.push({ path: p, name: repoNameFromPath(p), favorite: false });
      }
    }
    for (const t of tabs) {
      if (!seen.has(t.path)) {
        seen.add(t.path);
        combined.push({ path: t.path, name: t.name, favorite: false });
      }
    }
    const q = repoFilter.trim().toLowerCase();
    if (!q) return combined;
    return combined.filter(
      (item) =>
        item.name.toLowerCase().includes(q) || item.path.toLowerCase().includes(q),
    );
  }, [favoriteRepos, recentRepos, tabs, repoFilter]);

  useEffect(() => {
    if (!pushConfirmBranch) return;
    confirmPushBtnRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setPushConfirmBranch(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [pushConfirmBranch]);

  useEffect(() => {
    if (!pushBehindModal) return;
    pullPushBtnRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setPushBehindModal(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [pushBehindModal]);

  useEffect(() => {
    if (!repo) return;
    const refresh = () => {
      const mine = ++seq.current;
      api
        .getStatus()
        .then((st) => {
          if (seq.current === mine) setStatus(st);
        })
        .catch(() => {
          if (seq.current === mine) setStatus(null);
        });
    };
    const refreshHead = () => {
      const mine = ++headSeq.current;
      api
        .getHead()
        .then((h) => {
          if (headSeq.current === mine) setHead(h);
        })
        .catch(() => {});
    };
    const onFocus = () => {
      refresh();
      refreshHead();
      void useRepoStore.getState().refreshWorking();
    };
    setStatus(null);
    setHead(null);
    refresh();
    window.addEventListener("focus", onFocus);
    return () => {
      seq.current++;
      headSeq.current++;
      window.removeEventListener("focus", onFocus);
    };
  }, [repo]);

  if (!repo) return null;

  const { branch, sha } = head ?? repo.head;
  const branchLabel = branch ?? (sha ? `Detached HEAD (${sha.slice(0, 7)})` : "No commits");
  const dirty = status && (status.modified || status.added || status.deleted);
  const ahead = working?.ahead ?? 0;
  const behind = working?.behind ?? 0;

  const handleOpenAnotherRepo = async () => {
    const folder = await api.pickFolder();
    if (folder) await openRepo(folder);
  };

  const hasOriginBranch = Boolean(
    branch && refs.some((r) => r.kind === "remote" && r.name === `origin/${branch}`),
  );

  const handlePushClick = async () => {
    if (branch && !hasOriginBranch) {
      setPushConfirmBranch(branch);
      return;
    }
    if (branch && behind > 0) {
      setPushBehindModal({ branch, behind, ahead, reason: "behind" });
      return;
    }
    const outcome = await runPushCurrent(false);
    if (outcome === "behind") {
      setPushBehindModal({
        branch: branch ?? "HEAD",
        behind,
        ahead,
        reason: "rejected",
      });
    }
  };

  const confirmPushNewBranch = () => {
    const target = pushConfirmBranch;
    setPushConfirmBranch(null);
    void runAction(
      `Pushing ${target ?? ""}…`,
      () => api.pushCurrent(false),
      target ? `Published origin/${target}` : "Pushed to origin",
    );
  };

  return (
    <div className="top-chrome">
      {tabs.length > 0 && (
        <div className="repo-tabs" role="tablist" aria-label="Open repositories">
          {tabs.map((t) => {
            const active = t.path === repo.path;
            return (
              <div
                key={t.path}
                role="tab"
                aria-selected={active}
                className={`repo-tab${active ? " active" : ""}`}
                onClick={() => {
                  if (!active) void openRepo(t.path);
                }}
                title={t.path}
              >
                {active && <span className="repo-tab-glow" aria-hidden="true" />}
                <RepoIcon size={14} className="repo-tab-icon" />
                <span className="repo-tab-name">{t.name}</span>
                {active && dirty ? <span className="repo-tab-dirty" aria-hidden="true" /> : null}
                <button
                  className="repo-tab-close"
                  aria-label={`Close ${t.name}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    void closeTab(t.path);
                  }}
                >
                  <CloseIcon size={12} />
                </button>
              </div>
            );
          })}
          <div className="repo-tab-add-wrap">
            <button
              ref={addButtonRef}
              type="button"
              className="repo-tab-add"
              onClick={() => setAddRepoMenuOpen((v) => !v)}
              title="Abrir, cambiar o clonar repositorio (Ctrl+O)"
              aria-label="Open repository in new tab"
              aria-expanded={addRepoMenuOpen}
            >
              <PlusIcon size={15} />
            </button>
            {addRepoMenuOpen &&
              addMenuPos &&
              createPortal(
                <div
                  ref={addMenuPopoverRef}
                  className="gk-popover repo-tab-add-menu repo-switcher-popover"
                  role="menu"
                  aria-label="Cambiar o abrir repositorio"
                  style={{ top: addMenuPos.top, left: addMenuPos.left }}
                >
                  <div className="repo-switcher-search-wrap">
                    <SearchIcon size={13.5} className="repo-switcher-search-ico" />
                    <input
                      ref={repoSearchInputRef}
                      type="text"
                      className="gk-input repo-switcher-search"
                      placeholder="Filtrar repositorios…"
                      aria-label="Filtrar repositorios"
                      value={repoFilter}
                      onChange={(e) => {
                        setRepoFilter(e.target.value);
                        setRepoActiveIdx(0);
                      }}
                      onKeyDown={(e) => {
                        if (e.key === "ArrowDown") {
                          e.preventDefault();
                          setRepoActiveIdx((i) =>
                            Math.min(Math.max(0, suggestedRepos.length - 1), i + 1),
                          );
                        } else if (e.key === "ArrowUp") {
                          e.preventDefault();
                          setRepoActiveIdx((i) => Math.max(0, i - 1));
                        } else if (e.key === "Enter" && suggestedRepos[repoActiveIdx]) {
                          e.preventDefault();
                          const chosen = suggestedRepos[repoActiveIdx];
                          setAddRepoMenuOpen(false);
                          if (chosen.path !== repo.path) void openRepo(chosen.path);
                        }
                      }}
                    />
                    {repoFilter && (
                      <button
                        type="button"
                        className="repo-switcher-clear"
                        aria-label="Limpiar búsqueda de repositorios"
                        onClick={() => {
                          setRepoFilter("");
                          setRepoActiveIdx(0);
                          repoSearchInputRef.current?.focus();
                        }}
                      >
                        <CloseIcon size={12} />
                      </button>
                    )}
                    <kbd className="gk-kbd repo-switcher-kbd">Ctrl O</kbd>
                  </div>

                  <div className="repo-switcher-section">
                    <div className="repo-switcher-section-head">
                      <span>Recientes y favoritos</span>
                      <span className="repo-switcher-count">{suggestedRepos.length}</span>
                    </div>
                    {suggestedRepos.length === 0 ? (
                      <div className="repo-switcher-empty">
                        {repoFilter ? "Sin repositorios que coincidan" : "Sin repositorios recientes"}
                      </div>
                    ) : (
                      <ul className="repo-switcher-list">
                        {suggestedRepos.map((item, idx) => {
                          const isOpenTab = tabs.some((t) => t.path === item.path);
                          const isCurrent = repo.path === item.path;
                          const isActive = idx === repoActiveIdx;
                          return (
                            <li
                              key={item.path}
                              className={`repo-switcher-row${isActive ? " active" : ""}`}
                              onMouseEnter={() => setRepoActiveIdx(idx)}
                            >
                              <button
                                type="button"
                                role="menuitem"
                                className="repo-switcher-item"
                                title={item.path}
                                onClick={() => {
                                  setAddRepoMenuOpen(false);
                                  if (!isCurrent) void openRepo(item.path);
                                }}
                              >
                                <RepoIcon size={13.5} className="repo-switcher-ico" />
                                <span className="repo-switcher-meta">
                                  <span className="repo-switcher-name-row">
                                    <span className="repo-switcher-name">{item.name}</span>
                                    {isCurrent ? (
                                      <span className="repo-switcher-badge current">Activo</span>
                                    ) : isOpenTab ? (
                                      <span className="repo-switcher-badge">Abierto</span>
                                    ) : null}
                                  </span>
                                  <span className="repo-switcher-path">{item.path}</span>
                                </span>
                              </button>
                              <button
                                type="button"
                                className={`repo-switcher-star${item.favorite ? " active" : ""}`}
                                title={
                                  item.favorite
                                    ? `Quitar ${item.name} de favoritos`
                                    : `Fijar ${item.name} como favorito`
                                }
                                aria-label={
                                  item.favorite
                                    ? "Quitar repo de favoritos"
                                    : "Fijar repo como favorito"
                                }
                                aria-pressed={item.favorite}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  toggleFavoriteRepo(item.path);
                                }}
                              >
                                <StarIcon size={12.5} filled={item.favorite} />
                              </button>
                            </li>
                          );
                        })}
                      </ul>
                    )}
                  </div>

                  <div className="repo-switcher-footer">
                    <button
                      type="button"
                      role="menuitem"
                      className="repo-add-menu-item repo-switcher-action"
                      onClick={() => {
                        setAddRepoMenuOpen(false);
                        void handleOpenAnotherRepo();
                      }}
                    >
                      <FolderOpenIcon size={13.5} />
                      <span>Abrir repositorio local…</span>
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      className="repo-add-menu-item repo-switcher-action"
                      onClick={() => {
                        setAddRepoMenuOpen(false);
                        setCloneModalOpen(true);
                      }}
                    >
                      <RemoteBranchIcon size={13.5} />
                      <span>Clonar desde GitHub / URL…</span>
                    </button>
                  </div>
                </div>,
                document.body,
              )}
          </div>
        </div>
      )}

      <header className="app-header gk-toolbar">
        <div className="toolbar-left">
          <div className="repo-breadcrumb">
            <span className="breadcrumb-label">REPO</span>
            <h2 className="repo-title">{repo.name}</h2>
          </div>

          <span className="tb-sep" />

          <div className="toolbar-branch-group">
            <span className="branch-label head-neon-badge" title={`Current branch: ${branchLabel}`}>
              <HeadIcon size={14} className="ref-ico-head" />
              <span className="branch-label-text">{branchLabel}</span>
            </span>
            {(ahead > 0 || behind > 0) && (
              <span className="ahead-behind" title={`Ahead ${ahead} · Behind ${behind}`}>
                {ahead > 0 && <span className="ab-up">↑{ahead}</span>}
                {behind > 0 && <span className="ab-down">↓{behind}</span>}
              </span>
            )}
            {dirty && status ? (
              <span className="wt-summary" aria-label="Working tree status">
                <span className="wt-mod">● {status.modified}</span>{" "}
                <span className="wt-add">+{status.added}</span>{" "}
                <span className="wt-del">−{status.deleted}</span>
              </span>
            ) : null}
          </div>
        </div>

        <div className="toolbar-actions" role="toolbar" aria-label="Git actions">
          <button
            className="tb-btn"
            disabled={Boolean(busyAction) || !undoState.can_undo}
            title={undoState.undo_label ? `Undo: ${undoState.undo_label}` : "Undo"}
            onClick={() => void runAction("Undoing…", () => api.undoAction(), "Undone")}
          >
            <UndoIcon size={16} className="tb-icon" />
            <span className="tb-label">Undo</span>
          </button>
          <button
            className="tb-btn"
            disabled={Boolean(busyAction) || !undoState.can_redo}
            title={undoState.redo_label ? `Redo: ${undoState.redo_label}` : "Redo"}
            onClick={() => void runAction("Redoing…", () => api.redoAction(), "Redone")}
          >
            <RedoIcon size={16} className="tb-icon" />
            <span className="tb-label">Redo</span>
          </button>

          <span className="tb-sep" />

          <button
            className="tb-btn"
            disabled={Boolean(busyAction)}
            title="Fetch & Pull current branch"
            onClick={() => void runAction("Pulling…", () => api.pullCurrent(), "Pulled latest changes")}
          >
            <PullIcon size={16} className="tb-icon" />
            <span className="tb-label">Pull</span>
          </button>
          <button
            className="tb-btn"
            disabled={Boolean(busyAction)}
            title={
              branch && !hasOriginBranch
                ? `Publicar nueva rama en origin/${branch}`
                : "Push current branch"
            }
            onClick={handlePushClick}
          >
            <PushIcon size={16} className="tb-icon" />
            <span className="tb-label">Push</span>
          </button>

          <span className="tb-sep" />

          <div className="tb-popover-wrap">
            <button
              className="tb-btn"
              disabled={Boolean(busyAction)}
              title="Create new branch"
              onClick={(e) => {
                e.stopPropagation();
                setBranchPrompt((v) => !v);
              }}
            >
              <LocalBranchIcon size={16} className="tb-icon" />
              <span className="tb-label">Branch</span>
            </button>
            {branchPrompt && (
              <CreateBranchPopover
                baseLabel={branchLabel}
                baseSha={sha ?? undefined}
                onClose={() => setBranchPrompt(false)}
                onSubmit={(name, checkout) => {
                  setBranchPrompt(false);
                  void runAction(
                    `Creating branch ${name}…`,
                    () => api.createBranch(name, null, checkout),
                    checkout ? `Created & checked out ${name}` : `Created branch ${name}`,
                  );
                }}
              />
            )}
          </div>

          <button
            className="tb-btn"
            disabled={Boolean(busyAction)}
            title="Stash uncommitted changes"
            onClick={() => void runAction("Stashing…", () => api.stashSave(), "Changes stashed")}
          >
            <StashIcon size={16} className="tb-icon" />
            <span className="tb-label">Stash</span>
          </button>
          <button
            className="tb-btn"
            disabled={Boolean(busyAction) || stashes.length === 0}
            title="Pop latest stash"
            onClick={() => void runAction("Popping stash…", () => api.stashPop(0), "Stash popped")}
          >
            <PopStashIcon size={16} className="tb-icon" />
            <span className="tb-label">Pop</span>
          </button>

          <span className="tb-sep" />

          <button
            className="tb-btn tb-btn-pr"
            disabled={Boolean(busyAction)}
            title="Create Pull Request"
            onClick={() => openPrModal(branch ?? undefined, undefined)}
          >
            <PullRequestIcon size={16} className="tb-icon" />
            <span className="tb-label">Create PR</span>
          </button>
        </div>

        <div className="toolbar-right">
          {conflictState?.active && (
            <button
              className="tb-conflict-pill"
              onClick={() => setConflictViewOpen(true)}
              title="Open 3-way Conflict Editor"
            >
              <ConflictIcon size={13.5} />
              <span>Conflicts ({conflictState.files.filter((f) => !f.resolved).length})</span>
            </button>
          )}
          {busyAction && <span className="busy-pill">{busyAction}</span>}
          <button
            className="tb-icon-only"
            title={
              `Fetch & Refresh · Auto-fetch: ${formatAutoFetchInterval(autoFetchIntervalSec)}` +
              (lastFetchedAt
                ? ` · Último fetch: ${new Date(lastFetchedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`
                : "")
            }
            aria-label="Refresh repository"
            onClick={() => {
              setSpinning(true);
              setTimeout(() => setSpinning(false), 650);
              void runAction("Fetching…", async () => {
                await api.fetchAll();
                markFetched();
              });
            }}
          >
            <RefreshIcon
              size={16}
              className={autoFetching ? "spin-loop" : spinning ? "spin-once" : ""}
            />
          </button>
          {(() => {
            const gh = providers.find((p) => p.id === "github");
            const fallbackAcc = gh?.connected ? gh.account : null;
            const activeAcc = repoAccount?.account ?? fallbackAcc;
            const source = repoAccount?.source ?? (activeAcc ? "default" : "none");
            const allAccounts =
              accounts.length > 0
                ? accounts
                : gh?.accounts && gh.accounts.length > 0
                  ? gh.accounts
                  : fallbackAcc
                    ? [fallbackAcc]
                    : [];
            const pillLabel = activeAcc
              ? activeAcc.label ||
                (activeAcc.provider === "github"
                  ? `@${activeAcc.username}`
                  : activeAcc.git_name || activeAcc.username)
              : "Cuentas";
            const sourceTag =
              source === "auto_remote" || source === "auto_email"
                ? "Auto"
                : source === "default"
                  ? "Def"
                  : null;
            const accEmail = activeAcc?.git_email || activeAcc?.email || null;
            const localDiffers = Boolean(
              activeAcc &&
                accEmail &&
                repoAccount?.local_git_email &&
                repoAccount.local_git_email.toLowerCase() !== accEmail.toLowerCase(),
            );
            return (
              <>
                <button
                  ref={accountButtonRef}
                  type="button"
                  className={`tb-provider-pill${activeAcc ? " connected" : ""}`}
                  data-testid="repo-account-pill"
                  title={
                    activeAcc
                      ? `Cuenta activa para ${repo.name}: ${pillLabel}${accEmail ? ` (${accEmail})` : ""} — click para cambiar`
                      : "Conectar o gestionar cuentas"
                  }
                  aria-expanded={accountMenuOpen}
                  onClick={() => {
                    if (allAccounts.length === 0 && !activeAcc) {
                      setSettingsOpen(true);
                    } else {
                      setAccountMenuOpen((v) => !v);
                    }
                  }}
                >
                  {activeAcc?.color ? (
                    <span
                      className="account-color-dot"
                      style={{ backgroundColor: activeAcc.color }}
                      aria-hidden="true"
                    />
                  ) : activeAcc?.avatar_url ? (
                    <img
                      src={activeAcc.avatar_url}
                      alt={activeAcc.username}
                      className="provider-avatar-xs"
                    />
                  ) : (
                    <span
                      className={`provider-status-dot${activeAcc ? " ok" : ""}`}
                      aria-hidden="true"
                    />
                  )}
                  <span>{pillLabel}</span>
                  {sourceTag && <span className="account-source-tag">{sourceTag}</span>}
                </button>
                {accountMenuOpen &&
                  accountMenuPos &&
                  createPortal(
                    <div
                      ref={accountMenuPopoverRef}
                      className="gk-popover account-switcher-popover"
                      role="menu"
                      aria-label="Cuenta del repositorio"
                      data-testid="account-switcher-popover"
                      style={{ top: accountMenuPos.top, right: accountMenuPos.right }}
                    >
                      <div className="account-switcher-head">
                        <span className="account-switcher-title">Cuenta para {repo.name}</span>
                        <span className="account-switcher-source">
                          {source === "explicit"
                            ? "Vinculada"
                            : source === "auto_remote"
                              ? "Auto (remoto)"
                              : source === "auto_email"
                                ? "Auto (email)"
                                : source === "default"
                                  ? "Por defecto"
                                  : "Sin asignar"}
                        </span>
                      </div>

                      {activeAcc && (
                        <div className="account-switcher-active-info">
                          <div className="account-switcher-identity">
                            <strong>
                              {activeAcc.git_name || activeAcc.display_name || activeAcc.username}
                            </strong>
                            {accEmail && <span className="dim">&lt;{accEmail}&gt;</span>}
                          </div>
                          {activeAcc.ssh_key_path && (
                            <div className="dim account-switcher-ssh" title={activeAcc.ssh_key_path}>
                              🔑 {activeAcc.ssh_key_path.split(/[\\/]/).pop()}
                            </div>
                          )}
                          <button
                            type="button"
                            className="btn-mini account-sync-btn"
                            onClick={() => {
                              setAccountMenuOpen(false);
                              void syncRepoAccountToGitConfig();
                            }}
                          >
                            {localDiffers
                              ? "Sincronizar con .git/config (difiere)"
                              : "Sincronizar con .git/config"}
                          </button>
                        </div>
                      )}

                      <div className="account-switcher-list">
                        {allAccounts.map((acc) => {
                          const selected = activeAcc?.id === acc.id;
                          const label =
                            acc.label ||
                            (acc.provider === "github"
                              ? `@${acc.username}`
                              : acc.git_name || acc.username);
                          return (
                            <button
                              key={acc.id || acc.username}
                              type="button"
                              role="menuitem"
                              className={`account-switcher-item${selected ? " active" : ""}`}
                              onClick={() => {
                                setAccountMenuOpen(false);
                                void setRepoAccount(acc.id, false);
                              }}
                            >
                              <span
                                className="account-color-dot"
                                style={{
                                  backgroundColor:
                                    acc.color || (acc.provider === "github" ? "#2ecc71" : "#38bdf8"),
                                }}
                                aria-hidden="true"
                              />
                              <span className="account-switcher-item-meta">
                                <span className="account-switcher-item-name">
                                  {label}
                                  {acc.is_default && (
                                    <span className="account-source-tag">Def</span>
                                  )}
                                </span>
                                <span className="dim account-switcher-item-sub">
                                  {acc.provider === "github" ? `@${acc.username}` : "Git / SSH"}
                                  {acc.git_email || acc.email
                                    ? ` · ${acc.git_email || acc.email}`
                                    : ""}
                                </span>
                              </span>
                              {selected && <span className="account-check">✓</span>}
                            </button>
                          );
                        })}
                        {source === "explicit" && (
                          <button
                            type="button"
                            role="menuitem"
                            className="account-switcher-item muted"
                            onClick={() => {
                              setAccountMenuOpen(false);
                              void setRepoAccount(null, false);
                            }}
                          >
                            <span>Usar auto-detección / por defecto</span>
                          </button>
                        )}
                      </div>

                      <div className="repo-switcher-footer">
                        <button
                          type="button"
                          role="menuitem"
                          className="repo-add-menu-item repo-switcher-action"
                          onClick={() => {
                            setAccountMenuOpen(false);
                            setSettingsOpen(true);
                          }}
                        >
                          <SettingsIcon size={13.5} />
                          <span>Gestionar cuentas…</span>
                        </button>
                      </div>
                    </div>,
                    document.body,
                  )}
              </>
            );
          })()}
          <button
            className="tb-icon-only"
            title="Integraciones y Proveedores (GitHub / GitLab / Bitbucket)"
            aria-label="Settings"
            onClick={() => setSettingsOpen(true)}
          >
            <SettingsIcon size={16} />
          </button>
          <button className="switch-repo" onClick={reset}>
            Switch Repo
          </button>
        </div>
      </header>

      {pushConfirmBranch && (
        <div className="gk-modal-backdrop" onClick={() => setPushConfirmBranch(null)}>
          <div
            className="gk-popover gk-confirm-modal gk-confirm-info"
            role="dialog"
            aria-modal="true"
            aria-labelledby="push-confirm-title"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="gk-confirm-head">
              <span className="gk-confirm-icon info">
                <PushIcon size={20} />
              </span>
              <div className="gk-confirm-copy">
                <h3 id="push-confirm-title">Publicar nueva rama en origin</h3>
                <p>
                  Esta rama todavía no existe en <strong>origin</strong>. ¿Querés crearla en el
                  remoto y subir tus cambios?
                </p>
              </div>
            </div>

            <div className="gk-confirm-path info">origin/{pushConfirmBranch}</div>

            <div className="gk-confirm-actions">
              <button
                type="button"
                className="gk-btn-ghost"
                onClick={() => setPushConfirmBranch(null)}
              >
                Cancelar
              </button>
              <button
                ref={confirmPushBtnRef}
                type="button"
                className="gk-btn-primary"
                onClick={confirmPushNewBranch}
              >
                Subir a origin
              </button>
            </div>
          </div>
        </div>
      )}

      {pushBehindModal && (
        <div className="gk-modal-backdrop" onClick={() => setPushBehindModal(null)}>
          <div
            className="gk-popover gk-confirm-modal gk-confirm-info push-behind-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="push-behind-title"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="gk-confirm-head">
              <span className="gk-confirm-icon info">
                <PullIcon size={20} />
              </span>
              <div className="gk-confirm-copy">
                <h3 id="push-behind-title">La rama remota tiene cambios más nuevos</h3>
                <p>
                  {pushBehindModal.reason === "behind"
                    ? `Tu rama local está ${pushBehindModal.behind} ${pushBehindModal.behind === 1 ? "commit" : "commits"} atrás de origin/${pushBehindModal.branch}. ¿Cómo querés continuar?`
                    : `origin/${pushBehindModal.branch} tiene commits que todavía no tenés en local. ¿Cómo querés continuar?`}
                </p>
              </div>
            </div>

            <div className="gk-confirm-path info">
              {pushBehindModal.branch} ↔ origin/{pushBehindModal.branch}
            </div>

            <div className="push-behind-options">
              <button
                ref={pullPushBtnRef}
                type="button"
                className="push-behind-option primary"
                onClick={() => {
                  setPushBehindModal(null);
                  void runPullAndPush(false);
                }}
              >
                <span className="push-behind-opt-title">
                  Pull (fast-forward if possible) y Push
                </span>
                <span className="push-behind-opt-sub">
                  Integra los cambios remotos (fast-forward o merge) y vuelve a intentar el Push
                </span>
              </button>

              <button
                type="button"
                className="push-behind-option"
                onClick={() => {
                  setPushBehindModal(null);
                  void runPullAndPush(true);
                }}
              >
                <span className="push-behind-opt-title">Pull (rebase) y Push</span>
                <span className="push-behind-opt-sub">
                  Reaplica tus commits locales sobre origin y luego hace Push
                </span>
              </button>

              <button
                type="button"
                className="push-behind-option danger"
                onClick={() => {
                  setPushBehindModal(null);
                  void runPushCurrent(true);
                }}
              >
                <span className="push-behind-opt-title">Force Push (--force-with-lease)</span>
                <span className="push-behind-opt-sub">
                  Sobrescribe origin/{pushBehindModal.branch} con tu historial local
                </span>
              </button>
            </div>

            <div className="gk-confirm-actions">
              <button
                type="button"
                className="gk-btn-ghost"
                onClick={() => setPushBehindModal(null)}
              >
                Cancelar
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
