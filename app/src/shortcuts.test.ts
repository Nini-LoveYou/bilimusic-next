// @vitest-environment jsdom
// v1.1 ｜ 2026-12-16 ｜ 全局播放快捷键解析与可配置绑定测试

import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_SHORTCUT_BINDINGS,
  formatShortcutKey,
  normalizeShortcutKey,
  readShortcutBindings,
  resolvePlaybackShortcut,
  SEEK_LARGE_STEP_SECONDS,
  SEEK_STEP_SECONDS,
  subscribeShortcutBindingsChange,
  VOLUME_STEP,
  writeShortcutBindings,
} from "./shortcuts";

function key(
  value: string,
  modifiers: Partial<{
    ctrlKey: boolean;
    metaKey: boolean;
    altKey: boolean;
    shiftKey: boolean;
    isComposing: boolean;
  }> = {},
) {
  return {
    key: value,
    ctrlKey: false,
    metaKey: false,
    altKey: false,
    shiftKey: false,
    isComposing: false,
    ...modifiers,
  };
}

describe("resolvePlaybackShortcut", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it("方向键调整进度与音量，按住 Shift 大步快进", () => {
    expect(resolvePlaybackShortcut(key("ArrowRight"))).toEqual({
      type: "seek",
      delta: SEEK_STEP_SECONDS,
    });
    expect(resolvePlaybackShortcut(key("ArrowLeft"))).toEqual({
      type: "seek",
      delta: -SEEK_STEP_SECONDS,
    });
    expect(resolvePlaybackShortcut(key("ArrowRight", { shiftKey: true }))).toEqual({
      type: "seek",
      delta: SEEK_LARGE_STEP_SECONDS,
    });
    expect(resolvePlaybackShortcut(key("ArrowLeft", { shiftKey: true }))).toEqual({
      type: "seek",
      delta: -SEEK_LARGE_STEP_SECONDS,
    });
    expect(resolvePlaybackShortcut(key("ArrowUp"))).toEqual({
      type: "volume",
      delta: VOLUME_STEP,
    });
    expect(resolvePlaybackShortcut(key("ArrowDown"))).toEqual({
      type: "volume",
      delta: -VOLUME_STEP,
    });
  });

  it("字母键不区分大小写", () => {
    expect(resolvePlaybackShortcut(key("m"))).toEqual({ type: "toggle-mute" });
    expect(resolvePlaybackShortcut(key("M"))).toEqual({ type: "toggle-mute" });
    expect(resolvePlaybackShortcut(key("l"))).toEqual({ type: "like" });
    expect(resolvePlaybackShortcut(key("N"))).toEqual({ type: "next" });
    expect(resolvePlaybackShortcut(key("p"))).toEqual({ type: "previous" });
    expect(resolvePlaybackShortcut(key("R"))).toEqual({ type: "cycle-play-mode" });
    expect(resolvePlaybackShortcut(key("q"))).toEqual({ type: "toggle-queue" });
    expect(resolvePlaybackShortcut(key("F"))).toEqual({ type: "toggle-now-playing" });
  });

  it("忽略输入法组合键、修饰键和未绑定按键", () => {
    expect(resolvePlaybackShortcut(key("m", { isComposing: true }))).toBeNull();
    expect(resolvePlaybackShortcut(key("l", { ctrlKey: true }))).toBeNull();
    expect(resolvePlaybackShortcut(key("n", { metaKey: true }))).toBeNull();
    expect(resolvePlaybackShortcut(key("p", { altKey: true }))).toBeNull();
    expect(resolvePlaybackShortcut(key(" "))).toBeNull();
    expect(resolvePlaybackShortcut(key("x"))).toBeNull();
  });

  it("按自定义绑定解析字母键，未绑定的旧按键不再生效", () => {
    const bindings = { ...DEFAULT_SHORTCUT_BINDINGS, next: "x" };
    expect(resolvePlaybackShortcut(key("x"), bindings)).toEqual({ type: "next" });
    expect(resolvePlaybackShortcut(key("X"), bindings)).toEqual({ type: "next" });
    expect(resolvePlaybackShortcut(key("n"), bindings)).toBeNull();
    expect(resolvePlaybackShortcut(key("ArrowRight"), bindings)).toEqual({
      type: "seek",
      delta: SEEK_STEP_SECONDS,
    });
  });
});

describe("快捷键绑定偏好", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it("没有自定义时回退到默认绑定", () => {
    expect(readShortcutBindings()).toEqual(DEFAULT_SHORTCUT_BINDINGS);
  });

  it("写入自定义绑定后可读回并通知订阅者", () => {
    const listener = vi.fn();
    const unsubscribe = subscribeShortcutBindingsChange(listener);
    const next = { ...DEFAULT_SHORTCUT_BINDINGS, next: "x" };

    expect(writeShortcutBindings(next)).toBe(true);
    expect(readShortcutBindings()).toEqual(next);
    expect(listener).toHaveBeenCalledWith(next);
    unsubscribe();
  });

  it("读取时忽略非法键，重复按键退回默认", () => {
    localStorage.setItem(
      "bilimusic-shortcut-bindings",
      JSON.stringify({ "toggle-mute": "!", like: "m" }),
    );

    const bindings = readShortcutBindings();
    expect(bindings["toggle-mute"]).toBe("m");
    expect(bindings.like).toBe("l");
    expect(new Set(Object.values(bindings)).size).toBe(Object.keys(bindings).length);
  });

  it("合法的换绑组合原样保留", () => {
    localStorage.setItem(
      "bilimusic-shortcut-bindings",
      JSON.stringify({ "toggle-mute": "l", like: "m" }),
    );

    const bindings = readShortcutBindings();
    expect(bindings["toggle-mute"]).toBe("l");
    expect(bindings.like).toBe("m");
  });

  it("只接受单个字母或数字，展示时转成大写", () => {
    expect(normalizeShortcutKey("M")).toBe("m");
    expect(normalizeShortcutKey("7")).toBe("7");
    expect(normalizeShortcutKey(" ")).toBeNull();
    expect(normalizeShortcutKey("ArrowLeft")).toBeNull();
    expect(normalizeShortcutKey("!")).toBeNull();
    expect(formatShortcutKey("m")).toBe("M");
  });
});
