import { invoke } from "@tauri-apps/api/core";
import { create } from "zustand";
import { reportErrorOnce } from "./errorReporting";
import { useHistoryStore } from "./historyStore";
import { resolveLocalTrackCovers } from "./localLibrary";
import { bindMediaSession } from "./mediaSession";
import { readPreferredQualityId } from "./playbackPreferences";

export type PlayMode = "sequential" | "repeat" | "repeat-one" | "shuffle";

const PLAY_MODE_ORDER: PlayMode[] = ["sequential", "repeat", "repeat-one", "shuffle"];

export function normalizePlayMode(value: unknown): PlayMode {
  return value === "sequential" || value === "repeat-one" || value === "shuffle"
    ? value
    : "repeat";
}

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

export interface TrackMetadataPatch {
  title: string;
  artist: string;
  album: string | null;
}

export interface PlayerStore {
  queue: PlayerTrack[];
  currentIndex: number;
  isPlaying: boolean;
  isLoading: boolean;
  currentTime: number;
  duration: number;
  volume: number;
  muted: boolean;
  playMode: PlayMode;
  error: string | null;
  playQueue: (tracks: PlayerTrack[], startIndex?: number) => Promise<void>;
  enqueueTracks: (tracks: PlayerTrack[]) => void;
  enqueueNext: (track: PlayerTrack) => Promise<boolean>;
  removeTrackAt: (index: number) => Promise<void>;
  updateTrackMetadata: (trackId: string, patch: TrackMetadataPatch) => void;
  refreshSessionCovers: () => Promise<void>;
  playTrackAt: (index: number, startAt?: number) => Promise<void>;
  toggle: () => Promise<void>;
  next: (automatic?: boolean) => Promise<void>;
  previous: () => Promise<void>;
  seek: (seconds: number) => void;
  setVolume: (volume: number) => void;
  toggleMute: () => void;
  cyclePlayMode: () => PlayMode;
  moveTrack: (fromIndex: number, toIndex: number) => void;
  clearQueue: () => void;
  clearError: () => void;
}

const PLAYER_SESSION_KEY = "bilimusic-player-session";
const PLAYER_PROGRESS_KEY = "bilimusic-player-progress";
const PLAYER_SESSION_VERSION = 1;
const PROGRESS_SAVE_INTERVAL_MS = 3000;

const audio = new Audio();
audio.preload = "metadata";

/** 视频画面同步用的主时钟：直接读音频元素，比 store 的 timeupdate 更新更密。
 *  音频尚未加载元数据时返回 fallback（默认 0），避免把未就绪的 0 当真实进度。 */
export function playbackClock(fallback = 0) {
  if (!audio.src || audio.readyState === 0) return fallback;
  return Number.isFinite(audio.currentTime) ? audio.currentTime : fallback;
}

function setAudioTime(seconds: number) {
  if (!audio.src) return;
  try {
    audio.currentTime = seconds;
  } catch {
    // 元数据尚未加载完成时浏览器会拒绝设置进度；播放流程稍后会再次校正。
  }
}

let playRequest = 0;

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value));
}

function safeDuration(value: number, fallback = 0) {
  return Number.isFinite(value) && value > 0 ? value : fallback;
}

interface PersistedPlayerSession {
  version: number;
  queue: PlayerTrack[];
  currentIndex: number;
  volume: number;
  muted: boolean;
  playMode: PlayMode;
  savedAt: number;
}

interface PersistedPlayerProgress {
  version: number;
  trackId: string;
  currentTime: number;
  duration: number;
  savedAt: number;
}

interface RestoredPlayerSession {
  queue: PlayerTrack[];
  currentIndex: number;
  currentTime: number;
  duration: number;
  volume: number;
  muted: boolean;
  playMode: PlayMode;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function readStoredJson(key: string) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as unknown) : null;
  } catch {
    return null;
  }
}

function writeStoredJson(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch (error) {
    reportErrorOnce("player-storage-write", "player-storage", error, `写入 ${key} 失败`);
  }
}

function removeStoredValue(key: string) {
  try {
    localStorage.removeItem(key);
  } catch (error) {
    reportErrorOnce("player-storage-remove", "player-storage", error, `删除 ${key} 失败`);
  }
}

function restoreTrack(value: unknown): PlayerTrack | null {
  if (!isRecord(value)) return null;
  const source = value.source;
  if (source !== "local" && source !== "bilibili") return null;
  if (typeof value.id !== "string" || typeof value.title !== "string") return null;

  const localPath = typeof value.localPath === "string" ? value.localPath : null;
  const rawBilibili = value.bilibili;
  const storedBilibili =
    isRecord(rawBilibili) &&
    typeof rawBilibili.bvid === "string" &&
    typeof rawBilibili.cid === "number"
      ? { bvid: rawBilibili.bvid, cid: rawBilibili.cid }
      : null;
  const idMatch = /^bilibili:([^:]+):(\d+)$/.exec(value.id);
  const bilibili =
    storedBilibili ??
    (source === "bilibili" && idMatch
      ? { bvid: idMatch[1], cid: Number(idMatch[2]) }
      : null);
  const storedCoverUrl = typeof value.coverUrl === "string" ? value.coverUrl : null;
  const sourceCoverUrl =
    typeof value.sourceCoverUrl === "string" ? value.sourceCoverUrl : null;
  const usesTransientCover =
    storedCoverUrl?.startsWith("http://127.0.0.1:") === true ||
    storedCoverUrl?.startsWith("http://localhost:") === true;
  const coverUrl = usesTransientCover ? null : (storedCoverUrl ?? sourceCoverUrl);

  if (source === "local" && !localPath) return null;
  if (source === "bilibili" && !bilibili) return null;

  return {
    id: value.id,
    title: value.title,
    artist: typeof value.artist === "string" ? value.artist : "",
    album: typeof value.album === "string" ? value.album : null,
    coverUrl,
    streamUrl: "",
    durationSeconds:
      typeof value.durationSeconds === "number" &&
      Number.isFinite(value.durationSeconds) &&
      value.durationSeconds > 0
        ? value.durationSeconds
        : 0,
    source,
    qualityLabel: typeof value.qualityLabel === "string" ? value.qualityLabel : undefined,
    sourceCoverUrl,
    localPath,
    bilibili,
  };
}

function loadPlayerSession(): RestoredPlayerSession | null {
  const stored = readStoredJson(PLAYER_SESSION_KEY);
  if (
    !isRecord(stored) ||
    stored.version !== PLAYER_SESSION_VERSION ||
    !Array.isArray(stored.queue)
  ) {
    return null;
  }

  const rawQueue = stored.queue;
  const rawIndex =
    typeof stored.currentIndex === "number" && Number.isFinite(stored.currentIndex)
      ? clamp(Math.round(stored.currentIndex), 0, Math.max(0, rawQueue.length - 1))
      : 0;
  const rawTrack = rawQueue[rawIndex];
  const currentTrackId =
    isRecord(rawTrack) && typeof rawTrack.id === "string" ? rawTrack.id : null;

  const queue = rawQueue
    .map(restoreTrack)
    .filter((track): track is PlayerTrack => track !== null);
  let currentIndex = 0;
  if (currentTrackId) {
    const restoredIndex = queue.findIndex((track) => track.id === currentTrackId);
    if (restoredIndex >= 0) currentIndex = restoredIndex;
  }
  if (queue.length > 0) currentIndex = clamp(currentIndex, 0, queue.length - 1);

  const currentTrack = queue[currentIndex];
  let currentTime = 0;
  let duration = currentTrack?.durationSeconds ?? 0;
  const storedProgress = readStoredJson(PLAYER_PROGRESS_KEY);
  if (
    currentTrack &&
    isRecord(storedProgress) &&
    storedProgress.version === PLAYER_SESSION_VERSION &&
    storedProgress.trackId === currentTrack.id
  ) {
    if (
      typeof storedProgress.currentTime === "number" &&
      Number.isFinite(storedProgress.currentTime) &&
      storedProgress.currentTime >= 0
    ) {
      currentTime = storedProgress.currentTime;
    }
    if (
      typeof storedProgress.duration === "number" &&
      Number.isFinite(storedProgress.duration) &&
      storedProgress.duration > 0
    ) {
      duration = storedProgress.duration;
    }
  }
  if (duration > 0) currentTime = clamp(currentTime, 0, duration);

  return {
    queue,
    currentIndex,
    currentTime,
    duration,
    volume:
      typeof stored.volume === "number" && Number.isFinite(stored.volume)
        ? clamp(stored.volume, 0, 1)
        : 0.72,
    muted: stored.muted === true,
    playMode: normalizePlayMode(stored.playMode),
  };
}

const restoredSession = loadPlayerSession();
audio.volume = restoredSession?.volume ?? 0.72;
audio.muted = restoredSession?.muted ?? false;
let lastAudibleVolume =
  restoredSession && restoredSession.volume > 0 ? restoredSession.volume : 0.72;

interface BilibiliPlaybackResponse {
  streamUrl: string;
  qualityLabel: string;
}

interface LocalTrackResponse {
  album: string | null;
  coverUrl: string | null;
  durationSeconds: number;
  streamUrl: string;
  path: string;
}

async function resolveDownloadedOfflineCopy(
  track: PlayerTrack,
): Promise<PlayerTrack | null> {
  if (!track.bilibili) return null;
  try {
    const path = await invoke<string | null>("find_downloaded_bilibili_track", {
      bvid: track.bilibili.bvid,
      cid: track.bilibili.cid,
    });
    if (!path) return null;
    const [resolved] = await invoke<LocalTrackResponse[]>("register_local_tracks", {
      paths: [path],
    });
    if (!resolved?.streamUrl) return null;
    return {
      ...track,
      streamUrl: resolved.streamUrl,
      localPath: resolved.path,
      qualityLabel: "离线副本",
    };
  } catch {
    return null;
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
      qualityId: readPreferredQualityId(),
    });
    if (!playback.streamUrl) {
      throw new Error("B站没有返回可播放的音频流。");
    }
    let resolvedTrack: PlayerTrack = {
      ...track,
      streamUrl: playback.streamUrl,
      qualityLabel: playback.qualityLabel,
    };
    if (track.sourceCoverUrl?.startsWith("https://")) {
      try {
        const coverUrl = await invoke<string>("cache_remote_image", {
          url: track.sourceCoverUrl,
          variant: "card",
        });
        if (coverUrl) resolvedTrack = { ...resolvedTrack, coverUrl };
      } catch (error) {
        reportErrorOnce("player-bilibili-cover", "player-cover", error, track.id);
      }
    }
    return resolvedTrack;
  } catch (error) {
    const offlineCopy = await resolveDownloadedOfflineCopy(track);
    if (offlineCopy) return offlineCopy;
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
  let progressTimer: number | null = null;
  let sessionSaveTimer: number | null = null;
  let lastProgressSavedAt = 0;
  let shuffleBag: number[] = [];
  let shuffleHistory: number[] = [];

  // —— 音量淡入淡出 ——
  // 只动 HTMLAudioElement.volume：起播 200ms 淡入、暂停 300ms 淡出到 0 再 pause。
  // 窗口隐藏时 Chromium 会节流定时器，隐藏状态直接落到目标音量，避免停在半路。
  const FADE_IN_MS = 200;
  const FADE_OUT_MS = 300;
  const FADE_TICK_MS = 12;
  let fadePhase: "in" | "out" | null = null;
  let fadeTimer: number | null = null;
  let fadeWaiters: Array<(completed: boolean) => void> = [];
  let playbackIntent = 0;

  const settleFade = (completed: boolean) => {
    const waiters = fadeWaiters;
    fadeWaiters = [];
    for (const settle of waiters) settle(completed);
  };

  const cancelFade = () => {
    if (fadeTimer !== null) {
      window.clearTimeout(fadeTimer);
      fadeTimer = null;
    }
    fadePhase = null;
    settleFade(false);
  };

  const fadeVolume = (phase: "in" | "out", durationMs: number) => {
    cancelFade();
    fadePhase = phase;
    const from = audio.volume;
    const startedAt = Date.now();
    const targetVolume = () => (phase === "in" ? clamp(get().volume, 0, 1) : 0);

    return new Promise<boolean>((resolve) => {
      fadeWaiters.push(resolve);

      const finish = () => {
        if (fadeTimer !== null) {
          window.clearTimeout(fadeTimer);
          fadeTimer = null;
        }
        audio.volume = clamp(targetVolume(), 0, 1);
        fadePhase = null;
        settleFade(true);
      };

      const tick = () => {
        const target = targetVolume();
        const progress = Math.min(1, (Date.now() - startedAt) / durationMs);
        audio.volume = clamp(from + (target - from) * progress, 0, 1);
        if (progress >= 1) {
          finish();
          return;
        }
        fadeTimer = window.setTimeout(tick, FADE_TICK_MS);
      };

      if (
        document.visibilityState === "hidden" ||
        durationMs <= 0 ||
        Math.abs(from - targetVolume()) < 0.0005
      ) {
        finish();
        return;
      }
      tick();
    });
  };

  /** 窗口隐藏等场景：把进行中的淡入淡出立即落到终点。 */
  const completeFadeNow = () => {
    if (fadePhase === null) return;
    if (fadeTimer !== null) {
      window.clearTimeout(fadeTimer);
      fadeTimer = null;
    }
    audio.volume = fadePhase === "in" ? clamp(get().volume, 0, 1) : 0;
    fadePhase = null;
    settleFade(true);
  };

  const resetShuffleState = () => {
    shuffleBag = [];
    shuffleHistory = [];
  };

  const drawShuffleIndex = (currentIndex: number, length: number) => {
    if (length <= 1) return currentIndex;
    if (shuffleBag.some((index) => index >= length)) resetShuffleState();
    if (shuffleBag.length === 0) {
      shuffleBag = Array.from({ length }, (_, index) => index);
      for (let index = shuffleBag.length - 1; index > 0; index -= 1) {
        const swapIndex = Math.floor(Math.random() * (index + 1));
        [shuffleBag[index], shuffleBag[swapIndex]] = [
          shuffleBag[swapIndex],
          shuffleBag[index],
        ];
      }
      const currentPosition = shuffleBag.indexOf(currentIndex);
      if (currentPosition >= 0) {
        shuffleBag.splice(currentPosition, 1);
        shuffleBag.unshift(currentIndex);
      }
    }
    let target = shuffleBag.pop() ?? currentIndex;
    if (target === currentIndex && shuffleBag.length > 0) {
      shuffleBag.unshift(target);
      target = shuffleBag.pop() ?? currentIndex;
    }
    shuffleHistory.push(currentIndex);
    if (shuffleHistory.length > 200) shuffleHistory.shift();
    return target;
  };

  const persistProgressNow = () => {
    if (progressTimer !== null) {
      window.clearTimeout(progressTimer);
      progressTimer = null;
    }
    const { queue, currentIndex, currentTime, duration } = get();
    const track = queue[currentIndex];
    if (!track) {
      removeStoredValue(PLAYER_PROGRESS_KEY);
      lastProgressSavedAt = Date.now();
      return;
    }
    const savedAt = Date.now();
    writeStoredJson(PLAYER_PROGRESS_KEY, {
      version: PLAYER_SESSION_VERSION,
      trackId: track.id,
      currentTime: Math.max(0, safeDuration(currentTime)),
      duration: safeDuration(duration),
      savedAt,
    } satisfies PersistedPlayerProgress);
    lastProgressSavedAt = savedAt;
  };

  const persistSessionNow = () => {
    if (sessionSaveTimer !== null) {
      window.clearTimeout(sessionSaveTimer);
      sessionSaveTimer = null;
    }
    const { queue, currentIndex, volume, muted, playMode } = get();
    writeStoredJson(PLAYER_SESSION_KEY, {
      version: PLAYER_SESSION_VERSION,
      queue: queue.map((track) => ({ ...track, streamUrl: "" })),
      currentIndex,
      volume,
      muted,
      playMode,
      savedAt: Date.now(),
    } satisfies PersistedPlayerSession);
    persistProgressNow();
  };

  const scheduleSessionSave = () => {
    if (sessionSaveTimer !== null) return;
    sessionSaveTimer = window.setTimeout(() => {
      sessionSaveTimer = null;
      persistSessionNow();
    }, 500);
  };

  const scheduleProgressSave = () => {
    const elapsed = Date.now() - lastProgressSavedAt;
    if (elapsed >= PROGRESS_SAVE_INTERVAL_MS) {
      persistProgressNow();
      return;
    }
    if (progressTimer !== null) return;
    progressTimer = window.setTimeout(() => {
      progressTimer = null;
      persistProgressNow();
    }, PROGRESS_SAVE_INTERVAL_MS - elapsed);
  };

  const syncDuration = () => {
    const track = get().queue[get().currentIndex];
    set({ duration: safeDuration(audio.duration, track?.durationSeconds ?? 0) });
  };

  audio.addEventListener("play", () => {
    set({ isPlaying: true, isLoading: false, error: null });
    persistSessionNow();
  });
  audio.addEventListener("pause", () => {
    set({ isPlaying: false, isLoading: false });
    persistSessionNow();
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
    scheduleProgressSave();
  });
  audio.addEventListener("ended", () => {
    void get().next(true);
  });
  audio.addEventListener("error", () => {
    if (!audio.getAttribute("src")) return;
    cancelFade();
    const track = get().queue[get().currentIndex];
    set({
      isPlaying: false,
      isLoading: false,
      error:
        track?.source === "bilibili"
          ? "B站音频流已过期或暂时不可用，请重新点播一次。"
          : "这个音频暂时无法播放，可能是格式不受系统解码器支持。",
    });
    persistSessionNow();
  });

  const flushSession = () => {
    persistSessionNow();
  };
  window.addEventListener("pagehide", flushSession);
  window.addEventListener("beforeunload", flushSession);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") {
      completeFadeNow();
      flushSession();
    }
  });

  return {
    queue: restoredSession?.queue ?? [],
    currentIndex: restoredSession?.currentIndex ?? 0,
    isPlaying: false,
    isLoading: false,
    currentTime: restoredSession?.currentTime ?? 0,
    duration: restoredSession?.duration ?? 0,
    volume: restoredSession?.volume ?? audio.volume,
    muted: restoredSession?.muted ?? false,
    playMode: restoredSession?.playMode ?? "repeat",
    error: null,

    playQueue: async (tracks, startIndex = 0) => {
      resetShuffleState();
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
        persistSessionNow();
        return;
      }
      const nextIndex = clamp(startIndex, 0, tracks.length - 1);
      set({ queue: tracks, currentIndex: nextIndex });
      await get().playTrackAt(nextIndex);
    },

    refreshSessionCovers: async () => {
      const { queue } = get();
      if (queue.length === 0) return;

      const localPaths = Array.from(
        new Set(
          queue
            .filter((track) => track.source === "local" && track.localPath && !track.coverUrl)
            .map((track) => track.localPath as string),
        ),
      );
      if (localPaths.length > 0) {
        try {
          const covers = await resolveLocalTrackCovers(localPaths);
          set((state) => ({
            queue: state.queue.map((track) => {
              if (!track.localPath || !(track.localPath in covers)) return track;
              const coverUrl = covers[track.localPath];
              return coverUrl ? { ...track, coverUrl } : track;
            }),
          }));
        } catch (error) {
          reportErrorOnce("player-local-covers", "player-cover", error);
        }
      }

      const bilibiliTracks = queue.filter(
        (track) =>
          track.source === "bilibili" &&
          track.sourceCoverUrl?.startsWith("https://") &&
          (!track.coverUrl ||
            (!track.coverUrl.startsWith("http://127.0.0.1:") &&
              !track.coverUrl.startsWith("http://localhost:"))),
      );
      if (bilibiliTracks.length > 0) {
        for (let index = 0; index < bilibiliTracks.length; index += 8) {
          await Promise.all(
            bilibiliTracks.slice(index, index + 8).map(async (track) => {
              const sourceCoverUrl = track.sourceCoverUrl;
              if (!sourceCoverUrl) return;
              try {
                const coverUrl = await invoke<string>("cache_remote_image", {
                  url: sourceCoverUrl,
                  variant: "card",
                });
                if (!coverUrl) return;
                set((state) => ({
                  queue: state.queue.map((item) =>
                    item.id === track.id ? { ...item, coverUrl } : item,
                  ),
                }));
              } catch (error) {
                reportErrorOnce("player-remote-covers", "player-cover", error);
              }
            }),
          );
        }
      }

      persistSessionNow();
    },

    enqueueTracks: (tracks) => {
      if (tracks.length === 0) return;
      set((state) => ({
        queue: [...state.queue, ...tracks],
        duration: state.queue.length === 0 ? tracks[0].durationSeconds : state.duration,
      }));
      persistSessionNow();
    },

    enqueueNext: async (track) => {
      resetShuffleState();
      const state = get();
      if (state.queue.length === 0) {
        set({
          queue: [track],
          currentIndex: 0,
          currentTime: 0,
          duration: track.durationSeconds,
          isPlaying: false,
          isLoading: false,
          error: null,
        });
        await get().playTrackAt(0);
        return true;
      }
      const insertIndex = Math.min(state.currentIndex + 1, state.queue.length);
      set({
        queue: [
          ...state.queue.slice(0, insertIndex),
          track,
          ...state.queue.slice(insertIndex),
        ],
      });
      persistSessionNow();
      return false;
    },

    removeTrackAt: async (index) => {
      const { queue, currentIndex, isPlaying } = get();
      if (index < 0 || index >= queue.length) return;
      resetShuffleState();
      const nextQueue = queue.filter((_, itemIndex) => itemIndex !== index);
      if (nextQueue.length === 0) {
        playbackIntent += 1;
        cancelFade();
        audio.pause();
        audio.removeAttribute("src");
        audio.load();
        set({
          queue: [],
          currentIndex: 0,
          currentTime: 0,
          duration: 0,
          isPlaying: false,
          isLoading: false,
          error: null,
        });
        persistSessionNow();
        return;
      }

      if (index < currentIndex) {
        set({ queue: nextQueue, currentIndex: currentIndex - 1 });
        persistSessionNow();
        return;
      }
      if (index > currentIndex) {
        set({ queue: nextQueue });
        persistSessionNow();
        return;
      }

      const shouldResume = isPlaying || (!audio.paused && Boolean(audio.src));
      const nextIndex = Math.min(index, nextQueue.length - 1);
      const nextTrack = nextQueue[nextIndex];
      playbackIntent += 1;
      cancelFade();
      audio.pause();
      audio.removeAttribute("src");
      audio.load();
      set({
        queue: nextQueue,
        currentIndex: nextIndex,
        currentTime: 0,
        duration: nextTrack?.durationSeconds ?? 0,
        isPlaying: false,
        isLoading: false,
        error: null,
      });
      persistSessionNow();
      if (shouldResume) await get().playTrackAt(nextIndex);
    },

    updateTrackMetadata: (trackId, patch) => {
      set((state) => ({
        queue: state.queue.map((track) =>
          track.id === trackId
            ? {
                ...track,
                title: patch.title,
                artist: patch.artist,
                album: patch.album,
              }
            : track,
        ),
      }));
      persistSessionNow();
    },

    playTrackAt: async (index, startAt = 0) => {
      const queuedTrack = get().queue[index];
      if (!queuedTrack) return;

      playRequest += 1;
      const request = playRequest;
      playbackIntent += 1;
      cancelFade();
      audio.volume = clamp(get().volume, 0, 1);
      const previousTrackId = get().queue[get().currentIndex]?.id ?? null;
      const previousDuration = get().duration;
      const trackDuration = safeDuration(queuedTrack.durationSeconds);
      const requestedTime = Number.isFinite(startAt) ? Math.max(0, startAt) : 0;
      const resumeTime =
        trackDuration > 0 && requestedTime >= trackDuration - 1
          ? 0
          : trackDuration > 0
            ? Math.min(requestedTime, trackDuration)
            : requestedTime;

      set({
        currentIndex: index,
        currentTime: resumeTime,
        duration: trackDuration,
        isLoading: true,
        error: null,
      });
      persistSessionNow();

      try {
        const track = await resolveTrackStream(queuedTrack);
        if (request !== playRequest) return;
        if (track !== queuedTrack) {
          set((state) => ({
            queue: state.queue.map((item, itemIndex) => (itemIndex === index ? track : item)),
          }));
        }
        const resolvedDuration = safeDuration(track.durationSeconds, trackDuration);
        const startTime =
          resolvedDuration > 0 && resumeTime >= resolvedDuration - 1
            ? 0
            : resolvedDuration > 0
              ? Math.min(resumeTime, resolvedDuration)
              : resumeTime;

        // 切歌：先让旧歌淡出，再换源，新歌最后淡入。
        if (!audio.paused && !audio.ended) {
          const fadeIntent = playbackIntent;
          const fadedOut = await fadeVolume("out", FADE_OUT_MS);
          if (!fadedOut) {
            if (request !== playRequest) return;
            // 淡出被别的意图打断（典型是点了暂停）：音频还停在旧歌上，
            // 把界面状态退回旧歌，避免“显示新歌、播的却是旧歌”。
            if (fadeIntent !== playbackIntent && previousTrackId) {
              const previousIndexNow = get().queue.findIndex(
                (item) => item.id === previousTrackId,
              );
              if (previousIndexNow >= 0) {
                set({
                  currentIndex: previousIndexNow,
                  currentTime: safeDuration(audio.currentTime),
                  duration: safeDuration(audio.duration, previousDuration),
                  isLoading: false,
                });
              }
            }
            return;
          }
        }
        if (request !== playRequest) return;

        audio.pause();
        audio.src = track.streamUrl;
        audio.load();
        audio.volume = 0;
        setAudioTime(startTime);
        await audio.play();
        if (request !== playRequest) return;
        useHistoryStore.getState().recordPlay(track);
        if (startTime > 0) setAudioTime(startTime);
        set({
          currentTime: startTime,
          duration: safeDuration(audio.duration, resolvedDuration),
        });
        void fadeVolume("in", FADE_IN_MS);
        persistSessionNow();
      } catch (error) {
        if (request !== playRequest) return;
        const errorName = error instanceof DOMException ? error.name : "";
        if (errorName === "NotAllowedError" || errorName === "AbortError") {
          set({ isPlaying: false, isLoading: false, error: null });
          persistSessionNow();
          return;
        }
        set({
          isPlaying: false,
          isLoading: false,
          error:
            error instanceof Error
              ? error.message
              : `无法开始播放《${queuedTrack.title}》。`,
        });
        persistSessionNow();
      }
    },

    toggle: async () => {
      const { queue, currentIndex, currentTime, duration } = get();
      if (queue.length === 0) return;
      if (!audio.src) {
        await get().playTrackAt(currentIndex, currentTime);
        return;
      }
      const intent = ++playbackIntent;
      if (audio.paused) {
        const target =
          duration > 0 && currentTime >= duration - 0.5 ? 0 : Math.max(0, currentTime);
        setAudioTime(duration > 0 ? Math.min(target, duration) : target);
        audio.volume = 0;
        try {
          await audio.play();
          if (intent !== playbackIntent) return;
          if (target > 0) setAudioTime(target);
          set({
            currentTime: target,
            duration: safeDuration(audio.duration, duration),
          });
          void fadeVolume("in", FADE_IN_MS);
        } catch {
          if (intent !== playbackIntent) return;
          set({ isPlaying: false, isLoading: false, error: "无法继续播放当前音频。" });
          persistSessionNow();
        }
      } else {
        const completed = await fadeVolume("out", FADE_OUT_MS);
        if (!completed || intent !== playbackIntent) return;
        audio.pause();
        persistSessionNow();
      }
    },

    next: async (automatic = false) => {
      const { queue, currentIndex, playMode } = get();
      if (queue.length === 0) return;

      if (automatic && playMode === "repeat-one") {
        await get().playTrackAt(currentIndex, 0);
        return;
      }

      let nextIndex: number;
      if (playMode === "shuffle") {
        nextIndex = drawShuffleIndex(currentIndex, queue.length);
      } else if (currentIndex + 1 < queue.length) {
        nextIndex = currentIndex + 1;
      } else if (playMode === "sequential") {
        if (!audio.paused && !audio.ended) {
          const intent = ++playbackIntent;
          const completed = await fadeVolume("out", FADE_OUT_MS);
          if (!completed || intent !== playbackIntent) return;
        }
        audio.pause();
        set({ isPlaying: false, isLoading: false });
        persistSessionNow();
        return;
      } else {
        nextIndex = 0;
      }
      await get().playTrackAt(nextIndex);
    },

    previous: async () => {
      const { queue, currentIndex, playMode } = get();
      if (queue.length === 0) return;
      // 上一首永远切上一首：不做「播放超 3 秒先回开头」。
      if (playMode === "shuffle" && shuffleHistory.length > 0) {
        const previousIndex = shuffleHistory.pop();
        if (previousIndex !== undefined && previousIndex < queue.length) {
          await get().playTrackAt(previousIndex);
          return;
        }
      }
      const previousIndex = currentIndex <= 0 ? queue.length - 1 : currentIndex - 1;
      await get().playTrackAt(previousIndex);
    },

    seek: (seconds) => {
      const duration = safeDuration(get().duration);
      if (duration <= 0) return;
      const target = clamp(seconds, 0, duration);
      setAudioTime(target);
      set({ currentTime: target });
      persistProgressNow();
    },

    setVolume: (volume) => {
      const nextVolume = clamp(volume, 0, 1);
      if (nextVolume > 0) lastAudibleVolume = nextVolume;
      // 淡入途中由 tick 按新目标推进；淡出途中不打断衰减。
      if (fadePhase === null) audio.volume = nextVolume;
      audio.muted = false;
      set({ volume: nextVolume, muted: false });
      scheduleSessionSave();
    },

    toggleMute: () => {
      const { muted, volume } = get();
      // 静音中、或音量被拖到 0 时，点图标恢复上一次的听声音量。
      if (muted || volume <= 0) {
        const restoredVolume = lastAudibleVolume > 0 ? lastAudibleVolume : 0.72;
        if (fadePhase === null) audio.volume = restoredVolume;
        audio.muted = false;
        set({ volume: restoredVolume, muted: false });
      } else {
        audio.muted = true;
        set({ muted: true });
      }
      scheduleSessionSave();
    },

    cyclePlayMode: () => {
      const modeIndex = PLAY_MODE_ORDER.indexOf(get().playMode);
      const playMode = PLAY_MODE_ORDER[(modeIndex + 1) % PLAY_MODE_ORDER.length];
      set({ playMode });
      persistSessionNow();
      return playMode;
    },

    moveTrack: (fromIndex, toIndex) => {
      const { queue, currentIndex } = get();
      if (
        fromIndex === toIndex ||
        fromIndex < 0 ||
        toIndex < 0 ||
        fromIndex >= queue.length ||
        toIndex >= queue.length
      ) {
        return;
      }
      const nextQueue = queue.slice();
      const [moved] = nextQueue.splice(fromIndex, 1);
      if (!moved) return;
      nextQueue.splice(toIndex, 0, moved);
      let nextIndex = currentIndex;
      if (fromIndex === currentIndex) {
        nextIndex = toIndex;
      } else if (fromIndex < currentIndex && toIndex >= currentIndex) {
        nextIndex = currentIndex - 1;
      } else if (fromIndex > currentIndex && toIndex <= currentIndex) {
        nextIndex = currentIndex + 1;
      }
      resetShuffleState();
      set({ queue: nextQueue, currentIndex: nextIndex });
      persistSessionNow();
    },

    clearQueue: () => {
      playbackIntent += 1;
      cancelFade();
      audio.pause();
      audio.removeAttribute("src");
      audio.load();
      resetShuffleState();
      set({
        queue: [],
        currentIndex: 0,
        currentTime: 0,
        duration: 0,
        isPlaying: false,
        isLoading: false,
        error: null,
      });
      persistSessionNow();
    },

    clearError: () => set({ error: null }),
  };
});

// 把播放状态同步给系统 SMTC（媒体键、系统媒体浮窗都从这里读）。
bindMediaSession(usePlayerStore);

// 开发态热更新保护：Vite 的 React Fast Refresh 会经由 App.tsx 重新执行本模块，
// 旧的 `new Audio()` 不会被销毁、会和新模块的 Audio 同时出声（幽灵伴奏）。
// 这里自己接管热更新：先停掉旧 audio，再整页 reload，保证始终只有一个播放音频。
if (import.meta.hot) {
  import.meta.hot.dispose(() => {
    audio.pause();
    audio.removeAttribute("src");
    audio.load();
  });
  import.meta.hot.accept(() => {
    window.location.reload();
  });
}
