// v1.0 ｜ 2026-12-06 ｜ LRC 解析与当前行定位测试

import { describe, expect, it } from "vitest";
import { findActiveLyric, parseLrc } from "./lyrics";

describe("parseLrc", () => {
  it("解析时间标签、多时间标签并按时间排序", () => {
    const parsed = parseLrc(
      "[ti:歌曲]\n[ar:艺人]\n[00:02.50]第二句\n[00:01.00][00:05.00]重复句\n",
    );

    expect(parsed.synced).toBe(true);
    expect(parsed.lines).toEqual([
      { time: 1, text: "重复句" },
      { time: 2.5, text: "第二句" },
      { time: 5, text: "重复句" },
    ]);
  });

  it("应用 offset 偏移并支持三位毫秒与冒号分隔", () => {
    const parsed = parseLrc(
      "[offset:+500]\n[00:01.250]甲\n[00:02:100]乙\n",
    );

    expect(parsed.lines).toEqual([
      { time: 0.75, text: "甲" },
      { time: 1.6, text: "乙" },
    ]);
  });

  it("没有时间标签时按纯文本歌词返回", () => {
    const parsed = parseLrc("\u{feff}[by:某人]\n第一行\n\n第二行");

    expect(parsed.synced).toBe(false);
    expect(parsed.lines).toEqual([
      { time: -1, text: "第一行" },
      { time: -1, text: "第二行" },
    ]);
  });
});

describe("findActiveLyric", () => {
  const lines = [
    { time: 0, text: "零" },
    { time: 3, text: "三" },
    { time: 6.5, text: "六点五" },
  ];

  it("返回最后一个不晚于当前时间的歌词行", () => {
    expect(findActiveLyric(lines, -1)).toBe(-1);
    expect(findActiveLyric(lines, 0)).toBe(0);
    expect(findActiveLyric(lines, 4.2)).toBe(1);
    expect(findActiveLyric(lines, 99)).toBe(2);
  });

  it("空歌词返回 -1", () => {
    expect(findActiveLyric([], 10)).toBe(-1);
  });
});
