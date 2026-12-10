import { useEffect, useRef, useState } from "react";
import * as api from "../api/git";
import { type ToastKind, type ToastMessage, useRepoStore } from "../store/useRepoStore";

function openUrlInBrowser(url: string) {
  if (typeof api.openExternalUrl === "function") {
    void api.openExternalUrl(url).catch(() => {
      window.open(url, "_blank", "noopener,noreferrer");
    });
  } else {
    window.open(url, "_blank", "noopener,noreferrer");
  }
}

function ToastIcon({ kind }: { kind: ToastKind }) {
  if (kind === "ok") {
    return (
      <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
        <path
          d="M3.25 8.5L6.5 11.75L12.75 4.75"
          stroke="currentColor"
          strokeWidth="2.1"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    );
  }
  if (kind === "error") {
    return (
      <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
        <path
          d="M8 4.25V8.75"
          stroke="currentColor"
          strokeWidth="2.1"
          strokeLinecap="round"
        />
        <circle cx="8" cy="11.75" r="1.15" fill="currentColor" />
      </svg>
    );
  }
  if (kind === "warn") {
    return (
      <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
        <path
          d="M8 2.5L14 13H2L8 2.5Z"
          stroke="currentColor"
          strokeWidth="1.6"
          strokeLinejoin="round"
        />
        <path d="M8 6.25V9.25" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
        <circle cx="8" cy="11.25" r="0.85" fill="currentColor" />
      </svg>
    );
  }
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <circle cx="8" cy="4.75" r="1.1" fill="currentColor" />
      <path d="M8 7.5V12" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
    </svg>
  );
}

interface ToastItemProps {
  toast: ToastMessage;
  onDismiss: (id: number) => void;
}

function ToastItem({ toast, onDismiss }: ToastItemProps) {
  const [paused, setPaused] = useState(false);
  const remainingRef = useRef(toast.durationMs);
  const startedAtRef = useRef<number | null>(null);

  useEffect(() => {
    if (toast.durationMs <= 0) return;
    if (paused) return;

    startedAtRef.current = Date.now();
    const timer = window.setTimeout(() => {
      onDismiss(toast.id);
    }, Math.max(0, remainingRef.current));

    return () => {
      window.clearTimeout(timer);
      if (startedAtRef.current !== null) {
        const elapsed = Date.now() - startedAtRef.current;
        remainingRef.current = Math.max(0, remainingRef.current - elapsed);
        startedAtRef.current = null;
      }
    };
  }, [toast.id, toast.durationMs, paused, onDismiss]);

  const isError = toast.kind === "error";

  return (
    <div
      className={`toast-card toast-${toast.kind}${paused ? " toast-paused" : ""}`}
      role={isError ? "alert" : "status"}
      aria-live={isError ? "assertive" : "polite"}
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocus={() => setPaused(true)}
      onBlur={() => setPaused(false)}
    >
      <span className="toast-accent-bar" aria-hidden="true" />
      <span className="toast-icon-badge" aria-hidden="true">
        <ToastIcon kind={toast.kind} />
      </span>

      <div className="toast-body">
        <div className="toast-title">{toast.message}</div>
        {toast.description && <div className="toast-desc">{toast.description}</div>}
        {toast.linkUrl && (
          <a
            href={toast.linkUrl}
            className="toast-link"
            title={toast.linkUrl}
            onClick={(e) => {
              e.preventDefault();
              openUrlInBrowser(toast.linkUrl!);
              onDismiss(toast.id);
            }}
          >
            {toast.linkUrl}
          </a>
        )}
      </div>

      {toast.action &&
        (toast.action.href ? (
          <a
            href={toast.action.href}
            className="toast-action"
            onClick={(e) => {
              e.preventDefault();
              openUrlInBrowser(toast.action!.href!);
              onDismiss(toast.id);
            }}
          >
            {toast.action.label}
          </a>
        ) : (
          <button
            type="button"
            className="toast-action"
            onClick={() => {
              toast.action?.onClick?.();
              onDismiss(toast.id);
            }}
          >
            {toast.action.label}
          </button>
        ))}

      <button
        type="button"
        className="toast-close"
        onClick={() => onDismiss(toast.id)}
        aria-label="Dismiss"
        title="Cerrar"
      >
        <svg width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true">
          <path
            d="M4 4L12 12M12 4L4 12"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
          />
        </svg>
      </button>

      {toast.durationMs > 0 && (
        <div className="toast-progress-track" aria-hidden="true">
          <div
            className="toast-progress-fill"
            style={{ animationDuration: `${toast.durationMs}ms` }}
          />
        </div>
      )}
    </div>
  );
}

export interface ToastStackProps {
  placement?: "workspace" | "viewport";
}

export default function ToastStack({ placement = "workspace" }: ToastStackProps) {
  const toasts = useRepoStore((s) => s.toasts);
  const dismissToast = useRepoStore((s) => s.dismissToast);

  if (toasts.length === 0) return null;

  return (
    <div
      className={`toast-stack toast-stack-${placement}`}
      aria-label="Notifications"
    >
      {toasts.map((toast) => (
        <ToastItem key={toast.id} toast={toast} onDismiss={dismissToast} />
      ))}
    </div>
  );
}
