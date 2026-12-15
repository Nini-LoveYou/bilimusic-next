// v1.0 ｜ 2026-12-15 ｜ 主窗口侧的灵动岛事件桥：收控制指令、发播放快照
//
// 音频元素和播放逻辑都留在主窗口，胶囊窗口只是遥控器。这里把 store 的
// 变化压成快照推给胶囊：曲目/播放态变化立即发，纯进度变化最多每秒一条，
// 胶囊那边靠 CSS 过渡把进度线补平滑。

import { emitTo, listen } from "@tauri-apps/api/event";
import {
  ISLAND_CONTROL_EVENT,
  ISLAND_READY_EVENT,
  ISLAND_STATE_EVENT,
  type IslandControlAction,
  type IslandSnapshot,
} from "./island/protocol";
import { usePlayerStore } from "./playerStore";

const PROGRESS_PUSH_INTERVAL_MS = 1000;

let installed = false;

function buildSnapshot(): IslandSnapshot {
  const state = usePlayerStore.getState();
  const track = state.queue[state.currentIndex] ?? null;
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
  };
}

export function ensureIslandBridge() {
  if (installed) return;
  installed = true;

  let pushTimer: number | null = null;
  let lastPushAt = 0;

  const pushNow = () => {
    if (pushTimer !== null) {
      window.clearTimeout(pushTimer);
      pushTimer = null;
    }
    lastPushAt = Date.now();
    void emitTo("island", ISLAND_STATE_EVENT, buildSnapshot()).catch(() => {});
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

  void listen<{ action: IslandControlAction }>(ISLAND_CONTROL_EVENT, (event) => {
    const store = usePlayerStore.getState();
    switch (event.payload?.action) {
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
    if (state.currentTime !== previous.currentTime) pushThrottled();
  });
}