import { describe, expect, it } from "vitest";
import { lyricClockTime, syncLyricAnchor, type LyricClockAnchor } from "./clock";

const base: LyricClockAnchor = {
  time: 10,
  receivedAt: 1000,
  playing: true,
  trackId: "track-a",
};

describe("desktopLyrics clock", () => {
  it("首次快照直接采用时间、播放态与曲目", () => {
    const anchor = syncLyricAnchor(
      { time: 0, receivedAt: 0, playing: false, trackId: "" },
      { time: 12.5, playing: true, trackId: "track-a" },
      1000,
    );
    expect(anchor).toEqual({
      time: 12.5,
      receivedAt: 1000,
      playing: true,
      trackId: "track-a",
    });
  });

  it("同曲播放中的小幅回跳保持单调，避免切句后又退回旧句", () => {
    const anchor = syncLyricAnchor(
      base,
      { time: 10.45, playing: true, trackId: "track-a" },
      1700,
    );
    expect(anchor.time).toBeCloseTo(10.7, 6);
    expect(anchor.playing).toBe(true);
    expect(anchor.receivedAt).toBe(1700);
  });

  it("大幅回跳是真实拖动进度，立即采用", () => {
    const anchor = syncLyricAnchor(
      base,
      { time: 3, playing: true, trackId: "track-a" },
      1900,
    );
    expect(anchor.time).toBe(3);
  });

  it("暂停中定位或切歌立即采用新时间", () => {
    const paused: LyricClockAnchor = { ...base, playing: false };
    const seeked = syncLyricAnchor(
      paused,
      { time: 8, playing: false, trackId: "track-a" },
      1900,
    );
    expect(seeked.time).toBe(8);
    const changed = syncLyricAnchor(
      base,
      { time: 10.4, playing: true, trackId: "track-b" },
      1900,
    );
    expect(changed.time).toBe(10.4);
    expect(changed.trackId).toBe("track-b");
  });

  it("播放到暂停的小幅回跳也保持单调，暂停后时间冻结", () => {
    const anchor = syncLyricAnchor(
      base,
      { time: 10.8, playing: false, trackId: "track-a" },
      1900,
    );
    expect(anchor.time).toBeCloseTo(10.9, 6);
    expect(anchor.playing).toBe(false);
    expect(lyricClockTime(anchor, 5000)).toBeCloseTo(10.9, 6);
  });

  it("播放时按经过时间推进，暂停时不动", () => {
    expect(lyricClockTime(base, 1500)).toBeCloseTo(10.5, 6);
    expect(lyricClockTime({ ...base, playing: false }, 1500)).toBe(10);
  });
});
