// @vitest-environment jsdom
// v1.0 ｜ 2026-12-17 ｜ 挑选器读取失败：错误显示在点击行正下方并清掉读取中

import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

const mocks = vi.hoisted(() => ({
  searchOnlineLyrics: vi.fn(),
  fetchOnlineLyrics: vi.fn(),
}));

vi.mock("../lyricsOnline", () => ({
  searchOnlineLyrics: mocks.searchOnlineLyrics,
  fetchOnlineLyrics: mocks.fetchOnlineLyrics,
}));

import { LyricsChooser } from "./LyricsChooser";
import type { PlayerTrack } from "../playerStore";

const track = {
  id: "bilibili:BV1test:1",
  title: "哈基米：我无怨无悔",
  artist: "",
  durationSeconds: 47,
  source: "bilibili",
} as unknown as PlayerTrack;

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("LyricsChooser 读取失败提示", () => {
  it("候选没有歌词时在被点行下方提示并结束读取中", async () => {
    mocks.searchOnlineLyrics.mockResolvedValue([
      {
        provider: "qq",
        id: "632597821",
        title: "哈基米：我无怨无悔",
        artist: "celeste",
        album: "哈基米音乐",
        durationSeconds: 47,
        synced: false,
      },
    ]);
    let rejectFetch: (reason: string) => void = () => {};
    mocks.fetchOnlineLyrics.mockImplementation(
      () =>
        new Promise((_, reject) => {
          rejectFetch = reject;
        }),
    );

    render(
      <LyricsChooser
        open
        onClose={() => {}}
        track={track}
        subtitleChoices={[]}
        onSelectLanguage={() => {}}
      />,
    );

    const row = await screen.findByRole("button", { name: /哈基米：我无怨无悔/ });
    fireEvent.click(row);
    expect(screen.getByText(/读取中…/)).toBeTruthy();
    rejectFetch("这条候选没有歌词文本。");

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toBe("这条候选没有歌词文本。");
    expect(alert.classList.contains("lyrics-chooser-row-error")).toBe(true);
    await waitFor(() => {
      expect(screen.queryByText(/读取中…/)).toBeNull();
    });
    expect(alert.previousElementSibling?.classList.contains("lyrics-chooser-row")).toBe(true);
  });
});
