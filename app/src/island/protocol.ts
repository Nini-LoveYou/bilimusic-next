// v1.1 ｜ 2026-12-15 ｜ 悬停卡片：快照带喜欢/静音/主题，指令加 seek/like/mute

/** 主窗口 → 胶囊：播放状态快照。 */
export const ISLAND_STATE_EVENT = "island:state";
/** 胶囊 → 主窗口：控制指令。 */
export const ISLAND_CONTROL_EVENT = "island:control";
/** 胶囊 → 主窗口：挂载完成，请求一份当前快照。 */
export const ISLAND_READY_EVENT = "island:ready";
/** Rust → 胶囊：任务栏背景亮度判定（true=深底用白字）。 */
export const ISLAND_BACKGROUND_EVENT = "island:background";
/** Rust → 胶囊：进岛/回主窗口时重置展开态。 */
export const ISLAND_RESET_EVENT = "island:reset";

export interface IslandSnapshot {
  hasTrack: boolean;
  trackId: string;
  title: string;
  artist: string;
  coverUrl: string | null;
  isPlaying: boolean;
  isLoading: boolean;
  currentTime: number;
  duration: number;
  liked: boolean;
  muted: boolean;
  /** 当前歌词句（同步歌词才有）；null 时胶囊显示歌名。 */
  lyric: string | null;
  /** 贴边偏好：右模式胶囊内容右对齐，透明尾巴甩向空白侧。 */
  side: "left" | "right";
  /** 主窗口软件主题，悬停卡片配色跟它走。 */
  theme: "light" | "dark";
}

export type IslandControlAction =
  | "toggle"
  | "next"
  | "previous"
  | "seek"
  | "like"
  | "mute";

export interface IslandControl {
  action: IslandControlAction;
  /** seek 专用：目标秒数。 */
  seconds?: number;
}

export const EMPTY_ISLAND_SNAPSHOT: IslandSnapshot = {
  hasTrack: false,
  trackId: "",
  title: "",
  artist: "",
  coverUrl: null,
  isPlaying: false,
  isLoading: false,
  currentTime: 0,
  duration: 0,
  liked: false,
  muted: false,
  lyric: null,
  side: "right",
  theme: "light",
};
