// v1.0 ｜ 2026-12-12 ｜ 退场动画：浮层先淡出再卸载，页面切换先淡出再换内容

import { useEffect, useRef, useState } from "react";

/** 浮层退场时长，对应 App.css 中各 `*-out` 关键帧。 */
export const EXIT_MS = 190;

/** 页面切换的淡出时长；加上进场 0.28s 后总时长约 0.39s，比原先只有进场的 0.42s 略快。 */
export const VIEW_EXIT_MS = 110;

/**
 * 条件挂载的浮层用：关闭时先保持挂载并把 `exiting` 置为 true，
 * 让 CSS 播放退场动画，动画结束后再真正卸载。
 */
export function useExitPresence(open: boolean, exitMs: number = EXIT_MS) {
  const [mounted, setMounted] = useState(open);
  const timer = useRef<number | null>(null);

  useEffect(() => {
    if (timer.current !== null) {
      window.clearTimeout(timer.current);
      timer.current = null;
    }
    if (open) {
      setMounted(true);
      return;
    }
    if (!mounted) return;
    timer.current = window.setTimeout(() => {
      timer.current = null;
      setMounted(false);
    }, exitMs);
    return () => {
      if (timer.current !== null) {
        window.clearTimeout(timer.current);
        timer.current = null;
      }
    };
  }, [open, exitMs, mounted]);

  return { mounted, exiting: mounted && !open };
}

/**
 * 页面切换用：内容比 `value` 慢一拍，等待期间继续渲染旧内容并给出 `exiting`，
 * 旧内容淡出后 `held` 才跟上新值，新内容再走自己的进场动画。
 */
export function useHoldForExit<T>(value: T, holdMs: number = VIEW_EXIT_MS) {
  const [held, setHeld] = useState(value);
  const timer = useRef<number | null>(null);

  useEffect(() => {
    if (Object.is(value, held)) {
      if (timer.current !== null) {
        window.clearTimeout(timer.current);
        timer.current = null;
      }
      return;
    }
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => {
      timer.current = null;
      setHeld(value);
    }, holdMs);
    return () => {
      if (timer.current !== null) {
        window.clearTimeout(timer.current);
        timer.current = null;
      }
    };
  }, [value, held, holdMs]);

  return { held, exiting: !Object.is(held, value) };
}

/**
 * 关闭弹窗时状态会被立刻清空，退场期间就没内容可画了。
 * 这里把最后一个非空值留住，卸载完成后再无人引用即可被回收。
 */
export function useHeldValue<T>(value: T | null | undefined): T | null {
  const held = useRef<T | null>(value ?? null);
  if (value !== null && value !== undefined) held.current = value;
  return value ?? held.current;
}
