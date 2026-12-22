import type { LyricLine } from "./lyrics";
import type { SubtitleLine } from "./lyricsOnline";

const MIN_MATCHED_LINES = 3;
const INLIER_WINDOW_MS = 400;
const MIN_INLIER_SHARE = 0.8;
const MAX_MAD_MS = 300;
const MAX_OFFSET_MS = 60_000;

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
