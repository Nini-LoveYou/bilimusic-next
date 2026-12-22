import { describe, expect, it } from "vitest";
import { normalizeAlignText, offsetFromSubtitles } from "./lyricsAlign";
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
