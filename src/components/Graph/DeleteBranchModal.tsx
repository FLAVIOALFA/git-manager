import { useEffect, useRef } from "react";
import { TrashIcon } from "./GraphIcons";

interface Props {
  branchName: string | null;
  onClose: () => void;
  onConfirm: (branchName: string) => void;
}

export default function DeleteBranchModal({ branchName, onClose, onConfirm }: Props) {
  const confirmBtnRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!branchName) return;
    confirmBtnRef.current?.focus();
    const onEsc = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onEsc);
    return () => window.removeEventListener("keydown", onEsc);
  }, [branchName, onClose]);

  if (!branchName) return null;

  return (
    <div className="gk-modal-backdrop" onClick={onClose}>
      <div
        className="gk-popover gk-confirm-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="delete-branch-confirm-title"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="gk-confirm-head">
          <span className="gk-confirm-icon">
            <TrashIcon size={20} />
          </span>
          <div className="gk-confirm-copy">
            <h3 id="delete-branch-confirm-title">Eliminar rama local</h3>
            <p>
              ¿Seguro que querés eliminar esta rama local? Esta acción no elimina la rama en{" "}
              <strong>origin</strong>.
            </p>
          </div>
        </div>

        <div className="gk-confirm-path">{branchName}</div>

        <div className="gk-confirm-actions">
          <button type="button" className="gk-btn-ghost" onClick={onClose}>
            Cancelar
          </button>
          <button
            ref={confirmBtnRef}
            type="button"
            className="gk-btn-danger"
            onClick={() => {
              const target = branchName;
              onClose();
              onConfirm(target);
            }}
          >
            Eliminar rama
          </button>
        </div>
      </div>
    </div>
  );
}
