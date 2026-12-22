import { describe, expect, it } from "vitest";
import {
  normalizeAlignText,
  offsetFromSubtitles,
  offsetFromSubtitleRhythm,
} from "./lyricsAlign";
import type { LyricLine } from "./lyrics";
import type { SubtitleLine } from "./lyricsOnline";

const lyric = (time: number, text: string): LyricLine => ({ time, text });
const subtitle = (from: number, text: string): SubtitleLine => ({ from, to: from + 3, text });

describe("offsetFromSubtitles", () => {
  it("normalizes whitespace, punctuation and full-width characters", () => {
    expect(normalizeAlignText("“Hello, World！”")).toBe("helloworld");
    expect(normalizeAlignText("你 好，世 界～")).toBe("你好世界");
  });

  it("returns the median start difference of consistently matched lines", () => {
    const lines = ["第一句", "第二句", "第三句", "第四句", "第五句"].map((text, index) =>
      lyric(10 + index * 10, text),
    );
    const subs = [
      subtitle(9, "前奏"),
      subtitle(11.0, "第一句"),
      subtitle(21.05, "第二句"),
      subtitle(31.1, "第三句"),
      subtitle(41.0, "第四句"),
      subtitle(51.1, "第五句"),
    ];
    expect(offsetFromSubtitles(lines, subs)).toBe(1050);
  });

  it("matches normalized text and skips unmatched subtitle or lyric lines", () => {
    const lines = [
      lyric(5, "有人说这人生像长河"),
      lyric(15, "擦身而过"),
      lyric(25, "风铃摇曳"),
      lyric(35, "没配到的词"),
      lyric(45, "你们看！"),
    ];
    const subs = [
      subtitle(7.0, "有人说，这人生像长河！"),
      subtitle(17.0, "擦身而过~"),
      subtitle(20.0, "多出来的一句字幕"),
      subtitle(27.1, "风铃摇曳"),
      subtitle(47.1, "你们看"),
    ];
    const picked = offsetFromSubtitles(lines, subs);
    expect(picked).toBe(2050);
  });

  it("pairs repeated chorus lines by order instead of reusing the first", () => {
    const lines = [
      lyric(10, "副歌"),
      lyric(20, "过渡"),
      lyric(30, "副歌"),
      lyric(50, "副歌"),
    ];
    const subs = [
      subtitle(12, "副歌"),
      subtitle(22, "过渡"),
      subtitle(32, "副歌"),
      subtitle(52, "副歌"),
    ];
    expect(offsetFromSubtitles(lines, subs)).toBe(2000);
  });

  it("refuses when fewer than three lines pair", () => {
    expect(
      offsetFromSubtitles(
        [lyric(10, "一"), lyric(20, "二")],
        [subtitle(12, "一"), subtitle(22, "二")],
      ),
    ).toBeNull();
  });

  it("refuses scattered differences that disagree line by line", () => {
    const lines = [10, 20, 30, 40, 50].map((time, index) => lyric(time, `第${index}句`));
    const subs = [
      subtitle(11, "第0句"),
      subtitle(22, "第1句"),
      subtitle(36, "第2句"),
      subtitle(47, "第3句"),
      subtitle(50, "第4句"),
    ];
    expect(offsetFromSubtitles(lines, subs)).toBeNull();
  });

  it("rejects an offset that exceeds the store limit", () => {
    const lines = [10, 20, 30].map((time, index) => lyric(time, `第${index}句`));
    const subs = [
      subtitle(80, "第0句"),
      subtitle(90, "第1句"),
      subtitle(100, "第2句"),
    ];
    expect(offsetFromSubtitles(lines, subs)).toBeNull();
  });

  it("ignores plain-text lyric lines without timestamps", () => {
    const plain: LyricLine[] = [
      lyric(-1, "第一句"),
      lyric(-1, "第二句"),
      lyric(-1, "第三句"),
    ];
    expect(offsetFromSubtitles(plain, [subtitle(1, "第一句"), subtitle(2, "第二句"), subtitle(3, "第三句")])).toBeNull();
  });
});

describe("offsetFromSubtitleRhythm", () => {
  it("recovers the 9.43s offset of 定玄 from cue starts even though AI subtitle text matches zero lines", () => {
    const lyricTimes = [
      16.89, 20.39, 23.5, 27.89, 32.27, 35.65, 38.69, 42.69, 47.23, 51, 56.66, 63.19, 70.58,
      78.09, 85.64, 104, 107.41, 110.39, 114.81, 118.92, 122.61, 125.53, 129.25, 134.1, 137.82,
      143.63, 148.15, 155.52, 163.16, 170.7, 203.09, 210.75, 218.18, 225.89,
    ];
    const subtitleStarts = [
      26.42, 27.98, 30.08, 33.03, 35.75, 41.49, 43.61, 44.83, 48.109, 49.889, 51.749, 54.609,
      58.24, 60.64, 63.26, 66.12, 72.38, 80.17, 83.11, 88.21, 91.12, 92.72, 113.34, 117, 119.929,
      124.18, 125.78, 128.26, 132.099, 135.04, 137.1, 143.51, 147.17, 148.91, 153.07, 153.81,
      157.85, 158.85, 162.15, 165.21, 168.109, 172.289, 175.4, 180.17, 183.45, 186.63, 212.26,
      214.24, 219.84, 223.12, 227.07, 230.96, 234.93, 240.17, 244.68,
    ];
    const lines = lyricTimes.map((time, index) => lyric(time, `歌詞第${index}句`));
    const subs = subtitleStarts.map((from, index) => subtitle(from, `谐音字幕${index}`));
    expect(offsetFromSubtitles(lines, subs)).toBeNull();
    expect(offsetFromSubtitleRhythm(lines, subs)).toBe(9430);
  });

  it("uses cue starts and tolerates garbled text and extra split captions", () => {
    const lines = [10, 20.3, 32.7, 43.1, 56.4, 68.9].map((time, index) =>
      lyric(time, `原词${index}`),
    );
    const subs = [12, 15.3, 22.3, 25.1, 34.7, 39.2, 45.1, 49.9, 58.4, 62.3, 70.9, 73.5].map(
      (from, index) => subtitle(from, `♪ 错字片段 ${index} ♪`),
    );
    expect(offsetFromSubtitleRhythm(lines, subs)).toBe(2000);
  });

  it("refuses ambiguous rhythms with competing peaks of similar strength", () => {
    const lines = [0, 10, 20, 30, 40, 50].map((time, index) => lyric(time, `L${index}`));
    const subs = [1, 6, 11, 16, 21, 26, 31, 36, 41, 46].map((from, index) =>
      subtitle(from, `S${index}`),
    );
    expect(offsetFromSubtitleRhythm(lines, subs)).toBeNull();
  });

  it("refuses when there are fewer than four timed lyric lines", () => {
    const lines = [10, 20, 30].map((time, index) => lyric(time, `L${index}`));
    const subs = [12, 22, 32].map((from, index) => subtitle(from, `S${index}`));
    expect(offsetFromSubtitleRhythm(lines, subs)).toBeNull();
  });
});
