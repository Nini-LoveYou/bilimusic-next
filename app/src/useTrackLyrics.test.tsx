// @vitest-environment jsdom

import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => {
  const track = {
    id: "bilibili:BV1align:1",
    title: "测试翻唱",
    artist: "测试UP主",
    album: "B站音乐",
    coverUrl: null,
    sourceCoverUrl: null,
    streamUrl: "",
    durationSeconds: 240,
    source: "bilibili" as const,
    bilibili: { bvid: "BV1align", cid: 1 },
  };
  const player = {
    queue: [track],
    currentIndex: 0,
    currentTime: 0,
    duration: 240,
  };
  return { track, player };
});

vi.mock("./lyricsOnline", () => ({
  getBiliSubtitles: vi.fn(),
  getBiliSubtitleLines: vi.fn(),
  searchOnlineLyrics: vi.fn(),
  fetchOnlineLyrics: vi.fn(),
}));
vi.mock("./errorReporting", () => ({ reportError: vi.fn() }));
vi.mock("./playerStore", () => {
  const usePlayerStore = (selector: (state: typeof mocks.player) => unknown) =>
    selector(mocks.player);
  return { usePlayerStore: Object.assign(usePlayerStore, { getState: () => mocks.player }) };
});

import { useTrackLyrics } from "./useTrackLyrics";
import { useLyricsStore } from "./lyricsStore";
import {
  fetchOnlineLyrics,
  getBiliSubtitles,
  getBiliSubtitleLines,
  searchOnlineLyrics,
} from "./lyricsOnline";

const savedLyrics = {
  kind: "auto" as const,
  provider: "qq",
  candidateId: "candidate-1",
  title: "原曲",
  artist: "原唱",
  rawText: "[00:10.00]第一句\n[00:20.00]第二句\n[00:30.00]第三句\n[00:40.00]第四句",
  savedAt: 1,
};

const consistentSubtitles = [
  { from: 11, to: 12, text: "第一句" },
  { from: 21, to: 22, text: "第二句" },
  { from: 31, to: 32, text: "第三句" },
  { from: 41, to: 42, text: "第四句" },
];

beforeEach(() => {
  localStorage.clear();
  mocks.player.currentTime = 0;
  useLyricsStore.setState({
    saved: { [mocks.track.id]: savedLyrics },
    subtitleLang: {},
    bias: {},
    biasSource: {},
  });
  vi.mocked(getBiliSubtitles).mockReset().mockResolvedValue([
    { language: "ai-zh", label: "AI 字幕", ai: true },
  ]);
  vi.mocked(getBiliSubtitleLines).mockReset().mockResolvedValue(consistentSubtitles);
  vi.mocked(searchOnlineLyrics).mockReset();
  vi.mocked(fetchOnlineLyrics).mockReset();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("useTrackLyrics subtitle alignment", () => {
  it("auto-applies the consistent subtitle offset to online lyrics", async () => {
    const { result } = renderHook(() => useTrackLyrics(true));
    await waitFor(() => expect(useLyricsStore.getState().bias[mocks.track.id]).toBe(1000));
    expect(useLyricsStore.getState().biasSource[mocks.track.id]).toBe("auto");
    expect(result.current.biasMs).toBe(1000);
    expect(result.current.lyrics?.lines[0].time).toBe(11);
  });

  it("does not fetch timing subtitles or overwrite a manual offset", async () => {
    useLyricsStore.setState({
      bias: { [mocks.track.id]: 500 },
      biasSource: { [mocks.track.id]: "manual" },
    });
    const { result } = renderHook(() => useTrackLyrics(true));
    await waitFor(() => expect(result.current.lyrics?.lines.length).toBe(4));
    expect(getBiliSubtitles).toHaveBeenCalled();
    expect(getBiliSubtitleLines).not.toHaveBeenCalled();
    expect(useLyricsStore.getState().bias[mocks.track.id]).toBe(500);
    expect(useLyricsStore.getState().biasSource[mocks.track.id]).toBe("manual");
  });

  it("leaves bias untouched when subtitle timing disagrees line by line", async () => {
    vi.mocked(getBiliSubtitleLines).mockResolvedValue([
      { from: 11, to: 12, text: "第一句" },
      { from: 23, to: 24, text: "第二句" },
      { from: 36, to: 37, text: "第三句" },
      { from: 40, to: 41, text: "第四句" },
    ]);
    const { result } = renderHook(() => useTrackLyrics(true));
    await waitFor(() => expect(result.current.lyrics?.lines.length).toBe(4));
    await waitFor(() => expect(getBiliSubtitleLines).toHaveBeenCalled());
    await act(async () => {
      await Promise.resolve();
    });
    expect(useLyricsStore.getState().bias[mocks.track.id]).toBeUndefined();
    expect(useLyricsStore.getState().biasSource[mocks.track.id]).toBeUndefined();
  });

  it("computes manual bias from the clicked line's original time and current playhead", async () => {
    useLyricsStore.setState({
      bias: { [mocks.track.id]: 500 },
      biasSource: { [mocks.track.id]: "manual" },
    });
    const { result } = renderHook(() => useTrackLyrics(true));
    await waitFor(() => expect(result.current.canAlign).toBe(true));

    act(() => result.current.beginAlign());
    expect(result.current.aligning).toBe(true);
    mocks.player.currentTime = 25;
    act(() => result.current.alignLineAt(1));
    expect(useLyricsStore.getState().bias[mocks.track.id]).toBe(5000);
    expect(useLyricsStore.getState().biasSource[mocks.track.id]).toBe("manual");
    expect(result.current.aligning).toBe(false);
    expect(result.current.lyrics?.lines[1].time).toBe(25);

    act(() => result.current.adjustBias(-100));
    expect(useLyricsStore.getState().bias[mocks.track.id]).toBe(4900);
  });

  it("falls back to another provider when fetching the top candidate fails", async () => {
    useLyricsStore.setState({ saved: {}, subtitleLang: {}, bias: {}, biasSource: {} });
    vi.mocked(searchOnlineLyrics).mockImplementation(async (title) => {
      if (title !== "测试翻唱") return [];
      return [
        {
          provider: "lrclib",
          id: "lr-top",
          title: "测试翻唱",
          artist: "原唱",
          album: "",
          durationSeconds: 236,
          synced: true,
        },
        {
          provider: "qq",
          id: "qq-backup",
          title: "测试翻唱",
          artist: "原唱",
          album: "",
          durationSeconds: 236,
          synced: false,
        },
      ];
    });
    vi.mocked(fetchOnlineLyrics).mockImplementation(async (provider) => {
      if (provider === "lrclib") throw new Error("LRCLIB 歌词请求失败，请稍后重新搜索");
      return { text: "[00:01.00]第一句\n[00:02.00]第二句\n[00:03.00]第三句" };
    });

    const { result } = renderHook(() => useTrackLyrics(true));
    await waitFor(() =>
      expect(useLyricsStore.getState().saved[mocks.track.id]?.provider).toBe("qq"),
    );
    expect(vi.mocked(fetchOnlineLyrics).mock.calls.map(([provider]) => provider)).toEqual([
      "lrclib",
      "qq",
    ]);
    await waitFor(() => expect(result.current.kind).toBe("match"));
    expect(result.current.lyrics?.lines.map((line) => line.text)).toEqual([
      "第一句",
      "第二句",
      "第三句",
    ]);
  });

  it("tries the next candidate from the same provider when the top one has no lyrics", async () => {
    useLyricsStore.setState({ saved: {}, subtitleLang: {}, bias: {}, biasSource: {} });
    vi.mocked(searchOnlineLyrics).mockImplementation(async (title) => {
      if (title !== "测试翻唱") return [];
      return [
        {
          provider: "qq" as const,
          id: "qq-empty",
          title: "测试翻唱",
          artist: "原唱",
          album: "",
          durationSeconds: 236,
          synced: false,
        },
        {
          provider: "qq" as const,
          id: "qq-good",
          title: "测试翻唱",
          artist: "原唱",
          album: "",
          durationSeconds: 236,
          synced: false,
        },
      ];
    });
    vi.mocked(fetchOnlineLyrics).mockImplementation(async (_provider, id) => {
      if (id === "qq-empty") throw new Error("这条候选没有歌词文本。");
      return { text: "[00:01.00]第一句\n[00:02.00]第二句\n[00:03.00]第三句" };
    });

    const { result } = renderHook(() => useTrackLyrics(true));
    await waitFor(() =>
      expect(useLyricsStore.getState().saved[mocks.track.id]?.candidateId).toBe("qq-good"),
    );
    expect(vi.mocked(fetchOnlineLyrics).mock.calls.map(([, id]) => id)).toEqual([
      "qq-empty",
      "qq-good",
    ]);
    expect(useLyricsStore.getState().saved[mocks.track.id]?.kind).toBe("auto");
    expect(result.current.kind).toBe("match");
  });
});
