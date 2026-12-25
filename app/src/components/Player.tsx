import { useCallback, useEffect, useRef, useState, type CSSProperties } from "react";
import { invoke } from "@tauri-apps/api/core";
import {
  readDesktopLyricsEnabled,
  subscribeDesktopLyricsEnabledChange,
  writeDesktopLyricsEnabled,
} from "../desktopLyricsPreferences";
import { usePlayerStore, type PlayMode } from "../playerStore";
import { useLikePulse } from "../useLikePulse";
import { usePlayIconSwap } from "../usePlayIconSwap";
import { CoverImage } from "./CoverImage";
import { Icon } from "./Icon";
import { LikeHeart } from "./LikeHeart";
import { VolumeIcon } from "./VolumeIcon";

interface PlayerProps {
  liked: boolean;
  onLikeToggle: () => void;
  onNotify: (message: string) => void;
  onAddToPlaylist: () => void;
  onOpenQueue: () => void;
  onOpenLyrics: () => void;
  onOpenNowPlaying: () => void;
}

function formatTime(seconds: number) {
  const safe = Math.max(0, Math.floor(seconds));
  return `${Math.floor(safe / 60)}:${String(safe % 60).padStart(2, "0")}`;
}

export const PLAY_MODE_LABELS: Record<PlayMode, string> = {
  sequential: "顺序播放",
  repeat: "列表循环",
  "repeat-one": "单曲循环",
  shuffle: "随机播放",
};

export function Player({
  liked,
  onLikeToggle,
  onNotify,
  onAddToPlaylist,
  onOpenQueue,
  onOpenLyrics,
  onOpenNowPlaying,
}: PlayerProps) {
  const trackRef = useRef<HTMLDivElement>(null);
  const currentTrack = usePlayerStore((state) => state.queue[state.currentIndex] ?? null);
  const isPlaying = usePlayerStore((state) => state.isPlaying);
  const playIconArmed = usePlayIconSwap(isPlaying);
  const likePulse = useLikePulse(liked, currentTrack?.id ?? null);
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

  const hasTrack = Boolean(currentTrack);
  const [scrubbing, setScrubbing] = useState(false);
  const [scrubTime, setScrubTime] = useState(0);
  const scrubTimeRef = useRef(0);
  // 拖动期间纯预览、精确跟手，松手才 seek，与沉浸式播放页同一套手感。
  const displayTime = scrubbing ? scrubTime : currentTime;
  const progress = duration > 0 ? Math.min(100, (displayTime / duration) * 100) : 0;
  const elapsed = formatTime(displayTime);
  const total = formatTime(duration || currentTrack?.durationSeconds || 0);
  const subtitle = currentTrack
    ? [
        currentTrack.artist,
        currentTrack.album || (currentTrack.source === "local" ? "本地音乐" : "B站音乐"),
        currentTrack.qualityLabel,
      ]
        .filter(Boolean)
        .join(" / ")
    : "还没有选择音乐";

  const isMuted = muted || volume <= 0;
  const volumeLabel = isMuted ? "取消静音" : "静音";
  const volumePercent = Math.round(volume * 100);

  const [volumeHudVisible, setVolumeHudVisible] = useState(false);
  const [volumePulse, setVolumePulse] = useState(0);
  const [desktopLyricsEnabled, setDesktopLyricsEnabled] = useState(readDesktopLyricsEnabled);

  useEffect(
    () => subscribeDesktopLyricsEnabledChange(setDesktopLyricsEnabled),
    [],
  );

  const toggleDesktopLyrics = () => {
    const next = !desktopLyricsEnabled;
    if (!writeDesktopLyricsEnabled(next)) {
      onNotify("设置保存失败，请稍后重试。");
      return;
    }
    setDesktopLyricsEnabled(next);
    void invoke("desktop_lyrics_set_enabled", { enabled: next }).catch(() => {});
    onNotify(next ? "已开启桌面歌词" : "已关闭桌面歌词");
  };
  const volumeHudTimer = useRef<number | null>(null);
  const volumeInputRef = useRef<HTMLInputElement>(null);

  // 音量数字只在调整期间浮出，停手 1.2 秒后淡出。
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

  // 原生 range 在 Chromium 里不响应滚轮，这里补 1% 微调；preventDefault 需要非 passive 监听。
  useEffect(() => {
    const element = volumeInputRef.current;
    if (!element) return;
    const handleWheel = (event: WheelEvent) => {
      if (event.deltaY === 0) return;
      event.preventDefault();
      const step = event.deltaY < 0 ? 0.01 : -0.01;
      const next = Math.round((usePlayerStore.getState().volume + step) * 100) / 100;
      setVolume(next);
      revealVolumeHud();
    };
    element.addEventListener("wheel", handleWheel, { passive: false });
    return () => element.removeEventListener("wheel", handleWheel);
  }, [revealVolumeHud, setVolume]);

  const handlePlayToggle = () => {
    if (!hasTrack) {
      onNotify("请先在「B站搜索」或「本地导入」选择音乐");
      return;
    }
    void toggle();
  };

  const handleNext = () => {
    if (!hasTrack) return;
    void next();
  };

  const handlePrevious = () => {
    if (!hasTrack) return;
    void previous();
  };

  const handlePlayMode = () => {
    const nextMode = cyclePlayMode();
    onNotify(`已切换到${PLAY_MODE_LABELS[nextMode]}`);
  };

  const timeFromClientX = (clientX: number) => {
    const element = trackRef.current;
    if (!element || duration <= 0) return null;
    const rect = element.getBoundingClientRect();
    const ratio = (clientX - rect.left) / rect.width;
    return Math.min(duration, Math.max(0, ratio * duration));
  };

  return (
    <footer className="player" aria-label="播放器">
      <div className="player-meta">
        <button
          className={`player-cover${
            currentTrack?.sourceCoverUrl || currentTrack?.coverUrl ? " has-artwork" : ""
          }`}
          type="button"
          aria-label="打开沉浸式播放页"
          title="打开沉浸式播放页"
          onClick={() => {
            if (!hasTrack) {
              onNotify("请先播放一首音乐");
              return;
            }
            onOpenNowPlaying();
          }}
        >
          <CoverImage
            src={currentTrack?.sourceCoverUrl || currentTrack?.coverUrl}
            variant="thumb"
            loading="eager"
          />
          <span className="player-cover-hint" aria-hidden="true">
            <Icon name="chevron-down" />
          </span>
        </button>
        <div className="player-copy">
          <strong>{currentTrack?.title ?? "尚未播放"}</strong>
          <span>{subtitle}</span>
        </div>
        <div className="track-actions">
          <button
            className={`icon-button favorite-button like-button${liked ? " is-liked" : ""}`}
            id="player-like"
            type="button"
            title={liked ? "取消喜欢" : "加入我喜欢的音乐"}
            aria-label={`${liked ? "取消喜欢" : "喜欢"}${currentTrack?.title ?? "当前歌曲"}`}
            aria-pressed={liked}
            onClick={onLikeToggle}
          >
            <LikeHeart liked={liked} pulse={likePulse} />
          </button>
          <button
            className="icon-button"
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

      <div className="player-center" aria-busy={isLoading}>
        <div className="player-transport">
          <button
            className="icon-button mode-button"
            type="button"
            aria-label={`${PLAY_MODE_LABELS[playMode]}，点击切换播放模式`}
            title={PLAY_MODE_LABELS[playMode]}
            onClick={handlePlayMode}
          >
            <Icon name={playMode} />
          </button>
          <button
            className="icon-button"
            type="button"
            aria-label="上一首"
            disabled={!hasTrack}
            onClick={handlePrevious}
          >
            <Icon name="prev" className="icon-prev" />
          </button>
          <button
            className={`icon-button play-button${playIconArmed ? " play-icon-armed" : ""}`}
            id="play-button"
            type="button"
            aria-label={isPlaying ? "暂停" : "播放"}
            onClick={handlePlayToggle}
          >
            <Icon name="pause" className="icon-pause" />
            <Icon name="play" className="icon-play" />
          </button>
          <button
            className="icon-button"
            type="button"
            aria-label="下一首"
            disabled={!hasTrack}
            onClick={handleNext}
          >
            <Icon name="next" className="icon-next" />
          </button>
          <button
            className="icon-button queue-button"
            type="button"
            aria-label="播放队列"
            onClick={onOpenQueue}
          >
            <Icon name="queue" />
          </button>
        </div>
        <div className="timeline">
          <span id="elapsed">{elapsed}</span>
          <div
            className={`progress-track${scrubbing ? " is-scrubbing" : ""}`}
            id="progress-track"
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
            <span className="progress-fill" id="progress-fill" style={{ width: `${progress}%` }} />
          </div>
          <span>{total}</span>
        </div>
      </div>

      <div className="player-actions">
        <button
          className="icon-button"
          type="button"
          aria-label="歌词"
          title="歌词"
          onClick={onOpenLyrics}
        >
          <Icon name="lyrics" />
        </button>
        <button
          className={`icon-button desktop-lyrics-toggle${desktopLyricsEnabled ? " is-active" : ""}`}
          type="button"
          aria-label={desktopLyricsEnabled ? "关闭桌面歌词" : "开启桌面歌词"}
          aria-pressed={desktopLyricsEnabled}
          title={desktopLyricsEnabled ? "关闭桌面歌词" : "开启桌面歌词"}
          onClick={toggleDesktopLyrics}
        >
          <Icon name="desktop-lyrics" />
        </button>
        <div className="volume-wrap">
          <button
            className={`volume-button${isMuted ? " is-muted" : ""}`}
            type="button"
            aria-label={volumeLabel}
            aria-pressed={isMuted}
            title={volumeLabel}
            onClick={() => {
              setVolumePulse((value) => value + 1);
              toggleMute();
            }}
          >
            <VolumeIcon muted={isMuted} volume={volume} pulse={volumePulse} />
          </button>
          <div className="volume-slider">
            <input
              className="volume"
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
              onKeyDown={(event) => {
                if (
                  event.key.startsWith("Arrow") ||
                  event.key === "Home" ||
                  event.key === "End" ||
                  event.key === "PageUp" ||
                  event.key === "PageDown"
                ) {
                  revealVolumeHud();
                }
              }}
            />
            <span className={`volume-value${volumeHudVisible ? " is-visible" : ""}`} aria-hidden="true">
              {isMuted ? "MUTE" : `${volumePercent}%`}
            </span>
          </div>
        </div>
      </div>
    </footer>
  );
}
