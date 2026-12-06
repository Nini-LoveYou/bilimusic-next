// v1.1 ｜ 2026-12-06 ｜ 追加下载歌曲到本地曲库并去重

import { create } from "zustand";
import { persist } from "zustand/middleware";
import type { PlayerTrack, TrackMetadataPatch } from "./playerStore";
import { playerTrackToPlaylistTrack, type PlaylistTrack } from "./playlistStore";

export const DOWNLOADED_LIBRARY_FOLDER_ID = "local-folder:downloads";

export interface LocalMusicFolder {
  id: string;
  title: string;
  tracks: PlaylistTrack[];
  playCount: number;
  createdAt: number;
  updatedAt: number;
}

interface LocalMusicStore {
  folders: LocalMusicFolder[];
  createFolder: (title: string, tracks: PlayerTrack[]) => LocalMusicFolder;
  addTracksToLibrary: (
    folderId: string,
    title: string,
    tracks: PlayerTrack[],
  ) => number;
  renameFolder: (folderId: string, title: string) => void;
  deleteFolder: (folderId: string) => void;
  removeTrack: (folderId: string, trackId: string) => void;
  updateTrackMetadata: (trackId: string, patch: TrackMetadataPatch) => void;
  recordPlay: (folderId: string) => void;
  refreshTrackCovers: (coversByPath: Record<string, string | null>) => void;
}

function createId() {
  return typeof crypto.randomUUID === "function"
    ? `local-folder:${crypto.randomUUID()}`
    : `local-folder:${Date.now()}:${Math.random().toString(16).slice(2)}`;
}

function uniqueTitle(folders: LocalMusicFolder[], requested: string, ignoreId?: string) {
  const base = requested.trim() || "本地音乐";
  const used = new Set(
    folders
      .filter((folder) => folder.id !== ignoreId)
      .map((folder) => folder.title.toLocaleLowerCase()),
  );
  if (!used.has(base.toLocaleLowerCase())) return base;
  let index = 2;
  while (used.has(`${base} ${index}`.toLocaleLowerCase())) index += 1;
  return `${base} ${index}`;
}

export const useLocalMusicStore = create<LocalMusicStore>()(
  persist(
    (set, get) => ({
      folders: [],

      createFolder: (title, tracks) => {
        const now = Date.now();
        const seen = new Set<string>();
        const uniqueTracks = tracks
          .filter((track) => {
            if (seen.has(track.id)) return false;
            seen.add(track.id);
            return true;
          })
          .map(playerTrackToPlaylistTrack);
        const folder: LocalMusicFolder = {
          id: createId(),
          title: uniqueTitle(get().folders, title),
          tracks: uniqueTracks,
          playCount: 0,
          createdAt: now,
          updatedAt: now,
        };
        set((state) => ({ folders: [folder, ...state.folders] }));
        return folder;
      },

      addTracksToLibrary: (folderId, title, tracks) => {
        const now = Date.now();
        const seen = new Set<string>();
        const converted = tracks
          .filter((track) => {
            if (seen.has(track.id)) return false;
            seen.add(track.id);
            return true;
          })
          .map(playerTrackToPlaylistTrack);
        let added = 0;
        set((state) => {
          const existing = state.folders.find((folder) => folder.id === folderId);
          if (!existing) {
            added = converted.length;
            return {
              folders: [
                {
                  id: folderId,
                  title: uniqueTitle(state.folders, title),
                  tracks: converted,
                  playCount: 0,
                  createdAt: now,
                  updatedAt: now,
                },
                ...state.folders,
              ],
            };
          }
          const existingIds = new Set(existing.tracks.map((track) => track.id));
          const missing = converted.filter((track) => !existingIds.has(track.id));
          added = missing.length;
          if (missing.length === 0) return state;
          return {
            folders: state.folders.map((folder) =>
              folder.id === folderId
                ? {
                    ...folder,
                    tracks: [...missing, ...folder.tracks],
                    updatedAt: now,
                  }
                : folder,
            ),
          };
        });
        return added;
      },

      renameFolder: (folderId, title) => {
        set((state) => ({
          folders: state.folders.map((folder) =>
            folder.id === folderId
              ? {
                  ...folder,
                  title: uniqueTitle(state.folders, title, folderId),
                  updatedAt: Date.now(),
                }
              : folder,
          ),
        }));
      },

      deleteFolder: (folderId) => {
        set((state) => ({
          folders: state.folders.filter((folder) => folder.id !== folderId),
        }));
      },

      removeTrack: (folderId, trackId) => {
        set((state) => ({
          folders: state.folders.map((folder) =>
            folder.id === folderId
              ? {
                  ...folder,
                  tracks: folder.tracks.filter((track) => track.id !== trackId),
                  updatedAt: Date.now(),
                }
              : folder,
          ),
        }));
      },

      updateTrackMetadata: (trackId, patch) => {
        set((state) => ({
          folders: state.folders.map((folder) => {
            if (!folder.tracks.some((track) => track.id === trackId)) {
              return folder;
            }
            return {
              ...folder,
              tracks: folder.tracks.map((track) =>
                track.id === trackId
                  ? {
                      ...track,
                      title: patch.title,
                      artist: patch.artist,
                      album: patch.album,
                    }
                  : track,
              ),
              updatedAt: Date.now(),
            };
          }),
        }));
      },

      recordPlay: (folderId) => {
        set((state) => ({
          folders: state.folders.map((folder) =>
            folder.id === folderId
              ? { ...folder, playCount: folder.playCount + 1 }
              : folder,
          ),
        }));
      },

      refreshTrackCovers: (coversByPath) => {
        set((state) => ({
          folders: state.folders.map((folder) => ({
            ...folder,
            tracks: folder.tracks.map((track) => {
              if (!track.localPath || !(track.localPath in coversByPath)) return track;
              const coverUrl = coversByPath[track.localPath];
              return {
                ...track,
                coverUrl,
                sourceCoverUrl: coverUrl,
              };
            }),
          })),
        }));
      },
    }),
    {
      name: "bilimusic-local-folders",
      version: 1,
    },
  ),
);
