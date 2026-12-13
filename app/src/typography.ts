// v2.0 ｜ 2026-12-13 ｜ 移除内置字体（字体文件不再随包分发），只保留界面字号偏好的读写、应用与跨组件同步

export type FontScaleId = "small" | "standard" | "large" | "xlarge";

export interface FontScaleChoice {
  id: FontScaleId;
  label: string;
}

const FONT_SCALE_STORAGE_KEY = "bilimusic-font-scale";
const FONT_SCALE_CHANGE_EVENT = "bilimusic-font-scale-change";

export const fontScaleChoices: FontScaleChoice[] = [
  { id: "small", label: "小" },
  { id: "standard", label: "标准" },
  { id: "large", label: "大" },
  { id: "xlarge", label: "特大" },
];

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
