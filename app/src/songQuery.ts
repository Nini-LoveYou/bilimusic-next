// v1.0 ｜ 2026-12-15 ｜ 歌名/歌手清洗与歌词查询序列：B 站长怪标题 → 核心歌名 + 真歌手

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

function bracketInner(match: string, groups: string[]) {
  return groups.find((group) => typeof group === "string") ?? match;
}

/** 剥「在…录音棚大声听」营销前缀：惰性匹配须吃到短语尾（大声听），否则残留污染歌手候选。 */
function stripMarketingPrefix(text: string) {
  return text
    .replace(/在[^《》「」]{0,24}?大声听\s*/g, "")
    .replace(/在[^《》「」]{0,24}?录音棚\s*/g, "");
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

export function cleanSongTitle(raw: string) {
  const { base, versions } = splitVersions(raw);
  const coreMatch = base.match(/《([^》]+)》|「([^」]+)」|“([^”]+)”/);
  // 无《》核心时剩余括注（【UP主】/【翻唱】等）一律剥掉，否则整串搜必 miss。
  let core = coreMatch
    ? (coreMatch[1] ?? coreMatch[2] ?? coreMatch[3])
    : base.replace(BRACKETS, " ");
  // 无括注核心时的营销前缀短语（「在…录音棚大声听」这类）。
  core = stripMarketingPrefix(core);
  const trailing = core.match(/[\s\-–—](live|cover|翻唱|伴奏|remix|acoustic|inst\.?|instrumental)$/i);
  if (trailing) {
    versions.push(trailing[1].toLowerCase());
    core = core.slice(0, trailing.index);
  }
  core = core.replace(/^[\s\-–—|/、,，]+|[\s\-–—|/、,，]+$/g, "").trim();
  return { core: core || raw.trim(), versions };
}

/** 从标题抽真歌手：核心前一段 / 核心后「- 歌手」/ 「歌手 - 歌名」三种模式。 */
export function extractArtist(raw: string) {
  // 先剥括注与营销前缀：否则【Hi-res】里的连字符会被当成「- 歌手」分隔符（抽出 "res】"）。
  const { base } = splitVersions(raw);
  const plain = stripMarketingPrefix(base).replace(BRACKETS, " ");
  const okArtist = (candidate: string) =>
    candidate.length > 0 &&
    candidate.length <= 24 &&
    !/[\[\]【】（）()]/.test(candidate) &&
    !MARKETING_BRACKET.test(candidate) &&
    !VERSION_WORDS.test(candidate);
  const coreIndex = plain.search(/《|「|“/);
  if (coreIndex > 0) {
    const left = plain.slice(0, coreIndex);
    const tokens = left.split(/[\s\-–—|/、,，]+/).filter(Boolean);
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
  const { core } = cleanSongTitle(track.title);
  const queries: SongQuery[] = [];
  const push = (title: string, artist: string) => {
    if (!title) return;
    if (queries.some((query) => query.title === title && query.artist === artist)) return;
    queries.push({ title, artist });
  };
  if (track.source === "local") {
    push(core, track.artist);
    push(core, "");
    push(track.title, track.artist);
  } else {
    push(core, extractArtist(track.title));
    push(core, "");
    push(track.title, track.artist);
  }
  return queries;
}
