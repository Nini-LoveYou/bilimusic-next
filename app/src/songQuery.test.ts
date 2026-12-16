import { describe, expect, it } from "vitest";
import { chooseAutomaticLyrics } from "./automaticLyrics";
import type { PlayerTrack } from "./playerStore";
import { buildLyricQueries, cleanSongTitle, extractArtist } from "./songQuery";

function biliTrack(title: string, uploader: string): PlayerTrack {
  return {
    id: "bilibili:BV1test:1",
    title,
    artist: uploader,
    album: null,
    coverUrl: null,
    streamUrl: "",
    durationSeconds: 200,
    source: "bilibili",
    bilibili: { bvid: "BV1test", cid: 1 },
  };
}

describe("songQuery", () => {
  it("strips marketing brackets and keeps the bracketed core title", () => {
    const cleaned = cleanSongTitle("【Hi-Res无损音质】《Whatever Happens》- Michael Jackson");
    expect(cleaned.core).toBe("Whatever Happens");
    expect(cleaned.versions).toEqual([]);
  });

  it("extracts the trailing artist after the core title", () => {
    expect(extractArtist("【Hi-Res无损音质】《Whatever Happens》- Michael Jackson")).toBe(
      "Michael Jackson",
    );
  });

  it("extracts the singer before the core and drops the marketing prefix", () => {
    const title = "在百万豪装录音棚大声听 林宥嘉《想自由》";
    expect(cleanSongTitle(title).core).toBe("想自由");
    expect(extractArtist(title)).toBe("林宥嘉");
  });

  it("collects version tags from brackets and trailing words", () => {
    expect(cleanSongTitle("想自由 (Live)").versions).toContain("live");
    expect(cleanSongTitle("想自由 (Live)").core).toBe("想自由");
    expect(cleanSongTitle("想自由 - Live").versions).toContain("live");
    expect(cleanSongTitle("想自由 - Live").core).toBe("想自由");
  });

  it("keeps plain titles untouched", () => {
    expect(cleanSongTitle("小声地说 多么爱我").core).toBe("小声地说 多么爱我");
    expect(extractArtist("小声地说 多么爱我")).toBe("");
  });

  it("strips uploader brackets when there is no bracketed core", () => {
    const title = "【阿梓】连名带姓";
    expect(cleanSongTitle(title).core).toBe("连名带姓");
    expect(extractArtist(title)).toBe("阿梓");
    expect(buildLyricQueries(biliTrack(title, "阿梓从小就很可爱"))[0]).toEqual({
      title: "连名带姓",
      artist: "阿梓",
    });
  });

  it("does not cut the hyphen inside quality brackets as artist separator", () => {
    const title = "在百万豪装录音棚大声听高桥优《ヤキモチ》【Hi-res】";
    expect(extractArtist(title)).toBe("高桥优");
    expect(cleanSongTitle(title).core).toBe("ヤキモチ");
  });

  it("orders bilibili queries as cleaned+artist, cleaned bare, raw+uploader", () => {
    const title = "在百万豪装录音棚大声听 林宥嘉《想自由》";
    expect(buildLyricQueries(biliTrack(title, "大声听电台"))).toEqual([
      { title: "想自由", artist: "林宥嘉" },
      { title: "想自由", artist: "" },
      { title, artist: "大声听电台" },
    ]);
  });

  it("trusts local metadata artist first", () => {
    const track: PlayerTrack = {
      ...biliTrack("想自由", "林宥嘉"),
      source: "local",
      localPath: "C:\\music\\想自由.flac",
      bilibili: null,
    };
    expect(buildLyricQueries(track)[0]).toEqual({ title: "想自由", artist: "林宥嘉" });
  });

  it("accepts singer-confirmed title inclusion despite intro-length drift", () => {
    const track = biliTrack("在百万豪装录音棚大声听 杨丞琳《匿名的好友》【Hi-res】", "JLRS-LeoFM");
    track.durationSeconds = 264;
    const chosen = chooseAutomaticLyrics(track, [
      {
        provider: "qq",
        id: "1",
        title: "匿名的好友",
        artist: "杨丞琳",
        album: "Rainie & Love",
        durationSeconds: 232,
        synced: false,
      },
    ]);
    expect(chosen?.id).toBe("1");
  });

  it("matches single-char cores and 雨爱 with probe-returned candidates", () => {
    const yuan = biliTrack("在百万豪装录音棚大声听 AGA《圆》【Hi-res】", "JLRS-LeoFM");
    yuan.durationSeconds = 264;
    expect(
      chooseAutomaticLyrics(yuan, [
        { provider: "qq", id: "y1", title: "圆", artist: "AGA", album: "", durationSeconds: 254, synced: false },
      ])?.id,
    ).toBe("y1");
    const yu = biliTrack("在百万豪装录音棚大声听 杨丞琳《雨爱》【Hi-res】", "JLRS-LeoFM");
    yu.durationSeconds = 264;
    expect(
      chooseAutomaticLyrics(yu, [
        { provider: "qq", id: "y2", title: "雨爱", artist: "杨丞琳", album: "", durationSeconds: 260, synced: false },
      ])?.id,
    ).toBe("y2");
    const yaki = biliTrack("在百万豪装录音棚大声听高桥优《ヤキモチ》【Hi-res】", "JLRS-LeoFM");
    yaki.durationSeconds = 314;
    expect(
      chooseAutomaticLyrics(yaki, [
        { provider: "qq", id: "y3", title: "ヤキモチ", artist: "高桥优", album: "今、そこにある明滅と群生", durationSeconds: 314, synced: false },
      ])?.id,
    ).toBe("y3");
  });

  it("falls back to exact-title synced lyrics for covers with drifted duration", () => {
    const track = biliTrack("【阿梓歌】《后来的我们》（2023.12.4）", "YiPLusDa");
    track.durationSeconds = 400;
    const chosen = chooseAutomaticLyrics(track, [
      { provider: "netease", id: "f1", title: "后来的我们", artist: "五月天", album: "自传", durationSeconds: 332, synced: true },
    ]);
    expect(chosen?.id).toBe("f1");
  });

  it("fallback still requires synced lyrics and an exact normalized title", () => {
    const track = biliTrack("【阿梓歌】《后来的我们》（2023.12.4）", "YiPLusDa");
    track.durationSeconds = 400;
    expect(
      chooseAutomaticLyrics(track, [
        { provider: "netease", id: "f2", title: "后来的我们", artist: "五月天", album: "", durationSeconds: 332, synced: false },
        { provider: "qq", id: "f3", title: "后来", artist: "刘若英", album: "", durationSeconds: 341, synced: true },
      ]),
    ).toBeUndefined();
  });

  it("fallback picks the closest duration among exact-title synced candidates", () => {
    const track = biliTrack("【阿梓歌】《后来的我们》（2023.12.4）", "YiPLusDa");
    track.durationSeconds = 400;
    const chosen = chooseAutomaticLyrics(track, [
      { provider: "qq", id: "far", title: "后来的我们", artist: "某翻唱", album: "", durationSeconds: 200, synced: true },
      { provider: "netease", id: "near", title: "后来的我们", artist: "五月天", album: "", durationSeconds: 332, synced: true },
    ]);
    expect(chosen?.id).toBe("near");
  });
});
