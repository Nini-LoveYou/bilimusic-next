// v1.1 ｜ 2026-12-18 ｜ 灵动岛贴边偏好：默认右侧，左侧为可选项

const SIDE_STORAGE_KEY = "bilimusic-island-side";
const SIDE_CHANGE_EVENT = "bilimusic-island-side-change";

export type IslandSide = "left" | "right";

const DEFAULT_SIDE: IslandSide = "right";

export function readIslandSide(): IslandSide {
  try {
    // 只有明确存过 left 才贴左；未保存、旧值异常或读取失败都回退默认右侧。
    return localStorage.getItem(SIDE_STORAGE_KEY) === "left" ? "left" : DEFAULT_SIDE;
  } catch {
    return DEFAULT_SIDE;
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
