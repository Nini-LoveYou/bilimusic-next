// v1.2 ｜ 2026-12-16 ｜ 全局播放快捷键：任意键/组合键解析、可配置绑定与旧值迁移

export type ShortcutActionId =
  | "play-pause"
  | "seek-back"
  | "seek-forward"
  | "seek-back-large"
  | "seek-forward-large"
  | "volume-up"
  | "volume-down"
  | "toggle-mute"
  | "like"
  | "next"
  | "previous"
  | "cycle-play-mode"
  | "toggle-queue"
  | "toggle-now-playing";

export interface ConfigurableShortcut {
  id: ShortcutActionId;
  label: string;
  description: string;
  defaultBinding: string;
  group: string;
  /** 按住按键时是否连续触发（进度、音量）。 */
  continuous?: boolean;
  /** 焦点在滑杆上时让控件先处理方向键。 */
  sliderGuard?: boolean;
}

export const CONFIGURABLE_SHORTCUTS: readonly ConfigurableShortcut[] = [
  {
    id: "play-pause",
    label: "播放 / 暂停",
    description: "切换当前歌曲的播放状态。",
    defaultBinding: "Space",
    group: "播放与进度",
  },
  {
    id: "seek-back",
    label: "快退 5 秒",
    description: "当前进度回退 5 秒，按住可连续回退。",
    defaultBinding: "ArrowLeft",
    group: "播放与进度",
    continuous: true,
    sliderGuard: true,
  },
  {
    id: "seek-forward",
    label: "快进 5 秒",
    description: "当前进度前进 5 秒，按住可连续前进。",
    defaultBinding: "ArrowRight",
    group: "播放与进度",
    continuous: true,
    sliderGuard: true,
  },
  {
    id: "seek-back-large",
    label: "快退 30 秒",
    description: "当前进度回退 30 秒，按住可连续回退。",
    defaultBinding: "shift+ArrowLeft",
    group: "播放与进度",
    continuous: true,
    sliderGuard: true,
  },
  {
    id: "seek-forward-large",
    label: "快进 30 秒",
    description: "当前进度前进 30 秒，按住可连续前进。",
    defaultBinding: "shift+ArrowRight",
    group: "播放与进度",
    continuous: true,
    sliderGuard: true,
  },
  {
    id: "volume-up",
    label: "音量 +5%",
    description: "音量调高 5%，按住可连续调高。",
    defaultBinding: "ArrowUp",
    group: "音量",
    continuous: true,
    sliderGuard: true,
  },
  {
    id: "volume-down",
    label: "音量 -5%",
    description: "音量调低 5%，按住可连续调低。",
    defaultBinding: "ArrowDown",
    group: "音量",
    continuous: true,
    sliderGuard: true,
  },
  {
    id: "toggle-mute",
    label: "静音 / 取消静音",
    description: "切换当前播放器的静音状态。",
    defaultBinding: "KeyM",
    group: "快捷操作",
  },
  {
    id: "like",
    label: "喜欢 / 取消喜欢",
    description: "把当前歌曲加入或移出「我喜欢的音乐」。",
    defaultBinding: "KeyL",
    group: "快捷操作",
  },
  {
    id: "next",
    label: "下一首",
    description: "切到播放队列的下一首。",
    defaultBinding: "KeyN",
    group: "快捷操作",
  },
  {
    id: "previous",
    label: "上一首",
    description: "回到播放队列的上一首。",
    defaultBinding: "KeyP",
    group: "快捷操作",
  },
  {
    id: "cycle-play-mode",
    label: "切换播放模式",
    description: "在顺序、列表循环、单曲循环和随机播放之间切换。",
    defaultBinding: "KeyR",
    group: "快捷操作",
  },
  {
    id: "toggle-queue",
    label: "播放队列",
    description: "打开或关闭播放队列抽屉。",
    defaultBinding: "KeyQ",
    group: "快捷操作",
  },
  {
    id: "toggle-now-playing",
    label: "沉浸式播放页",
    description: "打开或关闭全屏播放页。",
    defaultBinding: "KeyF",
    group: "快捷操作",
  },
];

export type ShortcutBindings = Record<ShortcutActionId, string>;

export const DEFAULT_SHORTCUT_BINDINGS = Object.fromEntries(
  CONFIGURABLE_SHORTCUTS.map((item) => [item.id, item.defaultBinding]),
) as ShortcutBindings;

export const SHORTCUT_MAP = Object.fromEntries(
  CONFIGURABLE_SHORTCUTS.map((item) => [item.id, item]),
) as Record<ShortcutActionId, ConfigurableShortcut>;

export const SEEK_STEP_SECONDS = 5;
export const SEEK_LARGE_STEP_SECONDS = 30;
export const VOLUME_STEP = 0.05;

const SHORTCUT_STORAGE_KEY = "bilimusic-shortcut-bindings";
const SHORTCUT_CHANGE_EVENT = "bilimusic-shortcut-bindings-change";
const MODIFIER_ORDER = ["ctrl", "alt", "shift", "meta"] as const;
const MODIFIER_EVENT_KEYS = new Set(["Control", "Shift", "Alt", "Meta"]);
const BINDING_PATTERN = /^(?:(?:ctrl|alt|shift|meta)\+)*[A-Za-z0-9]+$/;
const FALLBACK_BINDINGS = [
  ..."abcdefghijklmnopqrstuvwxyz".split("").map((letter) => `Key${letter.toUpperCase()}`),
  ...Array.from({ length: 10 }, (_, digit) => `Digit${digit}`),
];

export function canonicalizeShortcutBinding(value: string): string | null {
  if (!BINDING_PATTERN.test(value)) return null;
  const parts = value.split("+");
  const key = parts.pop();
  if (!key || MODIFIER_EVENT_KEYS.has(key)) return null;
  if ((MODIFIER_ORDER as readonly string[]).includes(key)) return null;
  if (new Set(parts).size !== parts.length) return null;
  if (!parts.every((part) => (MODIFIER_ORDER as readonly string[]).includes(part))) return null;
  if (key === "Escape") return null;
  const modifiers = MODIFIER_ORDER.filter((modifier) => parts.includes(modifier));
  const canonical = [...modifiers, key].join("+");
  if (canonical === "Slash") return null;
  return canonical;
}

function upgradeStoredBinding(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  // 旧版只保存小写字母或数字，这里迁移到物理键码。
  if (/^[a-z]$/i.test(trimmed)) return `Key${trimmed.toUpperCase()}`;
  if (/^[0-9]$/.test(trimmed)) return `Digit${trimmed}`;
  return canonicalizeShortcutBinding(trimmed);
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
      const custom = upgradeStoredBinding(stored[action.id]);
      let binding = custom ?? action.defaultBinding;
      if (used.has(binding)) binding = action.defaultBinding;
      if (used.has(binding)) {
        binding =
          FALLBACK_BINDINGS.find((candidate) => !used.has(candidate)) ??
          action.defaultBinding;
      }
      used.add(binding);
      bindings[action.id] = binding;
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
  "code" | "key" | "ctrlKey" | "altKey" | "shiftKey" | "metaKey" | "isComposing"
>;

export function shortcutBindingFromEvent(event: ShortcutKeyEvent): string | null {
  if (event.isComposing) return null;
  if (MODIFIER_EVENT_KEYS.has(event.key)) return null;
  const code = event.code;
  if (!code) return null;
  if (/^(Control|Shift|Alt|Meta|OS)(Left|Right)$/.test(code)) return null;
  if (code === "Escape") return null;

  const parts: string[] = [];
  if (event.ctrlKey) parts.push("ctrl");
  if (event.altKey) parts.push("alt");
  if (event.shiftKey) parts.push("shift");
  if (event.metaKey) parts.push("meta");
  parts.push(code);
  return parts.join("+");
}

export function resolvePlaybackShortcut(
  event: ShortcutKeyEvent,
  bindings: ShortcutBindings = DEFAULT_SHORTCUT_BINDINGS,
): ShortcutActionId | null {
  const binding = shortcutBindingFromEvent(event);
  if (!binding) return null;
  for (const action of CONFIGURABLE_SHORTCUTS) {
    if (bindings[action.id] === binding) return action.id;
  }
  return null;
}

const MODIFIER_LABELS: Record<string, string> = {
  ctrl: "Ctrl",
  alt: "Alt",
  shift: "Shift",
  meta: "Win",
};

const KEY_LABELS: Record<string, string> = {
  Space: "空格",
  ArrowLeft: "←",
  ArrowRight: "→",
  ArrowUp: "↑",
  ArrowDown: "↓",
  Enter: "Enter",
  NumpadEnter: "Num Enter",
  Tab: "Tab",
  Backspace: "Backspace",
  Delete: "Delete",
  Insert: "Insert",
  Home: "Home",
  End: "End",
  PageUp: "PageUp",
  PageDown: "PageDown",
  CapsLock: "CapsLock",
  NumLock: "NumLock",
  ScrollLock: "ScrollLock",
  Pause: "Pause",
  PrintScreen: "PrtSc",
  ContextMenu: "菜单",
  Slash: "/",
  Backslash: "\\",
  Comma: ",",
  Period: ".",
  Semicolon: ";",
  Quote: "'",
  BracketLeft: "[",
  BracketRight: "]",
  Minus: "-",
  Equal: "=",
  Backquote: "`",
  NumpadAdd: "Num +",
  NumpadSubtract: "Num -",
  NumpadMultiply: "Num *",
  NumpadDivide: "Num /",
  NumpadDecimal: "Num .",
  NumpadEqual: "Num =",
  MediaPlayPause: "媒体播放/暂停",
  MediaTrackNext: "媒体下一首",
  MediaTrackPrevious: "媒体上一首",
  MediaStop: "媒体停止",
  AudioVolumeUp: "音量加键",
  AudioVolumeDown: "音量减键",
  AudioVolumeMute: "静音键",
};

function formatKeyLabel(key: string): string {
  const mapped = KEY_LABELS[key];
  if (mapped) return mapped;
  if (/^Key[A-Z]$/.test(key)) return key.slice(3);
  if (/^Digit[0-9]$/.test(key)) return key.slice(5);
  if (/^Numpad[0-9]$/.test(key)) return `Num ${key.slice(6)}`;
  return key;
}

export function formatShortcutBinding(binding: string): string {
  const parts = binding.split("+");
  const key = parts.pop() ?? "";
  const modifiers = parts.map((part) => MODIFIER_LABELS[part] ?? part);
  return [...modifiers, formatKeyLabel(key)].join(" + ");
}
