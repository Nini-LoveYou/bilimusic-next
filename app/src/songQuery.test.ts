import { describe, expect, it } from "vitest";
import { chooseAutomaticLyrics, rankAutomaticLyrics } from "./automaticLyrics";
import type { LyricCandidate } from "./lyricsOnline";
import type { PlayerTrack } from "./playerStore";
import {
  buildLyricQueries,
  cleanSongTitle,
  extractArtist,
  songTitleCandidates,
} from "./songQuery";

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

function candidate(
  provider: LyricCandidate["provider"],
  id: string,
  title: string,
  artist: string,
  durationSeconds: number,
): LyricCandidate {
  return { provider, id, title, artist, album: "", durationSeconds, synced: false };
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

  it("prefers the 《》 song name over a quoted lyric placed before it", () => {
    const track = biliTrack(
      "“可我们最后在这错位时空，终成空”《错位时空》/AI東 雪蓮",
      "东洋雪莲",
    );
    expect(cleanSongTitle(track.title).core).toBe("错位时空");
    track.durationSeconds = 205;
    const chosen = chooseAutomaticLyrics(track, [
      {
        provider: "qq",
        id: "cuowei",
        title: "错位时空",
        artist: "王楚珂",
        album: "",
        durationSeconds: 205,
        synced: false,
      },
    ]);
    expect(chosen?.id).toBe("cuowei");
  });

  it("does not use a decoration before a quoted lyric as the singer", () => {
    const title = "全轨和声完整版“雪白的天空等待彩虹出现~”《那天下雨了》/AI東 雪蓮";
    expect(cleanSongTitle(title).core).toBe("那天下雨了");
    expect(extractArtist(title)).toBe("");
    const queries = buildLyricQueries(biliTrack(title, "东洋雪莲"));
    expect(queries[0]).toEqual({ title: "那天下雨了", artist: "" });
    expect(queries.some((query) => query.artist === "全轨和声完整版")).toBe(false);
    expect(extractArtist("“雪白的天空等待彩虹出现~”《那天下雨了》 - 周杰伦")).toBe("周杰伦");
  });

  it("does not use a full-width separator or trailing quoted lyric as the singer", () => {
    const title = "【𝐇𝐢-𝐑𝐞𝐬无损音质】｜《海屿你》- 马_Crabbit -‘即便是青春的懵懂 但是我们渐行渐远’";
    expect(cleanSongTitle(title).core).toBe("海屿你");
    expect(extractArtist(title)).toBe("");
    const queries = buildLyricQueries(biliTrack(title, "VV音乐局"));
    expect(queries[0]).toEqual({ title: "海屿你", artist: "" });
    expect(queries.some((query) => query.artist === "｜" || query.artist.includes("懵懂"))).toBe(false);
  });

  it("scores the cleaned core title for a decorated B 站 title", () => {
    const track = biliTrack("【阿梓歌】《花海》！！！纯享版！", "CC无名酱");
    track.durationSeconds = 251;
    expect(buildLyricQueries(track)[0]).toEqual({ title: "花海", artist: "阿梓歌" });
    const chosen = chooseAutomaticLyrics(track, [
      {
        provider: "lrclib",
        id: "huahai",
        title: "花海",
        artist: "周杰伦",
        album: "",
        durationSeconds: 264,
        synced: true,
      },
    ]);
    expect(chosen?.id).toBe("huahai");
  });

  it("leaves a bracket work name out of candidates when the real song follows it", () => {
    const title = "4K收藏级！《未闻花名》secret base ~君がくれたもの~ - Silent Siren（cove)";
    expect(cleanSongTitle(title).core).toBe("secret base ~君がくれたもの~");
    expect(songTitleCandidates(title)).toEqual(["secret base ~君がくれたもの~"]);
    const track = biliTrack(title, "4K侠");
    track.durationSeconds = 311;
    expect(buildLyricQueries(track)[0]).toEqual({
      title: "secret base ~君がくれたもの~",
      artist: "",
    });
    expect(
      chooseAutomaticLyrics(track, [
        {
          provider: "lrclib",
          id: "wrong-homonym",
          title: "未闻花名（有人说这生命如长河）",
          artist: "初月",
          album: "",
          durationSeconds: 213,
          synced: true,
        },
      ]),
    ).toBeUndefined();
  });

  it("collects title candidates from 「」 and after a 丨 separator", () => {
    expect(songTitleCandidates("【4K修复】「花海」 - 周杰伦")).toContain("花海");
    const piped = songTitleCandidates("【4K修复】丨花海 - 周杰伦");
    expect(piped).toContain("花海");
    expect(piped).toContain("周杰伦");
    const track = biliTrack("【4K修复】丨花海 - 周杰伦", "音乐搬运工");
    track.durationSeconds = 251;
    expect(buildLyricQueries(track).some((query) => query.title === "花海")).toBe(true);
    const chosen = chooseAutomaticLyrics(track, [
      {
        provider: "qq",
        id: "piped-huahai",
        title: "花海",
        artist: "周杰伦",
        album: "",
        durationSeconds: 249,
        synced: false,
      },
    ]);
    expect(chosen?.id).toBe("piped-huahai");
  });

  it("ranks other accepted providers as fetch fallbacks for a 鸣潮 / 定玄 title", () => {
    const track = biliTrack("《鸣潮》玄方主题曲 MV | 定玄", "鸣潮");
    track.durationSeconds = 265;
    const candidates = [
      {
        provider: "qq" as const,
        id: "qq-dingxuan",
        title: "定玄",
        artist: "鸣潮先约电台 / 黄霄雲 / 杨秉音",
        album: "",
        durationSeconds: 256,
        synced: false,
      },
      {
        provider: "lrclib" as const,
        id: "lr-dingxuan",
        title: "定玄",
        artist: "Wuthering Waves、黃霄雲和楊秉音",
        album: "",
        durationSeconds: 256,
        synced: true,
      },
    ];
    expect(rankAutomaticLyrics(track, candidates).map((candidate) => candidate.id)).toEqual([
      "lr-dingxuan",
      "qq-dingxuan",
    ]);
    expect(chooseAutomaticLyrics(track, candidates)?.id).toBe("lr-dingxuan");
  });

  it("does not accept a same-name synced candidate whose duration drifts too far", () => {
    const track = biliTrack("《未闻花名》", "某UP主");
    track.durationSeconds = 311;
    const chosen = chooseAutomaticLyrics(track, [
      {
        provider: "lrclib",
        id: "far-synced",
        title: "未闻花名",
        artist: "佚名",
        album: "",
        durationSeconds: 213,
        synced: true,
      },
    ]);
    expect(chosen).toBeUndefined();
  });

  it("accepts an exact-title QQ cover with several seconds of duration drift", () => {
    const track = biliTrack("《花海》", "某UP主");
    track.durationSeconds = 251;
    const chosen = chooseAutomaticLyrics(track, [
      {
        provider: "qq",
        id: "qq-cover",
        title: "花海",
        artist: "某翻唱",
        album: "",
        durationSeconds: 262,
        synced: false,
      },
    ]);
    expect(chosen?.id).toBe("qq-cover");
  });

  it("falls back to the closest cover when the track title is only a lyric hook", () => {
    const track = biliTrack("DJ！愿为你放下~万千的荣华~", "果宝Official");
    track.durationSeconds = 236;
    const chosen = chooseAutomaticLyrics(track, [
      { provider: "qq", id: "dj", title: "无情画", artist: "DJ阿智", album: "", durationSeconds: 165, synced: false },
      { provider: "qq", id: "studio", title: "无情画", artist: "王唯旖", album: "", durationSeconds: 325, synced: false },
      { provider: "qq", id: "cover", title: "无情画", artist: "缘为冰", album: "", durationSeconds: 230, synced: false },
      { provider: "qq", id: "slow", title: "无情画0.8X", artist: "缘为冰", album: "", durationSeconds: 245, synced: false },
    ]);
    expect(chosen?.id).toBe("cover");
  });

  it("consensus fallback allows cover duration drift beyond the strict scoring window", () => {
    const track = biliTrack("DJ！愿为你放下~万千的荣华~", "果宝Official");
    track.durationSeconds = 236;
    const chosen = chooseAutomaticLyrics(track, [
      { provider: "qq", id: "dj", title: "无情画", artist: "DJ阿智", album: "", durationSeconds: 165, synced: false },
      { provider: "qq", id: "drifted", title: "无情画", artist: "缘为冰", album: "", durationSeconds: 214, synced: false },
      { provider: "qq", id: "studio", title: "无情画", artist: "王唯旖", album: "", durationSeconds: 325, synced: false },
    ]);
    expect(chosen?.id).toBe("drifted");
  });

  it("consensus fallback rejects mixed candidate titles below two thirds", () => {
    const track = biliTrack("DJ！愿为你放下~万千的荣华~", "果宝Official");
    track.durationSeconds = 236;
    const chosen = chooseAutomaticLyrics(track, [
      { provider: "qq", id: "a1", title: "无情画", artist: "甲", album: "", durationSeconds: 230, synced: false },
      { provider: "qq", id: "a2", title: "无情画", artist: "乙", album: "", durationSeconds: 236, synced: false },
      { provider: "qq", id: "a3", title: "无情画", artist: "丙", album: "", durationSeconds: 240, synced: false },
      { provider: "qq", id: "b1", title: "愿为你放下 万千的荣华", artist: "丁", album: "", durationSeconds: 22, synced: false },
      { provider: "qq", id: "b2", title: "愿为你放下 万千的荣华", artist: "戊", album: "", durationSeconds: 61, synced: false },
    ]);
    expect(chosen).toBeUndefined();
  });

  it("consensus fallback rejects a consistent title when no version is within the cover window", () => {
    const track = biliTrack("DJ！愿为你放下~万千的荣华~", "果宝Official");
    track.durationSeconds = 236;
    const chosen = chooseAutomaticLyrics(track, [
      { provider: "qq", id: "c1", title: "无情画", artist: "甲", album: "", durationSeconds: 130, synced: false },
      { provider: "qq", id: "c2", title: "无情画", artist: "乙", album: "", durationSeconds: 320, synced: false },
      { provider: "qq", id: "c3", title: "无情画", artist: "丙", album: "", durationSeconds: 325, synced: false },
    ]);
    expect(chosen).toBeUndefined();
  });

  it("does not treat missing artist or duration as matching evidence", () => {
    const track = biliTrack("😈是不是嘛，对不对嘛！！！", "小芙ProMax");
    track.durationSeconds = 199;
    expect(
      chooseAutomaticLyrics(track, [
        candidate("netease", "broken-metadata", "是不是嘛 对不对嘛", "", 0),
      ]),
    ).toBeUndefined();
  });

  it("uses a single-source title consensus when the video title is only a lyric hook", () => {
    const track = biliTrack("😈是不是嘛，对不对嘛！！！", "小芙ProMax");
    track.durationSeconds = 199;
    const candidates: LyricCandidate[] = [
      candidate("netease", "ne-jingwei", "精卫", "30年前，50年后", 176.181),
      candidate("netease", "ne-duet", "泡泡（对唱）", "老番茄 / 牛佳钰", 177.333),
      candidate("netease", "ne-paopao", "泡泡", "牛佳钰", 217.333),
      candidate("netease", "ne-hey-kong", "Hey Kong (Live)", "KEY.L刘聪", 243.124),
      candidate("netease", "ne-qiangwei", "蔷薇", "丁丁", 215.65),
      candidate("netease", "ne-guai-dao", "帮帮我，怪盗小姐！", "奥莉安多幻想曲", 185.909),
      candidate("netease", "ne-chuanshuo", "我只是个传说", "小沈阳", 186.093),
      candidate("netease", "ne-wanju", "玩具", "4444 / 不要杀死我的爱", 215.04),
      candidate("qq", "qq-261904721", "泡泡", "牛佳钰", 217),
      candidate("qq", "qq-714391933", "泡泡 (是不是嘛 对不对嘛)", "高姗姗", 77),
      candidate("qq", "qq-717850694", "是不是嘛对不对嘛", "TF", 88),
      candidate("qq", "qq-263588615", "泡泡", "牛佳钰", 206),
      candidate("qq", "qq-275912279", "泡泡", "牛佳钰 / Chemino", 252),
      candidate("qq", "qq-713473427", "泡泡", "Suxiao", 206),
      candidate("qq", "qq-713270851", "是不是嘛 对不对嘛", "小糖", 175),
      candidate("qq", "qq-337952473", "泡泡", "牛佳钰", 87),
    ];
    expect(rankAutomaticLyrics(track, candidates).map((item) => item.id)).toEqual([
      "qq-263588615",
      "qq-713473427",
      "qq-261904721",
    ]);
    expect(chooseAutomaticLyrics(track, candidates)?.title).toBe("泡泡");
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
