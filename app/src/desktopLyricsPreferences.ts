//
// 桌面歌词的本地偏好：开关与位置/字号存 localStorage（两个 WebView 同源共享），
// 锁定态只在本次运行内有效，不落盘，避免重启后被锁在无法点击的状态。

const ENABLED_STORAGE_KEY = "bilimusic-desktop-lyrics-enabled";
const ENABLED_CHANGE_EVENT = "bilimusic-desktop-lyrics-enabled-change";
const LOCKED_CHANGE_EVENT = "bilimusic-desktop-lyrics-locked-change";
export const POSITION_STORAGE_KEY = "bilimusic-desktop-lyrics-position";
const FONT_SIZE_STORAGE_KEY = "bilimusic-desktop-lyrics-font-size";
const SIZE_STORAGE_KEY = "bilimusic-desktop-lyrics-size";

export const DEFAULT_DESKTOP_LYRICS_FONT_SIZE = 38;
export const MIN_DESKTOP_LYRICS_FONT_SIZE = 24;

export interface DesktopLyricsPosition {
  x: number;
  y: number;
}

export interface DesktopLyricsSize {
  width: number;
  height: number;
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

export function readDesktopLyricsSize(): DesktopLyricsSize | null {
  try {
    const raw = localStorage.getItem(SIZE_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { width?: unknown; height?: unknown } | null;
    if (
      !parsed ||
      typeof parsed.width !== "number" ||
      typeof parsed.height !== "number" ||
      !Number.isFinite(parsed.width) ||
      !Number.isFinite(parsed.height) ||
      parsed.width <= 0 ||
      parsed.height <= 0
    ) {
      return null;
    }
    return { width: Math.round(parsed.width), height: Math.round(parsed.height) };
  } catch {
    return null;
  }
}

export function writeDesktopLyricsSize(size: DesktopLyricsSize): boolean {
  if (
    !Number.isFinite(size.width) ||
    !Number.isFinite(size.height) ||
    size.width <= 0 ||
    size.height <= 0
  ) {
    return false;
  }
  try {
    localStorage.setItem(
      SIZE_STORAGE_KEY,
      JSON.stringify({ width: Math.round(size.width), height: Math.round(size.height) }),
    );
    return true;
  } catch {
    return false;
  }
}

export function clearDesktopLyricsSize(): void {
  try {
    localStorage.removeItem(SIZE_STORAGE_KEY);
  } catch {
    // 忽略：下次仍按默认窗口尺寸打开。
  }
}

export function clampDesktopLyricsFontSize(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_DESKTOP_LYRICS_FONT_SIZE;
  return Math.max(MIN_DESKTOP_LYRICS_FONT_SIZE, Math.round(value));
}

/** 字号按钮的单次步长：按当前字号约 15% 取偶数，字号越大步长越大，最小 2px。 */
export function desktopLyricsFontSizeStep(size: number): number {
  if (!Number.isFinite(size) || size <= 0) return 2;
  return Math.max(2, Math.round((size * 0.15) / 2) * 2);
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
export interface DesktopLyricsHsv {
  h: number;
  s: number;
  v: number;
}

export function hexToDesktopLyricsHsv(value: string): DesktopLyricsHsv {
  const hex = normalizeDesktopLyricsColor(value);
  if (!hex) return { h: 0, s: 0, v: 100 };
  const r = parseInt(hex.slice(1, 3), 16) / 255;
  const g = parseInt(hex.slice(3, 5), 16) / 255;
  const b = parseInt(hex.slice(5, 7), 16) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const d = max - min;
  let h = 0;
  if (d > 0) {
    if (max === r) h = (g - b) / d + (g < b ? 6 : 0);
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h *= 60;
  }
  const s = max === 0 ? 0 : d / max;
  return { h: Math.round(h), s: Math.round(s * 100), v: Math.round(max * 100) };
}

export function desktopLyricsHsvToHex(h: number, s: number, v: number): string {
  const hue = ((h % 360) + 360) % 360;
  const sat = Math.min(100, Math.max(0, s)) / 100;
  const val = Math.min(100, Math.max(0, v)) / 100;
  const c = val * sat;
  const x = c * (1 - Math.abs(((hue / 60) % 2) - 1));
  const m = val - c;
  let r = 0;
  let g = 0;
  let b = 0;
  if (hue < 60) [r, g, b] = [c, x, 0];
  else if (hue < 120) [r, g, b] = [x, c, 0];
  else if (hue < 180) [r, g, b] = [0, c, x];
  else if (hue < 240) [r, g, b] = [0, x, c];
  else if (hue < 300) [r, g, b] = [x, 0, c];
  else [r, g, b] = [c, 0, x];
  const channel = (channelValue: number) =>
    Math.round((channelValue + m) * 255)
      .toString(16)
      .padStart(2, "0");
  return `#${channel(r)}${channel(g)}${channel(b)}`;
}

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
