// v1.0 ｜ 2026-12-15 ｜ 本地曲目歌词加载：歌词抽屉与沉浸式播放页共用

import { invoke } from "@tauri-apps/api/core";
import { useEffect, useRef, useState } from "react";
import { reportError } from "./errorReporting";
import { parseLrc, type ParsedLyrics } from "./lyrics";
import { usePlayerStore } from "./playerStore";

export interface LoadedLyrics extends ParsedLyrics {
  source: string;
}

interface LyricsResponse {
  source: string;
  text: string;
}

/**
 * 读取当前曲目的歌词（同名 LRC / 内嵌）。
 * `enabled` 为 false 时不发请求；同一路径的结果在组件生命周期内缓存。
 */
export function useTrackLyrics(enabled: boolean) {
  const currentTrack = usePlayerStore(
    (state) => state.queue[state.currentIndex] ?? null,
  );
  const cacheRef = useRef(new Map<string, LoadedLyrics | null>());
  const [lyrics, setLyrics] = useState<LoadedLyrics | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!enabled) return;
    const track = currentTrack;
    if (!track || track.source !== "local" || !track.localPath) {
      setLyrics(null);
      setLoading(false);
      setError("");
      return;
    }
    const path = track.localPath;
    const cached = cacheRef.current.get(path);
    if (cached !== undefined) {
      setLyrics(cached);
      setLoading(false);
      setError("");
      return;
    }

    let cancelled = false;
    setLyrics(null);
    setLoading(true);
    setError("");
    void invoke<LyricsResponse | null>("read_local_lyrics", { path })
      .then((result) => {
        if (cancelled) return;
        const next = result?.text
          ? { ...parseLrc(result.text), source: result.source }
          : null;
        cacheRef.current.set(path, next);
        setLyrics(next);
      })
      .catch((reason: unknown) => {
        if (cancelled) return;
        reportError("lyrics-load", reason);
        setError(
          typeof reason === "string"
            ? reason
            : reason instanceof Error
              ? reason.message
              : "读取歌词失败。",
        );
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [enabled, currentTrack]);

  return { lyrics, loading, error };
}