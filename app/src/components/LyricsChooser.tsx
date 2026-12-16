// v1.0 ｜ 2026-12-15 ｜ 歌词挑选器：B 站字幕语言 + 在线候选手动选定存库

import { Fragment, useEffect, useRef, useState } from "react";
import { buildLyricQueries, cleanSongTitle } from "../songQuery";
import {
  fetchOnlineLyrics,
  searchOnlineLyrics,
  type LyricCandidate,
  type SubtitleChoice,
} from "../lyricsOnline";
import { useLyricsStore } from "../lyricsStore";
import type { PlayerTrack } from "../playerStore";
import { ModalOverlay } from "./ModalOverlay";

interface LyricsChooserProps {
  open: boolean;
  onClose: () => void;
  track: PlayerTrack | null;
  subtitleChoices: SubtitleChoice[];
  onSelectLanguage: (language: string) => void;
}

const PROVIDER_LABELS: Record<LyricCandidate["provider"], string> = {
  lrclib: "LRCLIB",
  netease: "网易云",
  qq: "QQ音乐",
};

function formatDuration(seconds: number) {
  if (!(seconds > 0)) return "--:--";
  const safe = Math.floor(seconds);
  return `${Math.floor(safe / 60)}:${String(safe % 60).padStart(2, "0")}`;
}

export function LyricsChooser({
  open,
  onClose,
  track,
  subtitleChoices,
  onSelectLanguage,
}: LyricsChooserProps) {
  const [candidates, setCandidates] = useState<LyricCandidate[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [busyId, setBusyId] = useState("");
  const [pickError, setPickError] = useState<{ key: string; message: string } | null>(null);
  const [queryText, setQueryText] = useState("");
  const pickErrorRef = useRef<HTMLParagraphElement | null>(null);

  useEffect(() => {
    if (!pickError) return;
    pickErrorRef.current?.scrollIntoView?.({ block: "nearest" });
  }, [pickError]);

  useEffect(() => {
    if (!open || !track) return;
    let cancelled = false;
    setLoading(true);
    setError("");
    setPickError(null);
    setCandidates([]);
    setQueryText(cleanSongTitle(track.title).core);
    const run = async () => {
      const seen = new Set<string>();
      const collected: LyricCandidate[] = [];
      try {
        for (const query of buildLyricQueries(track)) {
          const found = await searchOnlineLyrics(
            query.title,
            query.artist,
            track.durationSeconds,
          );
          if (cancelled) return;
          for (const candidate of found) {
            const key = `${candidate.provider}:${candidate.id}`;
            if (seen.has(key)) continue;
            seen.add(key);
            collected.push(candidate);
          }
        }
        if (!cancelled) setCandidates(collected);
      } catch (reason) {
        if (!cancelled) {
          setError(typeof reason === "string" ? reason : "搜索歌词失败，请稍后再试。");
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    void run();
    return () => {
      cancelled = true;
    };
  }, [open, track]);

  const submitManual = async () => {
    if (!track || !queryText.trim() || loading) return;
    setLoading(true);
    setError("");
    setPickError(null);
    try {
      const found = await searchOnlineLyrics(queryText.trim(), "", track.durationSeconds);
      setCandidates(found);
    } catch (reason) {
      setError(typeof reason === "string" ? reason : "搜索歌词失败，请稍后再试。");
    } finally {
      setLoading(false);
    }
  };

  const pickCandidate = async (candidate: LyricCandidate) => {
    if (!track || busyId) return;
    const key = `${candidate.provider}:${candidate.id}`;
    setBusyId(key);
    setError("");
    setPickError(null);
    try {
      const fetched = await fetchOnlineLyrics(candidate.provider, candidate.id);
      if (!fetched.text.trim()) {
        setPickError({ key, message: "这条候选没有歌词文本。" });
        return;
      }
      useLyricsStore.getState().save(track.id, {
        kind: "manual",
        provider: candidate.provider,
        candidateId: candidate.id,
        title: candidate.title,
        artist: candidate.artist,
        rawText: fetched.text,
        savedAt: Date.now(),
      });
      onClose();
    } catch (reason) {
      setPickError({
        key,
        message: typeof reason === "string" ? reason : "读取这条歌词失败。",
      });
    } finally {
      setBusyId("");
    }
  };

  return (
    <ModalOverlay open={open} className="lyrics-chooser-backdrop" onClose={onClose}>
      <div className="lyrics-chooser" role="dialog" aria-modal="true" aria-label="挑选歌词">
        <header className="lyrics-chooser-head">
          <div>
            <strong>挑选歌词</strong>
            <span>{track?.title ?? "当前曲目"}</span>
          </div>
          <button className="lyrics-chooser-close" type="button" aria-label="关闭" onClick={onClose}>
            ×
          </button>
        </header>
        <div className="lyrics-chooser-body">
          <form
            className="lyrics-chooser-search"
            onSubmit={(event) => {
              event.preventDefault();
              void submitManual();
            }}
          >
            <input
              value={queryText}
              onChange={(event) => setQueryText(event.target.value)}
              placeholder="歌名，或 歌手 - 歌名"
              aria-label="搜索歌词"
            />
            <button type="submit">搜索</button>
          </form>
          {subtitleChoices.length > 0 && (
            <section className="lyrics-chooser-group">
              <h3>B站字幕</h3>
              <button
                className="lyrics-chooser-row"
                type="button"
                onClick={() => {
                  onSelectLanguage("off");
                  onClose();
                }}
              >
                <strong>关闭字幕</strong>
                <span>不显示字幕，走在线匹配或本地歌词</span>
              </button>
              {subtitleChoices.map((choice) => (
                <button
                  key={choice.language}
                  className="lyrics-chooser-row"
                  type="button"
                  onClick={() => {
                    onSelectLanguage(choice.language);
                    onClose();
                  }}
                >
                  <strong>{choice.label}</strong>
                  <span>{choice.ai ? "AI 字幕" : "人工字幕"}</span>
                </button>
              ))}
            </section>
          )}
          <section className="lyrics-chooser-group">
            <h3>在线候选</h3>
            {loading ? (
              <p className="lyrics-chooser-state">正在搜索歌词…</p>
            ) : candidates.length === 0 ? (
              <p className="lyrics-chooser-state">
                {error || "没有搜到候选；换个歌名来源或稍后再试。"}
              </p>
            ) : (
              candidates.map((candidate) => {
                const key = `${candidate.provider}:${candidate.id}`;
                return (
                  <Fragment key={key}>
                    <button
                      className="lyrics-chooser-row"
                      type="button"
                      disabled={Boolean(busyId)}
                      onClick={() => void pickCandidate(candidate)}
                    >
                      <strong>
                        {candidate.title}
                        {busyId === key ? "（读取中…）" : ""}
                      </strong>
                      <span>
                        {candidate.artist}
                        {candidate.album ? ` · ${candidate.album}` : ""}
                        {` · ${formatDuration(candidate.durationSeconds)}`}
                        {` · ${PROVIDER_LABELS[candidate.provider]}`}
                        {candidate.synced ? " · 有时间轴" : ""}
                      </span>
                    </button>
                    {pickError?.key === key && (
                      <p
                        className="lyrics-chooser-state is-error lyrics-chooser-row-error"
                        role="alert"
                        ref={pickErrorRef}
                      >
                        {pickError.message}
                      </p>
                    )}
                  </Fragment>
                );
              })
            )}
            {error && candidates.length > 0 && (
              <p className="lyrics-chooser-state is-error">{error}</p>
            )}
          </section>
        </div>
      </div>
    </ModalOverlay>
  );
}
