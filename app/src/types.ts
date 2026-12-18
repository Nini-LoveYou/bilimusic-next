// v1.1 ｜ 2026-12-06 ｜ SourceKey 移除 flac

export type Theme = "light" | "dark";

// 顶栏的两个导入来源。首页不在其中——它已经回到侧栏，跟歌单那些平级。
export type SourceKey = "bilibili" | "local";

export type RailKey =
  | "home"
  | "playlists"
  | "favorites"
  | "history"
  | "downloads"
  | "settings";

// 全窗口唯一的导航键：侧栏页和顶栏来源共用一套，任何时刻只有一处是「当前页」。
export type ViewKey = RailKey | SourceKey;

export interface GlobalSearchRequest {
  query: string;
  requestId: number;
}

export interface BiliAccount {
  isLoggedIn: boolean;
  mid: number;
  name: string;
  avatarUrl: string;
  level: number;
  vipStatus: number;
  vipType: number;
  vipLabel: string;
  isSeniorMember: number;
}

export interface BiliLoginQr {
  url: string;
  qrcodeKey: string;
}

export type BiliLoginStatus = "confirmed" | "scanned" | "pending" | "expired" | "error";

export interface BiliLoginPoll {
  status: BiliLoginStatus;
  message: string;
}

export interface BiliFavoriteFolder {
  id: number;
  title: string;
  coverUrl: string;
  sourceCoverUrl: string;
  mediaCount: number;
  playCount: number;
}

export type IconName =
  | "home"
  | "search-play"
  | "download"
  | "import"
  | "music"
  | "disc"
  | "playlist"
  | "playlist-plus"
  | "heart"
  | "bookmark"
  | "grip"
  | "move"
  | "menu"
  | "edit"
  | "eye"
  | "eye-off"
  | "clock"
  | "settings"
  | "search"
  | "sun"
  | "moon"
  | "play"
  | "pause"
  | "video"
  | "image"
  | "more"
  | "arrow"
  | "sequential"
  | "shuffle"
  | "prev"
  | "next"
  | "repeat"
  | "repeat-one"
  | "volume"
  | "volume-low"
  | "volume-mute"
  | "queue"
  | "lyrics"
  | "more"
  | "more-vertical"
  | "trash"
  | "folder"
  | "link"
  | "minimize"
  | "maximize"
  | "close"
  | "chevron-down";
