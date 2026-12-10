import { useEffect, useRef, useState } from "react";
import { CloseIcon, LocalBranchIcon } from "./GraphIcons";

interface Props {
  baseLabel: string;
  baseSha?: string;
  asModal?: boolean;
  onSubmit: (name: string, checkout: boolean) => void;
  onClose: () => void;
}

function validateBranchName(raw: string): { valid: boolean; message: string; tone: "idle" | "error" | "ok" } {
  const v = raw.trim();
  if (!v) {
    return {
      valid: false,
      message: "Sin espacios; se permiten letras, números, /, - y _.",
      tone: "idle",
    };
  }
  if (
    !/^[a-zA-Z0-9._/-]+$/.test(v) ||
    v.includes("..") ||
    v.startsWith("/") ||
    v.endsWith("/") ||
    v.endsWith(".lock")
  ) {
    return {
      valid: false,
      message: "Nombre inválido: evitá espacios, '..' o barras al inicio/fin.",
      tone: "error",
    };
  }
  return {
    valid: true,
    message: `✓ Rama lista para crear: ${v}`,
    tone: "ok",
  };
}

export default function CreateBranchPopover({
  baseLabel,
  baseSha,
  asModal = false,
  onSubmit,
  onClose,
}: Props) {
  const [name, setName] = useState("");
  const [checkout, setCheckout] = useState(true);
  const inputRef = useRef<HTMLInputElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    inputRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    const onClickOutside = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        onClose();
      }
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("mousedown", onClickOutside);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("mousedown", onClickOutside);
    };
  }, [onClose]);

  const validation = validateBranchName(name);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!validation.valid) return;
    onSubmit(name.trim(), checkout);
  };

  const content = (
    <div
      ref={wrapRef}
      className={`gk-popover gk-branch-popover${asModal ? " gk-branch-popover-modal" : ""}`}
      role="dialog"
      aria-label="Crear nueva rama"
      onClick={(e) => e.stopPropagation()}
    >
      <form onSubmit={handleSubmit}>
        <div className="gk-popover-header">
          <div className="gk-popover-title-wrap">
            <span className="gk-popover-badge">
              <LocalBranchIcon size={13} />
            </span>
            <span className="gk-popover-title">Crear nueva rama</span>
          </div>
          <button
            type="button"
            className="gk-popover-close"
            onClick={onClose}
            aria-label="Cerrar"
          >
            <CloseIcon size={14} />
          </button>
        </div>

        <div className="gk-popover-base">
          <span>Desde:</span>
          <code title={baseSha}>{baseLabel}</code>
        </div>

        <label className="gk-field-label" htmlFor="gk-new-branch-input">
          Nombre de la rama
        </label>
        <input
          ref={inputRef}
          id="gk-new-branch-input"
          type="text"
          className="gk-input gk-popover-input"
          placeholder="ej. feat/ALW-402-graph-redesign"
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
        <div className={`gk-field-hint tone-${validation.tone}`}>
          {validation.message}
        </div>

        <div className="gk-popover-switch-row">
          <span>Hacer checkout al crear</span>
          <button
            type="button"
            role="switch"
            aria-checked={checkout}
            className="gk-switch"
            data-checked={checkout ? "true" : "false"}
            onClick={() => setCheckout((c) => !c)}
          />
        </div>

        <div className="gk-popover-actions">
          <button type="button" className="gk-btn-ghost" onClick={onClose}>
            Cancelar
          </button>
          <button
            type="submit"
            className="gk-btn-primary"
            disabled={!validation.valid}
          >
            Crear rama
          </button>
        </div>
      </form>
    </div>
  );

  if (asModal) {
    return (
      <div className="gk-modal-backdrop" onClick={onClose}>
        {content}
      </div>
    );
  }
  return content;
}
