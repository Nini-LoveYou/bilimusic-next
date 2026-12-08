// v1.0 ｜ 2026-12-08 ｜ 界面字体与字号偏好的读写、应用与跨组件同步

export type FontChoiceId =
  | "system"
  | "mi-lanting"
  | "wenkai"
  | "serif"
  | "neo-xihei";
export type FontScaleId = "small" | "standard" | "large" | "xlarge";

export interface FontChoice {
  id: FontChoiceId;
  label: string;
  note: string;
  stack: string;
}

export interface FontScaleChoice {
  id: FontScaleId;
  label: string;
}

const FONT_CHOICE_STORAGE_KEY = "bilimusic-font-choice";
const FONT_SCALE_STORAGE_KEY = "bilimusic-font-scale";
const FONT_CHOICE_CHANGE_EVENT = "bilimusic-font-choice-change";
const FONT_SCALE_CHANGE_EVENT = "bilimusic-font-scale-change";

const SYSTEM_STACK =
  '"Inter Local", "Microsoft YaHei UI", "PingFang SC", sans-serif';

export const DEFAULT_FONT_CHOICE: FontChoiceId = "mi-lanting";

export const fontChoices: FontChoice[] = [
  {
    id: "system",
    label: "系统默认",
    note: "Inter + 微软雅黑，清晰利落",
    stack: SYSTEM_STACK,
  },
  {
    id: "mi-lanting",
    label: "小米兰亭",
    note: "轻盈纤细，Light 字重",
    stack:
      '"Mi Lanting Local", "Inter Local", "Microsoft YaHei UI", "PingFang SC", sans-serif',
  },
  {
    id: "wenkai",
    label: "霞鹜文楷",
    note: "温润手写感，适合慢听",
    stack:
      '"LXGW WenKai Local", "Inter Local", "Microsoft YaHei UI", "PingFang SC", sans-serif',
  },
  {
    id: "serif",
    label: "思源宋体",
    note: "典雅书卷气，偏阅读",
    stack:
      '"Noto Serif SC Local", "Songti SC", "SimSun", "Microsoft YaHei UI", serif',
  },
  {
    id: "neo-xihei",
    label: "霞鹜新晰黑",
    note: "清爽现代黑体，接近默认",
    stack:
      '"LXGW Neo XiHei Local", "Inter Local", "Microsoft YaHei UI", "PingFang SC", sans-serif',
  },
];

export const fontScaleChoices: FontScaleChoice[] = [
  { id: "small", label: "小" },
  { id: "standard", label: "标准" },
  { id: "large", label: "大" },
  { id: "xlarge", label: "特大" },
];

export function fontStackFor(choice: FontChoiceId): string {
  return (
    fontChoices.find((item) => item.id === choice)?.stack ?? SYSTEM_STACK
  );
}

export function readStoredFontChoice(): FontChoiceId {
  try {
    const saved = localStorage.getItem(FONT_CHOICE_STORAGE_KEY);
    return fontChoices.some((item) => item.id === saved)
      ? (saved as FontChoiceId)
      : DEFAULT_FONT_CHOICE;
  } catch {
    return DEFAULT_FONT_CHOICE;
  }
}

export function readStoredFontScale(): FontScaleId {
  try {
    const saved = localStorage.getItem(FONT_SCALE_STORAGE_KEY);
    return fontScaleChoices.some((item) => item.id === saved)
      ? (saved as FontScaleId)
      : "standard";
  } catch {
    return "standard";
  }
}

export function applyFontChoice(choice: FontChoiceId): boolean {
  if (!fontChoices.some((item) => item.id === choice)) return false;
  if (choice === "system") {
    delete document.documentElement.dataset.font;
  } else {
    document.documentElement.dataset.font = choice;
  }
  let persisted = true;
  try {
    localStorage.setItem(FONT_CHOICE_STORAGE_KEY, choice);
  } catch {
    persisted = false;
  }
  window.dispatchEvent(
    new CustomEvent<FontChoiceId>(FONT_CHOICE_CHANGE_EVENT, { detail: choice }),
  );
  return persisted;
}

export function applyFontScale(scale: FontScaleId): boolean {
  if (!fontScaleChoices.some((item) => item.id === scale)) return false;
  if (scale === "standard") {
    delete document.documentElement.dataset.fontScale;
  } else {
    document.documentElement.dataset.fontScale = scale;
  }
  let persisted = true;
  try {
    localStorage.setItem(FONT_SCALE_STORAGE_KEY, scale);
  } catch {
    persisted = false;
  }
  window.dispatchEvent(
    new CustomEvent<FontScaleId>(FONT_SCALE_CHANGE_EVENT, { detail: scale }),
  );
  return persisted;
}

export function subscribeFontChoiceChange(
  listener: (choice: FontChoiceId) => void,
) {
  const handleChange = (event: Event) => {
    const detail = (event as CustomEvent<unknown>).detail;
    if (fontChoices.some((item) => item.id === detail)) {
      listener(detail as FontChoiceId);
    }
  };
  window.addEventListener(FONT_CHOICE_CHANGE_EVENT, handleChange);
  return () => window.removeEventListener(FONT_CHOICE_CHANGE_EVENT, handleChange);
}

export function subscribeFontScaleChange(
  listener: (scale: FontScaleId) => void,
) {
  const handleChange = (event: Event) => {
    const detail = (event as CustomEvent<unknown>).detail;
    if (fontScaleChoices.some((item) => item.id === detail)) {
      listener(detail as FontScaleId);
    }
  };
  window.addEventListener(FONT_SCALE_CHANGE_EVENT, handleChange);
  return () => window.removeEventListener(FONT_SCALE_CHANGE_EVENT, handleChange);
}
