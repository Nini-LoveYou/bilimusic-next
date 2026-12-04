import type { ReactNode } from "react";
import { Icon } from "./Icon";
import { ModalOverlay } from "./ModalOverlay";

interface ConfirmDialogProps {
  open: boolean;
  eyebrow: string;
  title: string;
  confirmLabel: string;
  confirmDisabled?: boolean;
  children: ReactNode;
  onConfirm: () => void;
  onClose: () => void;
}

export function ConfirmDialog({
  open,
  eyebrow,
  title,
  confirmLabel,
  confirmDisabled = false,
  children,
  onConfirm,
  onClose,
}: ConfirmDialogProps) {
  if (!open) return null;

  return (
    <ModalOverlay className="playlist-modal-backdrop" onClose={onClose}>
      <section
        className="playlist-modal playlist-confirm-modal"
        role="dialog"
        aria-modal="true"
        aria-label={title}
      >
        <header className="playlist-modal-head">
          <div className="playlist-modal-title-wrap">
            <span>{eyebrow}</span>
            <h2 className="playlist-modal-title">{title}</h2>
          </div>
          <button
            className="playlist-modal-close"
            type="button"
            aria-label="关闭"
            onClick={onClose}
          >
            <Icon name="close" />
          </button>
        </header>
        <div className="playlist-confirm-copy">{children}</div>
        <div className="playlist-create-actions">
          <button type="button" autoFocus onClick={onClose}>
            取消
          </button>
          <button
            className="is-danger"
            type="button"
            disabled={confirmDisabled}
            onClick={onConfirm}
          >
            {confirmLabel}
          </button>
        </div>
      </section>
    </ModalOverlay>
  );
}
