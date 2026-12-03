import type { RailKey, SourceKey, Track } from "./types";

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
  icon: "disc" | "playlist" | "heart" | "clock" | "download" | "settings";
  badge?: string;
}> = [
  { key: "now-playing", label: "当前播放", icon: "disc" },
  { key: "playlists", label: "歌单", icon: "playlist" },
  { key: "favorites", label: "B站收藏夹", icon: "heart" },
  { key: "history", label: "历史", icon: "clock" },
  { key: "downloads", label: "下载内容", icon: "download", badge: "2" },
  { key: "settings", label: "设置", icon: "settings" },
];

export const currentTrack: Track = {
  id: "night-flight",
  title: "夜间飞行",
  artist: "林澈",
  duration: "4:32",
  artClass: "art-a",
};

export const queue: Track[] = [
  currentTrack,
  {
    id: "sunday-refraction",
    title: "星期天折射",
    artist: "海岸信号",
    duration: "3:48",
    artClass: "art-b",
  },
  {
    id: "last-train",
    title: "最后一班地铁",
    artist: "北纬 31°",
    duration: "5:06",
    artClass: "art-c",
  },
  {
    id: "window-wind",
    title: "风从窗户进来",
    artist: "纸箱乐队",
    duration: "3:21",
    artClass: "art-d",
  },
];

export const recentTracks: Array<Track & { playedAt: string; sourceLabel: string }> = [
  {
    id: "glass-sea",
    title: "玻璃海",
    artist: "陈雾",
    duration: "3:22",
    artClass: "art-b",
    playedAt: "昨日 22:41",
    source: "bilibili",
    sourceLabel: "B站",
  },
  {
    id: "soft-horizon",
    title: "Soft Horizon",
    artist: "NOVA",
    duration: "4:21",
    artClass: "art-c",
    playedAt: "昨日 21:16",
    source: "local",
    sourceLabel: "本地",
  },
  {
    id: "slow-highway",
    title: "慢速公路",
    artist: "青山与海",
    duration: "4:07",
    artClass: "art-e",
    playedAt: "12 月 1 日",
    source: "flac",
    sourceLabel: "FLAC",
  },
  {
    id: "after-rain",
    title: "雨停以后",
    artist: "晚风电台",
    duration: "3:54",
    artClass: "art-d",
    playedAt: "11 月 29 日",
    source: "bilibili",
    sourceLabel: "B站",
  },
];
