import type { LyricLine } from "./lyrics";
import type { SubtitleLine } from "./lyricsOnline";

const MIN_MATCHED_LINES = 3;
const INLIER_WINDOW_MS = 400;
const MIN_INLIER_SHARE = 0.8;
const MAX_MAD_MS = 300;
const MAX_OFFSET_MS = 60_000;
const RHYTHM_TOLERANCE_SECONDS = 0.8;
const RHYTHM_GRID_SECONDS = 0.05;
const RHYTHM_PEAK_EXCLUSION_SECONDS = 2;
const RHYTHM_MIN_MATCHES = 4;
const RHYTHM_MIN_MATCH_SHARE = 0.6;
const RHYTHM_MIN_MARGIN = 2;
const RHYTHM_MIN_MARGIN_SHARE = 0.1;
const RHYTHM_MAX_MAD_SECONDS = 0.35;
const RHYTHM_MAX_SUBTITLE_RATIO = 3;

/** 字幕与 LRC 对行时只比文字：去空白、标点与符号，统一全半角与大小写。 */
export function normalizeAlignText(raw: string) {
  return raw
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[\s\p{P}\p{S}]+/gu, "");
}

function median(values: number[]) {
  const sorted = [...values].sort((left, right) => left - right);
  const middle = sorted.length >> 1;
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

/**
 * 用 B 站字幕行时间校正在线 LRC 的统一偏移。只配文字归一化后完全相同的行，
 * 按出现顺序贪心一一对应（重复副歌也会依次配对）；返回毫秒偏移（正=歌词延后）。
 * 配对不足 3 句、差值离散 / 离群超过两成、MAD 超过 300ms 或偏移超过 ±60 秒时返回 null。
 */
export function offsetFromSubtitles(
  lyrics: LyricLine[],
  subtitles: SubtitleLine[],
): number | null {
  const subtitleRows = subtitles
    .filter((line) => Number.isFinite(line.from) && line.from >= 0)
    .map((line) => ({ from: line.from, text: normalizeAlignText(line.text) }))
    .filter((line) => line.text.length > 0)
    .sort((left, right) => left.from - right.from);
  if (subtitleRows.length === 0) return null;

  let cursor = 0;
  const diffs: number[] = [];
  const orderedLyrics = [...lyrics].sort((left, right) => left.time - right.time);
  for (const lyric of orderedLyrics) {
    if (!Number.isFinite(lyric.time) || lyric.time < 0) continue;
    const text = normalizeAlignText(lyric.text);
    if (!text) continue;
    let found = -1;
    for (let index = cursor; index < subtitleRows.length; index += 1) {
      if (subtitleRows[index].text === text) {
        found = index;
        break;
      }
    }
    if (found < 0) continue;
    diffs.push((subtitleRows[found].from - lyric.time) * 1000);
    cursor = found + 1;
  }

  if (diffs.length < MIN_MATCHED_LINES) return null;
  const medianDiff = median(diffs);
  if (!Number.isFinite(medianDiff) || Math.abs(medianDiff) > MAX_OFFSET_MS) return null;
  const inlierShare =
    diffs.filter((diff) => Math.abs(diff - medianDiff) <= INLIER_WINDOW_MS).length / diffs.length;
  if (inlierShare < MIN_INLIER_SHARE) return null;
  const mad = median(diffs.map((diff) => Math.abs(diff - medianDiff)));
  if (mad > MAX_MAD_MS) return null;
  return Math.round(medianDiff);
}

function nearestStart(sortedStarts: number[], target: number) {
  let low = 0;
  let high = sortedStarts.length - 1;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (sortedStarts[middle] < target) low = middle + 1;
    else high = middle;
  }
  let best = sortedStarts[low];
  if (low > 0 && Math.abs(sortedStarts[low - 1] - target) < Math.abs(best - target)) {
    best = sortedStarts[low - 1];
  }
  return best;
}

/**
 * AI 字幕常是谐音错字、繁简混用、把一句拆成多个短 cue，逐字配对会零命中；
 * 但字幕 cue 的起句节奏仍跟着真实人声。这里不看文字、只用行起点：
 * 在 ±60s 内扫偏移，统计每句 LRC 起点在 ±0.8s 内能否找到字幕起点；
 * 要求至少 4 句且 ≥60% 命中、明显高于 ±2s 外的最优偏移（≥max(2, 10%)），
 * 用命中残差中位数精修，残差 MAD ≤0.35s 才返回（正=歌词延后）。
 */
export function offsetFromSubtitleRhythm(
  lyrics: LyricLine[],
  subtitles: SubtitleLine[],
): number | null {
  const lyricTimes = [
    ...new Set(
      lyrics
        .filter(
          (line) =>
            Number.isFinite(line.time) &&
            line.time >= 0 &&
            normalizeAlignText(line.text).length > 0,
        )
        .map((line) => line.time),
    ),
  ].sort((left, right) => left - right);
  const subtitleStarts = subtitles
    .filter(
      (line) =>
        Number.isFinite(line.from) &&
        line.from >= 0 &&
        normalizeAlignText(line.text).length > 0,
    )
    .map((line) => line.from)
    .sort((left, right) => left - right);
  if (
    lyricTimes.length < RHYTHM_MIN_MATCHES ||
    subtitleStarts.length < 2 ||
    subtitleStarts.length > lyricTimes.length * RHYTHM_MAX_SUBTITLE_RATIO
  ) {
    return null;
  }

  const residualsAt = (delta: number) => {
    const residuals: number[] = [];
    for (const time of lyricTimes) {
      const target = time + delta;
      const residual = nearestStart(subtitleStarts, target) - target;
      if (Math.abs(residual) <= RHYTHM_TOLERANCE_SECONDS) residuals.push(residual);
    }
    return residuals;
  };

  const maxOffsetSeconds = MAX_OFFSET_MS / 1000;
  const steps = Math.round(maxOffsetSeconds / RHYTHM_GRID_SECONDS);
  let bestHits = 0;
  let bestDelta = 0;
  let bestResiduals: number[] = [];
  for (let index = -steps; index <= steps; index += 1) {
    const delta = index * RHYTHM_GRID_SECONDS;
    const residuals = residualsAt(delta);
    if (residuals.length > bestHits) {
      bestHits = residuals.length;
      bestDelta = delta;
      bestResiduals = residuals;
    }
  }
  const requiredHits = Math.max(
    RHYTHM_MIN_MATCHES,
    Math.ceil(lyricTimes.length * RHYTHM_MIN_MATCH_SHARE),
  );
  if (bestHits < requiredHits) return null;

  let runnerUp = 0;
  for (let index = -steps; index <= steps; index += 1) {
    const delta = index * RHYTHM_GRID_SECONDS;
    if (Math.abs(delta - bestDelta) < RHYTHM_PEAK_EXCLUSION_SECONDS) continue;
    const hits = residualsAt(delta).length;
    if (hits > runnerUp) runnerUp = hits;
  }
  const requiredMargin = Math.max(
    RHYTHM_MIN_MARGIN,
    Math.ceil(lyricTimes.length * RHYTHM_MIN_MARGIN_SHARE),
  );
  if (bestHits - runnerUp < requiredMargin) return null;

  const refinement = median(bestResiduals);
  if (!Number.isFinite(refinement)) return null;
  const mad = median(bestResiduals.map((residual) => Math.abs(residual - refinement)));
  if (mad > RHYTHM_MAX_MAD_SECONDS) return null;
  const refinedDelta = bestDelta + refinement;
  if (Math.abs(refinedDelta) > maxOffsetSeconds + RHYTHM_GRID_SECONDS) return null;
  return Math.round(refinedDelta * 1000);
}
