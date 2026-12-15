// v1.0 ｜ 2026-12-15 ｜ 曲目歌词存库：自动匹配/手动挑选的结果与字幕语言 override，zustand persist

import { create } from "zustand";
import { persist } from "zustand/middleware";

export interface SavedTrackLyrics {
  /** auto = 自动匹配落库；manual = 用户在挑选器里选定。manual 优先于字幕。 */
  kind: "auto" | "manual";
  provider: string;
  candidateId?: string;
  title: string;
  artist: string;
  rawText: string;
  savedAt: number;
}

interface LyricsStore {
  saved: Record<string, SavedTrackLyrics>;
  /** 按曲目覆盖字幕语言；空串表示跟随全局偏好。 */
  subtitleLang: Record<string, string>;
  save: (trackId: string, entry: SavedTrackLyrics) => void;
  clear: (trackId: string) => void;
  setSubtitleLang: (trackId: string, language: string) => void;
}

const MAX_SAVED_ENTRIES = 500;

function prune(saved: Record<string, SavedTrackLyrics>) {
  const entries = Object.entries(saved);
  if (entries.length <= MAX_SAVED_ENTRIES) return saved;
  entries.sort((left, right) => right[1].savedAt - left[1].savedAt);
  return Object.fromEntries(entries.slice(0, MAX_SAVED_ENTRIES));
}

export const useLyricsStore = create<LyricsStore>()(
  persist(
    (set) => ({
      saved: {},
      subtitleLang: {},
      save: (trackId, entry) =>
        set((state) => ({
          saved: prune({ ...state.saved, [trackId]: entry }),
        })),
      clear: (trackId) =>
        set((state) => {
          const saved = { ...state.saved };
          delete saved[trackId];
          return { saved };
        }),
      setSubtitleLang: (trackId, language) =>
        set((state) => ({
          subtitleLang: { ...state.subtitleLang, [trackId]: language },
        })),
    }),
    {
      name: "bilimusic-track-lyrics",
      version: 1,
      partialize: (state) => ({ saved: state.saved, subtitleLang: state.subtitleLang }),
    },
  ),
);