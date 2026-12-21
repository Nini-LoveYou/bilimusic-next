import type { RailKey, SourceKey } from "./types";

export const sources: Array<{
  key: SourceKey;
  label: string;
  icon: "search-play" | "import";
}> = [
  { key: "bilibili", label: "B站搜索", icon: "search-play" },
  { key: "local", label: "本地导入", icon: "import" },
];

export const railItems: Array<{
  key: RailKey;
  label: string;
  icon: "home" | "playlist" | "bookmark" | "clock" | "download" | "settings";
  badge?: string;
}> = [
  { key: "home", label: "首页", icon: "home" },
  { key: "playlists", label: "歌单", icon: "playlist" },
  { key: "favorites", label: "B站收藏夹", icon: "bookmark" },
  { key: "history", label: "播放历史", icon: "clock" },
  { key: "downloads", label: "下载中心", icon: "download" },
  { key: "settings", label: "偏好与设置", icon: "settings" },
];
