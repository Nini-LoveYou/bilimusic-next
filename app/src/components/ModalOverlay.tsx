// v1.1 ｜ 2026-12-12 ｜ 关闭时先播放退场动画再卸载

import { useEffect, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useExitPresence } from "../useExitMotion";

interface ModalOverlayProps {
  /** 省略时按「已打开」处理，保持旧调用点直接按需挂载的写法可用。 */
  open?: boolean;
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

export function ModalOverlay({
  open = true,
  className,
  onClose,
  children,
}: ModalOverlayProps) {
  const overlayIdRef = useRef(0);
  if (overlayIdRef.current === 0) overlayIdRef.current = ++overlaySequence;
  const { mounted, exiting } = useExitPresence(open);

  // 组件在关闭后仍会保留一帧用于退场，所以副作用要跟着 mounted 走，
  // 不能像以前那样挂在组件挂载上。
  useEffect(() => {
    if (!mounted) return;
    const overlayId = overlayIdRef.current;
    overlayStack.push(overlayId);
    return () => {
      const index = overlayStack.lastIndexOf(overlayId);
      if (index >= 0) overlayStack.splice(index, 1);
    };
  }, [mounted]);

  useEffect(() => {
    if (!mounted) return;
    acquireScrollLock();
    return releaseScrollLock;
  }, [mounted]);

  useEffect(() => {
    if (!mounted || !open) return;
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
  }, [mounted, open, onClose]);

  if (!mounted) return null;

  return createPortal(
    <div
      className={exiting ? `${className} is-exiting` : className}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      {children}
    </div>,
    document.body,
  );
}
