import { useEffect, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";

interface ModalOverlayProps {
  className: string;
  onClose: () => void;
  children: ReactNode;
}

let overlaySequence = 0;
const overlayStack: number[] = [];
let scrollLockCount = 0;
let originalBodyOverflow = "";
let originalMainOverflowY: string | null = null;

function acquireScrollLock() {
  if (scrollLockCount === 0) {
    const mainPanel = document.querySelector<HTMLElement>(".main-panel");
    originalBodyOverflow = document.body.style.overflow;
    originalMainOverflowY = mainPanel?.style.overflowY ?? null;
    if (mainPanel) mainPanel.style.overflowY = "hidden";
    document.body.style.overflow = "hidden";
  }
  scrollLockCount += 1;
}

function releaseScrollLock() {
  scrollLockCount = Math.max(0, scrollLockCount - 1);
  if (scrollLockCount > 0) return;
  const mainPanel = document.querySelector<HTMLElement>(".main-panel");
  if (mainPanel && originalMainOverflowY !== null) {
    mainPanel.style.overflowY = originalMainOverflowY;
  }
  document.body.style.overflow = originalBodyOverflow;
  originalMainOverflowY = null;
}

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
    acquireScrollLock();
    return releaseScrollLock;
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
