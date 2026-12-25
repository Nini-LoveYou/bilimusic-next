import { describe, expect, it } from "vitest";
import {
  computeMarqueeShift,
  FALLBACK_LAST_LINE_SECONDS,
  lyricLineProgress,
  lyricLineSpan,
} from "./marquee";

const lines = [
  { time: 0, text: "第一句" },
  { time: 4.5, text: "第二句" },
  { time: 9, text: "第三句" },
];

describe("desktopLyrics marquee", () => {
  it("放得下的短句不滚动", () => {
    expect(computeMarqueeShift(600, 804, false)).toBeNull();
    expect(computeMarqueeShift(804, 804, false)).toBeNull();
  });

  it("超宽句返回需要横向移动的溢出像素", () => {
    expect(computeMarqueeShift(1000.4, 804, false)).toBe(197);
  });

  it("减少动态效果或可视宽度无效时不滚动", () => {
    expect(computeMarqueeShift(2000, 804, true)).toBeNull();
    expect(computeMarqueeShift(2000, 0, false)).toBeNull();
  });

  it("本句持续时间取到下一句时间戳，末句用歌曲总时长兜底", () => {
    expect(lyricLineSpan(lines, 1, 120)).toEqual({ start: 4.5, end: 9 });
    expect(lyricLineSpan(lines, 2, 120)).toEqual({ start: 9, end: 120 });
    expect(lyricLineSpan(lines, 2, 0)).toEqual({
      start: 9,
      end: 9 + FALLBACK_LAST_LINE_SECONDS,
    });
    expect(lyricLineSpan(lines, 99, 120)).toBeNull();
  });

  it("滚动进度在句首为 0、下一句开始时恰好到 1，且不会回头", () => {
    expect(lyricLineProgress(4.5, 4.5, 9)).toBe(0);
    expect(lyricLineProgress(6.75, 4.5, 9)).toBeCloseTo(0.5, 6);
    expect(lyricLineProgress(9, 4.5, 9)).toBe(1);
    expect(lyricLineProgress(20, 4.5, 9)).toBe(1);
  });
});
