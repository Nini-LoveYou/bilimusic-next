import type { RailKey, SourceKey } from "./types";

export const sources: Array<{
  key: SourceKey;
  label: string;
  icon: "home" | "search-play" | "download" | "import";
}> = [
  { key: "home", label: "首页", icon: "home" },
  { key: "bilibili", label: "B站搜索", icon: "search-play" },
  { key: "flac", label: "FLAC下载", icon: "download" },
  { key: "local", label: "本地导入", icon: "import" },
];

export const railItems: Array<{
  key: RailKey;
  label: string;
  icon: "disc" | "playlist" | "bookmark" | "clock" | "download" | "settings";
  badge?: string;
}> = [
  { key: "now-playing", label: "当前播放", icon: "disc" },
  { key: "playlists", label: "歌单", icon: "playlist" },
  { key: "favorites", label: "B站收藏夹", icon: "bookmark" },
  { key: "history", label: "播放历史", icon: "clock" },
  { key: "downloads", label: "下载内容", icon: "download", badge: "2" },
  { key: "settings", label: "设置", icon: "settings" },
];
