import type { LyricLine } from "../lyrics";

/** 主窗口 → 桌面歌词：播放状态与同步歌词快照。 */
export const DESKTOP_LYRICS_STATE_EVENT = "desktop-lyrics:state";
/** 桌面歌词 → 主窗口：播放控制指令。 */
export const DESKTOP_LYRICS_CONTROL_EVENT = "desktop-lyrics:control";
/** 桌面歌词 → 主窗口：挂载完成，请求一份当前快照。 */
export const DESKTOP_LYRICS_READY_EVENT = "desktop-lyrics:ready";
/** Rust → 主窗口：托盘/设置切换开关后的偏好回包。 */
export const DESKTOP_LYRICS_PREFERENCE_EVENT = "desktop-lyrics:preference";
/** Rust → 桌面歌词窗口：锁定状态变化，用于弹出提示徽标。 */
export const DESKTOP_LYRICS_LOCKED_EVENT = "desktop-lyrics:locked";
/** Rust → 主窗口：托盘重置了歌词窗位置，清掉保存的位置。 */
export const DESKTOP_LYRICS_POSITION_RESET_EVENT = "desktop-lyrics:position-reset";

export interface DesktopLyricsSnapshot {
  hasTrack: boolean;
  trackId: string;
  title: string;
  artist: string;
  coverUrl: string | null;
  isPlaying: boolean;
  isLoading: boolean;
  currentTime: number;
  duration: number;
  /** 已按当前曲目偏移校准过的同步歌词；纯文本或无歌词时为 null。 */
  lines: LyricLine[] | null;
  /** 主窗口当前强调色色相，歌词发光与点缀色跟着变。 */
  accentHue: number;
  /** 快照发送时的系统时间戳（毫秒），歌词窗用来补偿跨窗口传输延迟。 */
  sentAt: number;
}

export type DesktopLyricsControlAction = "toggle" | "next" | "previous";

export interface DesktopLyricsControl {
  action: DesktopLyricsControlAction;
}

export interface DesktopLyricsPreference {
  enabled: boolean;
  locked: boolean;
}

export const EMPTY_DESKTOP_LYRICS_SNAPSHOT: DesktopLyricsSnapshot = {
  hasTrack: false,
  trackId: "",
  title: "",
  artist: "",
  coverUrl: null,
  isPlaying: false,
  isLoading: false,
  currentTime: 0,
  duration: 0,
  lines: null,
  accentHue: 222,
  sentAt: 0,
};
