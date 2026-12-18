import { create } from "zustand";
import { persist } from "zustand/middleware";
import type { PlayerTrack, TrackMetadataPatch } from "./playerStore";

export interface HistoryTrack {
  id: string;
  title: string;
  artist: string;
  album: string | null;
  coverUrl: string | null;
  sourceCoverUrl: string | null;
  durationSeconds: number;
  source: "local" | "bilibili";
  localPath: string | null;
  bilibili: {
    bvid: string;
    cid: number;
  } | null;
}

export interface HistoryEntry {
  id: string;
  track: HistoryTrack;
  playedAt: number;
}

export interface UniqueHistoryEntry {
  track: HistoryTrack;
  playedAt: number;
  playCount: number;
}

interface HistoryStore {
  entries: HistoryEntry[];
  recordPlay: (track: PlayerTrack) => void;
  updateTrackMetadata: (trackId: string, patch: TrackMetadataPatch) => void;
  removeTrack: (trackId: string) => void;
  clearHistory: () => void;
  /** 备份导入：整表替换并沿用历史条数上限。 */
  replaceEntries: (entries: HistoryEntry[]) => void;
}

const MAX_HISTORY_ENTRIES = 300;

function createEntryId() {
  return typeof crypto.randomUUID === "function"
    ? `history:${crypto.randomUUID()}`
    : `history:${Date.now()}:${Math.random().toString(16).slice(2)}`;
}

function toHistoryTrack(track: PlayerTrack): HistoryTrack {
  return {
    id: track.id,
    title: track.title,
    artist: track.artist,
    album: track.album,
    coverUrl: track.coverUrl,
    sourceCoverUrl: track.sourceCoverUrl ?? null,
    durationSeconds: track.durationSeconds,
    source: track.source,
    localPath: track.localPath ?? null,
    bilibili: track.bilibili ?? null,
  };
}

export function historyTrackToPlayerTrack(track: HistoryTrack): PlayerTrack {
  return {
    id: track.id,
    title: track.title,
    artist: track.artist,
    album: track.album,
    coverUrl: track.coverUrl,
    streamUrl: "",
    durationSeconds: track.durationSeconds,
    source: track.source,
    sourceCoverUrl: track.sourceCoverUrl,
    localPath: track.localPath,
    bilibili: track.bilibili,
  };
}

export function selectUniqueHistory(
  entries: HistoryEntry[],
  limit?: number,
): UniqueHistoryEntry[] {
  const unique = new Map<string, UniqueHistoryEntry>();
  const sorted = [...entries].sort((left, right) => right.playedAt - left.playedAt);

  for (const entry of sorted) {
    const existing = unique.get(entry.track.id);
    if (existing) {
      existing.playCount += 1;
      continue;
    }
    unique.set(entry.track.id, {
      track: entry.track,
      playedAt: entry.playedAt,
      playCount: 1,
    });
  }

  const result = Array.from(unique.values());
  return typeof limit === "number" ? result.slice(0, limit) : result;
}

export const useHistoryStore = create<HistoryStore>()(
  persist(
    (set) => ({
      entries: [],

      recordPlay: (track) => {
        const entry: HistoryEntry = {
          id: createEntryId(),
          track: toHistoryTrack(track),
          playedAt: Date.now(),
        };
        set((state) => ({
          entries: [entry, ...state.entries].slice(0, MAX_HISTORY_ENTRIES),
        }));
      },

      updateTrackMetadata: (trackId, patch) => {
        set((state) => ({
          entries: state.entries.map((entry) =>
            entry.track.id === trackId
              ? {
                  ...entry,
                  track: {
                    ...entry.track,
                    title: patch.title,
                    artist: patch.artist,
                    album: patch.album,
                  },
                }
              : entry,
          ),
        }));
      },

      removeTrack: (trackId) => {
        set((state) => ({
          entries: state.entries.filter((entry) => entry.track.id !== trackId),
        }));
      },

      clearHistory: () => set({ entries: [] }),

      replaceEntries: (entries) => {
        set({ entries: entries.slice(0, MAX_HISTORY_ENTRIES) });
      },
    }),
    {
      name: "bilimusic-play-history",
      version: 1,
    },
  ),
);
