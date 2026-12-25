// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  clampDesktopLyricsFontSize,
  clearDesktopLyricsPosition,
  DEFAULT_DESKTOP_LYRICS_COLOR,
  DEFAULT_DESKTOP_LYRICS_FONT_SIZE,
  MAX_DESKTOP_LYRICS_FONT_SIZE,
  normalizeDesktopLyricsColor,
  readDesktopLyricsColor,
  readDesktopLyricsEnabled,
  readDesktopLyricsFontSize,
  readDesktopLyricsPosition,
  writeDesktopLyricsColor,
  writeDesktopLyricsEnabled,
  writeDesktopLyricsFontSize,
  writeDesktopLyricsPosition,
} from "./desktopLyricsPreferences";

beforeEach(() => {
  localStorage.clear();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("desktopLyricsPreferences", () => {
  it("桌面歌词默认关闭，写入后可持久化", () => {
    expect(readDesktopLyricsEnabled()).toBe(false);
    expect(writeDesktopLyricsEnabled(true)).toBe(true);
    expect(readDesktopLyricsEnabled()).toBe(true);
    expect(writeDesktopLyricsEnabled(false)).toBe(true);
    expect(readDesktopLyricsEnabled()).toBe(false);
  });

  it("歌词颜色只接受三位或六位十六进制并统一为小写六位", () => {
    expect(normalizeDesktopLyricsColor("#AbC")).toBe("#aabbcc");
    expect(normalizeDesktopLyricsColor(" #FFE9B5 ")).toBe("#ffe9b5");
    expect(normalizeDesktopLyricsColor("red")).toBeNull();
    expect(normalizeDesktopLyricsColor("#12345")).toBeNull();
    expect(writeDesktopLyricsColor("#abc")).toBe(true);
    expect(readDesktopLyricsColor()).toBe("#aabbcc");
    expect(writeDesktopLyricsColor("not-a-color")).toBe(false);
    expect(readDesktopLyricsColor()).toBe("#aabbcc");
    expect(DEFAULT_DESKTOP_LYRICS_COLOR).toBe("#ffffff");
  });

  it("非法或损坏的颜色值回退纯白，本地存储不可用时也使用默认值", () => {
    localStorage.setItem("bilimusic-desktop-lyrics-color", "#12");
    expect(readDesktopLyricsColor()).toBe(DEFAULT_DESKTOP_LYRICS_COLOR);
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("denied");
    });
    expect(readDesktopLyricsColor()).toBe(DEFAULT_DESKTOP_LYRICS_COLOR);
  });

  it("字号限制在 24–48 并记住调整结果", () => {
    expect(readDesktopLyricsFontSize()).toBe(DEFAULT_DESKTOP_LYRICS_FONT_SIZE);
    expect(clampDesktopLyricsFontSize(10)).toBe(24);
    expect(clampDesktopLyricsFontSize(100)).toBe(MAX_DESKTOP_LYRICS_FONT_SIZE);
    expect(clampDesktopLyricsFontSize(Number.NaN)).toBe(DEFAULT_DESKTOP_LYRICS_FONT_SIZE);
    expect(writeDesktopLyricsFontSize(46)).toBe(true);
    expect(readDesktopLyricsFontSize()).toBe(46);
  });

  it("窗口位置以物理坐标 JSON 保存、读取和清除", () => {
    expect(readDesktopLyricsPosition()).toBeNull();
    expect(writeDesktopLyricsPosition({ x: 120, y: -40 })).toBe(true);
    expect(readDesktopLyricsPosition()).toEqual({ x: 120, y: -40 });
    localStorage.setItem("bilimusic-desktop-lyrics-position", "{broken");
    expect(readDesktopLyricsPosition()).toBeNull();
    writeDesktopLyricsPosition({ x: 1, y: 2 });
    clearDesktopLyricsPosition();
    expect(readDesktopLyricsPosition()).toBeNull();
  });
});
