import { describe, expect, it } from "vitest";
import { selectUniqueHistory, type HistoryEntry } from "./historyStore";

function entry(id: string, playedAt: number): HistoryEntry {
  return {
    id: `history:${id}:${playedAt}`,
    track: {
      id,
      title: `歌曲 ${id}`,
      artist: "测试艺人",
      album: null,
      coverUrl: null,
      sourceCoverUrl: null,
      durationSeconds: 180,
      source: "local",
      localPath: `/music/${id}.mp3`,
      bilibili: null,
    },
    playedAt,
  };
}

describe("selectUniqueHistory", () => {
  it("按歌曲去重并把最新一次播放提前", () => {
    const result = selectUniqueHistory([
      entry("a", 100),
      entry("b", 200),
      entry("a", 300),
    ]);

    expect(result.map((item) => item.track.id)).toEqual(["a", "b"]);
    expect(result[0].playedAt).toBe(300);
    expect(result[0].playCount).toBe(2);
  });

  it("支持数量限制", () => {
    const result = selectUniqueHistory(
      [entry("a", 100), entry("b", 200), entry("c", 300)],
      2,
    );

    expect(result.map((item) => item.track.id)).toEqual(["c", "b"]);
  });
});