// v1.0 ｜ 2026-12-15 ｜ 在线歌词自动选择：标题/歌手/时长打分，宁缺勿错

import type { LyricCandidate } from "./lyricsOnline";
import type { PlayerTrack } from "./playerStore";
import { cleanSongTitle, extractArtist } from "./songQuery";

/** 归一化：去空白、括注与常见标点，小写；用于标题/歌手比对。 */
export function normalizeName(raw: string) {
  return raw
    .toLowerCase()
    .replace(/[（(【\[].*?[)）】\]]/g, "")
    // 《》「」包的是核心歌名，只剥壳保留内容，否则「完全一致」永远不成立。
    .replace(/[《》「」]/g, "")
    .replace(/[\s\u3000\-–—_·.,，!！?？'"“”]/g, "");
}

export function chooseAutomaticLyrics(
  track: PlayerTrack,
  candidates: LyricCandidate[],
): LyricCandidate | undefined {
  const title = normalizeName(track.title);
  // B 站 metadata 歌手是 UP 主，不能当信用；用标题抽出的真歌手（杨丞琳这类）。
  const artist = normalizeName(
    track.source === "bilibili" ? extractArtist(track.title) : track.artist,
  );
  const trackVersions = cleanSongTitle(track.title).versions;
  let best: LyricCandidate | undefined;
  let bestScore = 0;
  for (const candidate of candidates) {
    const candidateTitle = normalizeName(candidate.title);
    const candidateArtist = normalizeName(candidate.artist);
    const artistHit =
      artist.length > 1 &&
      (candidateArtist === artist ||
        candidateArtist.includes(artist) ||
        artist.includes(candidateArtist));
    // 单字歌名（《圆》）允许包含命中，但必须歌手确认，防单字撞词误配。
    const titleHit =
      candidateTitle === title ||
      (title.length > 1 && candidateTitle.includes(title)) ||
      (candidateTitle.length > 1 && title.includes(candidateTitle)) ||
      (candidateTitle.length === 1 && artistHit && title.includes(candidateTitle));
    if (!titleHit) continue;
    const bothKnown = track.durationSeconds > 0 && candidate.durationSeconds > 0;
    const diff = Math.abs(candidate.durationSeconds - track.durationSeconds);
    // 歌手确认时容差放宽（录播/翻唱常含 intro/outro，时长天然不齐）。
    const tolerance = artistHit
      ? Math.max(30, track.durationSeconds * 0.15)
      : Math.max(15, track.durationSeconds * 0.08);
    if (bothKnown && diff > tolerance) continue;
    // 歌手确认 + 标题包含 = 强信号，升档到精确档；裸包含仍是弱信号。
    let score = candidateTitle === title || (artistHit && title.includes(candidateTitle)) ? 4 : 2;
    if (candidateArtist === artist) score += 3;
    else if (artist && candidateArtist.includes(artist)) score += 1;
    if (bothKnown) score += diff <= 3 ? 3 : diff <= 10 ? 1 : 0;
    if (candidate.synced) score += 1;
    // 版本冲突（live/翻唱/伴奏…不对称）降权：词可能同但演绎不同，宁可选更贴的。
    const candidateVersions = cleanSongTitle(candidate.title).versions;
    const conflict =
      trackVersions.some((version) => !candidateVersions.includes(version)) ||
      candidateVersions.some((version) => !trackVersions.includes(version));
    if (conflict) score -= 2;
    const providerRank = { qq: 0, netease: 1, lrclib: 2 }[candidate.provider];
    const bestRank = best ? { qq: 0, netease: 1, lrclib: 2 }[best.provider] : 9;
    // 同分按源优先级 qq > netease > lrclib，保证结果稳定不随返回顺序抖。
    if (score > bestScore || (score === bestScore && providerRank < bestRank)) {
      best = candidate;
      bestScore = score;
    }
  }
  // 仅标题命中不够：至少再加一项佐证（歌手/时长/时间轴）。
  if (bestScore >= 5) return best;
  // 兜底档：翻唱/直播切片歌手时长全对不上时，歌名完全一致 + 带时间轴仍给词；
  // 同名不同曲的风险靠时长差排序兜着，取最接近的一条，同差按源优先级。
  let fallback: LyricCandidate | undefined;
  let fallbackDiff = Number.POSITIVE_INFINITY;
  let fallbackRank = 9;
  for (const candidate of candidates) {
    if (!candidate.synced || normalizeName(candidate.title) !== title) continue;
    const diff =
      track.durationSeconds > 0 && candidate.durationSeconds > 0
        ? Math.abs(candidate.durationSeconds - track.durationSeconds)
        : Number.POSITIVE_INFINITY;
    const rank = { qq: 0, netease: 1, lrclib: 2 }[candidate.provider];
    if (diff < fallbackDiff || (diff === fallbackDiff && rank < fallbackRank)) {
      fallback = candidate;
      fallbackDiff = diff;
      fallbackRank = rank;
    }
  }
  return fallback;
}
