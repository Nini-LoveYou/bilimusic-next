// v1.0 ｜ 2026-12-12 ｜ B 站搜索会话缓存：视图卸载后回到页面仍保留上一次的搜索现场

import type { BiliVideoDetail, BiliVideoPart } from "./bilibiliTrack";

export interface BiliSearchItem {
  bvid: string;
  title: string;
  artist: string;
  coverUrl: string;
  sourceCoverUrl: string;
  durationSeconds: number;
  playCount: number;
  description: string;
  category: string;
}

export type BiliSearchMode = "music" | "all";

export interface BiliPlayedVideo {
  video: BiliVideoDetail;
  part: BiliVideoPart;
}

export interface BiliSearchSession {
  keyword: string;
  results: BiliSearchItem[];
  total: number;
  hasSearched: boolean;
  searchMode: BiliSearchMode;
  searchError: string;
  page: number;
  hasMore: boolean;
  selectedBvid: string;
  selectedVideo: BiliVideoDetail | null;
  selectMode: boolean;
  selectedBvids: string[];
  lastPlayed: BiliPlayedVideo | null;
}

let session: BiliSearchSession | null = null;
let consumedRequestId = 0;

export function readBiliSearchSession(): BiliSearchSession | null {
  return session;
}

export function writeBiliSearchSession(next: BiliSearchSession) {
  session = next;
}

export function clearBiliSearchSession() {
  session = null;
  consumedRequestId = 0;
}

// 只有顶栏新发起的一次搜索才该重跑；从别的页面切回来沿用会话缓存。
export function consumeSearchRequest(requestId: number): boolean {
  if (requestId <= 0 || requestId === consumedRequestId) return false;
  consumedRequestId = requestId;
  return true;
}
