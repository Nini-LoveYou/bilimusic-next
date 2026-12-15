// v2.0 ｜ 2026-12-15 ｜ 歌词编排：本地 LRC/内嵌 → B 站字幕 → 存库 → 在线自动匹配；抽屉与沉浸页共用

import { invoke } from "@tauri-apps/api/core";
import { useEffect, useMemo, useRef, useState } from "react";
import { chooseAutomaticLyrics } from "./automaticLyrics";
import { reportError } from "./errorReporting";
import { parseLrc, type ParsedLyrics } from "./lyrics";
import {
  fetchOnlineLyrics,
  getBiliSubtitleLines,
  getBiliSubtitles,
  searchOnlineLyrics,
  type SubtitleChoice,
} from "./lyricsOnline";
import { useLyricsStore, type SavedTrackLyrics } from "./lyricsStore";
import { usePlayerStore } from "./playerStore";
import { buildLyricQueries } from "./songQuery";

export interface LoadedLyrics extends ParsedLyrics {
  source: string;
}

export type LyricsKind = "local" | "subtitle" | "match" | "manual" | null;

interface LyricsResponse {
  source: string;
  text: string;
}

const SUBTITLE_LANG_KEY = "bilimusic-lyrics-subtitle-lang";

/** 编排诊断：debug 控制台不一定转 frontend info，落盘到 frontend-errors.log 供直接读取。 */
function trace(message: string, data?: Record<string, unknown>) {
  const line = data ? `${message} ${JSON.stringify(data)}` : message;
  console.info("[lyrics]", line);
  void invoke("log_frontend_error", {
    entry: { at: Date.now(), kind: "lyrics-trace", message: line },
  }).catch(() => {});
}

function preferredSubtitleLanguage(choices: SubtitleChoice[]) {
  const stored = localStorage.getItem(SUBTITLE_LANG_KEY);
  const storedChoice = choices.find((choice) => choice.language === stored);
  // AI 字幕不默认显示：全局偏好也只认非 AI；AI 只能按曲目显式选。
  if (storedChoice && !storedChoice.ai) return storedChoice.language;
  return (
    choices.find((choice) => choice.language === "zh" && !choice.ai)?.language ??
    choices.find((choice) => !choice.ai)?.language ??
    ""
  );
}

function savedToLyrics(saved: SavedTrackLyrics): LoadedLyrics {
  return { ...parseLrc(saved.rawText), source: `${saved.title} · ${saved.artist}` };
}

/**
 * 当前曲目的歌词与来源。优先级：手动挑选 > B 站字幕 > 自动匹配存库 > 现场自动匹配；
 * 本地曲目先读同名 LRC / 内嵌，读不到再走自动匹配。`enabled` 为 false 时不发请求。
 */
export function useTrackLyrics(enabled: boolean) {
  const currentTrack = usePlayerStore(
    (state) => state.queue[state.currentIndex] ?? null,
  );
  const saved = useLyricsStore((state) =>
    currentTrack ? state.saved[currentTrack.id] : undefined,
  );
  const langOverride = useLyricsStore((state) =>
    currentTrack ? state.subtitleLang[currentTrack.id] : undefined,
  );
  const biasMs = useLyricsStore((state) =>
    currentTrack ? (state.bias[currentTrack.id] ?? 0) : 0,
  );
  const [lyrics, setLyrics] = useState<LoadedLyrics | null>(null);
  const [kind, setKind] = useState<LyricsKind>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [subtitleChoices, setSubtitleChoices] = useState<SubtitleChoice[]>([]);
  const [subtitleLanguage, setSubtitleLanguage] = useState("");
  const localCache = useRef(new Map<string, LoadedLyrics | null>());
  const subtitleCache = useRef(new Map<string, SubtitleChoice[]>());
  const attempted = useRef(new Set<string>());
  const inFlight = useRef(new Set<string>());
  const requestRef = useRef(0);

  const trackId = currentTrack?.id ?? "";

  useEffect(() => {
    if (!enabled) return;
    const track = currentTrack;
    const request = ++requestRef.current;
    const alive = () => request === requestRef.current;
    trace("resolve start", {
      id: track?.id,
      source: track?.source,
      savedKind: saved?.kind ?? null,
      langOverride: langOverride ?? null,
      enabled,
    });
    if (!track) {
      setLyrics(null);
      setKind(null);
      setLoading(false);
      setError("");
      setSubtitleChoices([]);
      setSubtitleLanguage("");
      return;
    }
    setLoading(true);
    setError("");

    const applySaved = (entry: SavedTrackLyrics, nextKind: LyricsKind, guard = alive) => {
      if (!guard()) return;
      setLyrics(savedToLyrics(entry));
      setKind(nextKind);
      setLoading(false);
    };
    const applyNone = (guard = alive) => {
      if (!guard()) return;
      setLyrics(null);
      setKind(null);
      setLoading(false);
    };

    const autoMatch = async () => {
      // 搜索期间 effect 可能因队列对象换引用而重跑：inFlight 去重、attempted 只记完成态，
      // 结果落地按曲目 id 比对而非 effect token，避免在途匹配被误杀成「无歌词」。
      if (inFlight.current.has(track.id)) {
        trace("autoMatch skip: in-flight", { id: track.id });
        return;
      }
      if (attempted.current.has(track.id)) {
        trace("autoMatch skip: attempted", { id: track.id });
        applyNone();
        return;
      }
      trace("autoMatch enter", { id: track.id });
      inFlight.current.add(track.id);
      const startId = track.id;
      const stillCurrent = () => {
        const state = usePlayerStore.getState();
        return (state.queue[state.currentIndex] ?? null)?.id === startId;
      };
      try {
        let chosen = undefined as ReturnType<typeof chooseAutomaticLyrics>;
        for (const query of buildLyricQueries(track)) {
          const candidates = await searchOnlineLyrics(
            query.title,
            query.artist,
            track.durationSeconds,
          );
          if (!stillCurrent()) return;
          chosen = chooseAutomaticLyrics(track, candidates);
          trace("auto query", {
            query,
            candidates: candidates.length,
            chosen: chosen?.title ?? null,
          });
          if (chosen) break;
        }
        if (!chosen) {
          trace("auto match none", { title: track.title });
          attempted.current.add(startId);
          applyNone(stillCurrent);
          return;
        }
        const fetched = await fetchOnlineLyrics(chosen.provider, chosen.id);
        if (!stillCurrent()) return;
        if (!fetched.text.trim()) {
          attempted.current.add(startId);
          applyNone(stillCurrent);
          return;
        }
        // 网络往返期间用户可能手动选过：手动选择永远不被自动匹配覆盖。
        const existing = useLyricsStore.getState().saved[track.id];
        if (existing?.kind === "manual") {
          applySaved(existing, "manual", stillCurrent);
          return;
        }
        const entry: SavedTrackLyrics = {
          kind: "auto",
          provider: chosen.provider,
          candidateId: chosen.id,
          title: chosen.title,
          artist: chosen.artist,
          rawText: fetched.text,
          savedAt: Date.now(),
        };
        useLyricsStore.getState().save(track.id, entry);
        applySaved(entry, "match", stillCurrent);
      } catch (reason) {
        if (!stillCurrent()) return;
        reportError("lyrics-match", reason);
        attempted.current.add(startId);
        applyNone(stillCurrent);
      } finally {
        inFlight.current.delete(startId);
      }
    };

    const resolve = async () => {
      // 手动挑选对所有来源最优先：用户选过的词不该被字幕或匹配顶掉。
      if (saved?.kind === "manual") {
        setSubtitleChoices([]);
        applySaved(saved, "manual");
        return;
      }
      if (track.source === "local") {
        setSubtitleChoices([]);
        const path = track.localPath ?? "";
        const cached = path ? localCache.current.get(path) : undefined;
        if (cached !== undefined) {
          if (!alive()) return;
          setLyrics(cached);
          setKind(cached ? "local" : null);
          setLoading(false);
          if (!cached) void autoMatch();
          return;
        }
        try {
          const result = path
            ? await invoke<LyricsResponse | null>("read_local_lyrics", { path })
            : null;
          if (!alive()) return;
          const next = result?.text
            ? { ...parseLrc(result.text), source: result.source }
            : null;
          if (path) localCache.current.set(path, next);
          if (next) {
            setLyrics(next);
            setKind("local");
            setLoading(false);
            return;
          }
        } catch (reason) {
          if (!alive()) return;
          reportError("lyrics-load", reason);
        }
        await autoMatch();
        return;
      }

      // B 站曲目：原生字幕优先，其次存库/自动匹配（手动挑选已在入口处理）。
      const bvid = track.bilibili?.bvid ?? "";
      const cid = track.bilibili?.cid ?? 0;
      let choices: SubtitleChoice[] = [];
      if (bvid && cid > 0) {
        const cacheKey = `${bvid}:${cid}`;
        const cachedChoices = subtitleCache.current.get(cacheKey);
        if (cachedChoices) {
          choices = cachedChoices;
        } else {
          try {
            choices = await getBiliSubtitles(bvid, cid);
            subtitleCache.current.set(cacheKey, choices);
          } catch (reason) {
            reportError("lyrics-subtitles", reason);
            choices = [];
          }
        }
      }
      if (!alive()) return;
      setSubtitleChoices(choices);
      const language =
        langOverride === "off" ? "" : langOverride || preferredSubtitleLanguage(choices);
      trace("subtitle branch", { choices: choices.length, language });
      setSubtitleLanguage(language);
      if (language) {
        try {
          const lines = await getBiliSubtitleLines(bvid, cid, language);
          if (!alive()) return;
          if (lines.length > 0) {
            const label =
              choices.find((choice) => choice.language === language)?.label ?? language;
            setLyrics({
              synced: true,
              lines: lines.map((line) => ({ time: line.from, text: line.text })),
              source: `B站字幕 · ${label}`,
            });
            setKind("subtitle");
            setLoading(false);
            return;
          }
        } catch (reason) {
          if (!alive()) return;
          reportError("lyrics-subtitle-lines", reason);
        }
      }
      if (saved) {
        trace("resolve via saved", { kind: saved.kind });
        applySaved(saved, "match");
        return;
      }
      trace("resolve -> autoMatch", { id: track.id });
      await autoMatch();
    };

    void resolve();
    return () => {
      requestRef.current += 1;
    };
  }, [enabled, currentTrack, saved, langOverride, trackId]);

  const selectSubtitleLanguage = (language: string) => {
    if (!trackId) return;
    localStorage.setItem(SUBTITLE_LANG_KEY, language);
    useLyricsStore.getState().setSubtitleLang(trackId, language);
  };

  const adjustBias = (deltaMs: number) => {
    if (trackId) useLyricsStore.getState().adjustBias(trackId, deltaMs);
  };
  const resetBias = () => {
    if (trackId) useLyricsStore.getState().resetBias(trackId);
  };

  // 偏移只作用于显示与定位：存库/字幕原文不动，正=歌词延后、负=提前。
  const displayLyrics = useMemo(() => {
    if (!lyrics || biasMs === 0) return lyrics;
    const shift = biasMs / 1000;
    return {
      ...lyrics,
      lines: lyrics.lines.map((line) =>
        line.time < 0 ? line : { ...line, time: Math.max(0, line.time + shift) },
      ),
    };
  }, [lyrics, biasMs]);

  // 字幕只覆盖前段时提示尾部缺口（>60s 才算缺口，正常器乐 outro 不提示）。
  const duration = usePlayerStore((state) => state.duration);
  const progress = usePlayerStore((state) => state.currentTime);
  let notice = "";
  if (kind === "subtitle" && lyrics && lyrics.lines.length > 0) {
    const last = lyrics.lines[lyrics.lines.length - 1];
    if (duration > 0 && duration - last.time > 60 && progress > last.time + 1) {
      const safe = Math.floor(last.time);
      notice = `当前字幕只加载到 ${Math.floor(safe / 60)}:${String(safe % 60).padStart(2, "0")}`;
    }
  }

  return {
    lyrics: displayLyrics,
    loading,
    error,
    kind,
    subtitleChoices,
    subtitleLanguage,
    selectSubtitleLanguage,
    notice,
    biasMs,
    adjustBias,
    resetBias,
  };
}
