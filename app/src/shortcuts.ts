// v1.1 ｜ 2026-12-16 ｜ 全局播放快捷键解析与可配置绑定

export type ConfigurableShortcutAction =
  | "toggle-mute"
  | "like"
  | "next"
  | "previous"
  | "cycle-play-mode"
  | "toggle-queue"
  | "toggle-now-playing";

export type PlaybackShortcut =
  | { type: "seek"; delta: number }
  | { type: "volume"; delta: number }
  | { type: ConfigurableShortcutAction };

export interface ConfigurableShortcut {
  id: ConfigurableShortcutAction;
  label: string;
  description: string;
  defaultKey: string;
}

export const CONFIGURABLE_SHORTCUTS: readonly ConfigurableShortcut[] = [
  {
    id: "toggle-mute",
    label: "静音 / 取消静音",
    description: "切换当前播放器的静音状态。",
    defaultKey: "m",
  },
  {
    id: "like",
    label: "喜欢 / 取消喜欢",
    description: "把当前歌曲加入或移出「我喜欢的音乐」。",
    defaultKey: "l",
  },
  {
    id: "next",
    label: "下一首",
    description: "切到播放队列的下一首。",
    defaultKey: "n",
  },
  {
    id: "previous",
    label: "上一首",
    description: "回到播放队列的上一首。",
    defaultKey: "p",
  },
  {
    id: "cycle-play-mode",
    label: "切换播放模式",
    description: "在顺序、列表循环、单曲循环和随机播放之间切换。",
    defaultKey: "r",
  },
  {
    id: "toggle-queue",
    label: "播放队列",
    description: "打开或关闭播放队列抽屉。",
    defaultKey: "q",
  },
  {
    id: "toggle-now-playing",
    label: "沉浸式播放页",
    description: "打开或关闭全屏播放页。",
    defaultKey: "f",
  },
];

export type ShortcutBindings = Record<ConfigurableShortcutAction, string>;

export const DEFAULT_SHORTCUT_BINDINGS = Object.fromEntries(
  CONFIGURABLE_SHORTCUTS.map((item) => [item.id, item.defaultKey]),
) as ShortcutBindings;

export const SEEK_STEP_SECONDS = 5;
export const SEEK_LARGE_STEP_SECONDS = 30;
export const VOLUME_STEP = 0.05;

const SHORTCUT_STORAGE_KEY = "bilimusic-shortcut-bindings";
const SHORTCUT_CHANGE_EVENT = "bilimusic-shortcut-bindings-change";
const FALLBACK_KEYS = "abcdefghijklmnopqrstuvwxyz0123456789";
const ALLOWED_SHORTCUT_KEY = /^[a-z0-9]$/;

export function normalizeShortcutKey(key: string): string | null {
  const normalized = key.toLowerCase();
  return ALLOWED_SHORTCUT_KEY.test(normalized) ? normalized : null;
}

export function formatShortcutKey(key: string): string {
  return key.toUpperCase();
}

export function readShortcutBindings(): ShortcutBindings {
  const fallback = { ...DEFAULT_SHORTCUT_BINDINGS };
  try {
    const raw = localStorage.getItem(SHORTCUT_STORAGE_KEY);
    if (!raw) return fallback;
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
      return fallback;
    }
    const stored = parsed as Record<string, unknown>;
    const bindings = {} as ShortcutBindings;
    const used = new Set<string>();
    for (const action of CONFIGURABLE_SHORTCUTS) {
      const rawKey = stored[action.id];
      const custom = typeof rawKey === "string" ? normalizeShortcutKey(rawKey) : null;
      let key = custom ?? action.defaultKey;
      if (used.has(key)) key = action.defaultKey;
      if (used.has(key)) {
        key =
          FALLBACK_KEYS.split("").find((candidate) => !used.has(candidate)) ??
          action.defaultKey;
      }
      used.add(key);
      bindings[action.id] = key;
    }
    return bindings;
  } catch {
    return fallback;
  }
}

export function writeShortcutBindings(bindings: ShortcutBindings): boolean {
  try {
    localStorage.setItem(SHORTCUT_STORAGE_KEY, JSON.stringify(bindings));
  } catch {
    return false;
  }
  window.dispatchEvent(
    new CustomEvent<ShortcutBindings>(SHORTCUT_CHANGE_EVENT, { detail: bindings }),
  );
  return true;
}

export function subscribeShortcutBindingsChange(
  listener: (bindings: ShortcutBindings) => void,
) {
  const handleChange = (event: Event) => {
    const detail = (event as CustomEvent<unknown>).detail;
    if (typeof detail === "object" && detail !== null && !Array.isArray(detail)) {
      listener(detail as ShortcutBindings);
    }
  };
  window.addEventListener(SHORTCUT_CHANGE_EVENT, handleChange);
  return () => window.removeEventListener(SHORTCUT_CHANGE_EVENT, handleChange);
}

type ShortcutKeyEvent = Pick<
  KeyboardEvent,
  "key" | "ctrlKey" | "metaKey" | "altKey" | "shiftKey" | "isComposing"
>;

export function resolvePlaybackShortcut(
  event: ShortcutKeyEvent,
  bindings: ShortcutBindings = DEFAULT_SHORTCUT_BINDINGS,
): PlaybackShortcut | null {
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

  const key = event.key.toLowerCase();
  for (const action of CONFIGURABLE_SHORTCUTS) {
    if (bindings[action.id] === key) return { type: action.id };
  }
  return null;
}
