export type Theme = "light" | "dark";

export type SourceKey = "home" | "bilibili" | "flac" | "local";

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
  | "heart"
  | "clock"
  | "settings"
  | "search"
  | "sun"
  | "moon"
  | "play"
  | "pause"
  | "arrow"
  | "shuffle"
  | "prev"
  | "next"
  | "repeat"
  | "volume"
  | "queue"
  | "lyrics"
  | "more"
  | "folder"
  | "link"
  | "minimize"
  | "maximize"
  | "close";

export interface Track {
  id: string;
  title: string;
  artist: string;
  duration: string;
  artClass: string;
  source?: "bilibili" | "local" | "flac";
}
