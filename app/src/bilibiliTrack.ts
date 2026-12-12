// v1.0 ｜ 2026-12-12 ｜ B 站视频信息类型与播放曲目构造，供搜索页和分享识别共用

import type { PlayerTrack } from "./playerStore";

export interface BiliVideoPart {
  cid: number;
  page: number;
  title: string;
  durationSeconds: number;
}

export interface BiliVideoDetail {
  bvid: string;
  aid: number;
  title: string;
  artist: string;
  coverUrl: string;
  sourceCoverUrl: string;
  description: string;
  playCount: number;
  parts: BiliVideoPart[];
}

export function trackFromVideoPart(
  video: BiliVideoDetail,
  part: BiliVideoPart,
  streamUrl = "",
  qualityLabel?: string,
): PlayerTrack {
  const isCollection = video.parts.length > 1;
  return {
    id: `bilibili:${video.bvid}:${part.cid}`,
    title: isCollection ? part.title : video.title,
    artist: video.artist,
    album: isCollection ? `合集 · ${video.title}` : "B站音乐",
    coverUrl: video.coverUrl || null,
    sourceCoverUrl: video.sourceCoverUrl || null,
    streamUrl,
    durationSeconds: part.durationSeconds,
    source: "bilibili",
    qualityLabel,
    bilibili: { bvid: video.bvid, cid: part.cid },
  };
}
