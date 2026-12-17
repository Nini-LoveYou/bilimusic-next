// @vitest-environment jsdom
// v1.0 ｜ 2026-12-17 ｜ 沉浸页歌词定位：挂载后才定位，首次直接居中，页内自然换句才平滑

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, waitFor } from "@testing-library/react";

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
  return { usePlayerStore: Object.assign(usePlayerStore, { getState: () => mocks.playerState }) };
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
    onAddToPlaylist={() => {}}
    onOpenQueue={() => {}}
  />
);

beforeEach(() => {
  mocks.scrollTo.mockClear();
  mocks.playerState.currentTime = 5;
  mocks.lyricsState.loading = false;
  mocks.lyricsState.lyrics = mocks.lyrics;
  Object.defineProperty(HTMLElement.prototype, "scrollTo", {
    configurable: true,
    value: mocks.scrollTo,
  });
});

afterEach(() => {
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
});
