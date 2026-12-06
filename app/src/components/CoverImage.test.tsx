// @vitest-environment jsdom
// v1.0 ｜ 2026-12-06 ｜ 封面代理解析、占位回退与加载失败

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

const mocks = vi.hoisted(() => ({ invoke: vi.fn() }));

vi.mock("@tauri-apps/api/core", () => ({ invoke: mocks.invoke }));

import { CoverImage } from "./CoverImage";

beforeEach(() => {
  vi.clearAllMocks();
});

afterEach(() => {
  cleanup();
});

describe("CoverImage", () => {
  it("data URL 直接渲染且不调用后端", () => {
    render(<CoverImage src="data:image/png;base64,AAAA" alt="内嵌封面" />);

    const image = screen.getByRole("img", { name: "内嵌封面" });
    expect(image.getAttribute("src")).toBe("data:image/png;base64,AAAA");
    expect(mocks.invoke).not.toHaveBeenCalled();
  });

  it("没有地址时渲染占位内容", () => {
    render(<CoverImage src={null} fallback={<span>默认封面</span>} />);

    expect(screen.getByText("默认封面")).toBeTruthy();
    expect(screen.queryByRole("img")).toBeNull();
  });

  it("远程封面通过后端缓存后使用代理地址", async () => {
    mocks.invoke.mockResolvedValue("http://127.0.0.1:9/covers/abc/card");
    render(<CoverImage src="https://example.com/remote-cover-a.jpg" alt="远程封面" />);

    const image = await screen.findByRole("img", { name: "远程封面" });
    expect(mocks.invoke).toHaveBeenCalledWith("cache_remote_image", {
      url: "https://example.com/remote-cover-a.jpg",
      variant: "card",
    });
    expect(image.getAttribute("src")).toBe("http://127.0.0.1:9/covers/abc/card");
  });

  it("图片加载失败时回退到占位内容", async () => {
    mocks.invoke.mockResolvedValue("http://127.0.0.1:9/covers/def/card");
    render(
      <CoverImage
        src="https://example.com/remote-cover-b.jpg"
        alt="会失败的封面"
        fallback={<span>加载失败占位</span>}
      />,
    );

    fireEvent.error(await screen.findByRole("img", { name: "会失败的封面" }));

    await waitFor(() => {
      expect(screen.queryByRole("img")).toBeNull();
      expect(screen.getByText("加载失败占位")).toBeTruthy();
    });
  });
});