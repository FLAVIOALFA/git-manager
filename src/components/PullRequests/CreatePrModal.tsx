import { useEffect, useMemo, useRef, useState } from "react";
import * as api from "../../api/git";
import type { PrContext } from "../../api/types";
import { useRepoStore } from "../../store/useRepoStore";
import {
  ChevronDownIcon,
  CloseIcon,
  HeadIcon,
  LocalBranchIcon,
  SearchIcon,
} from "../Graph/GraphIcons";

const PROVIDERS = [
  { id: "github", label: "GitHub" },
  { id: "gitlab", label: "GitLab" },
  { id: "bitbucket", label: "Bitbucket" },
] as const;

function stripOrigin(branch: string): string {
  return branch.startsWith("origin/") ? branch.slice("origin/".length) : branch;
}

function suggestTitle(branch: string): string {
  const clean = stripOrigin(branch);
  const last = clean.split("/").pop() ?? clean;
  return last.replace(/[-_]+/g, " ").replace(/^\w/, (c) => c.toUpperCase());
}

function SearchableBranchSelect({
  value,
  options,
  onChange,
  ariaLabel,
  placeholder = "Select branch…",
}: {
  value: string;
  options: string[];
  onChange: (next: string) => void;
  ariaLabel: string;
  placeholder?: string;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [activeIdx, setActiveIdx] = useState(0);
  const wrapRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return options;
    return options.filter((b) => b.toLowerCase().includes(q));
  }, [options, query]);

  useEffect(() => {
    if (!open) return;
    setQuery("");
    const currentIdx = options.indexOf(value);
    setActiveIdx(currentIdx >= 0 ? currentIdx : 0);
    setTimeout(() => searchRef.current?.focus(), 0);

    const onOutside = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    window.addEventListener("mousedown", onOutside);
    return () => window.removeEventListener("mousedown", onOutside);
  }, [open, options, value]);

  useEffect(() => {
    setActiveIdx((i) => Math.min(Math.max(0, i), Math.max(0, filtered.length - 1)));
  }, [filtered.length]);

  const pick = (branch: string) => {
    onChange(branch);
    setOpen(false);
  };

  const handleSearchKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      setOpen(false);
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      setActiveIdx((i) => Math.min(filtered.length - 1, i + 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActiveIdx((i) => Math.max(0, i - 1));
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (filtered[activeIdx]) pick(filtered[activeIdx]);
    }
  };

  return (
    <div className="pr-branch-select" ref={wrapRef}>
      <button
        type="button"
        className={`gk-input pr-branch-trigger${open ? " open" : ""}`}
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        title={value || placeholder}
        onClick={() => setOpen((v) => !v)}
      >
        <LocalBranchIcon size={13.5} className="pr-branch-ico" />
        <span className={`pr-branch-value${value ? "" : " placeholder"}`}>
          {value || placeholder}
        </span>
        <ChevronDownIcon size={14} className="pr-branch-caret" />
      </button>

      {open && (
        <div className="gk-popover pr-branch-menu" onKeyDown={handleSearchKeyDown}>
          <div className="pr-branch-search-wrap">
            <SearchIcon size={13.5} className="pr-branch-search-ico" />
            <input
              ref={searchRef}
              type="text"
              className="gk-input pr-branch-search"
              placeholder="Buscar rama…"
              aria-label={`Search ${ariaLabel}`}
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setActiveIdx(0);
              }}
            />
            {query && (
              <button
                type="button"
                className="pr-branch-search-clear"
                aria-label="Limpiar búsqueda"
                onClick={() => {
                  setQuery("");
                  searchRef.current?.focus();
                }}
              >
                <CloseIcon size={12} />
              </button>
            )}
          </div>

          <ul className="pr-branch-list" role="listbox" aria-label={ariaLabel}>
            {filtered.length === 0 ? (
              <li className="pr-branch-empty">Sin ramas que coincidan</li>
            ) : (
              filtered.map((b, idx) => {
                const selected = b === value;
                const active = idx === activeIdx;
                return (
                  <li key={b} role="option" aria-selected={selected}>
                    <button
                      type="button"
                      className={`pr-branch-option${selected ? " selected" : ""}${active ? " active" : ""}`}
                      onMouseEnter={() => setActiveIdx(idx)}
                      onClick={() => pick(b)}
                      title={b}
                    >
                      <span className="pr-branch-option-name">{b}</span>
                      {selected && <HeadIcon size={13.5} className="pr-branch-check" />}
                    </button>
                  </li>
                );
              })
            )}
          </ul>
        </div>
      )}
    </div>
  );
}

export default function CreatePrModal() {
  const prModal = useRepoStore((s) => s.prModal);
  const closePrModal = useRepoStore((s) => s.closePrModal);
  const refs = useRepoStore((s) => s.refs);
  const repo = useRepoStore((s) => s.repo);
  const setSettingsOpen = useRepoStore((s) => s.setSettingsOpen);
  const refreshPullRequests = useRepoStore((s) => s.refreshPullRequests);
  const showToast = useRepoStore((s) => s.showToast);

  const [ctx, setCtx] = useState<PrContext | null>(null);
  const [provider, setProvider] = useState<string>("github");
  const [fromRepo, setFromRepo] = useState("");
  const [toRepo, setToRepo] = useState("");
  const [fromBranch, setFromBranch] = useState("");
  const [toBranch, setToBranch] = useState("");
  const [templatePath, setTemplatePath] = useState("");
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [draft, setDraft] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const branchOptions = useMemo(() => {
    const names = new Set<string>();
    for (const r of refs) {
      if (r.kind === "local") names.add(r.name);
      else if (r.kind === "remote") names.add(stripOrigin(r.name));
    }
    return Array.from(names).sort();
  }, [refs]);

  useEffect(() => {
    if (!prModal?.open) return;
    let cancelled = false;
    setError(null);
    setDraft(false);

    const defaultFrom = stripOrigin(prModal.fromBranch ?? repo?.head.branch ?? "");
    const defaultTo = stripOrigin(
      prModal.toBranch ??
        (branchOptions.includes("main")
          ? "main"
          : branchOptions.includes("master")
            ? "master"
            : branchOptions.includes("develop")
              ? "develop"
              : ""),
    );
    setFromBranch(defaultFrom);
    setToBranch(defaultTo === defaultFrom ? "" : defaultTo);
    setTitle(defaultFrom ? suggestTitle(defaultFrom) : "");
    setDescription("");
    setTemplatePath("");

    api
      .getPrContext()
      .then((c) => {
        if (cancelled) return;
        setCtx(c);
        setProvider(c.detected_provider || "github");
        const primary = c.remotes.find((r) => r.remote_name === "origin") ?? c.remotes[0];
        if (primary) {
          setFromRepo(primary.full_name);
          setToRepo(primary.full_name);
        }
        if (c.templates.length > 0) {
          setTemplatePath(c.templates[0].path);
          setDescription(c.templates[0].content);
        }
      })
      .catch(() => {});

    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [prModal?.open, prModal?.fromBranch, prModal?.toBranch]);

  useEffect(() => {
    if (!prModal?.open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") closePrModal();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [prModal?.open, closePrModal]);

  if (!prModal?.open) return null;

  const repoOptions = ctx?.remotes.map((r) => r.full_name).filter(Boolean) ?? [];
  const authReady =
    provider === "github"
      ? Boolean(ctx?.gh_authenticated || ctx?.configured_tokens.github)
      : provider === "gitlab"
        ? Boolean(ctx?.configured_tokens.gitlab)
        : Boolean(ctx?.configured_tokens.bitbucket);

  const authStatusText =
    provider === "github"
      ? ctx?.gh_authenticated
        ? `Connected via gh CLI${ctx.gh_user ? ` (${ctx.gh_user})` : ""}`
        : ctx?.configured_tokens.github
          ? "Connected via GitHub PAT"
          : "Not connected — sign in with gh CLI or add a PAT"
      : authReady
        ? `Connected via ${provider} token`
        : `Add a ${provider} token in Settings`;

  const handleTemplateChange = (path: string) => {
    setTemplatePath(path);
    const tpl = ctx?.templates.find((t) => t.path === path);
    if (tpl) setDescription(tpl.content);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!fromBranch || !toBranch) {
      setError("Please select both source and target branches.");
      return;
    }
    if (!title.trim()) {
      setError("Please enter a pull request title.");
      return;
    }
    setSubmitting(true);
    try {
      const res = await api.createPullRequest({
        provider,
        from_repo: fromRepo,
        from_branch: fromBranch,
        to_repo: toRepo,
        to_branch: toBranch,
        title: title.trim(),
        description,
        draft,
      });
      closePrModal();
      showToast(
        `Created Pull Request${res.number ? ` #${res.number}` : ""}: ${res.title}`,
        "ok",
        {
          description: `${fromBranch} → ${toBranch}`,
          linkUrl: res.url || undefined,
          durationMs: 8000,
          action: res.url ? { label: "Open PR ↗", href: res.url } : undefined,
        },
      );
      void refreshPullRequests();
    } catch (err) {
      setError(api.describeError(err));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={closePrModal} data-testid="create-pr-modal">
      <div
        className="pr-modal"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-label="Create Pull Request"
      >
        <div className="pr-modal-header">
          <div className="pr-modal-title">
            <span className="pr-icon">⇄</span>
            <span>Create Pull Request</span>
          </div>
          <button className="diff-close-btn" onClick={closePrModal} aria-label="Close">
            ✕
          </button>
        </div>

        <div className="pr-provider-tabs" role="tablist">
          {PROVIDERS.map((p) => (
            <button
              key={p.id}
              type="button"
              role="tab"
              aria-selected={provider === p.id}
              className={`pr-provider-tab${provider === p.id ? " active" : ""}`}
              onClick={() => setProvider(p.id)}
            >
              {p.label}
            </button>
          ))}
        </div>

        <div className={`pr-auth-bar${authReady ? " ok" : " warn"}`}>
          <span>{authStatusText}</span>
          <button type="button" className="link-btn" onClick={() => setSettingsOpen(true)}>
            Settings
          </button>
        </div>

        <form className="pr-form" onSubmit={(e) => void handleSubmit(e)}>
          <div className="pr-grid">
            <div className="pr-col">
              <label className="pr-label">From Repo</label>
              <select
                className="pr-select"
                value={fromRepo}
                onChange={(e) => setFromRepo(e.target.value)}
                aria-label="From Repo"
              >
                {repoOptions.length === 0 && <option value="">Select…</option>}
                {repoOptions.map((r) => (
                  <option key={r} value={r}>
                    {r}
                  </option>
                ))}
              </select>

              <label className="pr-label">Branch</label>
              <SearchableBranchSelect
                value={fromBranch}
                options={branchOptions}
                ariaLabel="From Branch"
                onChange={(next) => {
                  setFromBranch(next);
                  if (!title.trim() && next) setTitle(suggestTitle(next));
                }}
              />
            </div>

            <div className="pr-arrow-col" aria-hidden="true">
              →
            </div>

            <div className="pr-col">
              <label className="pr-label">To Repo</label>
              <select
                className="pr-select"
                value={toRepo}
                onChange={(e) => setToRepo(e.target.value)}
                aria-label="To Repo"
              >
                {repoOptions.length === 0 && <option value="">Select…</option>}
                {repoOptions.map((r) => (
                  <option key={r} value={r}>
                    {r}
                  </option>
                ))}
              </select>

              <label className="pr-label">Branch</label>
              <SearchableBranchSelect
                value={toBranch}
                options={branchOptions}
                ariaLabel="To Branch"
                onChange={setToBranch}
              />
            </div>
          </div>

          {(ctx?.templates.length ?? 0) > 0 && (
            <div className="pr-field">
              <label className="pr-label">Template</label>
              <div className="pr-template-row">
                <select
                  className="pr-select"
                  value={templatePath}
                  onChange={(e) => handleTemplateChange(e.target.value)}
                  aria-label="Template"
                >
                  <option value="">None</option>
                  {ctx?.templates.map((t) => (
                    <option key={t.path} value={t.path}>
                      {t.name}
                    </option>
                  ))}
                </select>
                {templatePath && (
                  <button
                    type="button"
                    className="pr-clear-tpl"
                    title="Clear template"
                    onClick={() => {
                      setTemplatePath("");
                      setDescription("");
                    }}
                  >
                    ✕
                  </button>
                )}
              </div>
            </div>
          )}

          <div className="pr-field">
            <label className="pr-label" htmlFor="pr-title-input">
              Title
            </label>
            <input
              id="pr-title-input"
              className="pr-input"
              placeholder="Pull request title"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
            />
          </div>

          <div className="pr-field">
            <label className="pr-label" htmlFor="pr-desc-input">
              Description
            </label>
            <textarea
              id="pr-desc-input"
              className="pr-textarea"
              rows={7}
              placeholder="## Describe your changes"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
            />
          </div>

          <label className="pr-draft-check">
            <input
              type="checkbox"
              checked={draft}
              onChange={(e) => setDraft(e.target.checked)}
            />
            <span>Submit as draft</span>
          </label>

          {error && (
            <div role="alert" className="pr-error">
              {error}
            </div>
          )}

          <div className="pr-footer">
            <button type="button" className="pr-btn-cancel" onClick={closePrModal}>
              Cancel
            </button>
            <button
              type="submit"
              className="pr-btn-submit"
              disabled={submitting || !fromBranch || !toBranch || !title.trim()}
            >
              {submitting ? "Creating…" : "Create Pull Request"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
