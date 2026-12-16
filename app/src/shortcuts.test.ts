// v1.0 ｜ 2026-12-16 ｜ 全局播放快捷键解析测试

import { describe, expect, it } from "vitest";
import {
  resolvePlaybackShortcut,
  SEEK_LARGE_STEP_SECONDS,
  SEEK_STEP_SECONDS,
  VOLUME_STEP,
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
});
