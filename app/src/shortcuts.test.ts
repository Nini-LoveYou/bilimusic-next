// @vitest-environment jsdom
// v1.4 ｜ 2026-12-16 ｜ 窗口一键收放、单独修饰键与系统热键换算测试

import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  bindingToGlobalHotkey,
  canonicalizeShortcutBinding,
  DEFAULT_SHORTCUT_BINDINGS,
  formatShortcutBinding,
  readShortcutBindings,
  resolvePlaybackShortcut,
  shortcutBindingFromEvent,
  soloModifierBindingFromEvent,
  subscribeShortcutBindingsChange,
  writeShortcutBindings,
} from "./shortcuts";

function keyEvent(
  code: string,
  modifiers: Partial<{
    key: string;
    ctrlKey: boolean;
    metaKey: boolean;
    altKey: boolean;
    shiftKey: boolean;
    isComposing: boolean;
  }> = {},
) {
  return {
    code,
    key: modifiers.key ?? code,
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

  it("默认绑定覆盖播放、进度、音量与全部快捷操作", () => {
    expect(resolvePlaybackShortcut(keyEvent("Space"))).toBe("play-pause");
    expect(resolvePlaybackShortcut(keyEvent("ArrowLeft"))).toBe("seek-back");
    expect(resolvePlaybackShortcut(keyEvent("ArrowRight"))).toBe("seek-forward");
    expect(resolvePlaybackShortcut(keyEvent("ArrowLeft", { shiftKey: true }))).toBe(
      "seek-back-large",
    );
    expect(resolvePlaybackShortcut(keyEvent("ArrowRight", { shiftKey: true }))).toBe(
      "seek-forward-large",
    );
    expect(resolvePlaybackShortcut(keyEvent("ArrowUp"))).toBe("volume-up");
    expect(resolvePlaybackShortcut(keyEvent("ArrowDown"))).toBe("volume-down");
    expect(resolvePlaybackShortcut(keyEvent("KeyM"))).toBe("toggle-mute");
    expect(resolvePlaybackShortcut(keyEvent("KeyL"))).toBe("like");
    expect(resolvePlaybackShortcut(keyEvent("KeyN"))).toBe("next");
    expect(resolvePlaybackShortcut(keyEvent("KeyP"))).toBe("previous");
    expect(resolvePlaybackShortcut(keyEvent("KeyR"))).toBe("cycle-play-mode");
    expect(resolvePlaybackShortcut(keyEvent("KeyQ"))).toBe("toggle-queue");
    expect(resolvePlaybackShortcut(keyEvent("KeyF"))).toBe("toggle-now-playing");
    expect(
      resolvePlaybackShortcut(keyEvent("AltRight", { key: "Alt", altKey: true })),
    ).toBe("toggle-window");
  });

  it("单独右 Alt 不会误触发组合动作", () => {
    expect(
      resolvePlaybackShortcut(keyEvent("ArrowLeft", { altKey: true })),
    ).toBeNull();
  });

  it("支持功能键、导航键、标点键和修饰键组合", () => {
    const bindings = {
      ...DEFAULT_SHORTCUT_BINDINGS,
      next: "F5",
      previous: "Delete",
      "toggle-mute": "ctrl+shift+KeyM",
      like: "alt+Digit1",
      "toggle-queue": "ctrl+Slash",
    };

    expect(resolvePlaybackShortcut(keyEvent("F5"), bindings)).toBe("next");
    expect(resolvePlaybackShortcut(keyEvent("Delete"), bindings)).toBe("previous");
    expect(
      resolvePlaybackShortcut(keyEvent("KeyM", { ctrlKey: true, shiftKey: true }), bindings),
    ).toBe("toggle-mute");
    expect(resolvePlaybackShortcut(keyEvent("KeyM"), bindings)).toBeNull();
    expect(resolvePlaybackShortcut(keyEvent("Digit1", { altKey: true }), bindings)).toBe(
      "like",
    );
    expect(
      resolvePlaybackShortcut(keyEvent("Slash", { ctrlKey: true }), bindings),
    ).toBe("toggle-queue");
    expect(resolvePlaybackShortcut(keyEvent("Slash"), bindings)).toBeNull();
  });

  it("忽略输入法组合、纯修饰键、Esc 与未绑定按键", () => {
    expect(
      resolvePlaybackShortcut(keyEvent("KeyM", { isComposing: true })),
    ).toBeNull();
    expect(
      resolvePlaybackShortcut(keyEvent("ControlLeft", { key: "Control" })),
    ).toBeNull();
    expect(
      resolvePlaybackShortcut(keyEvent("ShiftLeft", { key: "Shift", shiftKey: true })),
    ).toBeNull();
    expect(resolvePlaybackShortcut(keyEvent("KeyX"))).toBeNull();
    expect(resolvePlaybackShortcut(keyEvent("Escape", { key: "Escape" }))).toBeNull();
  });

  it("单独左右修饰键可绑定，裸修饰键名仍拒绝", () => {
    const bindings = {
      ...DEFAULT_SHORTCUT_BINDINGS,
      "toggle-window": "ControlRight",
    };
    expect(
      resolvePlaybackShortcut(
        keyEvent("ControlRight", { key: "Control", ctrlKey: true }),
        bindings,
      ),
    ).toBe("toggle-window");
    expect(canonicalizeShortcutBinding("AltRight")).toBe("AltRight");
    expect(canonicalizeShortcutBinding("OSRight")).toBe("MetaRight");
    expect(canonicalizeShortcutBinding("Alt")).toBeNull();
    expect(canonicalizeShortcutBinding("Control")).toBeNull();
    expect(soloModifierBindingFromEvent(keyEvent("AltRight", { key: "Alt" }))).toBe(
      "AltRight",
    );
    expect(soloModifierBindingFromEvent(keyEvent("KeyM"))).toBeNull();
  });

  it("自定义绑定替换原按键", () => {
    const bindings = { ...DEFAULT_SHORTCUT_BINDINGS, next: "KeyX" };
    expect(resolvePlaybackShortcut(keyEvent("KeyX"), bindings)).toBe("next");
    expect(resolvePlaybackShortcut(keyEvent("KeyN"), bindings)).toBeNull();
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
    const next = { ...DEFAULT_SHORTCUT_BINDINGS, next: "F5" };

    expect(writeShortcutBindings(next)).toBe(true);
    expect(readShortcutBindings()).toEqual(next);
    expect(listener).toHaveBeenCalledWith(next);
    unsubscribe();
  });

  it("旧版小写字母和数字绑定会迁移成物理键码", () => {
    localStorage.setItem(
      "bilimusic-shortcut-bindings",
      JSON.stringify({ "toggle-mute": "j", like: "7" }),
    );

    const bindings = readShortcutBindings();
    expect(bindings["toggle-mute"]).toBe("KeyJ");
    expect(bindings.like).toBe("Digit7");
  });

  it("读取时忽略非法键并处理重复绑定", () => {
    localStorage.setItem(
      "bilimusic-shortcut-bindings",
      JSON.stringify({ like: "!", next: "KeyM" }),
    );

    const bindings = readShortcutBindings();
    expect(bindings.like).toBe("KeyL");
    expect(bindings.next).toBe("KeyN");
    expect(bindings["toggle-mute"]).toBe("KeyM");
    expect(new Set(Object.values(bindings)).size).toBe(Object.keys(bindings).length);
  });

  it("旧版拆分的最小化/恢复键迁移到一键收放", () => {
    localStorage.setItem(
      "bilimusic-shortcut-bindings",
      JSON.stringify({ "minimize-window": "F9" }),
    );
    expect(readShortcutBindings()["toggle-window"]).toBe("F9");
    localStorage.setItem(
      "bilimusic-shortcut-bindings",
      JSON.stringify({ "restore-window": "ControlRight" }),
    );
    const bindings = readShortcutBindings();
    expect(bindings["toggle-window"]).toBe("ControlRight");
    expect(
      resolvePlaybackShortcut(
        keyEvent("ControlRight", { key: "Control", ctrlKey: true }),
        bindings,
      ),
    ).toBe("toggle-window");
  });

  it("合法的组合键换绑原样保留", () => {
    localStorage.setItem(
      "bilimusic-shortcut-bindings",
      JSON.stringify({
        "toggle-mute": "KeyL",
        like: "KeyM",
        next: "ctrl+shift+KeyM",
      }),
    );

    const bindings = readShortcutBindings();
    expect(bindings["toggle-mute"]).toBe("KeyL");
    expect(bindings.like).toBe("KeyM");
    expect(bindings.next).toBe("ctrl+shift+KeyM");
  });

  it("校验并规范化绑定字符串", () => {
    expect(canonicalizeShortcutBinding("shift+ctrl+KeyM")).toBe("ctrl+shift+KeyM");
    expect(canonicalizeShortcutBinding("ctrl+KeyM")).toBe("ctrl+KeyM");
    expect(canonicalizeShortcutBinding("KeyM")).toBe("KeyM");
    expect(canonicalizeShortcutBinding("F5")).toBe("F5");
    expect(canonicalizeShortcutBinding("Slash")).toBeNull();
    expect(canonicalizeShortcutBinding("shift+Slash")).toBe("shift+Slash");
    expect(canonicalizeShortcutBinding("Escape")).toBeNull();
    expect(canonicalizeShortcutBinding("ctrl+Escape")).toBeNull();
    expect(canonicalizeShortcutBinding("ctrl+ctrl+KeyM")).toBeNull();
    expect(canonicalizeShortcutBinding("?")).toBeNull();
  });
});

describe("按键采集与展示", () => {
  it("把键盘事件转成物理键码加修饰键组合", () => {
    expect(shortcutBindingFromEvent(keyEvent("KeyM", { key: "m" }))).toBe("KeyM");
    expect(
      shortcutBindingFromEvent(
        keyEvent("KeyM", { key: "M", ctrlKey: true, shiftKey: true }),
      ),
    ).toBe("ctrl+shift+KeyM");
    expect(shortcutBindingFromEvent(keyEvent("F5"))).toBe("F5");
    expect(shortcutBindingFromEvent(keyEvent("Delete"))).toBe("Delete");
    expect(
      shortcutBindingFromEvent(keyEvent("ControlLeft", { key: "Control" })),
    ).toBe("ControlLeft");
    expect(shortcutBindingFromEvent(keyEvent("Escape", { key: "Escape" }))).toBeNull();
    expect(
      shortcutBindingFromEvent(keyEvent("KeyM", { isComposing: true })),
    ).toBeNull();
  });

  it("展示成可读按键名", () => {
    expect(formatShortcutBinding("KeyM")).toBe("M");
    expect(formatShortcutBinding("Space")).toBe("空格");
    expect(formatShortcutBinding("shift+ArrowLeft")).toBe("Shift + ←");
    expect(formatShortcutBinding("ctrl+shift+KeyM")).toBe("Ctrl + Shift + M");
    expect(formatShortcutBinding("F5")).toBe("F5");
    expect(formatShortcutBinding("Delete")).toBe("Delete");
    expect(formatShortcutBinding("alt+Digit1")).toBe("Alt + 1");
    expect(formatShortcutBinding("ctrl+Slash")).toBe("Ctrl + /");
    expect(formatShortcutBinding("meta+KeyF")).toBe("Win + F");
    expect(formatShortcutBinding("AltRight")).toBe("右 Alt");
    expect(formatShortcutBinding("MetaLeft")).toBe("左 Win");
  });

  it("绑定串换算成系统热键参数", () => {
    expect(bindingToGlobalHotkey("AltRight")).toEqual({ modifiers: 0, vk: 0xa5 });
    expect(bindingToGlobalHotkey("ctrl+shift+KeyM")).toEqual({
      modifiers: 0x2 | 0x4,
      vk: 0x4d,
    });
    expect(bindingToGlobalHotkey("F5")).toEqual({ modifiers: 0, vk: 0x74 });
    expect(bindingToGlobalHotkey("")).toBeNull();
    expect(bindingToGlobalHotkey("MediaPlayPause")).toBeNull();
  });
});
