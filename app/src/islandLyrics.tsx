// v1.0 ｜ 2026-12-15 ｜ 灵动岛歌词馈送：主窗口常驻解析一份歌词，桥按进度取当前句
//
// 抽屉/沉浸页的 useTrackLyrics 只在打开时解析，最小化后胶囊拿不到词。
// 这里常驻跑一份编排（本地 LRC/字幕/自动匹配），把同步歌词行 publish 给
// islandBridge；桥在每次快照里按 currentTime 取当前句。只供主窗口使用，
// 胶囊窗口绝不 import 本模块（会连带拉进 playerStore 的音频元素）。

import { useEffect } from "react";
import type { LyricLine } from "./lyrics";
import { usePlayerStore } from "./playerStore";
import { useTrackLyrics } from "./useTrackLyrics";

interface IslandLyricSource {
  trackId: string;
  lines: LyricLine[] | null;
}

let source: IslandLyricSource = { trackId: "", lines: null };
const listeners = new Set<() => void>();

export function publishIslandLyrics(trackId: string, lines: LyricLine[] | null) {
  source = { trackId, lines };
  listeners.forEach((listener) => listener());
}

export function subscribeIslandLyrics(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function readIslandLyricSource(): IslandLyricSource {
  return source;
}

/** 挂在 App 里常驻解析；只取同步歌词，纯文本歌词不算（没法按句滚）。 */
export function IslandLyricsFeed() {
  const { lyrics } = useTrackLyrics(true);
  const trackId = usePlayerStore((state) => state.queue[state.currentIndex]?.id ?? "");

  useEffect(() => {
    publishIslandLyrics(trackId, lyrics?.synced ? lyrics.lines : null);
  }, [trackId, lyrics]);

  return null;
}