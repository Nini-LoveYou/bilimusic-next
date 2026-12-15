// v1.0 ｜ 2026-12-15 ｜ 沉浸式播放页视频画面：muted video 跟随音频主时钟，解码出帧后才淡入

import { memo, useEffect, useRef, useState } from "react";
import { playbackClock, usePlayerStore } from "../playerStore";

interface SyncedVideoProps {
  src: string;
  onReady: () => void;
  onFailed: (message: string) => void;
}

// 目标未缓冲时强制 seek 的冷却：避免对着没下载到的区间反复发 Range 请求。
const SEEK_COOLDOWN_MS = 4500;

function hasBufferedTarget(buffered: TimeRanges, target: number) {
  for (let index = 0; index < buffered.length; index++) {
    if (buffered.start(index) <= target && target + 0.15 <= buffered.end(index)) return true;
  }
  return false;
}

export const SyncedVideo = memo(function SyncedVideo({
  src,
  onReady,
  onFailed,
}: SyncedVideoProps) {
  const ref = useRef<HTMLVideoElement>(null);
  const [visible, setVisible] = useState(false);
  const callbacks = useRef({ onReady, onFailed });
  callbacks.current = { onReady, onFailed };

  useEffect(() => {
    const video = ref.current;
    if (!video) return;
    let disposed = false;
    let revealed = false;
    let previousTime = playbackClock();
    let previousCheck = performance.now();
    let lastUnbufferedSeek = -Infinity;
    let frameCallback: number | undefined;
    let startupFrames = 0;

    const reveal = () => {
      if (revealed || disposed) return;
      revealed = true;
      setVisible(true);
      callbacks.current.onReady();
    };
    // 海报盖着时直接淡入会闪黑帧：等真正解码出两帧再露出画面。
    const waitForFrame = () => {
      if (frameCallback !== undefined) return;
      if (typeof video.requestVideoFrameCallback !== "function") {
        reveal();
        return;
      }
      frameCallback = video.requestVideoFrameCallback(() => {
        frameCallback = undefined;
        if (disposed) return;
        startupFrames += 1;
        if (startupFrames >= 2) reveal();
        else waitForFrame();
      });
    };

    const sync = (force = false) => {
      if (disposed || video.error) return;
      if (document.hidden) {
        if (!video.paused) video.pause();
        return;
      }
      const playing = usePlayerStore.getState().isPlaying;
      const time = playbackClock();
      const now = performance.now();
      const elapsed = (now - previousCheck) / 1000;
      const change = time - previousTime;
      const jumped = change < -1 || change > elapsed + 1;
      previousTime = time;
      previousCheck = now;
      if (video.readyState < 1 || video.seeking) return;
      if (!playing && !video.paused) video.pause();
      const ready = video.readyState >= 2;
      const target = Math.max(0, time);
      const drift = target - video.currentTime;
      const distance = Math.abs(drift);
      const buffered = ready && distance > 2 && hasBufferedTarget(video.buffered, target);
      const forced =
        ready && playing && distance > 3 && !buffered && now - lastUnbufferedSeek >= SEEK_COOLDOWN_MS;
      if (distance > 0.2 && (force || jumped || (ready && !playing) || buffered || forced)) {
        video.currentTime = target;
        if (forced) lastUnbufferedSeek = now;
      } else if (ready) {
        // 小漂移用倍速悄悄追，不 seek 就不发新的 Range 请求。
        video.playbackRate = Math.abs(drift) < 0.12 ? 1 : drift > 2 ? 1.18 : drift > 0 ? 1.06 : 0.94;
        if (playing && video.paused) void video.play().catch(() => {});
      }
      if (!revealed && ready && !video.seeking) waitForFrame();
    };

    const failed = () => {
      if (disposed) return;
      const code = video.error?.code;
      callbacks.current.onFailed(
        code === 3
          ? "视频解码失败，已退回封面"
          : code === 4
            ? "视频线路或编码不可用，已退回封面"
            : "视频加载失败，已退回封面",
      );
    };
    const ready = () => sync();
    const events = ["loadedmetadata", "loadeddata", "canplay", "playing", "seeked"];
    for (const event of events) video.addEventListener(event, ready);
    video.addEventListener("error", failed);
    const visibility = () => sync(true);
    document.addEventListener("visibilitychange", visibility);
    video.src = src;
    video.load();
    sync(true);
    const timer = window.setInterval(ready, 250);
    const unsubscribe = usePlayerStore.subscribe((state, previous) => {
      if (state.isPlaying !== previous.isPlaying) sync(true);
    });
    return () => {
      disposed = true;
      window.clearInterval(timer);
      if (frameCallback !== undefined) video.cancelVideoFrameCallback(frameCallback);
      unsubscribe();
      document.removeEventListener("visibilitychange", visibility);
      for (const event of events) video.removeEventListener(event, ready);
      video.removeEventListener("error", failed);
      video.pause();
      video.removeAttribute("src");
      video.load();
    };
  }, [src]);

  return (
    <video
      ref={ref}
      className={`now-playing-video${visible ? " is-ready" : ""}`}
      muted
      playsInline
      preload="auto"
      aria-label="音乐视频画面"
    />
  );
});