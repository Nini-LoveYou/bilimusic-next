//
// 桌面歌词的本地偏好：开关与位置/字号存 localStorage（两个 WebView 同源共享），
// 锁定态只在本次运行内有效，不落盘，避免重启后被锁在无法点击的状态。

const ENABLED_STORAGE_KEY = "bilimusic-desktop-lyrics-enabled";
const ENABLED_CHANGE_EVENT = "bilimusic-desktop-lyrics-enabled-change";
const LOCKED_CHANGE_EVENT = "bilimusic-desktop-lyrics-locked-change";
export const POSITION_STORAGE_KEY = "bilimusic-desktop-lyrics-position";
const FONT_SIZE_STORAGE_KEY = "bilimusic-desktop-lyrics-font-size";

export const DEFAULT_DESKTOP_LYRICS_FONT_SIZE = 34;
export const MIN_DESKTOP_LYRICS_FONT_SIZE = 24;
export const MAX_DESKTOP_LYRICS_FONT_SIZE = 48;

export interface DesktopLyricsPosition {
  x: number;
  y: number;
}

let locked = false;

export function readDesktopLyricsEnabled(): boolean {
  try {
    return localStorage.getItem(ENABLED_STORAGE_KEY) === "true";
  } catch {
    return false;
  }
}

export function writeDesktopLyricsEnabled(enabled: boolean): boolean {
  try {
    localStorage.setItem(ENABLED_STORAGE_KEY, enabled ? "true" : "false");
  } catch {
    return false;
  }
  window.dispatchEvent(
    new CustomEvent<boolean>(ENABLED_CHANGE_EVENT, { detail: enabled }),
  );
  return true;
}

export function subscribeDesktopLyricsEnabledChange(listener: (enabled: boolean) => void) {
  const handleChange = (event: Event) => {
    const detail = (event as CustomEvent<unknown>).detail;
    if (typeof detail === "boolean") listener(detail);
  };
  window.addEventListener(ENABLED_CHANGE_EVENT, handleChange);
  return () => window.removeEventListener(ENABLED_CHANGE_EVENT, handleChange);
}

export function readDesktopLyricsLocked(): boolean {
  return locked;
}

export function setDesktopLyricsLocked(next: boolean): void {
  if (locked === next) return;
  locked = next;
  window.dispatchEvent(new CustomEvent<boolean>(LOCKED_CHANGE_EVENT, { detail: next }));
}

export function subscribeDesktopLyricsLockedChange(listener: (locked: boolean) => void) {
  const handleChange = (event: Event) => {
    const detail = (event as CustomEvent<unknown>).detail;
    if (typeof detail === "boolean") listener(detail);
  };
  window.addEventListener(LOCKED_CHANGE_EVENT, handleChange);
  return () => window.removeEventListener(LOCKED_CHANGE_EVENT, handleChange);
}

export function readDesktopLyricsPosition(): DesktopLyricsPosition | null {
  try {
    const raw = localStorage.getItem(POSITION_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { x?: unknown; y?: unknown } | null;
    if (
      !parsed ||
      typeof parsed.x !== "number" ||
      typeof parsed.y !== "number" ||
      !Number.isFinite(parsed.x) ||
      !Number.isFinite(parsed.y)
    ) {
      return null;
    }
    return { x: Math.round(parsed.x), y: Math.round(parsed.y) };
  } catch {
    return null;
  }
}

export function writeDesktopLyricsPosition(position: DesktopLyricsPosition): boolean {
  try {
    localStorage.setItem(POSITION_STORAGE_KEY, JSON.stringify(position));
    return true;
  } catch {
    return false;
  }
}

export function clearDesktopLyricsPosition(): void {
  try {
    localStorage.removeItem(POSITION_STORAGE_KEY);
  } catch {
    // 本地存储不可用时忽略：窗口本身仍由 Rust 放回默认位置。
  }
}

export function clampDesktopLyricsFontSize(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_DESKTOP_LYRICS_FONT_SIZE;
  return Math.min(
    MAX_DESKTOP_LYRICS_FONT_SIZE,
    Math.max(MIN_DESKTOP_LYRICS_FONT_SIZE, Math.round(value)),
  );
}

export function readDesktopLyricsFontSize(): number {
  try {
    const raw = localStorage.getItem(FONT_SIZE_STORAGE_KEY);
    if (raw === null) return DEFAULT_DESKTOP_LYRICS_FONT_SIZE;
    return clampDesktopLyricsFontSize(Number(raw));
  } catch {
    return DEFAULT_DESKTOP_LYRICS_FONT_SIZE;
  }
}

export function writeDesktopLyricsFontSize(size: number): boolean {
  try {
    localStorage.setItem(FONT_SIZE_STORAGE_KEY, String(clampDesktopLyricsFontSize(size)));
    return true;
  } catch {
    return false;
  }
}

const COLOR_STORAGE_KEY = "bilimusic-desktop-lyrics-color";
export const DEFAULT_DESKTOP_LYRICS_COLOR = "#ffffff";

/** 只接受 #rgb / #rrggbb，统一成小写 6 位十六进制；非法值返回 null。 */
export function normalizeDesktopLyricsColor(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim().toLowerCase();
  const short = /^#([0-9a-f]{3})$/.exec(trimmed);
  if (short) {
    return `#${short[1]
      .split("")
      .map((channel) => channel + channel)
      .join("")}`;
  }
  return /^#[0-9a-f]{6}$/.test(trimmed) ? trimmed : null;
}

export function readDesktopLyricsColor(): string {
  try {
    return (
      normalizeDesktopLyricsColor(localStorage.getItem(COLOR_STORAGE_KEY)) ??
      DEFAULT_DESKTOP_LYRICS_COLOR
    );
  } catch {
    return DEFAULT_DESKTOP_LYRICS_COLOR;
  }
}

export function writeDesktopLyricsColor(color: string): boolean {
  const normalized = normalizeDesktopLyricsColor(color);
  if (!normalized) return false;
  try {
    localStorage.setItem(COLOR_STORAGE_KEY, normalized);
    return true;
  } catch {
    return false;
  }
}
