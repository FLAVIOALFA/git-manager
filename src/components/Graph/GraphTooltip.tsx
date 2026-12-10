import { useLayoutEffect, useRef, useState } from "react";

export type TooltipPayload =
  | {
      type: "ref";
      name: string;
      kindLabel: string;
      sha: string;
      isHead: boolean;
      syncedRemotes?: string[];
    }
  | {
      type: "commit";
      sha: string;
      subject: string;
      author: string;
      date: string;
      isMerge: boolean;
    }
  | {
      type: "userNode";
      author: string;
      email: string;
      initials: string;
      bg: string;
      ringColor: string;
      sha: string;
      date: string;
      isWip?: boolean;
      isMerge?: boolean;
    }
  | {
      type: "author";
      author: string;
      email: string;
    }
  | {
      type: "date";
      rel: string;
      full: string;
    }
  | {
      type: "overflow";
      refs: string[];
    };

export interface TooltipState {
  x: number;
  y: number;
  payload: TooltipPayload;
}

export function formatExactDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  try {
    return new Intl.DateTimeFormat("es", {
      day: "numeric",
      month: "short",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    }).format(d);
  } catch {
    return d.toLocaleString();
  }
}

interface Props {
  tooltip: TooltipState | null;
}

export default function GraphTooltip({ tooltip }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number }>({ left: -9999, top: -9999 });

  useLayoutEffect(() => {
    if (!tooltip || !ref.current) return;
    const pad = 14;
    const rect = ref.current.getBoundingClientRect();
    let left = tooltip.x + 14;
    let top = tooltip.y + 16;
    if (left + rect.width + pad > window.innerWidth) left = tooltip.x - rect.width - 14;
    if (top + rect.height + pad > window.innerHeight) top = tooltip.y - rect.height - 14;
    setPos({ left: Math.max(8, left), top: Math.max(8, top) });
  }, [tooltip]);

  if (!tooltip) return null;
  const { payload } = tooltip;

  return (
    <div
      ref={ref}
      className="gk-tooltip visible"
      role="tooltip"
      style={{ left: pos.left, top: pos.top }}
    >
      {payload.type === "ref" && (
        <>
          <div className="gk-tip-row">
            <span className="gk-tip-kicker">{payload.kindLabel}</span>
            <code className="gk-tip-sha">{payload.sha.slice(0, 7)}</code>
          </div>
          <div className="gk-tip-title break-all">{payload.name}</div>
          {payload.syncedRemotes && payload.syncedRemotes.length > 0 && (
            <div className="gk-tip-synced">
              {payload.syncedRemotes.map((rem) => (
                <span key={rem} className="gk-tip-synced-item break-all">
                  {rem}
                </span>
              ))}
            </div>
          )}
          <div className="gk-tip-muted">
            {payload.isHead
              ? "Rama activa actualmente"
              : "Doble click para checkout · Arrastrar para merge/rebase"}
          </div>
        </>
      )}

      {payload.type === "commit" && (
        <>
          <div className="gk-tip-row">
            <code className="gk-tip-sha-badge">{payload.sha.slice(0, 7)}</code>
            {payload.isMerge && <span className="gk-tip-merge-badge">Merge</span>}
            <span className="gk-tip-date">{formatExactDate(payload.date)}</span>
          </div>
          <div className="gk-tip-title">{payload.subject}</div>
          <div className="gk-tip-muted">Autor: {payload.author}</div>
        </>
      )}

      {payload.type === "userNode" && (
        <>
          <div className="gk-tip-user">
            <span
              className="gk-tip-avatar"
              style={{ background: payload.bg, borderColor: payload.ringColor }}
            >
              {payload.isWip ? "WIP" : payload.initials}
            </span>
            <div className="gk-tip-user-meta">
              <div className="gk-tip-title">{payload.author}</div>
              <div className="gk-tip-muted">{payload.email}</div>
            </div>
          </div>
          <div className="gk-tip-footer">
            <code className="gk-tip-sha">{payload.sha.slice(0, 7)}</code>
            <span>
              {payload.isMerge ? "Merge · " : ""}
              {formatExactDate(payload.date)}
            </span>
          </div>
        </>
      )}

      {payload.type === "author" && (
        <>
          <div className="gk-tip-title">{payload.author}</div>
          <div className="gk-tip-muted">{payload.email}</div>
        </>
      )}

      {payload.type === "date" && (
        <>
          <div className="gk-tip-title">{formatExactDate(payload.full)}</div>
          <div className="gk-tip-muted">{payload.rel}</div>
        </>
      )}

      {payload.type === "overflow" && (
        <>
          <div className="gk-tip-kicker">Referencias ({payload.refs.length})</div>
          <div className="gk-tip-ref-list">
            {payload.refs.map((r) => (
              <div key={r} className="gk-tip-ref-item">{r}</div>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
