import { invoke } from "@tauri-apps/api/core";
import { create } from "zustand";

export type PlayMode = "repeat" | "shuffle";

export interface PlayerTrack {
  id: string;
  title: string;
  artist: string;
  album: string | null;
  coverUrl: string | null;
  streamUrl: string;
  durationSeconds: number;
  source: "local" | "bilibili";
  qualityLabel?: string;
  sourceCoverUrl?: string | null;
  localPath?: string | null;
  bilibili?: {
    bvid: string;
    cid: number;
  } | null;
}

interface PlayerStore {
  queue: PlayerTrack[];
  currentIndex: number;
  isPlaying: boolean;
  isLoading: boolean;
  currentTime: number;
  duration: number;
  volume: number;
  playMode: PlayMode;
  error: string | null;
  playQueue: (tracks: PlayerTrack[], startIndex?: number) => Promise<void>;
  enqueueTracks: (tracks: PlayerTrack[]) => void;
  playTrackAt: (index: number) => Promise<void>;
  toggle: () => Promise<void>;
  next: () => Promise<void>;
  previous: () => Promise<void>;
  seek: (seconds: number) => void;
  setVolume: (volume: number) => void;
  cyclePlayMode: () => void;
  clearError: () => void;
}

const audio = new Audio();
audio.preload = "metadata";
audio.volume = 0.72;

let playRequest = 0;

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value));
}

function safeDuration(value: number, fallback = 0) {
  return Number.isFinite(value) && value > 0 ? value : fallback;
}

interface BilibiliPlaybackResponse {
  streamUrl: string;
  qualityLabel: string;
}

interface LocalTrackResponse {
  album: string | null;
  coverUrl: string | null;
  durationSeconds: number;
  streamUrl: string;
}

function savedBilibiliQuality() {
  try {
    const value = Number(localStorage.getItem("music-quality"));
    return Number.isFinite(value) ? value : 0;
  } catch {
    return 0;
  }
}

async function resolveTrackStream(track: PlayerTrack) {
  if (track.streamUrl) return track;
  if (track.source === "local" && track.localPath) {
    try {
      const [resolved] = await invoke<LocalTrackResponse[]>("register_local_tracks", {
        paths: [track.localPath],
      });
      if (!resolved?.streamUrl) {
        throw new Error("本地音频文件不存在或已移动。");
      }
      return {
        ...track,
        album: resolved.album ?? track.album,
        coverUrl: resolved.coverUrl ?? track.coverUrl,
        durationSeconds: resolved.durationSeconds || track.durationSeconds,
        streamUrl: resolved.streamUrl,
      };
    } catch (error) {
      throw new Error(
        typeof error === "string"
          ? error
          : error instanceof Error
            ? error.message
            : "无法读取本地音频文件。",
      );
    }
  }
  if (!track.bilibili) return track;
  try {
    const playback = await invoke<BilibiliPlaybackResponse>("get_bilibili_playback", {
      bvid: track.bilibili.bvid,
      cid: track.bilibili.cid,
      qualityId: savedBilibiliQuality(),
    });
    if (!playback.streamUrl) {
      throw new Error("B站没有返回可播放的音频流。");
    }
    return {
      ...track,
      streamUrl: playback.streamUrl,
      qualityLabel: playback.qualityLabel,
    };
  } catch (error) {
    throw new Error(
      typeof error === "string"
        ? error
        : error instanceof Error
          ? error.message
          : "无法解析 B站音频流。",
    );
  }
}

export const usePlayerStore = create<PlayerStore>((set, get) => {
  const syncDuration = () => {
    const track = get().queue[get().currentIndex];
    set({ duration: safeDuration(audio.duration, track?.durationSeconds ?? 0) });
  };

  audio.addEventListener("play", () => {
    set({ isPlaying: true, isLoading: false, error: null });
  });
  audio.addEventListener("pause", () => {
    set({ isPlaying: false, isLoading: false });
  });
  audio.addEventListener("waiting", () => {
    set({ isLoading: true });
  });
  audio.addEventListener("canplay", () => {
    set({ isLoading: false });
  });
  audio.addEventListener("loadedmetadata", syncDuration);
  audio.addEventListener("durationchange", syncDuration);
  audio.addEventListener("timeupdate", () => {
    set({ currentTime: safeDuration(audio.currentTime) });
  });
  audio.addEventListener("ended", () => {
    void get().next();
  });
  audio.addEventListener("error", () => {
    if (!audio.src) return;
    const track = get().queue[get().currentIndex];
    set({
      isPlaying: false,
      isLoading: false,
      error:
        track?.source === "bilibili"
          ? "B站音频流已过期或暂时不可用，请重新点播一次。"
          : "这个音频暂时无法播放，可能是格式不受系统解码器支持。",
    });
  });

  return {
    queue: [],
    currentIndex: 0,
    isPlaying: false,
    isLoading: false,
    currentTime: 0,
    duration: 0,
    volume: audio.volume,
    playMode: "repeat",
    error: null,

    playQueue: async (tracks, startIndex = 0) => {
      if (tracks.length === 0) {
        set({
          queue: [],
          currentIndex: 0,
          currentTime: 0,
          duration: 0,
          isPlaying: false,
          isLoading: false,
          error: null,
        });
        return;
      }
      set({ queue: tracks, currentIndex: clamp(startIndex, 0, tracks.length - 1) });
      await get().playTrackAt(clamp(startIndex, 0, tracks.length - 1));
    },

    enqueueTracks: (tracks) => {
      if (tracks.length === 0) return;
      set((state) => ({
        queue: [...state.queue, ...tracks],
        duration: state.queue.length === 0 ? tracks[0].durationSeconds : state.duration,
      }));
    },

    playTrackAt: async (index) => {
      const queuedTrack = get().queue[index];
      if (!queuedTrack) return;

      playRequest += 1;
      const request = playRequest;
      set({
        currentIndex: index,
        currentTime: 0,
        duration: queuedTrack.durationSeconds,
        isLoading: true,
        error: null,
      });

      try {
        const track = await resolveTrackStream(queuedTrack);
        if (request !== playRequest) return;
        if (track !== queuedTrack) {
          set((state) => ({
            queue: state.queue.map((item, itemIndex) => (itemIndex === index ? track : item)),
          }));
        }
        audio.pause();
        audio.src = track.streamUrl;
        audio.currentTime = 0;
        audio.load();
        await audio.play();
      } catch (error) {
        if (request !== playRequest) return;
        set({
          isPlaying: false,
          isLoading: false,
          error:
            error instanceof Error
              ? error.message
              : `无法开始播放《${queuedTrack.title}》。`,
        });
      }
    },

    toggle: async () => {
      const { queue, currentIndex } = get();
      if (queue.length === 0) return;
      if (!audio.src) {
        await get().playTrackAt(currentIndex);
        return;
      }
      if (audio.paused) {
        try {
          await audio.play();
        } catch {
          set({ isPlaying: false, isLoading: false, error: "无法继续播放当前音频。" });
        }
      } else {
        audio.pause();
      }
    },

    next: async () => {
      const { queue, currentIndex, playMode } = get();
      if (queue.length === 0) return;

      let nextIndex = currentIndex + 1;
      if (playMode === "shuffle" && queue.length > 1) {
        do {
          nextIndex = Math.floor(Math.random() * queue.length);
        } while (nextIndex === currentIndex);
      } else if (nextIndex >= queue.length) {
        nextIndex = 0;
      }
      await get().playTrackAt(nextIndex);
    },

    previous: async () => {
      const { queue, currentIndex } = get();
      if (queue.length === 0) return;
      if (audio.currentTime > 3) {
        audio.currentTime = 0;
        set({ currentTime: 0 });
        return;
      }
      const previousIndex = currentIndex <= 0 ? queue.length - 1 : currentIndex - 1;
      await get().playTrackAt(previousIndex);
    },

    seek: (seconds) => {
      const duration = safeDuration(get().duration);
      if (duration <= 0) return;
      const target = clamp(seconds, 0, duration);
      audio.currentTime = target;
      set({ currentTime: target });
    },

    setVolume: (volume) => {
      const nextVolume = clamp(volume, 0, 1);
      audio.volume = nextVolume;
      set({ volume: nextVolume });
    },

    cyclePlayMode: () => {
      set({ playMode: get().playMode === "repeat" ? "shuffle" : "repeat" });
    },

    clearError: () => set({ error: null }),
  };
});
