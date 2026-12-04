import { create } from "zustand";
import { persist } from "zustand/middleware";
import type { PlayerTrack } from "./playerStore";

export interface PlaylistTrack {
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

export interface MusicPlaylist {
  id: string;
  title: string;
  description: string;
  coverUrl: string | null;
  tracks: PlaylistTrack[];
  playCount: number;
  createdAt: number;
  updatedAt: number;
}

export function playlistCoverUrl(playlist: MusicPlaylist) {
  if (playlist.coverUrl) return playlist.coverUrl;
  const track = playlist.tracks.find((item) => item.sourceCoverUrl || item.coverUrl);
  return track?.sourceCoverUrl || track?.coverUrl || null;
}

interface CreatePlaylistInput {
  title: string;
  description?: string;
  coverUrl?: string | null;
}

interface UpdatePlaylistInput {
  title: string;
  description?: string;
  coverUrl?: string | null;
}

interface PlaylistStore {
  playlists: MusicPlaylist[];
  createPlaylist: (input: CreatePlaylistInput) => MusicPlaylist;
  updatePlaylist: (playlistId: string, input: UpdatePlaylistInput) => void;
  deletePlaylist: (playlistId: string) => void;
  addTracks: (playlistId: string, tracks: PlayerTrack[]) => number;
  removeTrack: (playlistId: string, trackId: string) => void;
  recordPlay: (playlistId: string) => void;
}

function createId() {
  return typeof crypto.randomUUID === "function"
    ? `playlist:${crypto.randomUUID()}`
    : `playlist:${Date.now()}:${Math.random().toString(16).slice(2)}`;
}

function uniqueTitle(playlists: MusicPlaylist[], requested: string, ignoreId?: string) {
  const base = requested.trim() || "新建歌单";
  const used = new Set(
    playlists
      .filter((playlist) => playlist.id !== ignoreId)
      .map((playlist) => playlist.title.toLocaleLowerCase()),
  );
  if (!used.has(base.toLocaleLowerCase())) return base;
  let index = 2;
  while (used.has(`${base} ${index}`.toLocaleLowerCase())) index += 1;
  return `${base} ${index}`;
}

export function playerTrackToPlaylistTrack(track: PlayerTrack): PlaylistTrack {
  return {
    id: track.id,
    title: track.title,
    artist: track.artist,
    album: track.album,
    coverUrl: track.coverUrl,
    sourceCoverUrl: track.sourceCoverUrl ?? track.coverUrl,
    durationSeconds: track.durationSeconds,
    source: track.source,
    localPath: track.localPath ?? null,
    bilibili: track.bilibili ?? null,
  };
}

export function playlistTrackToPlayerTrack(track: PlaylistTrack): PlayerTrack {
  return {
    id: track.id,
    title: track.title,
    artist: track.artist,
    album: track.album,
    coverUrl: track.coverUrl,
    sourceCoverUrl: track.sourceCoverUrl,
    streamUrl: "",
    durationSeconds: track.durationSeconds,
    source: track.source,
    localPath: track.localPath,
    bilibili: track.bilibili,
  };
}

export const usePlaylistStore = create<PlaylistStore>()(
  persist(
    (set, get) => ({
      playlists: [],

      createPlaylist: (input) => {
        const now = Date.now();
        const playlist: MusicPlaylist = {
          id: createId(),
          title: uniqueTitle(get().playlists, input.title),
          description: input.description?.trim() ?? "",
          coverUrl: input.coverUrl?.trim() || null,
          tracks: [],
          playCount: 0,
          createdAt: now,
          updatedAt: now,
        };
        set((state) => ({ playlists: [playlist, ...state.playlists] }));
        return playlist;
      },

      updatePlaylist: (playlistId, input) => {
        set((state) => ({
          playlists: state.playlists.map((playlist) =>
            playlist.id === playlistId
              ? {
                  ...playlist,
                  title: uniqueTitle(state.playlists, input.title, playlistId),
                  description: input.description?.trim() ?? playlist.description,
                  coverUrl:
                    input.coverUrl === undefined
                      ? playlist.coverUrl
                      : input.coverUrl?.trim() || null,
                  updatedAt: Date.now(),
                }
              : playlist,
          ),
        }));
      },

      deletePlaylist: (playlistId) => {
        set((state) => ({
          playlists: state.playlists.filter((playlist) => playlist.id !== playlistId),
        }));
      },

      addTracks: (playlistId, tracks) => {
        const playlist = get().playlists.find((item) => item.id === playlistId);
        if (!playlist || tracks.length === 0) return 0;
        const existing = new Set(playlist.tracks.map((track) => track.id));
        const additions = tracks
          .filter((track) => !existing.has(track.id))
          .map(playerTrackToPlaylistTrack);
        if (additions.length === 0) return 0;
        const firstCover = additions.find(
          (track) => track.sourceCoverUrl || track.coverUrl,
        );
        set((state) => ({
          playlists: state.playlists.map((item) =>
            item.id === playlistId
              ? {
                  ...item,
                  coverUrl:
                    item.coverUrl ||
                    firstCover?.sourceCoverUrl ||
                    firstCover?.coverUrl ||
                    null,
                  tracks: [...item.tracks, ...additions],
                  updatedAt: Date.now(),
                }
              : item,
          ),
        }));
        return additions.length;
      },

      removeTrack: (playlistId, trackId) => {
        set((state) => ({
          playlists: state.playlists.map((playlist) =>
            playlist.id === playlistId
              ? {
                  ...playlist,
                  tracks: playlist.tracks.filter((track) => track.id !== trackId),
                  updatedAt: Date.now(),
                }
              : playlist,
          ),
        }));
      },

      recordPlay: (playlistId) => {
        set((state) => ({
          playlists: state.playlists.map((playlist) =>
            playlist.id === playlistId
              ? { ...playlist, playCount: playlist.playCount + 1 }
              : playlist,
          ),
        }));
      },
    }),
    {
      name: "bilimusic-playlists",
      version: 1,
    },
  ),
);
