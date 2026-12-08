// @vitest-environment jsdom
// v1.0 ｜ 2026-12-08 ｜ 字体与字号偏好的读写、应用与订阅

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  applyFontChoice,
  applyFontScale,
  fontStackFor,
  readStoredFontChoice,
  readStoredFontScale,
  subscribeFontChoiceChange,
  subscribeFontScaleChange,
} from "./typography";

beforeEach(() => {
  localStorage.clear();
  delete document.documentElement.dataset.font;
  delete document.documentElement.dataset.fontScale;
  vi.restoreAllMocks();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("字体偏好", () => {
  it("默认使用 MiSans", () => {
    expect(readStoredFontChoice()).toBe("mi-sans");
    expect(fontStackFor("mi-sans")).toContain("MiSans Local");
  });

  it("保留用户明确选择的系统字体", () => {
    localStorage.setItem("bilimusic-font-choice", "system");
    expect(readStoredFontChoice()).toBe("system");
    expect(fontStackFor("system")).toContain("Inter Local");
  });

  it("提供 vivo Sans 选项", () => {
    expect(fontStackFor("vivo-sans")).toContain("vivo Sans Local");
  });

  it("忽略无法识别的本地记录", () => {
    localStorage.setItem("bilimusic-font-choice", "comic-sans");
    expect(readStoredFontChoice()).toBe("mi-sans");
  });

  it("应用字体会写入文档属性、本地存储并派发事件", () => {
    const listener = vi.fn();
    const unsubscribe = subscribeFontChoiceChange(listener);

    expect(applyFontChoice("harmonyos")).toBe(true);

    expect(document.documentElement.dataset.font).toBe("harmonyos");
    expect(localStorage.getItem("bilimusic-font-choice")).toBe("harmonyos");
    expect(listener).toHaveBeenCalledWith("harmonyos");
    unsubscribe();
  });

  it("切回系统默认会移除文档属性", () => {
    applyFontChoice("oppo-sans");
    expect(document.documentElement.dataset.font).toBe("oppo-sans");

    applyFontChoice("system");

    expect(document.documentElement.dataset.font).toBeUndefined();
    expect(localStorage.getItem("bilimusic-font-choice")).toBe("system");
  });

  it("拒绝未知字体", () => {
    expect(applyFontChoice("comic-sans" as never)).toBe(false);
    expect(document.documentElement.dataset.font).toBeUndefined();
  });
});

describe("字号偏好", () => {
  it("默认使用标准字号", () => {
    expect(readStoredFontScale()).toBe("standard");
  });

  it("应用字号会写入文档属性、本地存储并派发事件", () => {
    const listener = vi.fn();
    const unsubscribe = subscribeFontScaleChange(listener);

    expect(applyFontScale("xlarge")).toBe(true);

    expect(document.documentElement.dataset.fontScale).toBe("xlarge");
    expect(localStorage.getItem("bilimusic-font-scale")).toBe("xlarge");
    expect(listener).toHaveBeenCalledWith("xlarge");
    unsubscribe();
  });

  it("切回标准字号会移除文档属性", () => {
    applyFontScale("large");
    expect(document.documentElement.dataset.fontScale).toBe("large");

    applyFontScale("standard");

    expect(document.documentElement.dataset.fontScale).toBeUndefined();
    expect(localStorage.getItem("bilimusic-font-scale")).toBe("standard");
  });
});
