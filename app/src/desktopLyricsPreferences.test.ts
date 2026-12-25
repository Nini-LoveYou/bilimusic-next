// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  clampDesktopLyricsFontSize,
  clearDesktopLyricsPosition,
  DEFAULT_DESKTOP_LYRICS_COLOR,
  DEFAULT_DESKTOP_LYRICS_FONT_SIZE,
  desktopLyricsFontSizeStep,
  desktopLyricsHsvToHex,
  hexToDesktopLyricsHsv,
  normalizeDesktopLyricsColor,
  readDesktopLyricsColor,
  readDesktopLyricsEnabled,
  readDesktopLyricsFontSize,
  readDesktopLyricsPosition,
  readDesktopLyricsSize,
  writeDesktopLyricsColor,
  writeDesktopLyricsEnabled,
  writeDesktopLyricsFontSize,
  writeDesktopLyricsPosition,
  writeDesktopLyricsSize,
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

  it("字号只限制下限 24、不设上限，并记住调整结果", () => {
    expect(readDesktopLyricsFontSize()).toBe(DEFAULT_DESKTOP_LYRICS_FONT_SIZE);
    expect(clampDesktopLyricsFontSize(10)).toBe(24);
    expect(clampDesktopLyricsFontSize(100)).toBe(100);
    expect(clampDesktopLyricsFontSize(360)).toBe(360);
    expect(clampDesktopLyricsFontSize(Number.NaN)).toBe(DEFAULT_DESKTOP_LYRICS_FONT_SIZE);
    expect(writeDesktopLyricsFontSize(120)).toBe(true);
    expect(readDesktopLyricsFontSize()).toBe(120);
  });

  it("字号步长随当前字号增大但保持偶数且最小 2px", () => {
    expect(desktopLyricsFontSizeStep(10)).toBe(2);
    expect(desktopLyricsFontSizeStep(24)).toBe(4);
    expect(desktopLyricsFontSizeStep(38)).toBe(6);
    expect(desktopLyricsFontSizeStep(50)).toBe(8);
    expect(desktopLyricsFontSizeStep(80)).toBe(12);
    expect(desktopLyricsFontSizeStep(120)).toBe(18);
  });

  it("桌面歌词窗口尺寸以逻辑像素 JSON 保存和读取", () => {
    expect(readDesktopLyricsSize()).toBeNull();
    expect(writeDesktopLyricsSize({ width: 1400.4, height: 260.6 })).toBe(true);
    expect(readDesktopLyricsSize()).toEqual({ width: 1400, height: 261 });
    expect(writeDesktopLyricsSize({ width: 0, height: 200 })).toBe(false);
    localStorage.setItem("bilimusic-desktop-lyrics-size", "{broken");
    expect(readDesktopLyricsSize()).toBeNull();
  });

  it("调色盘的 HSV 与十六进制颜色互转", () => {
    expect(hexToDesktopLyricsHsv("#ffffff")).toEqual({ h: 0, s: 0, v: 100 });
    expect(hexToDesktopLyricsHsv("#000000")).toEqual({ h: 0, s: 0, v: 0 });
    expect(desktopLyricsHsvToHex(0, 100, 100)).toBe("#ff0000");
    expect(desktopLyricsHsvToHex(120, 100, 100)).toBe("#00ff00");
    expect(desktopLyricsHsvToHex(240, 100, 100)).toBe("#0000ff");
    expect(hexToDesktopLyricsHsv("#e8f59a")).toEqual({ h: 69, s: 37, v: 96 });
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
