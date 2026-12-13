// @vitest-environment jsdom
// v1.0 ｜ 2026-12-13 ｜ 主题强调色色相的读写、应用、订阅与对比度约束

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  ACCENT_LIGHT_CAP,
  DEFAULT_ACCENT_HUE,
  accentHueGradient,
  accentLightForHue,
  accentPresetFor,
  accentPresets,
  accentSwatchColor,
  accentToneLabel,
  applyAccentHue,
  clampAccentHue,
  readStoredAccentHue,
  subscribeAccentChange,
} from "./accentTheme";

function relativeLuminance(hue: number, lightness: number) {
  // hsl -> rgb，只用于校验白底对比度。
  const h = hue / 360;
  const s = 0.81;
  const l = lightness / 100;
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
  const linearize = (value: number) =>
    value <= 0.03928 ? value / 12.92 : Math.pow((value + 0.055) / 1.055, 2.4);
  const [r, g, b] = [channel(h + 1 / 3), channel(h), channel(h - 1 / 3)];
  return 0.2126 * linearize(r) + 0.7152 * linearize(g) + 0.0722 * linearize(b);
}

function whiteContrast(hue: number, lightness: number) {
  return 1.05 / (relativeLuminance(hue, lightness) + 0.05);
}

beforeEach(() => {
  localStorage.clear();
  document.documentElement.style.removeProperty("--accent-hue");
  document.documentElement.style.removeProperty("--accent-light");
  vi.restoreAllMocks();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("色相读写", () => {
  it("默认为经典蓝的色相 222", () => {
    expect(DEFAULT_ACCENT_HUE).toBe(222);
    expect(readStoredAccentHue()).toBe(222);
  });

  it("越界值收敛到 0–359", () => {
    expect(clampAccentHue(-20)).toBe(0);
    expect(clampAccentHue(720)).toBe(359);
    expect(clampAccentHue(Number.NaN)).toBe(DEFAULT_ACCENT_HUE);
  });

  it("忽略无法解析的存储值", () => {
    localStorage.setItem("bilimusic-accent-hue", "purple");
    expect(readStoredAccentHue()).toBe(DEFAULT_ACCENT_HUE);
  });

  it("读出已存色相", () => {
    localStorage.setItem("bilimusic-accent-hue", "282");
    expect(readStoredAccentHue()).toBe(282);
  });
});

describe("应用色相", () => {
  it("写入根变量并持久化", () => {
    const persisted = applyAccentHue(282);
    expect(persisted).toBe(true);
    expect(document.documentElement.style.getPropertyValue("--accent-hue")).toBe(
      "282",
    );
    expect(localStorage.getItem("bilimusic-accent-hue")).toBe("282");
  });

  it("启动回放不重复写盘", () => {
    const setItem = vi.spyOn(Storage.prototype, "setItem");
    applyAccentHue(282, { persist: false });
    expect(setItem).not.toHaveBeenCalled();
    expect(document.documentElement.style.getPropertyValue("--accent-hue")).toBe(
      "282",
    );
  });

  it("存储不可用时仍应用到本次启动", () => {
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("quota");
    });
    expect(applyAccentHue(200)).toBe(false);
    expect(document.documentElement.style.getPropertyValue("--accent-hue")).toBe(
      "200",
    );
  });

  it("广播变更给订阅者", () => {
    const listener = vi.fn();
    const unsubscribe = subscribeAccentChange(listener);
    applyAccentHue(250);
    expect(listener).toHaveBeenCalledWith(250);
    unsubscribe();
    applyAccentHue(300);
    expect(listener).toHaveBeenCalledTimes(1);
  });
});

describe("对比度约束", () => {
  it("默认色相维持原明度，还原 #245fe8", () => {
    expect(accentLightForHue(DEFAULT_ACCENT_HUE)).toBe(ACCENT_LIGHT_CAP);
    expect(accentSwatchColor(DEFAULT_ACCENT_HUE, "light")).toContain("52.5%");
  });

  it("暖色相自动压深以保证白底 4.5:1", () => {
    for (const hue of [0, 32, 60, 90, 132, 178, 320]) {
      const lightness = accentLightForHue(hue);
      expect(lightness).toBeLessThan(ACCENT_LIGHT_CAP);
      expect(whiteContrast(hue, lightness)).toBeGreaterThanOrEqual(4.5);
    }
  });

  it("保持明度为默认值的色相同样满足对比度", () => {
    for (const hue of [222, 250, 282]) {
      expect(whiteContrast(hue, accentLightForHue(hue))).toBeGreaterThanOrEqual(
        4.5,
      );
    }
  });

  it("暗色主题使用固定明度", () => {
    expect(accentSwatchColor(222, "dark")).toBe("hsl(222 100% 78.4%)");
  });
});

describe("预设", () => {
  it("每个预设都能被色相反查", () => {
    for (const preset of accentPresets) {
      expect(accentPresetFor(preset.hue)?.id).toBe(preset.id);
      expect(accentToneLabel(preset.hue)).toBe(preset.label);
    }
  });

  it("非预设色相显示为自定义", () => {
    expect(accentToneLabel(313)).toBe("自定义");
  });

  it("覆盖冷暖多个色相区间", () => {
    const hues = accentPresets.map((preset) => preset.hue);
    expect(hues).toContain(DEFAULT_ACCENT_HUE);
    expect(hues.some((hue) => hue < 90)).toBe(true);
    expect(hues.some((hue) => hue > 260)).toBe(true);
  });

  it("滑块渐变覆盖整圈色相", () => {
    const gradient = accentHueGradient("light");
    expect(gradient.startsWith("linear-gradient")).toBe(true);
    expect(gradient).toContain("hsl(0 ");
    expect(gradient).toContain("hsl(360 ");
  });

  it("滑块轨道明度恒定，不随色相深浅波动", () => {
    for (const theme of ["light", "dark"] as const) {
      const stops = accentHueGradient(theme).match(/hsl\([^)]+\)/g) ?? [];
      expect(stops).toHaveLength(13);
      const lightnesses = new Set(stops.map((stop) => stop.split(/\s+/).pop()));
      expect(lightnesses.size).toBe(1);
    }
    expect(accentHueGradient("light")).toContain("62%)");
    expect(accentHueGradient("dark")).toContain("78.4%)");
  });

  it("轨道明度与真实取值解耦，暖色相仍压深", () => {
    // 轨道只表示色相；实际应用值仍要满足对比度，不能跟着轨道一起变浅。
    expect(accentHueGradient("light")).toContain("62%");
    expect(accentLightForHue(60)).toBeLessThan(62);
    expect(accentSwatchColor(60, "light")).toContain(
      `${accentLightForHue(60)}%`,
    );
  });
});
