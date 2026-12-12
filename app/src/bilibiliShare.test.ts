import { describe, expect, it } from "vitest";
import { detectBilibiliShare, parseBilibiliVideoUrl } from "./bilibiliShare";

describe("parseBilibiliVideoUrl", () => {
  it("读取视频链接与分 P", () => {
    expect(
      parseBilibiliVideoUrl("https://www.bilibili.com/video/BV1q4FTeBEMj?p=3&share_source=copy"),
    ).toEqual({ kind: "video", bvid: "BV1q4FTeBEMj", page: 3 });
  });

  it("移动端链接默认第一 P", () => {
    expect(parseBilibiliVideoUrl("https://m.bilibili.com/video/BV1q4FTeBEMj")).toEqual({
      kind: "video",
      bvid: "BV1q4FTeBEMj",
      page: 1,
    });
  });

  it("忽略分 P 参数异常值", () => {
    expect(
      parseBilibiliVideoUrl("https://www.bilibili.com/video/BV1q4FTeBEMj?p=0"),
    ).toMatchObject({ page: 1 });
  });

  it("非视频链接返回空", () => {
    expect(parseBilibiliVideoUrl("https://space.bilibili.com/1234")).toBeNull();
  });
});

describe("detectBilibiliShare", () => {
  it("识别分享文案里的完整链接", () => {
    expect(
      detectBilibiliShare("【周杰伦 夜曲-哔哩哔哩】 https://www.bilibili.com/video/BV1q4FTeBEMj?p=2"),
    ).toEqual({ kind: "video", bvid: "BV1q4FTeBEMj", page: 2 });
  });

  it("识别短链并交给后端展开", () => {
    expect(detectBilibiliShare("【标题-哔哩哔哩】 https://b23.tv/aBc1234")).toEqual({
      kind: "shortlink",
      url: "https://b23.tv/aBc1234",
    });
  });

  it("识别裸 BV 号", () => {
    expect(detectBilibiliShare("BV1q4FTeBEMj")).toEqual({
      kind: "video",
      bvid: "BV1q4FTeBEMj",
      page: 1,
    });
  });

  it("普通文本返回空", () => {
    expect(detectBilibiliShare("今天下午三点开会")).toBeNull();
    expect(detectBilibiliShare("BV1")).toBeNull();
    expect(detectBilibiliShare("")).toBeNull();
  });
});
