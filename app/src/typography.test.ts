// @vitest-environment jsdom
// v2.0 ｜ 2026-12-13 ｜ 字号偏好的读写、应用与订阅（内置字体已移除）

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  applyFontScale,
  readStoredFontScale,
  subscribeFontScaleChange,
} from "./typography";

beforeEach(() => {
  localStorage.clear();
  delete document.documentElement.dataset.fontScale;
  vi.restoreAllMocks();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("字号偏好", () => {
  it("默认使用标准字号", () => {
    expect(readStoredFontScale()).toBe("standard");
  });

  it("忽略无法识别的本地记录", () => {
    localStorage.setItem("bilimusic-font-scale", "huge");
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

  it("拒绝未知字号", () => {
    expect(applyFontScale("huge" as never)).toBe(false);
    expect(document.documentElement.dataset.fontScale).toBeUndefined();
  });
});
