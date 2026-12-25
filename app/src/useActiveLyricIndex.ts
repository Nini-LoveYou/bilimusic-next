import { useEffect, useRef, useState } from "react";
import { findActiveLyric, type LyricLine } from "./lyrics";
import { playbackClock, usePlayerStore } from "./playerStore";

/**
 * 歌词当前句索引。
 *
 * store 的 currentTime 由 timeupdate 驱动（约 250ms 一次），直接用它切句会比真实
 * 音频晚最多一拍。这里在每次渲染读取 audio.currentTime，并用 rAF 逐帧检测换句
 * 边界，只在句号变化时触发一次重渲染；与桌面歌词窗使用同一个实时时钟，两边换句同步。
 * previewTime 传入拖动进度时的预览时间，优先使用。
 */
export function useActiveLyricIndex(
  lines: LyricLine[] | null | undefined,
  enabled: boolean,
  previewTime: number | null = null,
) {
  const currentTime = usePlayerStore((state) => state.currentTime);
  const [, forceTick] = useState(0);
  const usable = Boolean(enabled && lines && lines.length > 0);
  const activeIndex = usable && lines
    ? findActiveLyric(lines, previewTime ?? playbackClock(currentTime))
    : -1;
  const activeIndexRef = useRef(activeIndex);
  activeIndexRef.current = activeIndex;

  useEffect(() => {
    if (!usable || !lines || previewTime !== null) return;
    if (
      typeof window === "undefined" ||
      typeof window.requestAnimationFrame !== "function"
    ) {
      return;
    }
    let frame = 0;
    const tick = () => {
      const time = playbackClock(usePlayerStore.getState().currentTime);
      const next = findActiveLyric(lines, time);
      if (next !== activeIndexRef.current) {
        forceTick((value) => value + 1);
      }
      frame = window.requestAnimationFrame(tick);
    };
    frame = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(frame);
  }, [lines, previewTime, usable]);

  return activeIndex;
}
