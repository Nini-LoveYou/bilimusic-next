// v1.1 ｜ 2026-12-15 ｜ 悬停卡片：快照补喜欢/静音/主题，指令补 seek/like/mute
//
// 音频元素和播放逻辑都留在主窗口，胶囊窗口只是遥控器。这里把 store 的
// 变化压成快照推给胶囊：曲目/播放态变化立即发，纯进度变化最多每秒一条，
// 胶囊那边靠 CSS 过渡把进度线补平滑。

import { invoke } from "@tauri-apps/api/core";
import { emitTo, listen } from "@tauri-apps/api/event";
import { findActiveLyric } from "./lyrics";
import { readIslandLyricSource, subscribeIslandLyrics } from "./islandLyrics";
import {
  ISLAND_CONTROL_EVENT,
  ISLAND_READY_EVENT,
  ISLAND_STATE_EVENT,
  type IslandControl,
  type IslandSnapshot,
} from "./island/protocol";
import { LIKED_PLAYLIST_ID, usePlaylistStore } from "./playlistStore";
import { usePlayerStore } from "./playerStore";
import { readIslandSide, subscribeIslandSideChange } from "./islandPreferences";
import { subscribeThemeChange } from "./theme";

const PROGRESS_PUSH_INTERVAL_MS = 1000;

let installed = false;

function buildSnapshot(): IslandSnapshot {
  const state = usePlayerStore.getState();
  const track = state.queue[state.currentIndex] ?? null;
  const likedPlaylist = usePlaylistStore
    .getState()
    .playlists.find((playlist) => playlist.id === LIKED_PLAYLIST_ID);
  const liked = Boolean(
    track && likedPlaylist?.tracks.some((item) => item.id === track.id),
  );
  // 歌词馈送与当前曲目对齐才取句；首句前/纯文本/空句都回退歌名。
  let lyric: string | null = null;
  const lyricSource = readIslandLyricSource();
  if (track && lyricSource.trackId === track.id && lyricSource.lines) {
    const active = findActiveLyric(lyricSource.lines, state.currentTime);
    const text = active >= 0 ? lyricSource.lines[active]?.text.trim() : "";
    lyric = text ? text : null;
  }
  return {
    hasTrack: Boolean(track),
    trackId: track?.id ?? "",
    title: track?.title ?? "",
    artist: track?.artist ?? "",
    coverUrl: track?.coverUrl ?? null,
    isPlaying: state.isPlaying,
    isLoading: state.isLoading,
    currentTime: state.currentTime,
    duration: state.duration,
    liked,
    muted: state.muted,
    lyric,
    side: readIslandSide(),
    theme: document.documentElement.dataset.theme === "dark" ? "dark" : "light",
  };
}

export function ensureIslandBridge() {
  if (installed) return;
  installed = true;

  // 启动时把存好的贴边偏好同步给 Rust（默认右）。
  void invoke("island_set_side", { right: readIslandSide() === "right" }).catch(() => {});

  let pushTimer: number | null = null;
  let lastPushAt = 0;

  const pushNow = () => {
    if (pushTimer !== null) {
      window.clearTimeout(pushTimer);
      pushTimer = null;
    }
    lastPushAt = Date.now();
    const snapshot = buildSnapshot();
    void emitTo("island", ISLAND_STATE_EVENT, snapshot).catch(() => {});
    void emitTo("island-card", ISLAND_STATE_EVENT, snapshot).catch(() => {});
  };

  const pushThrottled = () => {
    if (pushTimer !== null) return;
    const wait = Math.max(0, PROGRESS_PUSH_INTERVAL_MS - (Date.now() - lastPushAt));
    pushTimer = window.setTimeout(() => {
      pushTimer = null;
      pushNow();
    }, wait);
  };

  void listen(ISLAND_READY_EVENT, () => pushNow());

  void listen<IslandControl>(ISLAND_CONTROL_EVENT, (event) => {
    const control = event.payload;
    if (!control) return;
    const store = usePlayerStore.getState();
    switch (control.action) {
      case "toggle":
        void store.toggle();
        break;
      case "next":
        void store.next();
        break;
      case "previous":
        void store.previous();
        break;
      case "seek":
        if (typeof control.seconds === "number") store.seek(control.seconds);
        break;
      case "like": {
        const track = store.queue[store.currentIndex];
        if (track) usePlaylistStore.getState().toggleTrackLike(track);
        pushNow();
        break;
      }
      case "mute":
        store.toggleMute();
        break;
    }
  });

  usePlayerStore.subscribe((state, previous) => {
    const trackChanged =
      state.currentIndex !== previous.currentIndex || state.queue !== previous.queue;
    const playbackChanged =
      state.isPlaying !== previous.isPlaying ||
      state.isLoading !== previous.isLoading ||
      state.duration !== previous.duration ||
      state.muted !== previous.muted;
    if (trackChanged || playbackChanged) {
      pushNow();
      return;
    }
    if (state.currentTime !== previous.currentTime) pushThrottled();
  });

  // 喜欢状态和软件主题不在 playerStore 里，各自订阅补推。
  usePlaylistStore.subscribe(() => pushThrottled());
  subscribeThemeChange(() => pushNow());
  subscribeIslandLyrics(() => pushNow());
  subscribeIslandSideChange(() => pushNow());
}
