// v1.0 ｜ 2026-12-15 ｜ 歌词来源服务层：B 站字幕与在线歌词候选的 invoke 封装

import { invoke } from "@tauri-apps/api/core";

export interface SubtitleChoice {
  language: string;
  label: string;
  ai: boolean;
}

export interface SubtitleLine {
  from: number;
  to: number;
  text: string;
}

export interface LyricCandidate {
  provider: "lrclib" | "netease" | "qq";
  id: string;
  title: string;
  artist: string;
  album: string;
  durationSeconds: number;
  synced: boolean;
}

export const getBiliSubtitles = (bvid: string, cid: number) =>
  invoke<SubtitleChoice[]>("get_bilibili_subtitles", { bvid, cid });

export const getBiliSubtitleLines = (bvid: string, cid: number, language: string) =>
  invoke<SubtitleLine[]>("get_bilibili_subtitle_lines", { bvid, cid, language });

export const searchOnlineLyrics = (title: string, artist: string, durationSeconds: number) =>
  invoke<LyricCandidate[]>("search_online_lyrics", { title, artist, durationSeconds });

export const fetchOnlineLyrics = (provider: string, id: string) =>
  invoke<{ text: string }>("fetch_online_lyrics", { provider, id });