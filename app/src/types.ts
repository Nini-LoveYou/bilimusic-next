// v1.1 ｜ 2026-12-06 ｜ SourceKey 移除 flac

export type Theme = "light" | "dark";

export type SourceKey = "home" | "bilibili" | "local";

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

export type RailKey =
  | "now-playing"
  | "playlists"
  | "favorites"
  | "history"
  | "downloads"
  | "settings";

export type IconName =
  | "home"
  | "search-play"
  | "download"
  | "import"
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
  | "close";
