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

/**
 * 标题里没有歌名（如「DJ！+ 一句歌词」）时标题闸门给不出任何信号。
 * 只有候选歌名高度集中（至少 3 条且占 2/3 以上）时，才用时长最近的版本兜底；混杂结果不猜。
 */
function pickByConsensus(
  track: PlayerTrack,
  candidates: LyricCandidate[],
): LyricCandidate | undefined {
  if (track.durationSeconds <= 0) return undefined;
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
    return undefined;
  }
  const tolerance = Math.max(
    CONSENSUS_MIN_TOLERANCE_SECONDS,
    track.durationSeconds * CONSENSUS_TOLERANCE_RATIO,
  );
  let best: LyricCandidate | undefined;
  let bestDiff = Number.POSITIVE_INFINITY;
  let bestSynced = false;
  let bestRank = 9;
  for (const candidate of dominant) {
    const diff = Math.abs(candidate.durationSeconds - track.durationSeconds);
    if (diff > tolerance) continue;
    const rank = PROVIDER_RANK[candidate.provider];
    if (
      diff < bestDiff ||
      (diff === bestDiff &&
        ((candidate.synced && !bestSynced) ||
          (candidate.synced === bestSynced && rank < bestRank)))
    ) {
      best = candidate;
      bestDiff = diff;
      bestSynced = candidate.synced;
      bestRank = rank;
    }
  }
  return best;
}

export function chooseAutomaticLyrics(
  track: PlayerTrack,
  candidates: LyricCandidate[],
): LyricCandidate | undefined {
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
  let best: LyricCandidate | undefined;
  let bestScore = 0;
  let sawTitleHit = false;
  for (const candidate of candidates) {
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
    sawTitleHit = true;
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
    if (candidateArtist === artist) score += 3;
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
    const providerRank = PROVIDER_RANK[candidate.provider];
    const bestRank = best ? PROVIDER_RANK[best.provider] : 9;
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
  const fallbackTolerance = Math.max(
    TITLE_FALLBACK_MIN_TOLERANCE_SECONDS,
    track.durationSeconds * TITLE_FALLBACK_TOLERANCE_RATIO,
  );
  for (const candidate of candidates) {
    if (!candidate.synced || !titleVariants.includes(normalizeName(candidate.title))) continue;
    if (track.durationSeconds <= 0 || candidate.durationSeconds <= 0) continue;
    const diff = Math.abs(candidate.durationSeconds - track.durationSeconds);
    if (diff > fallbackTolerance) continue;
    const rank = PROVIDER_RANK[candidate.provider];
    if (diff < fallbackDiff || (diff === fallbackDiff && rank < fallbackRank)) {
      fallback = candidate;
      fallbackDiff = diff;
      fallbackRank = rank;
    }
  }
  if (fallback) return fallback;
  // 标题已经能对上一些候选时，只信标题；共识兜底仅用于标题完全没有信息的歌（如歌词当标题）。
  return sawTitleHit ? undefined : pickByConsensus(track, candidates);
}
