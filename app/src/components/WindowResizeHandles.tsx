import { getCurrentWindow } from "@tauri-apps/api/window";
import type { PointerEvent as ReactPointerEvent } from "react";

type ResizeDirection =
  | "East"
  | "North"
  | "NorthEast"
  | "NorthWest"
  | "South"
  | "SouthEast"
  | "SouthWest"
  | "West";

const resizeHandles: ResizeDirection[] = [
  "North",
  "NorthEast",
  "East",
  "SouthEast",
  "South",
  "SouthWest",
  "West",
  "NorthWest",
];

export function WindowResizeHandles() {
  const startResize = (direction: ResizeDirection) => (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    event.preventDefault();
    void getCurrentWindow().startResizeDragging(direction).catch(() => {
      // Resize handles are inert when the UI is opened in a normal browser.
    });
  };

  return (
    <div className="window-resize-layer" aria-hidden="true">
      {resizeHandles.map((direction) => (
        <div
          className="window-resize-handle"
          data-direction={direction}
          key={direction}
          onPointerDown={startResize(direction)}
        />
      ))}
    </div>
  );
}
