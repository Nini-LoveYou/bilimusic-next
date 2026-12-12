// v1.0 ｜ 2026-12-12 ｜ 从剪贴板文本识别 B 站视频编号与分享链接

export interface BilibiliShareVideo {
  kind: "video";
  bvid: string;
  page: number;
}

export interface BilibiliShareShortLink {
  kind: "shortlink";
  url: string;
}

export type BilibiliShareTarget = BilibiliShareVideo | BilibiliShareShortLink;

const shortLinkPattern = /https?:\/\/(?:b23\.tv|bili2233\.cn)\/[0-9A-Za-z]+/i;
const videoUrlPattern =
  /https?:\/\/(?:www\.|m\.)?bilibili\.com\/video\/(BV[0-9A-Za-z]+)(\?[A-Za-z0-9=&%_.~:+-]*)?/i;
const bareBvidPattern = /BV1[0-9A-Za-z]{9}/;

function parsePage(url: string) {
  try {
    const page = Number(new URL(url).searchParams.get("p"));
    return Number.isInteger(page) && page > 0 ? page : 1;
  } catch {
    return 1;
  }
}

export function parseBilibiliVideoUrl(url: string): BilibiliShareVideo | null {
  const match = videoUrlPattern.exec(url);
  if (!match) return null;
  return { kind: "video", bvid: match[1], page: parsePage(match[0]) };
}

export function detectBilibiliShare(text: string): BilibiliShareTarget | null {
  const value = text.trim();
  if (!value) return null;

  const video = parseBilibiliVideoUrl(value);
  if (video) return video;

  const shortLink = shortLinkPattern.exec(value);
  if (shortLink) return { kind: "shortlink", url: shortLink[0] };

  const bareBvid = bareBvidPattern.exec(value);
  if (bareBvid) return { kind: "video", bvid: bareBvid[0], page: 1 };

  return null;
}
