// v1.0 ｜ 2026-12-16 ｜ mediaSession 桥：把歌曲信息/播放状态/进度写给系统 SMTC

import type { PlayerStore, PlayerTrack } from "./playerStore";

interface MediaSessionPlayer {
  getState: () => PlayerStore;
  subscribe: (listener: (state: PlayerStore) => void) => () => void;
}

function artworkFor(track: PlayerTrack): MediaImage[] {
  // 优先本地缓存封面（127.0.0.1 媒体服务），没有再退回 B 站原图。
  const src = track.coverUrl ?? track.sourceCoverUrl;
  return src ? [{ src }] : [];
}

/**
 * WebView2 会自动注册一条 SMTC 会话，但默认只有网页标题。
 * 这里把歌名/艺人/封面/播放状态/进度主动写给 navigator.mediaSession，
 * 并接住系统媒体键与 SMTC 面板的播放/暂停/上下首/拖动进度。
 */
export function bindMediaSession(player: MediaSessionPlayer) {
  if (typeof navigator === "undefined" || !("mediaSession" in navigator)) return;
  const session = navigator.mediaSession;

  const resume = () => {
    const state = player.getState();
    if (!state.isPlaying) void state.toggle();
  };
  const pause = () => {
    const state = player.getState();
    if (state.isPlaying) void state.toggle();
  };

  session.setActionHandler("play", resume);
  session.setActionHandler("pause", pause);
  session.setActionHandler("stop", pause);
  session.setActionHandler("previoustrack", () => void player.getState().previous());
  session.setActionHandler("nexttrack", () => void player.getState().next());
  session.setActionHandler("seekto", (details) => {
    if (typeof details.seekTime === "number") player.getState().seek(details.seekTime);
  });
  session.setActionHandler("seekbackward", (details) => {
    const state = player.getState();
    state.seek(state.currentTime - (details.seekOffset ?? 10));
  });
  session.setActionHandler("seekforward", (details) => {
    const state = player.getState();
    state.seek(state.currentTime + (details.seekOffset ?? 10));
  });

  let lastMetadataKey: string | null = null;
  let lastIsPlaying: boolean | null = null;
  let lastDuration = -1;
  let lastPositionSyncAt = 0;
  let lastSyncedPosition = 0;

  const sync = (state: PlayerStore) => {
    const track = state.queue[state.currentIndex] ?? null;

    const metadataKey = track
      ? [
          track.id,
          track.title,
          track.artist,
          track.album ?? "",
          track.coverUrl ?? track.sourceCoverUrl ?? "",
        ].join("\u0001")
      : "";
    if (metadataKey !== lastMetadataKey) {
      lastMetadataKey = metadataKey;
      session.metadata = track
        ? new MediaMetadata({
            title: track.title || "未知曲目",
            artist: track.artist,
            album: track.album ?? "",
            artwork: artworkFor(track),
          })
        : null;
    }

    const playbackState = track ? (state.isPlaying ? "playing" : "paused") : "none";
    if (session.playbackState !== playbackState) session.playbackState = playbackState;

    // 播放/暂停、时长变化、明显跳进度（seek）立即同步；正常播放每秒最多一次。
    const seeked = Math.abs(state.currentTime - lastSyncedPosition) > 2;
    const force =
      state.isPlaying !== lastIsPlaying || state.duration !== lastDuration || seeked;
    lastIsPlaying = state.isPlaying;
    lastDuration = state.duration;
    const now = Date.now();
    if (!force && now - lastPositionSyncAt < 1000) return;
    if (!track || !(state.duration > 0) || typeof session.setPositionState !== "function") {
      return;
    }
    lastPositionSyncAt = now;
    lastSyncedPosition = state.currentTime;
    try {
      session.setPositionState({
        duration: state.duration,
        playbackRate: 1,
        position: Math.min(Math.max(0, state.currentTime), state.duration),
      });
    } catch {
      // 个别 WebView 版本会拒绝非法进度参数，跳过本次同步即可。
    }
  };

  player.subscribe(sync);
  sync(player.getState());
}