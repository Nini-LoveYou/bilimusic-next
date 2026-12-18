import { create } from "zustand";
import { persist } from "zustand/middleware";
import type { PlayerTrack, TrackMetadataPatch } from "./playerStore";

export const LIKED_PLAYLIST_ID = "system:liked";
export const LIKED_PLAYLIST_TITLE = "我喜欢的音乐";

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
  hidden?: boolean;
}

export function isLikedPlaylist(playlist: Pick<MusicPlaylist, "id">) {
  return playlist.id === LIKED_PLAYLIST_ID;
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

export type TrackTransferMode = "copy" | "move";

export interface TrackTransferResult {
  added: number;
  moved: number;
}

export interface PlaylistTrackPlacement {
  track: PlaylistTrack;
  index: number;
}

interface PlaylistStore {
  playlists: MusicPlaylist[];
  createPlaylist: (input: CreatePlaylistInput) => MusicPlaylist;
  updatePlaylist: (playlistId: string, input: UpdatePlaylistInput) => void;
  deletePlaylist: (playlistId: string) => void;
  addTracks: (playlistId: string, tracks: PlayerTrack[]) => number;
  transferTracks: (
    sourcePlaylistId: string,
    targetPlaylistId: string,
    tracks: PlayerTrack[],
    mode: TrackTransferMode,
  ) => TrackTransferResult;
  removeTrack: (playlistId: string, trackId: string) => void;
  removeTracks: (playlistId: string, trackIds: string[]) => void;
  restoreTracks: (playlistId: string, placements: PlaylistTrackPlacement[]) => void;
  updateTrackMetadata: (trackId: string, patch: TrackMetadataPatch) => void;
  reorderTracks: (
    playlistId: string,
    activeTrackId: string,
    overTrackId: string,
    selectedTrackIds?: ReadonlySet<string>,
  ) => void;
  recordPlay: (playlistId: string) => void;
  toggleTrackLike: (track: PlayerTrack) => boolean;
  setPlaylistHidden: (playlistId: string, hidden: boolean) => void;
  reorderPlaylists: (activeId: string, overId: string) => void;
  /** 备份导入：整表替换并保证「我喜欢的音乐」存在。 */
  replacePlaylists: (playlists: MusicPlaylist[]) => void;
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

function createLikedPlaylist(): MusicPlaylist {
  const now = Date.now();
  return {
    id: LIKED_PLAYLIST_ID,
    title: LIKED_PLAYLIST_TITLE,
    description: "在播放器点爱心，歌曲就会收进这里。",
    coverUrl: null,
    tracks: [],
    playCount: 0,
    createdAt: now,
    updatedAt: now,
    hidden: false,
  };
}

function ensureLikedPlaylist(playlists: MusicPlaylist[]) {
  const index = playlists.findIndex((playlist) => playlist.id === LIKED_PLAYLIST_ID);
  if (index < 0) return [createLikedPlaylist(), ...playlists];
  return playlists.map((playlist) =>
    playlist.id === LIKED_PLAYLIST_ID
      ? {
          ...playlist,
          title: LIKED_PLAYLIST_TITLE,
          hidden: playlist.hidden ?? false,
        }
      : playlist,
  );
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
      playlists: [createLikedPlaylist()],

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
        set((state) => ({ playlists: [...state.playlists, playlist] }));
        return playlist;
      },

      updatePlaylist: (playlistId, input) => {
        if (playlistId === LIKED_PLAYLIST_ID) return;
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
        if (playlistId === LIKED_PLAYLIST_ID) return;
        set((state) => ({
          playlists: state.playlists.filter((playlist) => playlist.id !== playlistId),
        }));
      },

      addTracks: (playlistId, tracks) => {
        const playlist = get().playlists.find((item) => item.id === playlistId);
        if (!playlist || tracks.length === 0) return 0;
        const existing = new Set(playlist.tracks.map((track) => track.id));
        const additions = tracks
          .filter((track) => {
            if (existing.has(track.id)) return false;
            existing.add(track.id);
            return true;
          })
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
                  coverUrl: item.id === LIKED_PLAYLIST_ID
                    ? null
                    : item.coverUrl ||
                      firstCover?.sourceCoverUrl ||
                      firstCover?.coverUrl ||
                      null,
                  tracks: [...additions, ...item.tracks],
                  updatedAt: Date.now(),
                }
              : item,
          ),
        }));
        return additions.length;
      },

      transferTracks: (sourcePlaylistId, targetPlaylistId, tracks, mode) => {
        if (
          sourcePlaylistId === targetPlaylistId ||
          tracks.length === 0 ||
          !get().playlists.some((item) => item.id === sourcePlaylistId) ||
          !get().playlists.some((item) => item.id === targetPlaylistId)
        ) {
          return { added: 0, moved: 0 };
        }

        const trackIds = new Set(tracks.map((track) => track.id));
        let added = 0;
        let moved = 0;
        set((state) => ({
          playlists: state.playlists.map((playlist) => {
            if (playlist.id === targetPlaylistId) {
              const existing = new Set(playlist.tracks.map((track) => track.id));
              const additions = tracks
                .filter((track) => {
                  if (existing.has(track.id)) return false;
                  existing.add(track.id);
                  return true;
                })
                .map(playerTrackToPlaylistTrack);
              added = additions.length;
              if (additions.length === 0) return playlist;
              const firstCover = additions.find(
                (track) => track.sourceCoverUrl || track.coverUrl,
              );
              return {
                ...playlist,
                coverUrl:
                  playlist.id === LIKED_PLAYLIST_ID
                    ? null
                    : playlist.coverUrl ||
                      firstCover?.sourceCoverUrl ||
                      firstCover?.coverUrl ||
                      null,
                tracks: [...additions, ...playlist.tracks],
                updatedAt: Date.now(),
              };
            }

            if (mode === "move" && playlist.id === sourcePlaylistId) {
              const nextTracks = playlist.tracks.filter((track) => {
                if (!trackIds.has(track.id)) return true;
                moved += 1;
                return false;
              });
              if (moved === 0) return playlist;
              return {
                ...playlist,
                tracks: nextTracks,
                updatedAt: Date.now(),
              };
            }

            return playlist;
          }),
        }));
        return { added, moved };
      },

      removeTrack: (playlistId, trackId) => {
        get().removeTracks(playlistId, [trackId]);
      },

      removeTracks: (playlistId, trackIds) => {
        const removedIds = new Set(trackIds);
        if (removedIds.size === 0) return;
        set((state) => ({
          playlists: state.playlists.map((playlist) =>
            playlist.id === playlistId
              ? {
                  ...playlist,
                  tracks: playlist.tracks.filter((track) => !removedIds.has(track.id)),
                  updatedAt: Date.now(),
                }
              : playlist,
          ),
        }));
      },

      restoreTracks: (playlistId, placements) => {
        if (placements.length === 0) return;
        set((state) => ({
          playlists: state.playlists.map((playlist) => {
            if (playlist.id !== playlistId) return playlist;
            const existing = new Set(playlist.tracks.map((track) => track.id));
            const tracks = [...playlist.tracks];
            [...placements]
              .sort((left, right) => left.index - right.index)
              .forEach(({ track, index }) => {
                if (existing.has(track.id)) return;
                const insertAt = Math.max(0, Math.min(index, tracks.length));
                tracks.splice(insertAt, 0, track);
                existing.add(track.id);
              });
            return { ...playlist, tracks, updatedAt: Date.now() };
          }),
        }));
      },

      updateTrackMetadata: (trackId, patch) => {
        set((state) => ({
          playlists: state.playlists.map((playlist) => {
            if (!playlist.tracks.some((track) => track.id === trackId)) {
              return playlist;
            }
            return {
              ...playlist,
              tracks: playlist.tracks.map((track) =>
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

      reorderTracks: (playlistId, activeTrackId, overTrackId, selectedTrackIds) => {
        set((state) => ({
          playlists: state.playlists.map((playlist) => {
            if (playlist.id !== playlistId) return playlist;
            const selectedTracks = selectedTrackIds
              ? playlist.tracks.filter((track) => selectedTrackIds.has(track.id))
              : [];
            if (
              selectedTrackIds?.has(activeTrackId) &&
              selectedTracks.length > 1
            ) {
              if (selectedTrackIds.has(overTrackId)) return playlist;
              const remainingTracks = playlist.tracks.filter(
                (track) => !selectedTrackIds.has(track.id),
              );
              const overIndex = remainingTracks.findIndex(
                (track) => track.id === overTrackId,
              );
              const fromIndex = playlist.tracks.findIndex(
                (track) => track.id === activeTrackId,
              );
              const originalOverIndex = playlist.tracks.findIndex(
                (track) => track.id === overTrackId,
              );
              if (overIndex < 0 || fromIndex < 0 || originalOverIndex < 0) {
                return playlist;
              }
              const insertIndex =
                fromIndex < originalOverIndex ? overIndex + 1 : overIndex;
              const tracks = [...remainingTracks];
              tracks.splice(insertIndex, 0, ...selectedTracks);
              return { ...playlist, tracks, updatedAt: Date.now() };
            }
            const fromIndex = playlist.tracks.findIndex(
              (track) => track.id === activeTrackId,
            );
            const toIndex = playlist.tracks.findIndex((track) => track.id === overTrackId);
            if (fromIndex < 0 || toIndex < 0 || fromIndex === toIndex) return playlist;
            const tracks = [...playlist.tracks];
            const [moved] = tracks.splice(fromIndex, 1);
            tracks.splice(toIndex, 0, moved);
            return { ...playlist, tracks, updatedAt: Date.now() };
          }),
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

      toggleTrackLike: (track) => {
        const playlists = get().playlists;
        const liked = playlists.find((playlist) => playlist.id === LIKED_PLAYLIST_ID);
        const isLiked = liked?.tracks.some((item) => item.id === track.id) ?? false;

        if (isLiked) {
          set((state) => ({
            playlists: state.playlists.map((playlist) =>
              playlist.id === LIKED_PLAYLIST_ID
                ? {
                    ...playlist,
                    tracks: playlist.tracks.filter((item) => item.id !== track.id),
                    updatedAt: Date.now(),
                  }
                : playlist,
            ),
          }));
          return false;
        }

        const nextTrack = playerTrackToPlaylistTrack(track);
        set((state) => ({
          playlists: state.playlists.some((playlist) => playlist.id === LIKED_PLAYLIST_ID)
            ? state.playlists.map((playlist) =>
                playlist.id === LIKED_PLAYLIST_ID
                  ? {
                      ...playlist,
                      coverUrl: null,
                      tracks: [nextTrack, ...playlist.tracks],
                      updatedAt: Date.now(),
                    }
                  : playlist,
              )
            : [
                {
                  ...createLikedPlaylist(),
                  tracks: [nextTrack],
                  updatedAt: Date.now(),
                },
                ...state.playlists,
              ],
        }));
        return true;
      },

      setPlaylistHidden: (playlistId, hidden) => {
        set((state) => ({
          playlists: state.playlists.map((playlist) =>
            playlist.id === playlistId
              ? { ...playlist, hidden, updatedAt: Date.now() }
              : playlist,
          ),
        }));
      },

      reorderPlaylists: (activeId, overId) => {
        const playlists = get().playlists;
        const fromIndex = playlists.findIndex((playlist) => playlist.id === activeId);
        const toIndex = playlists.findIndex((playlist) => playlist.id === overId);
        if (fromIndex < 0 || toIndex < 0 || fromIndex === toIndex) return;
        const next = [...playlists];
        const [moved] = next.splice(fromIndex, 1);
        next.splice(toIndex, 0, moved);
        set({ playlists: next });
      },

      replacePlaylists: (playlists) => {
        set({ playlists: ensureLikedPlaylist(playlists) });
      },
    }),
    {
      name: "bilimusic-playlists",
      version: 2,
      migrate: (persisted) => {
        const saved = persisted as { playlists?: MusicPlaylist[] } | undefined;
        return {
          ...saved,
          playlists: ensureLikedPlaylist(saved?.playlists ?? []),
        };
      },
      merge: (persisted, current) => {
        const saved = persisted as { playlists?: MusicPlaylist[] } | undefined;
        return {
          ...current,
          playlists: ensureLikedPlaylist(saved?.playlists ?? current.playlists),
        };
      },
    },
  ),
);
