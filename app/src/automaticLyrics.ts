import type { LyricCandidate } from "./lyricsOnline";
import type { PlayerTrack } from "./playerStore";
import { cleanSongTitle, extractArtist, songTitleCandidates } from "./songQuery";

/** 归一化：去空白、括注与常见标点，小写；用于标题/歌手比对。 */
export function normalizeName(raw: string) {
  return raw
    .toLowerCase()
    .replace(/[（(【\[].*?[)）】\]]/g, "")
    // 《》「」『』包的是核心歌名，只剥壳保留内容，否则「完全一致」永远不成立。
    .replace(/[《》「」『』]/g, "")
    .replace(/[\s\u3000\-–—_·.,，!！?？'"“”~～〜丨｜|]/g, "");
}

const PROVIDER_RANK: Record<LyricCandidate["provider"], number> = { qq: 0, netease: 1, lrclib: 2 };
const CONSENSUS_MIN_COUNT = 3;
/** 翻唱/切片常和原曲差几秒到几十秒；兜底档只认候选最接近的一条，并给比主档更宽的时长窗。 */
const CONSENSUS_MIN_TOLERANCE_SECONDS = 30;
const CONSENSUS_TOLERANCE_RATIO = 0.15;
/** 同名 + 带时间轴的旧兜底也必须有时长上限，否则会把 3 分多钟的曲目配到 3 分半的陌生同名歌。 */
const TITLE_FALLBACK_MIN_TOLERANCE_SECONDS = 30;
const TITLE_FALLBACK_TOLERANCE_RATIO = 0.2;

type ConsensusRow = { candidate: LyricCandidate; diff: number; order: number };

/** 候选歌名至少 3 条且占 2/3 以上时，取出时长落在兜底窗内的候选。 */
function consensusRows(
  track: PlayerTrack,
  candidates: LyricCandidate[],
  tolerance: number,
): ConsensusRow[] {
  const groups = new Map<string, LyricCandidate[]>();
  let considered = 0;
  for (const candidate of candidates) {
    if (candidate.durationSeconds <= 0) continue;
    const key = normalizeName(candidate.title);
    if (!key) continue;
    considered += 1;
    const group = groups.get(key);
    if (group) group.push(candidate);
    else groups.set(key, [candidate]);
  }
  let dominant: LyricCandidate[] = [];
  for (const group of groups.values()) {
    if (group.length > dominant.length) dominant = group;
  }
  if (dominant.length < CONSENSUS_MIN_COUNT || dominant.length * 3 < considered * 2) {
    return [];
  }
  const rows: ConsensusRow[] = [];
  for (let order = 0; order < dominant.length; order += 1) {
    const candidate = dominant[order];
    const diff = Math.abs(candidate.durationSeconds - track.durationSeconds);
    if (diff <= tolerance) rows.push({ candidate, diff, order });
  }
  return rows;
}

/**
 * 标题里没有歌名（如「DJ！+ 一句歌词」）时标题闸门给不出任何信号。
 * 先保留原来的全源 2/3 共识，再按源分别看 2/3 共识：不同源的无关结果
 * 不该稀释一个源内部的一致结果，只有该源自身也足够集中时才用时长短兜底。
 */
function pickByConsensus(
  track: PlayerTrack,
  candidates: LyricCandidate[],
): LyricCandidate[] {
  if (track.durationSeconds <= 0) return [];
  const tolerance = Math.max(
    CONSENSUS_MIN_TOLERANCE_SECONDS,
    track.durationSeconds * CONSENSUS_TOLERANCE_RATIO,
  );
  const byKey = new Map<string, ConsensusRow>();
  const collect = (rows: ConsensusRow[]) => {
    for (const row of rows) {
      byKey.set(`${row.candidate.provider}:${row.candidate.id}`, row);
    }
  };
  collect(consensusRows(track, candidates, tolerance));
  const byProvider = new Map<LyricCandidate["provider"], LyricCandidate[]>();
  for (const candidate of candidates) {
    const list = byProvider.get(candidate.provider);
    if (list) list.push(candidate);
    else byProvider.set(candidate.provider, [candidate]);
  }
  for (const providerCandidates of byProvider.values()) {
    collect(consensusRows(track, providerCandidates, tolerance));
  }
  const rows = [...byKey.values()];
  rows.sort(
    (left, right) =>
      left.diff - right.diff ||
      Number(right.candidate.synced) - Number(left.candidate.synced) ||
      PROVIDER_RANK[left.candidate.provider] - PROVIDER_RANK[right.candidate.provider] ||
      left.order - right.order,
  );
  return rows.map((row) => row.candidate);
}

/** 返回同一档里所有合格候选（按分数、源优先级、原顺序），供逐条取词失败时换下一条。 */
export function rankAutomaticLyrics(
  track: PlayerTrack,
  candidates: LyricCandidate[],
): LyricCandidate[] {
  // 查询会多路尝试候选标题，打分对任一候选标题命中都算；不能让一个解析错的核心歌名独占判断。
  const cleanedTitle = cleanSongTitle(track.title);
  const titleVariants = Array.from(
    new Set(songTitleCandidates(track.title).map(normalizeName).filter(Boolean)),
  );
  // B 站 metadata 歌手是 UP 主，不能当信用；用标题抽出的真歌手（杨丞琳这类）。
  const artist = normalizeName(
    track.source === "bilibili" ? extractArtist(track.title) : track.artist,
  );
  const trackVersions = cleanedTitle.versions;
  const eligible: Array<{ candidate: LyricCandidate; score: number; order: number }> = [];
  for (let order = 0; order < candidates.length; order += 1) {
    const candidate = candidates[order];
    const candidateTitle = normalizeName(candidate.title);
    const candidateArtist = normalizeName(candidate.artist);
    const artistHit =
      artist.length > 1 &&
      (candidateArtist === artist ||
        candidateArtist.includes(artist) ||
        artist.includes(candidateArtist));
    // 单字歌名（《圆》）允许包含命中，但必须歌手确认，防单字撞词误配。
    const titleHit = titleVariants.some(
      (variant) =>
        candidateTitle === variant ||
        (variant.length > 1 && candidateTitle.includes(variant)) ||
        (candidateTitle.length > 1 && variant.includes(candidateTitle)) ||
        (candidateTitle.length === 1 && artistHit && variant.includes(candidateTitle)),
    );
    if (!titleHit) continue;
    const bothKnown = track.durationSeconds > 0 && candidate.durationSeconds > 0;
    const diff = Math.abs(candidate.durationSeconds - track.durationSeconds);
    const exactTitle = titleVariants.includes(candidateTitle);
    // 歌手确认或歌名精确命中时容差放宽（翻唱常多/少几秒前奏尾奏，时长天然不齐）。
    const tolerance = artistHit || exactTitle
      ? Math.max(30, track.durationSeconds * 0.15)
      : Math.max(15, track.durationSeconds * 0.08);
    if (bothKnown && diff > tolerance) continue;
    // 歌手确认 + 标题包含 = 强信号，升档到精确档；裸包含仍是弱信号。
    let score =
      exactTitle || (artistHit && titleVariants.some((variant) => variant.includes(candidateTitle)))
        ? 4
        : 2;
    // 空歌手不是“完全一致”：接口缺字段时不能靠 "" === "" 凑出强匹配分。
    if (artist && candidateArtist === artist) score += 3;
    else if (artist && candidateArtist.includes(artist)) score += 1;
    if (bothKnown) score += diff <= 3 ? 3 : diff <= 10 ? 1 : 0;
    // 翻唱常比原曲多/少几秒前奏：精确歌名在宽松翻唱窗内给 1 分佐证，够到 5 分门槛。
    if (exactTitle && bothKnown) score += 1;
    if (candidate.synced) score += 1;
    // 版本冲突（live/翻唱/伴奏…不对称）降权：词可能同但演绎不同，宁可选更贴的。
    const candidateVersions = cleanSongTitle(candidate.title).versions;
    const conflict =
      trackVersions.some((version) => !candidateVersions.includes(version)) ||
      candidateVersions.some((version) => !trackVersions.includes(version));
    if (conflict) score -= 2;
    if (score >= 5) eligible.push({ candidate, score, order });
  }
  // 仅标题命中不够：至少再加一项佐证（歌手/时长/时间轴）。
  // 同分按源优先级 qq > netease > lrclib，再按源返回顺序，保证结果稳定。
  if (eligible.length > 0) {
    eligible.sort(
      (left, right) =>
        right.score - left.score ||
        PROVIDER_RANK[left.candidate.provider] - PROVIDER_RANK[right.candidate.provider] ||
        left.order - right.order,
    );
    return eligible.map((entry) => entry.candidate);
  }
  // 兜底档：翻唱/直播切片歌手时长全对不上时，歌名完全一致 + 带时间轴仍给词；
  // 同名不同曲的风险靠时长差排序兜着，取最接近的一条，同差按源优先级。
  const fallbackRows: Array<{
    candidate: LyricCandidate;
    diff: number;
    rank: number;
    order: number;
  }> = [];
  const fallbackTolerance = Math.max(
    TITLE_FALLBACK_MIN_TOLERANCE_SECONDS,
    track.durationSeconds * TITLE_FALLBACK_TOLERANCE_RATIO,
  );
  for (let order = 0; order < candidates.length; order += 1) {
    const candidate = candidates[order];
    if (!candidate.synced || !titleVariants.includes(normalizeName(candidate.title))) continue;
    if (track.durationSeconds <= 0 || candidate.durationSeconds <= 0) continue;
    const diff = Math.abs(candidate.durationSeconds - track.durationSeconds);
    if (diff > fallbackTolerance) continue;
    fallbackRows.push({ candidate, diff, rank: PROVIDER_RANK[candidate.provider], order });
  }
  if (fallbackRows.length > 0) {
    fallbackRows.sort(
      (left, right) => left.diff - right.diff || left.rank - right.rank || left.order - right.order,
    );
    return fallbackRows.map((entry) => entry.candidate);
  }
  // 没有任何候选过分数线时才启用歌名共识兜底；它在全源或单个源内部高度一致时生效。
  // 这样标题本身是歌词、附近又有同名不同曲的结果时，仍能靠搜索源的共识找到真正的歌。
  return pickByConsensus(track, candidates);
}

export function chooseAutomaticLyrics(
  track: PlayerTrack,
  candidates: LyricCandidate[],
): LyricCandidate | undefined {
  return rankAutomaticLyrics(track, candidates)[0];
}
