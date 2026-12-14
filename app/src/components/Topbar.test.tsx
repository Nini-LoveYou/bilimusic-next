// @vitest-environment jsdom
// v1.0 ｜ 2026-12-12 ｜ 标题栏拖动接管：空白处走自定义命令，按钮区域不触发拖动

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render } from "@testing-library/react";

const mocks = vi.hoisted(() => ({
  invoke: vi.fn(() => Promise.resolve()),
  toggleMaximize: vi.fn(() => Promise.resolve()),
  startDragging: vi.fn(() => Promise.resolve()),
}));

vi.mock("@tauri-apps/api/core", () => ({ invoke: mocks.invoke }));
vi.mock("@tauri-apps/api/window", () => ({
  getCurrentWindow: () => ({
    toggleMaximize: mocks.toggleMaximize,
    startDragging: mocks.startDragging,
  }),
}));

import { Topbar } from "./Topbar";

const noop = () => {};

function renderTopbar() {
  const view = render(
    <Topbar
      activeView="bilibili"
      theme="dark"
      onViewChange={noop}
      onSearch={noop}
      onThemeToggle={noop}
      account={null}
      onAccountClick={noop}
    />,
  );
  const topbar = view.container.querySelector(".topbar");
  if (!(topbar instanceof HTMLElement)) throw new Error("没有渲染出标题栏");
  return { ...view, topbar };
}

beforeEach(() => {
  vi.clearAllMocks();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("Topbar 标题栏拖动", () => {
  it("空白处按下时调用自定义拖动命令", () => {
    const { topbar } = renderTopbar();

    fireEvent.mouseDown(topbar);

    expect(mocks.invoke).toHaveBeenCalledWith("start_window_drag");
    expect(mocks.startDragging).not.toHaveBeenCalled();
  });

  it("按在按钮上不触发窗口拖动", () => {
    const { topbar } = renderTopbar();
    const sourceTab = topbar.querySelector(".source-tab");
    if (!(sourceTab instanceof HTMLElement)) throw new Error("没有渲染出来源按钮");

    fireEvent.mouseDown(sourceTab);

    expect(mocks.invoke).not.toHaveBeenCalled();
  });

  it("双击标题栏切换最大化而不是拖动", () => {
    const { topbar } = renderTopbar();

    fireEvent.mouseDown(topbar, { detail: 2 });

    expect(mocks.toggleMaximize).toHaveBeenCalledTimes(1);
    expect(mocks.invoke).not.toHaveBeenCalled();
  });

  it("只响应鼠标左键", () => {
    const { topbar } = renderTopbar();

    fireEvent.mouseDown(topbar, { button: 2 });

    expect(mocks.invoke).not.toHaveBeenCalled();
    expect(mocks.toggleMaximize).not.toHaveBeenCalled();
  });

  it("按在按钮图标（svg）上不触发窗口拖动", () => {
    const { topbar } = renderTopbar();
    const icon = topbar.querySelector(".source-tab .icon");
    if (!(icon instanceof SVGElement)) throw new Error("没有渲染出来源按钮图标");

    fireEvent.mouseDown(icon);

    expect(mocks.invoke).not.toHaveBeenCalled();
  });

  it("点放大按钮的图标只切换最大化，不会吞掉点击", () => {
    const { topbar } = renderTopbar();
    const icon = topbar.querySelectorAll(".window-control")[1]?.querySelector(".icon");
    if (!(icon instanceof SVGElement)) throw new Error("没有渲染出最大化图标");

    fireEvent.mouseDown(icon);
    expect(mocks.invoke).not.toHaveBeenCalled();

    fireEvent.click(icon);
    expect(mocks.toggleMaximize).toHaveBeenCalledTimes(1);
  });

  it("三连击既不拖动也不最大化", () => {
    const { topbar } = renderTopbar();

    fireEvent.mouseDown(topbar, { detail: 3 });

    expect(mocks.invoke).not.toHaveBeenCalled();
    expect(mocks.toggleMaximize).not.toHaveBeenCalled();
  });
});

describe("Topbar 品牌标", () => {
  it("点品牌标返回首页", () => {
    const onViewChange = vi.fn();
    const view = render(
      <Topbar
        activeView="bilibili"
        theme="dark"
        onViewChange={onViewChange}
        onSearch={noop}
        onThemeToggle={noop}
        account={null}
        onAccountClick={noop}
      />,
    );
    const brand = view.container.querySelector(".brand");
    if (!(brand instanceof HTMLElement)) throw new Error("没有渲染出品牌标");

    fireEvent.click(brand);

    expect(onViewChange).toHaveBeenCalledWith("home");
  });
});
