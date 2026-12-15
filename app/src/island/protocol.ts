// v1.0 ｜ 2026-12-15 ｜ 灵动岛胶囊与主窗口之间的事件协议

/** 主窗口 → 胶囊：播放状态快照。 */
export const ISLAND_STATE_EVENT = "island:state";
/** 胶囊 → 主窗口：控制指令。 */
export const ISLAND_CONTROL_EVENT = "island:control";
/** 胶囊 → 主窗口：挂载完成，请求一份当前快照。 */
export const ISLAND_READY_EVENT = "island:ready";
/** Rust → 胶囊：任务栏背景亮度判定（true=深底用白字）。 */
export const ISLAND_BACKGROUND_EVENT = "island:background";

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
}

export type IslandControlAction = "toggle" | "next" | "previous";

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
};