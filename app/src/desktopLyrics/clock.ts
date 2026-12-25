//
// 桌面歌词窗用「锚点 + 单调时钟」推算当前时间：主窗口每秒推送一帧快照，
// 两帧之间靠 requestAnimationFrame 插值。快照时间偶尔会因采样 / 传输抖动
// 比插值时钟略晚（小幅回跳），若直接采用，刚跨过切句时间点后会被拉回上一句，
// 表现为旧歌词又闪一下。这里对同曲播放中的小幅回跳保持时钟单调；
// 拖动进度、切歌、暂停中定位等真实跳变仍然立即生效。

export interface LyricClockAnchor {
  time: number;
  receivedAt: number;
  playing: boolean;
  trackId: string;
}

/** 小于这个幅度的回跳视为快照抖动，不当作拖动进度（秒）。 */
export const LYRIC_CLOCK_BACKWARD_TOLERANCE_SECONDS = 0.35;

export interface LyricClockSample {
  time: number;
  playing: boolean;
  trackId: string;
}

/** 收到新快照时更新锚点，返回实际采用的锚点。 */
export function syncLyricAnchor(
  previous: LyricClockAnchor,
  next: LyricClockSample,
  now: number,
): LyricClockAnchor {
  const anchor: LyricClockAnchor = {
    time: next.time,
    receivedAt: now,
    playing: next.playing,
    trackId: next.trackId,
  };
  if (!previous.trackId || previous.trackId !== next.trackId) return anchor;
  // 暂停中两端都不走时，任何时间变化都是用户拖动 / 定位，立即采用。
  if (!previous.playing && !next.playing) return anchor;
  const elapsed = Math.max(0, (now - previous.receivedAt) / 1000);
  const predicted = previous.time + (previous.playing ? elapsed : 0);
  const drift = next.time - predicted;
  if (drift < 0 && drift > -LYRIC_CLOCK_BACKWARD_TOLERANCE_SECONDS) {
    anchor.time = predicted;
  }
  return anchor;
}

/** 锚点 + 经过时间得到当前推算播放时间（秒）。 */
export function lyricClockTime(anchor: LyricClockAnchor, now: number): number {
  const elapsed = anchor.playing ? Math.max(0, now - anchor.receivedAt) / 1000 : 0;
  return anchor.time + elapsed;
}
