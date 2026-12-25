//
// 桌面歌词窗口只是显示器：音频与播放逻辑留在主窗口，这里把播放器状态与同步歌词
// 压成快照推过去。进度变化最多每秒一条，歌词窗靠 rAF 插值在整句时间点精确切句；
// 曲目、歌词、播放态、强调色变化立即推。

import { invoke } from "@tauri-apps/api/core";
import { emitTo, listen } from "@tauri-apps/api/event";
import { readStoredAccentHue, subscribeAccentChange } from "./accentTheme";
import { readIslandLyricSource, subscribeIslandLyrics } from "./islandLyrics";
import {
  clearDesktopLyricsPosition,
  readDesktopLyricsEnabled,
  setDesktopLyricsLocked,
  writeDesktopLyricsEnabled,
} from "./desktopLyricsPreferences";
import {
  DESKTOP_LYRICS_CONTROL_EVENT,
  DESKTOP_LYRICS_POSITION_RESET_EVENT,
  DESKTOP_LYRICS_PREFERENCE_EVENT,
  DESKTOP_LYRICS_READY_EVENT,
  DESKTOP_LYRICS_STATE_EVENT,
  type DesktopLyricsControl,
  type DesktopLyricsPreference,
  type DesktopLyricsSnapshot,
} from "./desktopLyrics/protocol";
import { playbackClock, usePlayerStore } from "./playerStore";

const TARGET_LABEL = "desktop-lyrics";
const PROGRESS_PUSH_INTERVAL_MS = 1000;
/// 两次推送之间时间跳变超过这个值视为拖动/点击跳转，立即推送不等节流。
const SEEK_JUMP_SECONDS = 2;

let installed = false;

function buildSnapshot(): DesktopLyricsSnapshot {
  const state = usePlayerStore.getState();
  const track = state.queue[state.currentIndex] ?? null;
  // 与灵动岛共用常驻歌词源：IslandLyricsFeed 挂在 App 根部，切歌就会解析并带偏移校准。
  const lyricSource = readIslandLyricSource();
  const lines =
    track && lyricSource.trackId === track.id && lyricSource.lines
      ? lyricSource.lines
      : null;
  return {
    hasTrack: Boolean(track),
    trackId: track?.id ?? "",
    title: track?.title ?? "",
    artist: track?.artist ?? "",
    coverUrl: track?.coverUrl ?? null,
    isPlaying: state.isPlaying,
    isLoading: state.isLoading,
    // 直接读音频元素：store 的 currentTime 由 timeupdate 驱动，可能滞后约 250ms，
    // 在切句边界附近会让歌词窗先切到新句、随后快照又把时间拉回旧句闪一下。
    currentTime: playbackClock(state.currentTime),
    duration: state.duration,
    lines,
    accentHue: readStoredAccentHue(),
    sentAt: Date.now(),
  };
}

export function ensureDesktopLyricsBridge() {
  if (installed) return;
  installed = true;

  // 启动时把保存的开关同步给 Rust（默认关闭，不创建窗口）。
  void invoke("desktop_lyrics_set_enabled", {
    enabled: readDesktopLyricsEnabled(),
  }).catch(() => {});

  let pushTimer: number | null = null;
  let lastPushAt = 0;
  let lastPushedTime = -1;

  const pushNow = (force = false) => {
    if (!force && !readDesktopLyricsEnabled()) return;
    if (pushTimer !== null) {
      window.clearTimeout(pushTimer);
      pushTimer = null;
    }
    lastPushAt = Date.now();
    const snapshot = buildSnapshot();
    lastPushedTime = snapshot.currentTime;
    void emitTo(TARGET_LABEL, DESKTOP_LYRICS_STATE_EVENT, snapshot).catch(() => {});
  };

  const pushThrottled = () => {
    if (!readDesktopLyricsEnabled()) return;
    if (pushTimer !== null) return;
    const wait = Math.max(0, PROGRESS_PUSH_INTERVAL_MS - (Date.now() - lastPushAt));
    pushTimer = window.setTimeout(() => {
      pushTimer = null;
      pushNow();
    }, wait);
  };

  void listen(DESKTOP_LYRICS_READY_EVENT, () => pushNow(true));

  void listen<DesktopLyricsControl>(DESKTOP_LYRICS_CONTROL_EVENT, (event) => {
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
    }
  });

  // 托盘/设置切换开关后 Rust 回包：同步 localStorage 与运行时锁定态。
  void listen<DesktopLyricsPreference>(DESKTOP_LYRICS_PREFERENCE_EVENT, (event) => {
    const preference = event.payload;
    if (!preference) return;
    const enabled = Boolean(preference.enabled);
    if (enabled !== readDesktopLyricsEnabled()) {
      writeDesktopLyricsEnabled(enabled);
    }
    setDesktopLyricsLocked(Boolean(preference.locked));
    if (enabled) {
      // 复用已创建但隐藏的歌词窗时不会再触发 ready，这里主动补一份最新快照。
      pushNow(true);
    } else if (pushTimer !== null) {
      window.clearTimeout(pushTimer);
      pushTimer = null;
    }
  });

  void listen(DESKTOP_LYRICS_POSITION_RESET_EVENT, () => {
    clearDesktopLyricsPosition();
  });

  usePlayerStore.subscribe((state, previous) => {
    const trackChanged =
      state.currentIndex !== previous.currentIndex || state.queue !== previous.queue;
    const playbackChanged =
      state.isPlaying !== previous.isPlaying ||
      state.isLoading !== previous.isLoading ||
      state.duration !== previous.duration;
    if (trackChanged || playbackChanged) {
      pushNow();
      return;
    }
    if (state.currentTime !== previous.currentTime) {
      if (
        lastPushedTime >= 0 &&
        Math.abs(state.currentTime - lastPushedTime) > SEEK_JUMP_SECONDS
      ) {
        pushNow();
        return;
      }
      pushThrottled();
    }
  });

  subscribeIslandLyrics(() => pushNow());
  subscribeAccentChange(() => pushNow());

  // 主窗口刷新/重载后主动补一份当前快照：如果桌面歌词窗的 ready 事件先于
  // 这里注册监听发出（或歌词窗没有跟着重载），只靠 ready 会等到下一次播放状态
  // 变化才推送，期间歌词窗会一直空着。
  if (readDesktopLyricsEnabled()) pushNow(true);
}
