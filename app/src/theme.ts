// v1.0 ｜ 2026-12-06 ｜ 主题读写与跨组件同步事件

import type { Theme } from "./types";

const THEME_STORAGE_KEY = "bilimusic-theme";
const THEME_CHANGE_EVENT = "bilimusic-theme-change";

export function readStoredTheme(): Theme {
  try {
    return localStorage.getItem(THEME_STORAGE_KEY) === "dark" ? "dark" : "light";
  } catch {
    return "light";
  }
}

export function applyTheme(theme: Theme) {
  document.documentElement.dataset.theme = theme;
  try {
    localStorage.setItem(THEME_STORAGE_KEY, theme);
  } catch {
    // 存储不可用时只影响下次启动，不阻断当前主题切换。
  }
  window.dispatchEvent(new CustomEvent<Theme>(THEME_CHANGE_EVENT, { detail: theme }));
}

export function subscribeThemeChange(listener: (theme: Theme) => void) {
  const handleChange = (event: Event) => {
    const detail = (event as CustomEvent<unknown>).detail;
    if (detail === "light" || detail === "dark") listener(detail);
  };
  window.addEventListener(THEME_CHANGE_EVENT, handleChange);
  return () => window.removeEventListener(THEME_CHANGE_EVENT, handleChange);
}
