// @vitest-environment jsdom
// v1.0 ｜ 2026-12-18 ｜ 灵动岛贴边偏好：默认右侧，左侧为可选项

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readIslandSide, subscribeIslandSideChange, writeIslandSide } from "./islandPreferences";
import { EMPTY_ISLAND_SNAPSHOT } from "./island/protocol";

beforeEach(() => {
  localStorage.clear();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("islandPreferences", () => {
  it("没有保存过偏好时默认贴右侧，协议空快照也为右侧", () => {
    expect(readIslandSide()).toBe("right");
    expect(EMPTY_ISLAND_SNAPSHOT.side).toBe("right");
  });

  it("保留用户明确保存的左侧和右侧选择", () => {
    localStorage.setItem("bilimusic-island-side", "left");
    expect(readIslandSide()).toBe("left");
    localStorage.setItem("bilimusic-island-side", "right");
    expect(readIslandSide()).toBe("right");
  });

  it("旧值异常或本地存储读取失败时回退右侧", () => {
    localStorage.setItem("bilimusic-island-side", "top");
    expect(readIslandSide()).toBe("right");
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("denied");
    });
    expect(readIslandSide()).toBe("right");
  });

  it("写入左侧后会保存并通知订阅者", () => {
    const heard = vi.fn();
    const off = subscribeIslandSideChange(heard);
    expect(writeIslandSide("left")).toBe(true);
    expect(localStorage.getItem("bilimusic-island-side")).toBe("left");
    expect(heard).toHaveBeenCalledWith("left");
    off();
  });
});
