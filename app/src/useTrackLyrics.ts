import { invoke } from "@tauri-apps/api/core";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { rankAutomaticLyrics } from "./automaticLyrics";
import { reportError } from "./errorReporting";
import { offsetFromSubtitles, offsetFromSubtitleRhythm } from "./lyricsAlign";
import { parseLrc, type ParsedLyrics } from "./lyrics";
import {
  fetchOnlineLyrics,
  getBiliSubtitleLines,
  getBiliSubtitles,
  searchOnlineLyrics,
  type SubtitleChoice,
  type SubtitleLine,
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
const MAX_LYRICS_FETCH_ATTEMPTS = 6;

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
  const [aligning, setAligning] = useState(false);
  const localCache = useRef(new Map<string, LoadedLyrics | null>());
  const subtitleCache = useRef(new Map<string, SubtitleChoice[]>());
  const subtitleLineCache = useRef(new Map<string, SubtitleLine[]>());
  const attempted = useRef(new Set<string>());
  const inFlight = useRef(new Set<string>());
  const requestRef = useRef(0);

  const trackId = currentTrack?.id ?? "";

  useEffect(() => {
    setAligning(false);
  }, [trackId, enabled]);

  useEffect(() => {
    if (!enabled) return;
    const track = currentTrack;
    const request = ++requestRef.current;
    const alive = () => request === requestRef.current;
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
    const bvid = track.bilibili?.bvid ?? "";
    const cid = track.bilibili?.cid ?? 0;
    let loadedSubtitleChoices: SubtitleChoice[] = [];

    const loadSubtitleLines = async (language: string, report = true) => {
      if (!bvid || cid <= 0 || !language) return [] as SubtitleLine[];
      const cacheKey = `${bvid}:${cid}:${language}`;
      const cached = subtitleLineCache.current.get(cacheKey);
      if (cached !== undefined) return cached;
      try {
        const lines = await getBiliSubtitleLines(bvid, cid, language);
        subtitleLineCache.current.set(cacheKey, lines);
        return lines;
      } catch (reason) {
        if (report) reportError("lyrics-subtitle-lines", reason);
        return null;
      }
    };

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

    // 有 B 站字幕时，用字幕时间校正在线 LRC 的统一偏移；只在没有手动/已有偏移时写一次。
    const autoAlignFromSubtitles = (parsed: LoadedLyrics, choices: SubtitleChoice[]) => {
      if (track.source === "local" || !bvid || cid <= 0) return;
      if (!parsed.synced || parsed.lines.length < 3 || choices.length === 0) return;
      const store = useLyricsStore.getState();
      if (store.bias[track.id] !== undefined || store.biasSource[track.id]) return;
      const languages: string[] = [];
      const preferred = preferredSubtitleLanguage(choices);
      if (preferred) languages.push(preferred);
      for (const choice of choices) {
        if (!choice.ai && !languages.includes(choice.language)) languages.push(choice.language);
      }
      for (const choice of choices) {
        if (!languages.includes(choice.language)) languages.push(choice.language);
      }
      if (languages.length === 0) return;
      const startId = track.id;
      const baseLines = parsed.lines;
      void (async () => {
        for (const language of languages) {
          const lines = await loadSubtitleLines(language, false);
          if (!alive()) return;
          if (!lines || lines.length === 0) continue;
          const offset =
            offsetFromSubtitles(baseLines, lines) ?? offsetFromSubtitleRhythm(baseLines, lines);
          if (offset === null) continue;
          const latest = useLyricsStore.getState();
          if (latest.bias[startId] !== undefined || latest.biasSource[startId]) return;
          const player = usePlayerStore.getState();
          if ((player.queue[player.currentIndex] ?? null)?.id !== startId) return;
          latest.setBias(startId, offset, "auto");
          return;
        }
      })();
    };

    const autoMatch = async () => {
      // 搜索期间 effect 可能因队列对象换引用而重跑：inFlight 去重、attempted 只记完成态，
      // 结果落地按曲目 id 比对而非 effect token，避免在途匹配被误杀成「无歌词」。
      if (inFlight.current.has(track.id)) {
        return;
      }
      if (attempted.current.has(track.id)) {
        applyNone();
        return;
      }
      inFlight.current.add(track.id);
      const startId = track.id;
      const stillCurrent = () => {
        const state = usePlayerStore.getState();
        return (state.queue[state.currentIndex] ?? null)?.id === startId;
      };
      const tried = new Set<string>();
      const failedProviders = new Set<string>();
      let attempts = 0;
      try {
        for (const query of buildLyricQueries(track)) {
          const candidates = await searchOnlineLyrics(
            query.title,
            query.artist,
            track.durationSeconds,
          );
          if (!stillCurrent()) return;
          const pending = rankAutomaticLyrics(track, candidates).filter(
            (candidate) => !tried.has(`${candidate.provider}:${candidate.id}`),
          );
          while (pending.length > 0 && attempts < MAX_LYRICS_FETCH_ATTEMPTS) {
            // 网络往返期间用户可能手动选过：手动选择永远不被自动匹配覆盖。
            const existingBefore = useLyricsStore.getState().saved[track.id];
            if (existingBefore?.kind === "manual") {
              applySaved(existingBefore, "manual", stillCurrent);
              autoAlignFromSubtitles(savedToLyrics(existingBefore), loadedSubtitleChoices);
              return;
            }
            // 某个源刚取词失败时先换其它源试，别被同名源的一串候选拖住。
            let index = pending.findIndex((candidate) => !failedProviders.has(candidate.provider));
            if (index < 0) index = 0;
            const [chosen] = pending.splice(index, 1);
            const fetchKey = `${chosen.provider}:${chosen.id}`;
            if (tried.has(fetchKey)) continue;
            tried.add(fetchKey);
            attempts += 1;
            let fetched: { text: string };
            try {
              fetched = await fetchOnlineLyrics(chosen.provider, chosen.id);
            } catch (reason) {
              if (!stillCurrent()) return;
              reportError("lyrics-match", reason);
              failedProviders.add(chosen.provider);
              continue;
            }
            if (!stillCurrent()) return;
            if (!fetched.text.trim()) continue;
            const existing = useLyricsStore.getState().saved[track.id];
            if (existing?.kind === "manual") {
              applySaved(existing, "manual", stillCurrent);
              autoAlignFromSubtitles(savedToLyrics(existing), loadedSubtitleChoices);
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
            autoAlignFromSubtitles(savedToLyrics(entry), loadedSubtitleChoices);
            return;
          }
        }
        attempted.current.add(startId);
        applyNone(stillCurrent);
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
      const manualSaved = saved?.kind === "manual" ? saved : undefined;
      if (track.source === "local") {
        setSubtitleChoices([]);
        // 手动挑选对所有来源最优先：本地曲目也一样。
        if (manualSaved) {
          applySaved(manualSaved, "manual");
          return;
        }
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

      // B 站曲目：手动挑选 > 原生字幕 > 存库/自动匹配；字幕列表即使不显示也加载，供偏移校准参考。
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
      loadedSubtitleChoices = choices;
      const requestedLanguage =
        langOverride && langOverride !== "off"
          ? choices.find((choice) => choice.language === langOverride)?.language
          : undefined;
      const language =
        langOverride === "off" ? "" : requestedLanguage || preferredSubtitleLanguage(choices);
      if (manualSaved) {
        // 保持手动歌词原有的工具菜单表现：不因后台字幕多了语言下拉；字幕只用于偏移校准。
        setSubtitleChoices([]);
        setSubtitleLanguage(language);
        applySaved(manualSaved, "manual");
        autoAlignFromSubtitles(savedToLyrics(manualSaved), choices);
        return;
      }
      setSubtitleChoices(choices);
      setSubtitleLanguage(language);
      if (language) {
        const lines = await loadSubtitleLines(language);
        if (!alive()) return;
        if (lines && lines.length > 0) {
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
      }
      if (saved) {
        applySaved(saved, "match");
        autoAlignFromSubtitles(savedToLyrics(saved), choices);
        return;
      }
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

  const canAlign = Boolean(trackId && lyrics?.synced && lyrics.lines.length > 0);
  const beginAlign = useCallback(() => {
    if (canAlign) setAligning(true);
  }, [canAlign]);
  const cancelAlign = useCallback(() => setAligning(false), []);
  const alignLineAt = useCallback(
    (index: number) => {
      if (!trackId || !lyrics?.synced) return;
      const line = lyrics.lines[index];
      if (!line || line.time < 0) return;
      const current = usePlayerStore.getState().currentTime;
      const nextMs = Math.round(((current - line.time) * 1000) / 10) * 10;
      useLyricsStore.getState().setBias(trackId, nextMs, "manual");
      setAligning(false);
    },
    [trackId, lyrics],
  );

  const adjustBias = (deltaMs: number) => {
    if (!trackId) return;
    useLyricsStore.getState().adjustBias(trackId, deltaMs);
    setAligning(false);
  };
  const resetBias = () => {
    if (!trackId) return;
    useLyricsStore.getState().resetBias(trackId);
    setAligning(false);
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
    aligning,
    canAlign,
    beginAlign,
    cancelAlign,
    alignLineAt,
    adjustBias,
    resetBias,
  };
}
