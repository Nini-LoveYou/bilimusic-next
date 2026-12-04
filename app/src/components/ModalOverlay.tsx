import { useEffect, type ReactNode } from "react";
import { createPortal } from "react-dom";

interface ModalOverlayProps {
  className: string;
  onClose: () => void;
  children: ReactNode;
}

export function ModalOverlay({ className, onClose, children }: ModalOverlayProps) {
  useEffect(() => {
    const mainPanel = document.querySelector<HTMLElement>(".main-panel");
    const bodyOverflow = document.body.style.overflow;
    const mainOverflowY = mainPanel?.style.overflowY ?? "";
    if (mainPanel) mainPanel.style.overflowY = "hidden";
    document.body.style.overflow = "hidden";
    return () => {
      if (mainPanel) mainPanel.style.overflowY = mainOverflowY;
      document.body.style.overflow = bodyOverflow;
    };
  }, []);

  return createPortal(
    <div
      className={className}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      {children}
    </div>,
    document.body,
  );
}
