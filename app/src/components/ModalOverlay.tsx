import { useEffect, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";

interface ModalOverlayProps {
  className: string;
  onClose: () => void;
  children: ReactNode;
}

let overlaySequence = 0;
const overlayStack: number[] = [];

export function ModalOverlay({ className, onClose, children }: ModalOverlayProps) {
  const overlayIdRef = useRef(0);
  if (overlayIdRef.current === 0) overlayIdRef.current = ++overlaySequence;

  useEffect(() => {
    const overlayId = overlayIdRef.current;
    overlayStack.push(overlayId);
    return () => {
      const index = overlayStack.lastIndexOf(overlayId);
      if (index >= 0) overlayStack.splice(index, 1);
    };
  }, []);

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

  useEffect(() => {
    const handleKeydown = (event: KeyboardEvent) => {
      if (
        event.key === "Escape" &&
        overlayStack[overlayStack.length - 1] === overlayIdRef.current
      ) {
        onClose();
      }
    };
    window.addEventListener("keydown", handleKeydown);
    return () => window.removeEventListener("keydown", handleKeydown);
  }, [onClose]);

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
