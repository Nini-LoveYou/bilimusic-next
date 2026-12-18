// v1.4 ｜ 2026-12-16 ｜ 窗口动作合并为一键收放；支持单独左右修饰键成绑定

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
  | "toggle-now-playing"
  | "toggle-window";

export interface ConfigurableShortcut {
  id: ShortcutActionId;
  label: string;
  defaultBinding: string;
  group: string;
  /** 按住按键时是否连续触发（进度、音量）。 */
  continuous?: boolean;
  /** 焦点在滑杆上时让控件先处理方向键。 */
  sliderGuard?: boolean;
  /** 窗口动作：不受模态弹窗拦截；恢复只在窗口不可见/失焦时生效。 */
  windowAction?: boolean;
}

export const CONFIGURABLE_SHORTCUTS: readonly ConfigurableShortcut[] = [
  {
    id: "play-pause",
    label: "播放 / 暂停",
    defaultBinding: "Space",
    group: "播放与进度",
  },
  {
    id: "seek-back",
    label: "快退 5 秒",
    defaultBinding: "ArrowLeft",
    group: "播放与进度",
    continuous: true,
    sliderGuard: true,
  },
  {
    id: "seek-forward",
    label: "快进 5 秒",
    defaultBinding: "ArrowRight",
    group: "播放与进度",
    continuous: true,
    sliderGuard: true,
  },
  {
    id: "seek-back-large",
    label: "快退 30 秒",
    defaultBinding: "shift+ArrowLeft",
    group: "播放与进度",
    continuous: true,
    sliderGuard: true,
  },
  {
    id: "seek-forward-large",
    label: "快进 30 秒",
    defaultBinding: "shift+ArrowRight",
    group: "播放与进度",
    continuous: true,
    sliderGuard: true,
  },
  {
    id: "volume-up",
    label: "音量 +5%",
    defaultBinding: "ArrowUp",
    group: "音量",
    continuous: true,
    sliderGuard: true,
  },
  {
    id: "volume-down",
    label: "音量 -5%",
    defaultBinding: "ArrowDown",
    group: "音量",
    continuous: true,
    sliderGuard: true,
  },
  {
    id: "toggle-mute",
    label: "静音 / 取消静音",
    defaultBinding: "KeyM",
    group: "快捷操作",
  },
  {
    id: "like",
    label: "喜欢 / 取消喜欢",
    defaultBinding: "KeyL",
    group: "快捷操作",
  },
  {
    id: "next",
    label: "下一首",
    defaultBinding: "KeyN",
    group: "快捷操作",
  },
  {
    id: "previous",
    label: "上一首",
    defaultBinding: "KeyP",
    group: "快捷操作",
  },
  {
    id: "cycle-play-mode",
    label: "切换播放模式",
    defaultBinding: "KeyR",
    group: "快捷操作",
  },
  {
    id: "toggle-queue",
    label: "播放队列",
    defaultBinding: "KeyQ",
    group: "快捷操作",
  },
  {
    id: "toggle-now-playing",
    label: "沉浸式播放页",
    defaultBinding: "KeyF",
    group: "快捷操作",
  },
  {
    id: "toggle-window",
    label: "最小化 / 恢复",
    defaultBinding: "AltRight",
    group: "窗口",
    windowAction: true,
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
const MODIFIER_SIDE_CODES = /^(Control|Shift|Alt|Meta|OS)(Left|Right)$/;
const BINDING_PATTERN = /^(?:(?:ctrl|alt|shift|meta)\+)*[A-Za-z0-9]+$/;
const FALLBACK_BINDINGS = [
  ..."abcdefghijklmnopqrstuvwxyz".split("").map((letter) => `Key${letter.toUpperCase()}`),
  ...Array.from({ length: 10 }, (_, digit) => `Digit${digit}`),
];

export function canonicalizeShortcutBinding(value: string): string | null {
  // 单独成键只放行带左右侧的修饰键（如右 Alt）；裸 Control/Alt 会粘进
  // 所有组合键，不允许。OS 左右统一规范成 Meta（侧键名本身匹配组合键
  // 模式，必须先于组合键分支处理）。
  if (MODIFIER_SIDE_CODES.test(value)) {
    return value.startsWith("OS") ? `Meta${value.slice(2)}` : value;
  }
  if (!BINDING_PATTERN.test(value)) {
    return null;
  }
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
  if (!trimmed) return null;
  // 旧版只保存小写字母或数字，这里迁移到物理键码。
  if (/^[a-z]$/i.test(trimmed)) return `Key${trimmed.toUpperCase()}`;
  if (/^[0-9]$/.test(trimmed)) return `Digit${trimmed}`;
  return canonicalizeShortcutBinding(trimmed);
}

/** 把任意存储/备份值规范为完整快捷键表：升级旧键名、剔除非法项、重复键回退默认。 */
export function normalizeShortcutBindings(parsed: unknown): ShortcutBindings {
  const fallback = { ...DEFAULT_SHORTCUT_BINDINGS };
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    return fallback;
  }
  const stored = parsed as Record<string, unknown>;
  const bindings = {} as ShortcutBindings;
  const used = new Set<string>();
  for (const action of CONFIGURABLE_SHORTCUTS) {
    let custom = upgradeStoredBinding(stored[action.id]);
    // 旧版拆分的两个窗口键并回一键收放：任一旧键都迁移过来。
    if (action.id === "toggle-window" && !custom) {
      custom =
        upgradeStoredBinding(stored["minimize-window"]) ??
        upgradeStoredBinding(stored["restore-window"]);
    }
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
}

export function readShortcutBindings(): ShortcutBindings {
  try {
    const raw = localStorage.getItem(SHORTCUT_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_SHORTCUT_BINDINGS };
    return normalizeShortcutBindings(JSON.parse(raw) as unknown);
  } catch {
    return { ...DEFAULT_SHORTCUT_BINDINGS };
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
  const code = event.code;
  if (!code) return null;
  if (MODIFIER_SIDE_CODES.test(code)) {
    return canonicalizeShortcutBinding(code);
  }
  if (MODIFIER_EVENT_KEYS.has(event.key)) return null;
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
    if (bindings[action.id] && bindings[action.id] === binding) return action.id;
  }
  return null;
}

/**
 * 事件本身是带左右侧的修饰键（如右 Alt）时返回规范绑定串，否则 null。
 * 这类键要等「按下再抬起、期间没按别的键」才算单独触发，keydown 不能直接执行。
 */
export function soloModifierBindingFromEvent(event: ShortcutKeyEvent): string | null {
  if (event.isComposing) return null;
  if (!MODIFIER_SIDE_CODES.test(event.code)) return null;
  return canonicalizeShortcutBinding(event.code);
}

/** 把绑定串换算成 Rust 全局热键参数；非 Windows 可用形态返回 null。 */
export function bindingToGlobalHotkey(
  binding: string,
): { modifiers: number; vk: number } | null {
  if (!binding) return null;
  const parts = binding.split("+");
  const key = parts.pop() ?? "";
  let modifiers = 0;
  for (const part of parts) {
    if (part === "ctrl") modifiers |= 0x2;
    else if (part === "alt") modifiers |= 0x1;
    else if (part === "shift") modifiers |= 0x4;
    else if (part === "meta") modifiers |= 0x8;
  }
  const side = MODIFIER_SIDE_CODES.exec(key);
  if (side) {
    const vk =
      side[1] === "Control"
        ? side[2] === "Left" ? 0xa2 : 0xa3
        : side[1] === "Shift"
          ? side[2] === "Left" ? 0xa0 : 0xa1
          : side[1] === "Alt"
            ? side[2] === "Left" ? 0xa4 : 0xa5
            : side[2] === "Left" ? 0x5b : 0x5c;
    return { modifiers, vk };
  }
  if (/^Key[A-Z]$/.test(key)) return { modifiers, vk: key.charCodeAt(3) };
  if (/^Digit[0-9]$/.test(key)) return { modifiers, vk: key.charCodeAt(5) };
  if (/^F([1-9]|1[0-9]|2[0-4])$/.test(key)) {
    return { modifiers, vk: 0x6f + Number(key.slice(1)) };
  }
  const named: Record<string, number> = {
    Space: 0x20,
    ArrowLeft: 0x25,
    ArrowUp: 0x26,
    ArrowRight: 0x27,
    ArrowDown: 0x28,
    Enter: 0x0d,
    Tab: 0x09,
    Backspace: 0x08,
    Delete: 0x2e,
    Insert: 0x2d,
    Home: 0x24,
    End: 0x23,
    PageUp: 0x21,
    PageDown: 0x22,
  };
  const vk = named[key];
  return vk === undefined ? null : { modifiers, vk };
}

const MODIFIER_LABELS: Record<string, string> = {
  ctrl: "Ctrl",
  alt: "Alt",
  shift: "Shift",
  meta: "Win",
};

const KEY_LABELS: Record<string, string> = {
  Space: "空格",
  ControlLeft: "左 Ctrl",
  ControlRight: "右 Ctrl",
  ShiftLeft: "左 Shift",
  ShiftRight: "右 Shift",
  AltLeft: "左 Alt",
  AltRight: "右 Alt",
  MetaLeft: "左 Win",
  MetaRight: "右 Win",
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
