import type { LyricLine } from "../lyrics";

//
// 桌面歌词当前句的单行滚动：不循环、不回头。
// 一句歌词的持续时间由下一句开始时间决定（最后一句用歌曲总时长兜底），
// 放不下的长句在这段时间内线性从头滚到末尾，下一句开始时刚好滚完。

/** 最后一句没有下一句、也没有可用总时长时的兜底展示时长（秒）。 */
export const FALLBACK_LAST_LINE_SECONDS = 4;

/** 内容比可视区宽的溢出像素；放得下或减少动态效果时返回 null（居中静止）。 */
export function computeMarqueeShift(
  contentWidth: number,
  availableWidth: number,
  reducedMotion: boolean,
): number | null {
  if (reducedMotion || availableWidth <= 0 || contentWidth <= availableWidth + 1) {
    return null;
  }
  return Math.ceil(contentWidth - availableWidth);
}

export interface LyricLineSpan {
  start: number;
  end: number;
}

/** 当前句的持续时间窗口：从本句时间戳到下一句时间戳（末句到歌曲结束）。 */
export function lyricLineSpan(
  lines: LyricLine[],
  index: number,
  duration: number,
): LyricLineSpan | null {
  const line = lines[index];
  if (!line) return null;
  const start = line.time;
  const next = index + 1 < lines.length ? lines[index + 1] : null;
  let end = next
    ? next.time
    : duration > start
      ? duration
      : start + FALLBACK_LAST_LINE_SECONDS;
  if (!Number.isFinite(end) || end <= start) {
    end = start + FALLBACK_LAST_LINE_SECONDS;
  }
  return { start, end };
}

/** 0–1 的线性滚动进度，到下一句时间戳时恰好为 1。 */
export function lyricLineProgress(time: number, start: number, end: number): number {
  if (!(end > start)) return 1;
  return Math.min(1, Math.max(0, (time - start) / (end - start)));
}
