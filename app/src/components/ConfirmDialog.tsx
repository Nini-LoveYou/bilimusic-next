import type { ReactNode } from "react";
import { Icon } from "./Icon";
import { ModalOverlay } from "./ModalOverlay";

interface ConfirmDialogProps {
  open: boolean;
  /** 省略时标题上方不再显示那行小字。 */
  eyebrow?: string;
  title: string;
  confirmLabel: string;
  /** 默认是危险操作的红色按钮；普通确认可用强调色。 */
  confirmTone?: "danger" | "primary";
  confirmDisabled?: boolean;
  /** 底部已有「取消」，需要时可以去掉右上角的关闭按钮。 */
  showClose?: boolean;
  children: ReactNode;
  onConfirm: () => void;
  onClose: () => void;
}

export function ConfirmDialog({
  open,
  eyebrow,
  title,
  confirmLabel,
  confirmTone = "danger",
  confirmDisabled = false,
  showClose = true,
  children,
  onConfirm,
  onClose,
}: ConfirmDialogProps) {
  return (
    <ModalOverlay open={open} className="playlist-modal-backdrop" onClose={onClose}>
      <section
        className="playlist-modal playlist-confirm-modal"
        role="dialog"
        aria-modal="true"
        aria-label={title}
      >
        <header className="playlist-modal-head">
          <div className="playlist-modal-title-wrap">
            {eyebrow ? <span>{eyebrow}</span> : null}
            <h2 className="playlist-modal-title">{title}</h2>
          </div>
          {showClose ? (
            <button
              className="playlist-modal-close"
              type="button"
              aria-label="关闭"
              onClick={onClose}
            >
              <Icon name="close" />
            </button>
          ) : null}
        </header>
        <div className="playlist-confirm-copy">{children}</div>
        <div className="playlist-create-actions">
          <button type="button" autoFocus onClick={onClose}>
            取消
          </button>
          <button
            className={confirmTone === "primary" ? "is-primary" : "is-danger"}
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
