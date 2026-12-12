// v1.1 ｜ 2026-12-12 ｜ 关闭时先播放退场动画再卸载

import { invoke } from "@tauri-apps/api/core";
import { useEffect, useRef, useState } from "react";
import { reportError } from "../errorReporting";
import {
  findActiveLyric,
  parseLrc,
  type ParsedLyrics,
} from "../lyrics";
import { usePlayerStore } from "../playerStore";
import { useExitPresence } from "../useExitMotion";
import { Icon } from "./Icon";

interface LyricsDrawerProps {
  open: boolean;
  onClose: () => void;
}

interface LoadedLyrics extends ParsedLyrics {
  source: string;
}

interface LyricsResponse {
  source: string;
  text: string;
}

export function LyricsDrawer({ open, onClose }: LyricsDrawerProps) {
  const currentTrack = usePlayerStore(
    (state) => state.queue[state.currentIndex] ?? null,
  );
  const currentTime = usePlayerStore((state) => state.currentTime);
  const seek = usePlayerStore((state) => state.seek);
  const closeRef = useRef<HTMLButtonElement>(null);
  const lineRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const cacheRef = useRef(new Map<string, LoadedLyrics | null>());
  const [lyrics, setLyrics] = useState<LoadedLyrics | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!open) return;
    closeRef.current?.focus();
    const handleKeydown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", handleKeydown);
    return () => window.removeEventListener("keydown", handleKeydown);
  }, [open, onClose]);

  useEffect(() => {
    if (!open) return;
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
  }, [open, currentTrack]);

  const activeIndex =
    lyrics?.synced && open ? findActiveLyric(lyrics.lines, currentTime) : -1;

  useEffect(() => {
    if (!open || activeIndex < 0) return;
    lineRefs.current[activeIndex]?.scrollIntoView({
      block: "center",
      behavior: "smooth",
    });
  }, [open, activeIndex]);

  const { mounted, exiting } = useExitPresence(open);

  if (!mounted) return null;

  const subtitle = currentTrack
    ? [
        currentTrack.artist,
        currentTrack.album ||
          (currentTrack.source === "local" ? "本地音乐" : "B站音乐"),
      ]
        .filter(Boolean)
        .join(" / ")
    : "还没有选择音乐";

  let emptyTitle = "还没有选择音乐";
  let emptyText = "从 B站搜索或本地导入播放歌曲后，这里会显示歌词。";
  if (currentTrack && currentTrack.source !== "local") {
    emptyTitle = "B站曲目暂无歌词";
    emptyText = "B站音频暂未接入字幕歌词；本地音频会读取同名 .lrc 或内嵌歌词。";
  } else if (currentTrack) {
    emptyTitle = "没有找到歌词";
    emptyText = "把同名 .lrc 文件放在音频旁边，或把歌词写入音频标签后再试。";
  }

  return (
    <div
      className={exiting ? "lyrics-drawer-backdrop is-exiting" : "lyrics-drawer-backdrop"}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <aside
        className="lyrics-drawer"
        role="dialog"
        aria-modal="true"
        aria-labelledby="lyrics-drawer-title"
      >
        <header className="lyrics-drawer-head">
          <div>
            <span className="lyrics-drawer-eyebrow">
              歌词
              {lyrics ? (
                <em>{lyrics.source === "embedded" ? "内嵌" : "同名 LRC"}</em>
              ) : null}
            </span>
            <h2 id="lyrics-drawer-title">
              {currentTrack?.title ?? "歌词"}
            </h2>
            <p>{subtitle}</p>
          </div>
          <button
            className="lyrics-drawer-close"
            type="button"
            aria-label="关闭歌词"
            ref={closeRef}
            onClick={onClose}
          >
            <Icon name="close" />
          </button>
        </header>

        <div className="lyrics-drawer-body">
          {loading ? (
            <div className="lyrics-drawer-state">
              <span>
                <Icon name="lyrics" />
              </span>
              <strong>正在读取歌词…</strong>
            </div>
          ) : error ? (
            <div className="lyrics-drawer-state">
              <span>
                <Icon name="lyrics" />
              </span>
              <strong>读取歌词失败</strong>
              <p>{error}</p>
            </div>
          ) : !lyrics || lyrics.lines.length === 0 ? (
            <div className="lyrics-drawer-state">
              <span>
                <Icon name="lyrics" />
              </span>
              <strong>{emptyTitle}</strong>
              <p>{emptyText}</p>
            </div>
          ) : (
            <ol
              className={`lyrics-drawer-lines${
                lyrics.synced ? " is-synced" : ""
              }`}
            >
              {lyrics.lines.map((line, index) => {
                const active = index === activeIndex;
                return (
                  <li key={`${index}:${line.time}`}>
                    <button
                      className={`lyrics-drawer-line${active ? " is-active" : ""}`}
                      type="button"
                      aria-current={active ? "true" : undefined}
                      disabled={line.time < 0}
                      ref={(node) => {
                        lineRefs.current[index] = node;
                      }}
                      onClick={() => {
                        if (line.time >= 0) seek(line.time);
                      }}
                    >
                      {line.text || "♪"}
                    </button>
                  </li>
                );
              })}
            </ol>
          )}
        </div>
      </aside>
    </div>
  );
}
