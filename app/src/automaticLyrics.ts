// v1.0 ｜ 2026-12-15 ｜ 在线歌词自动选择：标题/歌手/时长打分，宁缺勿错

import type { LyricCandidate } from "./lyricsOnline";
import type { PlayerTrack } from "./playerStore";

/** 归一化：去空白、括注与常见标点，小写；用于标题/歌手比对。 */
export function normalizeName(raw: string) {
  return raw
    .toLowerCase()
    .replace(/[（(【\[].*?[)）】\]]/g, "")
    .replace(/[\s\u3000\-–—_·.,，!！?？'"“”]/g, "");
}

/** 搜索查询序列：原标题优先，其次去掉括注的干净标题。 */
export function lyricQueries(track: PlayerTrack) {
  const queries = [track.title];
  const stripped = track.title.replace(/[（(【\[].*?[)）】\]]/g, "").trim();
  if (stripped && stripped !== track.title) queries.push(stripped);
  return queries;
}

export function chooseAutomaticLyrics(
  track: PlayerTrack,
  candidates: LyricCandidate[],
): LyricCandidate | undefined {
  const title = normalizeName(track.title);
  const artist = normalizeName(track.artist);
  let best: LyricCandidate | undefined;
  let bestScore = 0;
  for (const candidate of candidates) {
    const candidateTitle = normalizeName(candidate.title);
    const candidateArtist = normalizeName(candidate.artist);
    const titleHit =
      candidateTitle === title ||
      (title.length > 1 && candidateTitle.includes(title)) ||
      (candidateTitle.length > 1 && title.includes(candidateTitle));
    if (!titleHit) continue;
    const bothKnown = track.durationSeconds > 0 && candidate.durationSeconds > 0;
    const diff = Math.abs(candidate.durationSeconds - track.durationSeconds);
    // 长视频容差按比例放宽（参照 licpp：max(15, 8%)）。
    if (bothKnown && diff > Math.max(15, track.durationSeconds * 0.08)) continue;
    let score = candidateTitle === title ? 4 : 2;
    if (candidateArtist === artist) score += 3;
    else if (artist && candidateArtist.includes(artist)) score += 1;
    if (bothKnown) score += diff <= 3 ? 3 : diff <= 10 ? 1 : 0;
    if (candidate.synced) score += 1;
    const providerRank = { qq: 0, netease: 1, lrclib: 2 }[candidate.provider];
    const bestRank = best ? { qq: 0, netease: 1, lrclib: 2 }[best.provider] : 9;
    // 同分按源优先级 qq > netease > lrclib，保证结果稳定不随返回顺序抖。
    if (score > bestScore || (score === bestScore && providerRank < bestRank)) {
      best = candidate;
      bestScore = score;
    }
  }
  // 仅标题命中不够：至少再加一项佐证（歌手/时长/时间轴）。
  return bestScore >= 5 ? best : undefined;
}
