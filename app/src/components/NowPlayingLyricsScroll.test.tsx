// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

const mocks = vi.hoisted(() => {
  const track = {
    id: "bilibili:BV1test:1",
    title: "测试歌曲",
    artist: "测试歌手",
    album: "测试专辑",
    coverUrl: null,
    sourceCoverUrl: null,
    streamUrl: "http://127.0.0.1:9/a",
    durationSeconds: 180,
    source: "bilibili" as const,
    bilibili: null,
  };
  const playerState = {
    queue: [track],
    currentIndex: 0,
    isPlaying: true,
    isLoading: false,
    currentTime: 5,
    duration: 180,
    volume: 0.72,
    muted: false,
    playMode: "repeat" as const,
    toggle: vi.fn(),
    next: vi.fn(),
    previous: vi.fn(),
    seek: vi.fn(),
    setVolume: vi.fn(),
    toggleMute: vi.fn(),
    cyclePlayMode: vi.fn(),
  };
  const lyrics = {
    synced: true,
    source: "测试歌词",
    lines: [
      { time: 0, text: "第一句" },
      { time: 10, text: "第二句" },
      { time: 20, text: "第三句" },
    ],
  };
  const lyricsState = {
    lyrics: lyrics as typeof lyrics | null,
    loading: false,
    error: "",
    kind: "match" as const,
    subtitleChoices: [],
    subtitleLanguage: "",
    selectSubtitleLanguage: vi.fn(),
    notice: "",
    biasMs: 0,
    aligning: false,
    canAlign: true,
    beginAlign: vi.fn(),
    cancelAlign: vi.fn(),
    alignLineAt: vi.fn(),
    adjustBias: vi.fn(),
    resetBias: vi.fn(),
  };
  return { playerState, lyrics, lyricsState, scrollTo: vi.fn() };
});

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(() => Promise.resolve(null)) }));
vi.mock("@tauri-apps/api/window", () => ({
  getCurrentWindow: () => ({ toggleMaximize: vi.fn(), startDragging: vi.fn() }),
}));
vi.mock("../playerStore", () => {
  const usePlayerStore = (selector: (state: typeof mocks.playerState) => unknown) =>
    selector(mocks.playerState);
  return {
    usePlayerStore: Object.assign(usePlayerStore, { getState: () => mocks.playerState }),
    playbackClock: (fallback = 0) => mocks.playerState.currentTime ?? fallback,
  };
});
vi.mock("../useTrackLyrics", () => ({ useTrackLyrics: () => mocks.lyricsState }));
vi.mock("./CoverCarousel", () => ({ CoverCarousel: () => null }));
vi.mock("./CoverImage", () => ({ useCoverImage: () => ({ src: null, handleError: vi.fn() }) }));
vi.mock("./Icon", () => ({ Icon: () => null }));
vi.mock("./LyricsChooser", () => ({ LyricsChooser: () => null }));
vi.mock("./LyricsToolsMenu", () => ({ LyricsToolsMenu: () => null }));
vi.mock("./SyncedVideo", () => ({ SyncedVideo: () => null }));
vi.mock("./WindowControls", () => ({ WindowControls: () => null }));
vi.mock("./Player", () => ({
  PLAY_MODE_LABELS: { sequential: "顺序", repeat: "列表循环", "repeat-one": "单曲循环", shuffle: "随机" },
}));

import { NowPlayingView } from "./NowPlayingView";

const view = (open: boolean) => (
  <NowPlayingView
    open={open}
    liked={false}
    onClose={() => {}}
    onLikeToggle={() => {}}
    onNotify={() => {}}
    onOpenQueue={() => {}}
  />
);

const rect = (top: number, bottom: number, left = 0, right = 500): DOMRect =>
  ({
    top,
    bottom,
    left,
    right,
    x: left,
    y: top,
    width: right - left,
    height: bottom - top,
    toJSON: () => ({}),
  }) as DOMRect;

beforeEach(() => {
  mocks.scrollTo.mockClear();
  mocks.playerState.seek.mockClear();
  mocks.lyricsState.alignLineAt.mockClear();
  mocks.lyricsState.cancelAlign.mockClear();
  mocks.lyricsState.aligning = false;
  mocks.playerState.currentTime = 5;
  mocks.lyricsState.loading = false;
  mocks.lyricsState.lyrics = mocks.lyrics;
  Object.defineProperty(HTMLElement.prototype, "scrollTo", {
    configurable: true,
    value: mocks.scrollTo,
  });
});

afterEach(() => {
  vi.useRealTimers();
  cleanup();
});

describe("沉浸页歌词定位", () => {
  it("打开后等页面真正挂载再直接居中到当前句", async () => {
    const { rerender } = render(view(false));
    rerender(view(true));

    await waitFor(() => expect(mocks.scrollTo).toHaveBeenCalledTimes(1));
    expect(mocks.scrollTo.mock.calls[0][0]).toMatchObject({ behavior: "auto" });
    expect(document.querySelector(".now-playing-line.is-active")?.textContent).toBe("第一句");
  });

  it("页面已打开、同一份歌词里自然换句才平滑跟随", async () => {
    const { rerender } = render(view(false));
    rerender(view(true));
    await waitFor(() => expect(mocks.scrollTo).toHaveBeenCalled());
    mocks.scrollTo.mockClear();

    mocks.playerState.currentTime = 15;
    rerender(view(true));

    expect(mocks.scrollTo).toHaveBeenCalledTimes(1);
    expect(mocks.scrollTo.mock.calls[0][0]).toMatchObject({ behavior: "smooth" });
    expect(document.querySelector(".now-playing-line.is-active")?.textContent).toBe("第二句");
  });

  it("歌词重新加载、列表重新挂载后立即归位，不用等下一句", async () => {
    const { rerender } = render(view(false));
    rerender(view(true));
    await waitFor(() => expect(mocks.scrollTo).toHaveBeenCalled());
    mocks.scrollTo.mockClear();

    mocks.lyricsState.loading = true;
    rerender(view(true));
    expect(document.querySelector(".now-playing-lines")).toBeNull();

    mocks.lyricsState.loading = false;
    rerender(view(true));

    expect(mocks.scrollTo).toHaveBeenCalledTimes(1);
    expect(mocks.scrollTo.mock.calls[0][0]).toMatchObject({ behavior: "auto" });
  });

  it("关闭退场后再打开，仍然直接居中", async () => {
    const { rerender } = render(view(false));
    rerender(view(true));
    await waitFor(() => expect(mocks.scrollTo).toHaveBeenCalled());
    mocks.scrollTo.mockClear();

    rerender(view(false));
    await waitFor(() => expect(document.querySelector(".now-playing")).toBeNull());
    rerender(view(true));

    await waitFor(() => expect(mocks.scrollTo).toHaveBeenCalledTimes(1));
    expect(mocks.scrollTo.mock.calls[0][0]).toMatchObject({ behavior: "auto" });
  });

  it("手动滚轮暂停跟随：换句不回弹，点箭头回当前句并恢复平滑跟随", async () => {
    const { rerender } = render(view(false));
    rerender(view(true));
    await waitFor(() => expect(mocks.scrollTo).toHaveBeenCalledTimes(1));
    mocks.scrollTo.mockClear();

    const box = document.querySelector(".now-playing-lyrics") as HTMLElement;
    const activeLine = document.querySelector(".now-playing-line.is-active") as HTMLElement;
    box.getBoundingClientRect = () => rect(0, 600);
    // 用户往下翻：当前句已经跑到可视区上方。
    activeLine.getBoundingClientRect = () => rect(-80, -40);
    fireEvent.wheel(box, { deltaY: 240 });

    const button = await screen.findByRole("button", { name: "回到当前句" });
    expect(button.classList.contains("is-up")).toBe(true);
    // 按钮固定在歌词可视区上，不放在会滚动的歌词列表里（否则滚走就点不到了）。
    expect(button.closest(".now-playing-lines")).toBeNull();
    expect(button.parentElement).toBe(box);

    mocks.playerState.currentTime = 15;
    rerender(view(true));
    expect(mocks.scrollTo).not.toHaveBeenCalled();
    expect(document.querySelector(".now-playing-line.is-active")?.textContent).toBe("第二句");
    expect(screen.getByRole("button", { name: "回到当前句" })).toBe(button);

    fireEvent.click(button);
    expect(mocks.scrollTo).toHaveBeenCalledTimes(1);
    expect(mocks.scrollTo.mock.calls[0][0]).toMatchObject({ behavior: "smooth" });
    expect(screen.queryByRole("button", { name: "回到当前句" })).toBeNull();

    mocks.scrollTo.mockClear();
    mocks.playerState.currentTime = 25;
    rerender(view(true));
    expect(mocks.scrollTo).toHaveBeenCalledTimes(1);
    expect(mocks.scrollTo.mock.calls[0][0]).toMatchObject({ behavior: "smooth" });
  });

  it("箭头随当前句位置翻转：在下方指向下，滚到上方后指向上", async () => {
    const { rerender } = render(view(false));
    rerender(view(true));
    await waitFor(() => expect(mocks.scrollTo).toHaveBeenCalled());

    const box = document.querySelector(".now-playing-lyrics") as HTMLElement;
    const activeLine = document.querySelector(".now-playing-line.is-active") as HTMLElement;
    box.getBoundingClientRect = () => rect(0, 600);
    activeLine.getBoundingClientRect = () => rect(620, 660);
    fireEvent.wheel(box, { deltaY: -240 });
    const button = await screen.findByRole("button", { name: "回到当前句" });
    expect(button.classList.contains("is-up")).toBe(false);

    activeLine.getBoundingClientRect = () => rect(-80, -40);
    fireEvent.scroll(box);
    await waitFor(() => expect(button.classList.contains("is-up")).toBe(true));
  });

  it("暂停跟随后关闭再打开，自动恢复跟随", async () => {
    const { rerender } = render(view(false));
    rerender(view(true));
    await waitFor(() => expect(mocks.scrollTo).toHaveBeenCalled());
    mocks.scrollTo.mockClear();

    const box = document.querySelector(".now-playing-lyrics") as HTMLElement;
    fireEvent.wheel(box, { deltaY: 240 });
    await screen.findByRole("button", { name: "回到当前句" });

    rerender(view(false));
    await waitFor(() => expect(document.querySelector(".now-playing")).toBeNull());
    rerender(view(true));

    await waitFor(() => expect(mocks.scrollTo).toHaveBeenCalledTimes(1));
    expect(mocks.scrollTo.mock.calls[0][0]).toMatchObject({ behavior: "auto" });
    expect(screen.queryByRole("button", { name: "回到当前句" })).toBeNull();
  });

  it("停止滚轮 2 秒后自动回到当前句，期间再滚轮会重新计时", async () => {
    const { rerender } = render(view(false));
    rerender(view(true));
    await waitFor(() => expect(mocks.scrollTo).toHaveBeenCalledTimes(1));
    mocks.scrollTo.mockClear();

    vi.useFakeTimers();
    const box = document.querySelector(".now-playing-lyrics") as HTMLElement;
    fireEvent.wheel(box, { deltaY: 240 });
    expect(screen.getByRole("button", { name: "回到当前句" })).toBeTruthy();

    act(() => {
      vi.advanceTimersByTime(1500);
    });
    expect(mocks.scrollTo).not.toHaveBeenCalled();

    fireEvent.wheel(box, { deltaY: 240 });
    act(() => {
      vi.advanceTimersByTime(1500);
    });
    expect(mocks.scrollTo).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "回到当前句" })).toBeTruthy();

    act(() => {
      vi.advanceTimersByTime(600);
    });
    expect(mocks.scrollTo).toHaveBeenCalledTimes(1);
    expect(mocks.scrollTo.mock.calls[0][0]).toMatchObject({ behavior: "smooth" });
    expect(screen.queryByRole("button", { name: "回到当前句" })).toBeNull();

    mocks.scrollTo.mockClear();
    mocks.playerState.currentTime = 15;
    rerender(view(true));
    expect(mocks.scrollTo).toHaveBeenCalledTimes(1);
    expect(mocks.scrollTo.mock.calls[0][0]).toMatchObject({ behavior: "smooth" });
  });

  it("校准模式下点任意歌词句只写入对齐，不跳播放进度", async () => {
    mocks.lyricsState.aligning = true;
    const { rerender } = render(view(false));
    rerender(view(true));
    await waitFor(() => expect(mocks.scrollTo).toHaveBeenCalledTimes(1));

    expect(document.querySelector(".now-playing-lines.is-aligning")).not.toBeNull();
    expect(screen.getByRole("status").textContent).toContain("校准歌词");
    fireEvent.click(screen.getByRole("button", { name: "第三句" }));
    expect(mocks.lyricsState.alignLineAt).toHaveBeenCalledWith(2);
    expect(mocks.playerState.seek).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "取消" }));
    expect(mocks.lyricsState.cancelAlign).toHaveBeenCalled();
  });
});
