import type { PlayerTrack } from "./playerStore";

export interface SongQuery {
  title: string;
  artist: string;
}

/** 营销/音质/载体括注：整组丢弃，不参与歌名。 */
const MARKETING_BRACKET =
  /(hi-?res|无损|音质|4k|8k|纯享|纯音|录音棚|大声听|百万|豪装|官方|official|mv|audio|lyrics?|歌词|字幕|动态|滚动|ai)/i;
/** 版本词：剥出来存标签，匹配时冲突降权。 */
const VERSION_WORDS =
  /(live|cover|翻唱|伴奏|instrumental|inst\.?|remix|sped\s*up|slowed|remaster(?:ed)?|acoustic|unplugged|short|粤语|国语|mandarin|cantonese|dj|version|ver\.?)/i;

const BRACKETS = /【([^】]*)】|\[([^\]]*)\]|（([^）]*)）|\(([^)]*)\)/g;
const EDGE_NOISE =
  /^[\s\-–—|｜丨/、,，:：!！?？。.…]+|[\s\-–—|｜丨/、,，:：!！?？。.…]+$/g;
const MAX_TITLE_CANDIDATES = 4;

function bracketInner(match: string, groups: string[]) {
  return groups.find((group) => typeof group === "string") ?? match;
}

/** 剥「在…录音棚大声听」营销前缀：惰性匹配须吃到短语尾（大声听），否则残留污染歌手候选。 */
function stripMarketingPrefix(text: string) {
  return text
    .replace(/在[^《》「」]{0,24}?大声听\s*/g, "")
    .replace(/在[^《》「」]{0,24}?录音棚\s*/g, "");
}

function isDecorationTitle(text: string) {
  const rest = text
    .replace(
      /(?:纯享版?|完整版?|高清版?|超清版?|修复版?|重制版?|无损音质|无损|高音质|音质|现场版?|live|cover|翻唱版?|伴奏|纯音乐|remix|dj版?|mv|audio|歌词版?|字幕版?|动态歌词|滚动歌词|动态|滚动|原曲|音乐|歌曲|超燃|高燃|收藏级|剧场版|电影版|4k|8k|60帧|120帧)/gi,
      "",
    )
    .replace(/[\s\u3000!！?？。.…~～〜_\-–—|｜丨/／、,，:：()（）【】\[\]《》「」『』“”"']/g, "");
  return rest.length === 0;
}

/** 把一段标题残片清成可搜索的歌名：剥版本/营销括注、首尾分隔符和外层引号。 */
function tidyTitleCandidate(raw: string) {
  const { base } = splitVersions(raw);
  let text = stripMarketingPrefix(base).replace(BRACKETS, " ");
  const trailing = text.match(/[\s\-–—](live|cover|翻唱|伴奏|remix|acoustic|inst\.?|instrumental)$/i);
  if (trailing) text = text.slice(0, trailing.index);
  text = text.replace(EDGE_NOISE, "").trim();
  const wrapped = text.match(/^[《「『“‘]([^》」』”’]+)[》」』”’]$/);
  if (wrapped) text = wrapped[1].replace(EDGE_NOISE, "").trim();
  return text;
}

/** 剥营销括注、收集版本标签；《》/「」/“” 核心保留。 */
export function splitVersions(raw: string) {
  const versions: string[] = [];
  const base = raw.replace(BRACKETS, (match, ...rest: string[]) => {
    const inner = bracketInner(match, rest.slice(0, 4));
    if (MARKETING_BRACKET.test(inner)) return " ";
    const version = inner.match(VERSION_WORDS);
    if (version) {
      versions.push(version[1].toLowerCase());
      return " ";
    }
    return match;
  });
  return { base, versions };
}

function analyzeSongTitle(raw: string) {
  const { base, versions } = splitVersions(raw);
  // 优先《》歌名：标题常把歌词放在前面的引号里（“…”《歌名》），按最早出现会误取歌词。
  const coreMatch =
    base.match(/《([^》]+)》/) ??
    base.match(/「([^」]+)」/) ??
    base.match(/『([^』]+)』/) ??
    base.match(/“([^”]+)”/);
  // 无《》核心时剩余括注（【UP主】/【翻唱】等）一律剥掉，否则整串搜必 miss。
  let core = coreMatch ? coreMatch[1] : base.replace(BRACKETS, " ");
  let replacedBracket: string | undefined;
  // 《作品名》后面还跟着「真歌名 - 歌手」时，《》里只是动画/作品名，以带连字符尾随的标题为准。
  if (coreMatch) {
    const after = base.slice((coreMatch.index ?? 0) + coreMatch[0].length);
    const following = after.match(/^\s*([^\s\-–—/／|｜丨].+?)\s+[-–—]\s+\S/);
    const trailingTitle = following ? tidyTitleCandidate(following[1]) : "";
    if (trailingTitle && !isDecorationTitle(trailingTitle)) {
      replacedBracket = core.trim();
      core = trailingTitle;
    }
  }
  // 无括注核心时的营销前缀短语（「在…录音棚大声听」这类）。
  core = stripMarketingPrefix(core);
  const trailing = core.match(/[\s\-–—](live|cover|翻唱|伴奏|remix|acoustic|inst\.?|instrumental)$/i);
  if (trailing) {
    versions.push(trailing[1].toLowerCase());
    core = core.slice(0, trailing.index);
  }
  core = core.replace(EDGE_NOISE, "").trim();
  return { core: core || raw.trim(), versions, replacedBracket };
}

export function cleanSongTitle(raw: string) {
  const { core, versions } = analyzeSongTitle(raw);
  return { core, versions };
}

/**
 * 一个标题只认一个核心会漏：歌名可能在 《》/「」/『』 里、在《作品名》后面的「标题 - 歌手」里、
 * 在 丨/｜/| 分隔的段里，或在连字符两侧。这里按优先级保留最多 4 个候选标题（去重）。
 */
export function songTitleCandidates(raw: string): string[] {
  const titles: string[] = [];
  const seen = new Set<string>();
  const add = (text: string) => {
    if (titles.length >= MAX_TITLE_CANDIDATES) return;
    const cleaned = tidyTitleCandidate(text);
    if (!cleaned || isDecorationTitle(cleaned)) return;
    const key = cleaned.toLowerCase().replace(/[\s\u3000]+/g, " ");
    if (seen.has(key)) return;
    seen.add(key);
    titles.push(cleaned);
  };
  const primary = analyzeSongTitle(raw);
  add(primary.core);
  for (const match of raw.matchAll(/《([^》]+)》|「([^」]+)」|『([^』]+)』/g)) {
    const content = (match[1] ?? match[2] ?? match[3]).trim();
    if (content === primary.replacedBracket) continue;
    add(content);
  }
  const parts = raw
    .split(/[丨｜|]/)
    .map((part) => part.trim())
    .filter(Boolean);
  if (parts.length > 1) {
    for (const part of [...parts].reverse()) {
      if (/[《「『]/.test(part)) continue;
      const sides = part
        .split(/\s+[-–—]\s+/)
        .map((side) => side.trim())
        .filter(Boolean);
      if (sides.length > 1) {
        for (const side of [...sides].reverse()) add(side);
      } else {
        add(part);
      }
    }
  }
  if (!/[《「『“]/.test(raw)) {
    const sides = raw
      .split(/\s+[-–—]\s+/)
      .map((side) => side.trim())
      .filter(Boolean);
    if (sides.length > 1) {
      for (const side of [...sides].reverse()) add(side);
    }
  }
  return titles;
}

/** 从标题抽真歌手：核心前一段 / 核心后「- 歌手」/ 「歌手 - 歌名」三种模式。 */
export function extractArtist(raw: string) {
  // 先剥括注与营销前缀：否则【Hi-res】里的连字符会被当成「- 歌手」分隔符（抽出 "res】"）。
  const { base } = splitVersions(raw);
  const plain = stripMarketingPrefix(base).replace(BRACKETS, " ");
  const okArtist = (candidate: string) =>
    candidate.length > 0 &&
    candidate.length <= 24 &&
    /[\p{L}\p{N}]/u.test(candidate) &&
    !/[\[\]【】（）()《》「」『』“”‘’"']/.test(candidate) &&
    !MARKETING_BRACKET.test(candidate) &&
    !VERSION_WORDS.test(candidate);
  const coreIndex = plain.search(/《|「|“/);
  // 「完整版“歌词”《歌名》」前面的完整版/和声说明不是歌手，先跳过这段前缀；
  // 否则会拿它去搜，搜出一串同名但歌词完全不同的歌。
  const lyricBeforeSongName = /[“"][^”"]*[”"]\s*(?:《|「|『)/.test(plain);
  if (coreIndex > 0 && !lyricBeforeSongName) {
    const left = plain.slice(0, coreIndex);
    const tokens = left.split(/[\s\-–—|｜丨/、,，]+/).filter(Boolean);
    const candidate = tokens[tokens.length - 1];
    if (candidate && okArtist(candidate)) return candidate;
  }
  const tail = plain.match(/[-–—]\s*([^-–—]{1,30})\s*$/);
  if (tail) {
    const candidate = tail[1].trim();
    if (okArtist(candidate)) return candidate;
  }
  const head = plain.match(/^\s*([^-–—]{1,24})\s*[-–—]\s*\S/);
  if (head) {
    const candidate = head[1].trim();
    if (okArtist(candidate)) return candidate;
  }
  // 兜底：领首括注常是 UP 主/歌手名（【阿梓】连名带姓）。
  const leading = raw.match(/^【([^】]{1,24})】|^\[([^\]]{1,24})\]/);
  if (leading) {
    const candidate = (leading[1] ?? leading[2]).trim();
    if (okArtist(candidate)) return candidate;
  }
  return "";
}

/**
 * 查询序列：清洗歌名+真歌手 → 清洗歌名裸搜 → 原标题兜底（B 站兜底歌手位是 UP 主）。
 * 本地曲目 metadata 歌手可信，优先带歌手搜。
 */
export function buildLyricQueries(track: PlayerTrack): SongQuery[] {
  const titles = songTitleCandidates(track.title);
  const artist = track.source === "local" ? track.artist : extractArtist(track.title);
  const queries: SongQuery[] = [];
  const push = (title: string, artist: string) => {
    if (!title) return;
    if (queries.some((query) => query.title === title && query.artist === artist)) return;
    queries.push({ title, artist });
  };
  titles.forEach((title, index) => {
    if (artist && (index === 0 || track.source === "local")) push(title, artist);
    push(title, "");
  });
  push(track.title, track.artist);
  return queries;
}
