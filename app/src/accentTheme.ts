// v1.0 ｜ 2026-12-13 ｜ 主题强调色（色相）偏好的读写、应用与跨组件同步
//
// 黑白层级、中性灰与状态语义色都不参与调节，这里只控制「强调色」的色相。
// 亮色主题的明度按色相求解：固定饱和度，二分出满足白底 4.5:1 的最大明度，
// 因此暖色相会自动压深，蓝紫区间维持原有的 52.5%。

export interface AccentPreset {
  id: string;
  hue: number;
  label: string;
  note: string;
}

const ACCENT_HUE_STORAGE_KEY = "bilimusic-accent-hue";
const ACCENT_CHANGE_EVENT = "bilimusic-accent-change";

/** 默认色相取自原强调色 #245fe8 的 HSL 色相。 */
export const DEFAULT_ACCENT_HUE = 222;
export const ACCENT_MIN_HUE = 0;
export const ACCENT_MAX_HUE = 359;

/** 亮色主题强调色的饱和度基准，与默认色 #245fe8 一致。 */
export const ACCENT_LIGHT_SATURATION = 81;
/** 亮色主题强调色的明度上限，与默认色 #245fe8 一致。 */
export const ACCENT_LIGHT_CAP = 52.5;
/** 暗色主题强调色的明度，与默认色 #91b1ff 一致。 */
export const ACCENT_DARK_LIGHTNESS = 78.4;
/** 强调色作为白底文字时的最低对比度。 */
const MIN_WHITE_CONTRAST = 4.5;

const ACCENT_LIGHT_CACHE = new Map<number, number>();

export const accentPresets: AccentPreset[] = [
  { id: "blue", hue: 222, label: "经典蓝", note: "默认的冷静中性" },
  { id: "indigo", hue: 250, label: "深靛", note: "深邃克制" },
  { id: "violet", hue: 282, label: "紫罗兰", note: "夜间氛围" },
  { id: "magenta", hue: 320, label: "品红", note: "鲜活跳脱" },
  { id: "vermilion", hue: 6, label: "朱砂", note: "暖红点缀" },
  { id: "amber", hue: 32, label: "琥珀", note: "暖光复古" },
  { id: "jade", hue: 178, label: "松石", note: "青碧通透" },
  { id: "moss", hue: 132, label: "苔绿", note: "沉静自然" },
];

export function clampAccentHue(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_ACCENT_HUE;
  const wrapped = Math.round(value);
  if (wrapped < ACCENT_MIN_HUE) return ACCENT_MIN_HUE;
  if (wrapped > ACCENT_MAX_HUE) return ACCENT_MAX_HUE;
  return wrapped;
}

function linearize(channel: number): number {
  return channel <= 0.03928
    ? channel / 12.92
    : Math.pow((channel + 0.055) / 1.055, 2.4);
}

function hslToRgb(
  hue: number,
  saturation: number,
  lightness: number,
): [number, number, number] {
  const h = (((hue % 360) + 360) % 360) / 360;
  const s = saturation / 100;
  const l = lightness / 100;
  if (s === 0) return [l, l, l];
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  const channel = (t: number) => {
    let value = t;
    if (value < 0) value += 1;
    if (value > 1) value -= 1;
    if (value < 1 / 6) return p + (q - p) * 6 * value;
    if (value < 1 / 2) return q;
    if (value < 2 / 3) return p + (q - p) * (2 / 3 - value) * 6;
    return p;
  };
  return [channel(h + 1 / 3), channel(h), channel(h - 1 / 3)];
}

function contrastOnWhite(rgb: [number, number, number]): number {
  const luminance =
    0.2126 * linearize(rgb[0]) +
    0.7152 * linearize(rgb[1]) +
    0.0722 * linearize(rgb[2]);
  return 1.05 / (luminance + 0.05);
}

/**
 * 亮色主题下该色相可用的最大明度：越高越鲜艳，但必须保持白底对比度。
 * 默认色相会收敛到 52.5%，与原 #245fe8 完全一致。
 */
export function accentLightForHue(hue: number): number {
  const key = clampAccentHue(hue);
  const cached = ACCENT_LIGHT_CACHE.get(key);
  if (cached !== undefined) return cached;

  // 默认色相在亮度上限上已经达标，直接沿用上限，保持原 #245fe8 不变。
  if (
    contrastOnWhite(hslToRgb(key, ACCENT_LIGHT_SATURATION, ACCENT_LIGHT_CAP)) >=
    MIN_WHITE_CONTRAST
  ) {
    ACCENT_LIGHT_CACHE.set(key, ACCENT_LIGHT_CAP);
    return ACCENT_LIGHT_CAP;
  }

  let low = 0;
  let high = ACCENT_LIGHT_CAP;
  let best = 0;
  for (let step = 0; step < 20; step += 1) {
    const mid = (low + high) / 2;
    const contrast = contrastOnWhite(
      hslToRgb(key, ACCENT_LIGHT_SATURATION, mid),
    );
    if (contrast >= MIN_WHITE_CONTRAST) {
      best = mid;
      low = mid;
    } else {
      high = mid;
    }
  }
  // 向下取整到 0.1%：宁可稍深一点也不越过对比度下限。
  const rounded = Math.floor(best * 10) / 10;
  ACCENT_LIGHT_CACHE.set(key, rounded);
  return rounded;
}

/** 设置页色板与滑块拇指要显示的颜色，跟随当前主题。 */
export function accentSwatchColor(hue: number, theme: "light" | "dark"): string {
  const safeHue = clampAccentHue(hue);
  const lightness =
    theme === "dark" ? ACCENT_DARK_LIGHTNESS : accentLightForHue(safeHue);
  const saturation =
    theme === "dark" ? 100 : ACCENT_LIGHT_SATURATION;
  return `hsl(${safeHue} ${saturation}% ${lightness}%)`;
}

/**
 * 滑块轨道只表示色相，明度恒定。
 * 亮色轨道若按可读明度求解，暖色相会被压到 26.5%，整条带子左深右浅；
 * 恒定明度后与暗色轨道同一套观感，实际取值仍由 accentLightForHue 决定。
 */
const TRACK_LIGHT_SATURATION = 86;
const TRACK_LIGHT_LIGHTNESS = 62;
const TRACK_DARK_SATURATION = 100;
const TRACK_DARK_LIGHTNESS = ACCENT_DARK_LIGHTNESS;

/** 滑块轨道的色相渐变，每一段明度相同。 */
export function accentHueGradient(theme: "light" | "dark" = "light"): string {
  const saturation =
    theme === "dark" ? TRACK_DARK_SATURATION : TRACK_LIGHT_SATURATION;
  const lightness =
    theme === "dark" ? TRACK_DARK_LIGHTNESS : TRACK_LIGHT_LIGHTNESS;
  const stops: string[] = [];
  for (let hue = 0; hue <= 360; hue += 30) {
    stops.push(`hsl(${hue} ${saturation}% ${lightness}%)`);
  }
  return `linear-gradient(to right, ${stops.join(", ")})`;
}

export function accentPresetFor(hue: number): AccentPreset | undefined {
  const safeHue = clampAccentHue(hue);
  return accentPresets.find((preset) => preset.hue === safeHue);
}

export function accentToneLabel(hue: number): string {
  return accentPresetFor(hue)?.label ?? "自定义";
}

export function readStoredAccentHue(): number {
  try {
    const stored = localStorage.getItem(ACCENT_HUE_STORAGE_KEY);
    if (stored === null) return DEFAULT_ACCENT_HUE;
    const value = Number(stored);
    return Number.isFinite(value)
      ? clampAccentHue(value)
      : DEFAULT_ACCENT_HUE;
  } catch {
    return DEFAULT_ACCENT_HUE;
  }
}

/**
 * 应用色相。`persist: false` 用于启动时回放已存偏好，避免重复写盘。
 * 返回是否成功写入本地存储（写入失败不影响本次启动内生效）。
 */
export function applyAccentHue(
  hue: number,
  options: { persist?: boolean } = {},
): boolean {
  const next = clampAccentHue(hue);
  const root = document.documentElement;
  root.style.setProperty("--accent-hue", String(next));
  root.style.setProperty("--accent-light", `${accentLightForHue(next)}%`);

  let persisted = true;
  if (options.persist !== false) {
    try {
      localStorage.setItem(ACCENT_HUE_STORAGE_KEY, String(next));
    } catch {
      persisted = false;
    }
  }

  window.dispatchEvent(
    new CustomEvent<number>(ACCENT_CHANGE_EVENT, { detail: next }),
  );
  return persisted;
}

export function subscribeAccentChange(listener: (hue: number) => void) {
  const handleChange = (event: Event) => {
    const detail = (event as CustomEvent<unknown>).detail;
    if (typeof detail === "number" && Number.isFinite(detail)) {
      listener(clampAccentHue(detail));
    }
  };
  window.addEventListener(ACCENT_CHANGE_EVENT, handleChange);
  return () => window.removeEventListener(ACCENT_CHANGE_EVENT, handleChange);
}
