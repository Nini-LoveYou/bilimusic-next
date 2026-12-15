// v1.0 ｜ 2026-12-15 ｜ 灵动岛贴边偏好：左/右，读写与跨组件同步

const SIDE_STORAGE_KEY = "bilimusic-island-side";
const SIDE_CHANGE_EVENT = "bilimusic-island-side-change";

export type IslandSide = "left" | "right";

export function readIslandSide(): IslandSide {
  try {
    return localStorage.getItem(SIDE_STORAGE_KEY) === "right" ? "right" : "left";
  } catch {
    return "left";
  }
}

export function writeIslandSide(side: IslandSide): boolean {
  try {
    localStorage.setItem(SIDE_STORAGE_KEY, side);
  } catch {
    return false;
  }
  window.dispatchEvent(new CustomEvent<IslandSide>(SIDE_CHANGE_EVENT, { detail: side }));
  return true;
}

export function subscribeIslandSideChange(listener: (side: IslandSide) => void) {
  const handleChange = (event: Event) => {
    const detail = (event as CustomEvent<unknown>).detail;
    if (detail === "left" || detail === "right") listener(detail);
  };
  window.addEventListener(SIDE_CHANGE_EVENT, handleChange);
  return () => window.removeEventListener(SIDE_CHANGE_EVENT, handleChange);
}