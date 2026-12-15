// v1.0 ｜ 2026-12-15 ｜ 沉浸式播放页：点播放栏封面铺满窗口，左封面控制、右滚动歌词

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type MouseEvent,
} from "react";
import { createPortal } from "react-dom";
import { invoke } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { findActiveLyric } from "../lyrics";
import { usePlayerStore } from "../playerStore";
import { useExitPresence } from "../useExitMotion";
import { useTrackLyrics } from "../useTrackLyrics";
import { useCoverImage } from "./CoverImage";
import { Icon } from "./Icon";
import { PLAY_MODE_LABELS } from "./Player";
import { WindowControls } from "./WindowControls";

interface NowPlayingViewProps {
  open: boolean;
  liked: boolean;
  onClose: () => void;
  onLikeToggle: () => void;
  onNotify: (message: string) => void;
  onAddToPlaylist: () => void;
  onOpenQueue: () => void;
}

function formatTime(seconds: number) {
  const safe = Math.max(0, Math.floor(seconds));
  return `${Math.floor(safe / 60)}:${String(safe % 60).padStart(2, "0")}`;
}

/** 全屏页之上还可能叠抽屉/弹窗；它们在场时 Esc 归它们处理。 */
const UPPER_OVERLAYS =
  ".queue-drawer-backdrop, .lyrics-drawer-backdrop, .account-modal-backdrop, .playlist-modal-backdrop, .clipboard-video-backdrop, .song-context-backdrop";

export function NowPlayingView({
  open,
  liked,
  onClose,
  onLikeToggle,
  onNotify,
  onAddToPlaylist,
  onOpenQueue,
}: NowPlayingViewProps) {
  const currentTrack = usePlayerStore(
    (state) => state.queue[state.currentIndex] ?? null,
  );
  const isPlaying = usePlayerStore((state) => state.isPlaying);
  const isLoading = usePlayerStore((state) => state.isLoading);
  const currentTime = usePlayerStore((state) => state.currentTime);
  const duration = usePlayerStore((state) => state.duration);
  const volume = usePlayerStore((state) => state.volume);
  const muted = usePlayerStore((state) => state.muted);
  const playMode = usePlayerStore((state) => state.playMode);
  const toggle = usePlayerStore((state) => state.toggle);
  const next = usePlayerStore((state) => state.next);
  const previous = usePlayerStore((state) => state.previous);
  const seek = usePlayerStore((state) => state.seek);
  const setVolume = usePlayerStore((state) => state.setVolume);
  const toggleMute = usePlayerStore((state) => state.toggleMute);
  const cyclePlayMode = usePlayerStore((state) => state.cyclePlayMode);

  const { lyrics, loading, error } = useTrackLyrics(open);
  const [scrubbing, setScrubbing] = useState(false);
  const [scrubTime, setScrubTime] = useState(0);
  const scrubTimeRef = useRef(0);
  // 进场后收起标志先亮 1 秒提示入口在哪，再隐去等鼠标靠近。
  const [introVisible, setIntroVisible] = useState(false);
  const cover = useCoverImage(
    currentTrack?.sourceCoverUrl || currentTrack?.coverUrl,
    "detail",
  );
  const { mounted, exiting } = useExitPresence(open);

  const rootRef = useRef<HTMLDivElement>(null);
  const trackRef = useRef<HTMLDivElement>(null);
  const lineRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const volumeInputRef = useRef<HTMLInputElement>(null);
  const [volumeHudVisible, setVolumeHudVisible] = useState(false);
  const volumeHudTimer = useRef<number | null>(null);

  useEffect(() => {
    if (!open) return;
    rootRef.current?.focus();
    const handleKeydown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      if (document.querySelector(UPPER_OVERLAYS)) return;
      onClose();
    };
    window.addEventListener("keydown", handleKeydown);
    return () => window.removeEventListener("keydown", handleKeydown);
  }, [open, onClose]);

  useEffect(() => {
    if (!open) return;
    setIntroVisible(true);
    const timer = window.setTimeout(() => setIntroVisible(false), 1000);
    return () => window.clearTimeout(timer);
  }, [open]);

  // 拖动期间显示纯预览、精确跟手；松手才 seek，避免播放进度推着 UI「加速跑」。
  const displayTime = scrubbing ? scrubTime : currentTime;
  const activeIndex =
    lyrics?.synced && open ? findActiveLyric(lyrics.lines, displayTime) : -1;

  useEffect(() => {
    if (!open || activeIndex < 0) return;
    lineRefs.current[activeIndex]?.scrollIntoView({
      block: "center",
      behavior: "smooth",
    });
  }, [open, activeIndex]);

  const revealVolumeHud = useCallback(() => {
    setVolumeHudVisible(true);
    if (volumeHudTimer.current !== null) window.clearTimeout(volumeHudTimer.current);
    volumeHudTimer.current = window.setTimeout(() => {
      volumeHudTimer.current = null;
      setVolumeHudVisible(false);
    }, 1200);
  }, []);

  useEffect(
    () => () => {
      if (volumeHudTimer.current !== null) window.clearTimeout(volumeHudTimer.current);
    },
    [],
  );

  // 与播放栏一致：原生 range 不响应滚轮，这里补 1% 微调。
  useEffect(() => {
    const element = volumeInputRef.current;
    if (!element) return;
    const handleWheel = (event: WheelEvent) => {
      if (event.deltaY === 0) return;
      event.preventDefault();
      const step = event.deltaY < 0 ? 0.01 : -0.01;
      const nextVolume = Math.round((usePlayerStore.getState().volume + step) * 100) / 100;
      setVolume(nextVolume);
      revealVolumeHud();
    };
    element.addEventListener("wheel", handleWheel, { passive: false });
    return () => element.removeEventListener("wheel", handleWheel);
  }, [revealVolumeHud, setVolume, mounted]);

  // 顶栏被盖住后由这条横带接管窗口拖动，双击最大化，与 Topbar 同一套后端命令。
  const handleTopMouseDown = (event: MouseEvent<HTMLElement>) => {
    if (event.button !== 0 || event.detail > 2) return;
    const target = event.target as HTMLElement;
    if (target.closest("button, input, [role='slider']")) return;
    event.preventDefault();
    const appWindow = getCurrentWindow();
    if (event.detail === 2) {
      void appWindow.toggleMaximize().catch(() => {});
      return;
    }
    void invoke("start_window_drag").catch(() => {
      void appWindow.startDragging().catch(() => {});
    });
  };

  if (!mounted) return null;

  const hasTrack = Boolean(currentTrack);
  const progress = duration > 0 ? Math.min(100, (displayTime / duration) * 100) : 0;
  const remaining = Math.max(0, (duration || currentTrack?.durationSeconds || 0) - displayTime);
  const subtitle = currentTrack
    ? [
        currentTrack.artist,
        currentTrack.album || (currentTrack.source === "local" ? "本地音乐" : "B站音乐"),
      ]
        .filter(Boolean)
        .join(" / ")
    : "还没有选择音乐";
  const isMuted = muted || volume <= 0;
  const volumeIcon = isMuted ? "volume-mute" : volume <= 0.5 ? "volume-low" : "volume";
  const volumePercent = Math.round(volume * 100);

  const timeFromClientX = (clientX: number) => {
    const element = trackRef.current;
    if (!element || duration <= 0) return null;
    const rect = element.getBoundingClientRect();
    const ratio = (clientX - rect.left) / rect.width;
    return Math.min(duration, Math.max(0, ratio * duration));
  };

  let emptyTitle = "还没有选择音乐";
  let emptyText = "从 B站搜索或本地导入播放歌曲后，这里会显示歌词。";
  if (currentTrack && currentTrack.source !== "local") {
    emptyTitle = "B站曲目暂无歌词";
    emptyText = "B站音频暂未接入字幕歌词；本地音频会读取同名 .lrc 或内嵌歌词。";
  } else if (currentTrack) {
    emptyTitle = "没有找到歌词";
    emptyText = "把同名 .lrc 文件放在音频旁边，或把歌词写入音频标签后再试。";
  }

  return createPortal(
    <div
      className={exiting ? "now-playing is-exiting" : "now-playing"}
      role="dialog"
      aria-modal="true"
      aria-label="正在播放"
      ref={rootRef}
      tabIndex={-1}
    >
      <div className="now-playing-bg" aria-hidden="true">
        {cover.src ? <img src={cover.src} alt="" onError={cover.handleError} /> : null}
      </div>
      <div className="now-playing-scrim" aria-hidden="true" />

      <header className="now-playing-top" onMouseDown={handleTopMouseDown}>
        <WindowControls />
      </header>

      <div className="now-playing-body">
        <section className="now-playing-left" aria-label="播放控制">
          <div className="now-playing-cover">
            {cover.src ? (
              <img src={cover.src} alt={currentTrack?.title ?? "封面"} onError={cover.handleError} />
            ) : (
              <div className="now-playing-cover-fallback" aria-hidden="true">
                <Icon name="disc" />
              </div>
            )}
          </div>

          <div className="now-playing-meta">
            <div className="now-playing-copy">
              <strong>{currentTrack?.title ?? "尚未播放"}</strong>
              <span>{subtitle}</span>
            </div>
            <div className="now-playing-actions">
              <button
                className={`now-playing-icon favorite-button${liked ? " is-liked" : ""}`}
                type="button"
                title={liked ? "取消喜欢" : "加入我喜欢的音乐"}
                aria-label={`${liked ? "取消喜欢" : "喜欢"}${currentTrack?.title ?? "当前歌曲"}`}
                aria-pressed={liked}
                onClick={onLikeToggle}
              >
                <Icon name="heart" />
              </button>
              <button
                className="now-playing-icon"
                type="button"
                aria-label="加入歌单"
                title="加入歌单"
                onClick={() => {
                  if (!hasTrack) {
                    onNotify("请先播放一首音乐");
                    return;
                  }
                  onAddToPlaylist();
                }}
              >
                <Icon name="playlist-plus" />
              </button>
            </div>
          </div>

          <div className="now-playing-timeline">
            <div
              className={`now-playing-progress${scrubbing ? " is-scrubbing" : ""}`}
              role="slider"
              aria-label="播放进度"
              aria-valuemin={0}
              aria-valuemax={Math.max(0, Math.round(duration))}
              aria-valuenow={Math.round(displayTime)}
              tabIndex={0}
              ref={trackRef}
              onPointerDown={(event) => {
                const target = timeFromClientX(event.clientX);
                if (target === null) return;
                event.preventDefault();
                event.currentTarget.setPointerCapture(event.pointerId);
                event.currentTarget.focus({ preventScroll: true });
                scrubTimeRef.current = target;
                setScrubTime(target);
                setScrubbing(true);
              }}
              onPointerMove={(event) => {
                if (!scrubbing) return;
                const target = timeFromClientX(event.clientX);
                if (target === null) return;
                scrubTimeRef.current = target;
                setScrubTime(target);
              }}
              onPointerUp={(event) => {
                if (!scrubbing) return;
                event.currentTarget.releasePointerCapture(event.pointerId);
                seek(scrubTimeRef.current);
                setScrubbing(false);
              }}
              onPointerCancel={() => setScrubbing(false)}
              onKeyDown={(event) => {
                if (event.key === "ArrowRight") {
                  event.preventDefault();
                  seek(displayTime + 10);
                }
                if (event.key === "ArrowLeft") {
                  event.preventDefault();
                  seek(displayTime - 10);
                }
              }}
            >
              <span className="now-playing-progress-fill" style={{ width: `${progress}%` }} />
              <span className="now-playing-progress-thumb" style={{ left: `${progress}%` }} />
            </div>
            <div className="now-playing-times">
              <span>{formatTime(displayTime)}</span>
              <span>-{formatTime(remaining)}</span>
            </div>
          </div>

          <div className="now-playing-transport" aria-busy={isLoading}>
            <button
              className="now-playing-icon"
              type="button"
              aria-label={`${PLAY_MODE_LABELS[playMode]}，点击切换播放模式`}
              title={PLAY_MODE_LABELS[playMode]}
              onClick={() => {
                const nextMode = cyclePlayMode();
                onNotify(`已切换到${PLAY_MODE_LABELS[nextMode]}`);
              }}
            >
              <Icon name={playMode} />
            </button>
            <button
              className="now-playing-icon"
              type="button"
              aria-label="上一首"
              disabled={!hasTrack}
              onClick={() => void previous()}
            >
              <Icon name="prev" />
            </button>
            <button
              className="now-playing-icon play-button"
              type="button"
              aria-label={isPlaying ? "暂停" : "播放"}
              onClick={() => {
                if (!hasTrack) {
                  onNotify("请先在「B站搜索」或「本地导入」选择音乐");
                  return;
                }
                void toggle();
              }}
            >
              <Icon name="pause" className="icon-pause" />
              <Icon name="play" className="icon-play" />
            </button>
            <button
              className="now-playing-icon"
              type="button"
              aria-label="下一首"
              disabled={!hasTrack}
              onClick={() => void next()}
            >
              <Icon name="next" />
            </button>
            <button
              className="now-playing-icon"
              type="button"
              aria-label="播放队列"
              title="播放队列"
              onClick={onOpenQueue}
            >
              <Icon name="queue" />
            </button>
          </div>

          <div className="now-playing-volume">
            <button
              className={`now-playing-icon${isMuted ? " is-muted" : ""}`}
              type="button"
              aria-label={isMuted ? "取消静音" : "静音"}
              aria-pressed={isMuted}
              title={isMuted ? "取消静音" : "静音"}
              onClick={toggleMute}
            >
              <Icon name={volumeIcon} />
            </button>
            <input
              className="now-playing-volume-range"
              ref={volumeInputRef}
              type="range"
              min="0"
              max="100"
              step="1"
              value={volumePercent}
              aria-label="音量"
              aria-valuetext={isMuted ? "已静音" : `${volumePercent}%`}
              style={{ "--volume-fill": `${volumePercent}%` } as CSSProperties}
              onChange={(event) => {
                setVolume(Number(event.target.value) / 100);
                revealVolumeHud();
              }}
            />
            <span
              className={`now-playing-volume-value${volumeHudVisible ? " is-visible" : ""}`}
              aria-hidden="true"
            >
              {isMuted ? "MUTE" : `${volumePercent}%`}
            </span>
          </div>
        </section>

        <section className="now-playing-lyrics" aria-label="歌词">
          {loading ? (
            <div className="now-playing-lyrics-state">
              <strong>正在读取歌词…</strong>
            </div>
          ) : error ? (
            <div className="now-playing-lyrics-state">
              <strong>读取歌词失败</strong>
              <p>{error}</p>
            </div>
          ) : !lyrics || lyrics.lines.length === 0 ? (
            <div className="now-playing-lyrics-state">
              <strong>{emptyTitle}</strong>
              <p>{emptyText}</p>
            </div>
          ) : (
            <ol
              className={`now-playing-lines${lyrics.synced ? " is-synced" : ""}`}
            >
              {lyrics.lines.map((line, index) => {
                const active = index === activeIndex;
                return (
                  <li key={`${index}:${line.time}`}>
                    <button
                      className={`now-playing-line${active ? " is-active" : ""}`}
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
        </section>
      </div>

      {/* 收起入口：与播放栏封面同位（左下 48px 方块），鼠标靠近角落才浮现；
          进场先亮 1 秒提示入口位置。 */}
      <div className={`now-playing-collapse-zone${introVisible ? " is-intro" : ""}`}>
        <span className="now-playing-collapse-label" aria-hidden="true">
          收起播放页
        </span>
        <button
          className="now-playing-collapse"
          type="button"
          aria-label="收起播放页"
          title="收起播放页（Esc）"
          onClick={onClose}
        >
          <Icon name="chevron-down" />
        </button>
      </div>
    </div>,
    document.body,
  );
}
