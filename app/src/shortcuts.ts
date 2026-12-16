// v1.0 ｜ 2026-12-16 ｜ 全局播放快捷键解析

export type PlaybackShortcut =
  | { type: "seek"; delta: number }
  | { type: "volume"; delta: number }
  | { type: "toggle-mute" }
  | { type: "like" }
  | { type: "next" }
  | { type: "previous" }
  | { type: "cycle-play-mode" }
  | { type: "toggle-queue" }
  | { type: "toggle-now-playing" };

export const SEEK_STEP_SECONDS = 5;
export const SEEK_LARGE_STEP_SECONDS = 30;
export const VOLUME_STEP = 0.05;

type ShortcutKeyEvent = Pick<
  KeyboardEvent,
  "key" | "ctrlKey" | "metaKey" | "altKey" | "shiftKey" | "isComposing"
>;

export function resolvePlaybackShortcut(event: ShortcutKeyEvent): PlaybackShortcut | null {
  if (event.isComposing || event.ctrlKey || event.metaKey || event.altKey) return null;

  switch (event.key) {
    case "ArrowLeft":
      return {
        type: "seek",
        delta: -(event.shiftKey ? SEEK_LARGE_STEP_SECONDS : SEEK_STEP_SECONDS),
      };
    case "ArrowRight":
      return {
        type: "seek",
        delta: event.shiftKey ? SEEK_LARGE_STEP_SECONDS : SEEK_STEP_SECONDS,
      };
    case "ArrowUp":
      return { type: "volume", delta: VOLUME_STEP };
    case "ArrowDown":
      return { type: "volume", delta: -VOLUME_STEP };
    default:
      break;
  }

  switch (event.key.toLowerCase()) {
    case "m":
      return { type: "toggle-mute" };
    case "l":
      return { type: "like" };
    case "n":
      return { type: "next" };
    case "p":
      return { type: "previous" };
    case "r":
      return { type: "cycle-play-mode" };
    case "q":
      return { type: "toggle-queue" };
    case "f":
      return { type: "toggle-now-playing" };
    default:
      return null;
  }
}
