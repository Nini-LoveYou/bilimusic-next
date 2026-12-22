import { useEffect, useRef, useState } from "react";
import { findActiveLyric } from "../lyrics";
import { useLyricsStore } from "../lyricsStore";
import { usePlayerStore } from "../playerStore";
import { useExitPresence } from "../useExitMotion";
import { useTrackLyrics } from "../useTrackLyrics";
import { Icon } from "./Icon";
import { LyricsAlignBar } from "./LyricsAlignBar";
import { LyricsChooser } from "./LyricsChooser";
import { LyricsToolsMenu } from "./LyricsToolsMenu";

interface LyricsDrawerProps {
  open: boolean;
  onClose: () => void;
}

export function LyricsDrawer({ open, onClose }: LyricsDrawerProps) {
  const currentTrack = usePlayerStore(
    (state) => state.queue[state.currentIndex] ?? null,
  );
  const currentTime = usePlayerStore((state) => state.currentTime);
  const seek = usePlayerStore((state) => state.seek);
  const drawerRef = useRef<HTMLElement>(null);
  const lyricsBodyRef = useRef<HTMLDivElement>(null);
  const lineRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const {
    lyrics,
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
  } = useTrackLyrics(open);
  const [chooserOpen, setChooserOpen] = useState(false);
  const hasSavedLyrics = useLyricsStore((state) =>
    currentTrack ? Boolean(state.saved[currentTrack.id]) : false,
  );

  useEffect(() => {
    if (!open) return;
    drawerRef.current?.focus();
    const handleKeydown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      if (document.querySelector(".lyrics-chooser-backdrop")) return;
      if (aligning) {
        event.preventDefault();
        cancelAlign();
        return;
      }
      onClose();
    };
    window.addEventListener("keydown", handleKeydown);
    return () => window.removeEventListener("keydown", handleKeydown);
  }, [open, onClose, aligning, cancelAlign]);

  const activeIndex =
    lyrics?.synced && open ? findActiveLyric(lyrics.lines, currentTime) : -1;

  useEffect(() => {
    if (!open || activeIndex < 0) return;
    const line = lineRefs.current[activeIndex];
    const box = lyricsBodyRef.current;
    if (!line || !box) return;
    // 只滚抽屉 body：scrollIntoView 会连 overflow:hidden 的祖先一起滚，把整页顶上去。
    const lineRect = line.getBoundingClientRect();
    const boxRect = box.getBoundingClientRect();
    const target =
      box.scrollTop + (lineRect.top - boxRect.top) - (box.clientHeight - lineRect.height) / 2;
    box.scrollTo({ top: Math.max(0, target), behavior: "smooth" });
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
    emptyTitle = "没找到歌词";
    emptyText = "这段视频没有字幕，在线也没匹配到。";
  } else if (currentTrack) {
    emptyTitle = "没有找到歌词";
    emptyText = "把同名 .lrc 放在音频旁边，或把歌词写入音频标签。";
  }

  return (
    <div
      className={exiting ? "lyrics-drawer-backdrop is-exiting" : "lyrics-drawer-backdrop"}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <aside
        ref={drawerRef}
        className="lyrics-drawer"
        role="dialog"
        aria-modal="true"
        aria-labelledby="lyrics-drawer-title"
        tabIndex={-1}
      >
        <header className="lyrics-drawer-head">
          <div>
            <span className="lyrics-drawer-eyebrow">
              歌词
              {lyrics ? (
                <em>
                  {kind === "local"
                    ? lyrics.source === "embedded"
                      ? "内嵌"
                      : "同名 LRC"
                    : kind === "subtitle"
                      ? "B站字幕"
                      : kind === "match"
                        ? "在线匹配"
                        : "手动挑选"}
                </em>
              ) : null}
            </span>
            <h2 id="lyrics-drawer-title">
              {currentTrack?.title ?? "歌词"}
            </h2>
            <p>{subtitle}</p>
          </div>
          <div className="lyrics-drawer-head-actions">
            {currentTrack && (
              <LyricsToolsMenu
                kind={kind}
                notice={notice}
                subtitleChoices={subtitleChoices}
                subtitleLanguage={subtitleLanguage}
                onSelectLanguage={selectSubtitleLanguage}
                onOpenChooser={() => setChooserOpen(true)}
                hasSaved={hasSavedLyrics}
                onClearSaved={() => {
                  if (currentTrack) useLyricsStore.getState().clear(currentTrack.id);
                }}
                biasMs={biasMs}
                aligning={aligning}
                canAlign={canAlign}
                onStartAlign={beginAlign}
                onCancelAlign={cancelAlign}
                onAdjustBias={adjustBias}
                onResetBias={resetBias}
              />
            )}
          </div>
        </header>

        <div className="lyrics-drawer-body" ref={lyricsBodyRef}>
          {aligning && <LyricsAlignBar onCancel={cancelAlign} />}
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
              {currentTrack && (
                <button
                  className="lyrics-empty-action"
                  type="button"
                  onClick={() => setChooserOpen(true)}
                >
                  挑选歌词
                </button>
              )}
            </div>
          ) : (
            <ol
              className={`lyrics-drawer-lines${
                lyrics.synced ? " is-synced" : ""
              }${aligning ? " is-aligning" : ""}`}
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
                      title={aligning ? "把这一句对齐到当前播放时间" : undefined}
                      onClick={() => {
                        if (aligning) {
                          alignLineAt(index);
                          return;
                        }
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
        <LyricsChooser
          open={chooserOpen}
          onClose={() => setChooserOpen(false)}
          track={currentTrack}
          subtitleChoices={subtitleChoices}
          onSelectLanguage={selectSubtitleLanguage}
        />
      </aside>
    </div>
  );
}
