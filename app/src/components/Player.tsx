// v1.2 ｜ 2026-12-06 ｜ 四态播放模式按钮与歌词入口

import { useRef } from "react";
import { isPendingDownload, useDownloadStore } from "../downloadStore";
import { usePlayerStore, type PlayMode } from "../playerStore";
import { CoverImage } from "./CoverImage";
import { Icon } from "./Icon";

interface PlayerProps {
  liked: boolean;
  onLikeToggle: () => void;
  onNotify: (message: string) => void;
  onAddToPlaylist: () => void;
  onOpenQueue: () => void;
  onOpenLyrics: () => void;
  downloadPanelOpen: boolean;
  onToggleDownloadPanel: () => void;
}

function formatTime(seconds: number) {
  const safe = Math.max(0, Math.floor(seconds));
  return `${Math.floor(safe / 60)}:${String(safe % 60).padStart(2, "0")}`;
}

const PLAY_MODE_LABELS: Record<PlayMode, string> = {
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
  downloadPanelOpen,
  onToggleDownloadPanel,
}: PlayerProps) {
  const trackRef = useRef<HTMLDivElement>(null);
  const currentTrack = usePlayerStore((state) => state.queue[state.currentIndex] ?? null);
  const isPlaying = usePlayerStore((state) => state.isPlaying);
  const isLoading = usePlayerStore((state) => state.isLoading);
  const currentTime = usePlayerStore((state) => state.currentTime);
  const duration = usePlayerStore((state) => state.duration);
  const volume = usePlayerStore((state) => state.volume);
  const playMode = usePlayerStore((state) => state.playMode);
  const toggle = usePlayerStore((state) => state.toggle);
  const next = usePlayerStore((state) => state.next);
  const previous = usePlayerStore((state) => state.previous);
  const seek = usePlayerStore((state) => state.seek);
  const setVolume = usePlayerStore((state) => state.setVolume);
  const cyclePlayMode = usePlayerStore((state) => state.cyclePlayMode);
  const downloadTaskCount = useDownloadStore((state) => state.tasks.length);
  const pendingDownloadCount = useDownloadStore(
    (state) => state.tasks.filter((task) => isPendingDownload(task.stage)).length,
  );

  const hasTrack = Boolean(currentTrack);
  const progress = duration > 0 ? Math.min(100, (currentTime / duration) * 100) : 0;
  const elapsed = formatTime(currentTime);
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

  const seekFromClientX = (clientX: number) => {
    const element = trackRef.current;
    if (!element || duration <= 0) return;
    const rect = element.getBoundingClientRect();
    seek(((clientX - rect.left) / rect.width) * duration);
  };

  return (
    <footer className="player" aria-label="播放器">
      <div className="player-meta">
        <div
          className={`player-cover${
            currentTrack?.sourceCoverUrl || currentTrack?.coverUrl ? " has-artwork" : ""
          }`}
          aria-hidden="true"
        >
          <CoverImage
            src={currentTrack?.sourceCoverUrl || currentTrack?.coverUrl}
            variant="thumb"
            loading="eager"
          />
        </div>
        <div className="player-copy">
          <strong>{currentTrack?.title ?? "尚未播放"}</strong>
          <span>{subtitle}</span>
        </div>
        <div className="track-actions">
          <button
            className={`icon-button favorite-button${liked ? " is-liked" : ""}`}
            id="player-like"
            type="button"
            title={liked ? "取消喜欢" : "加入我喜欢的音乐"}
            aria-label={`${liked ? "取消喜欢" : "喜欢"}${currentTrack?.title ?? "当前歌曲"}`}
            aria-pressed={liked}
            onClick={onLikeToggle}
          >
            <Icon name="heart" />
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
            <Icon name="prev" />
          </button>
          <button
            className="icon-button play-button"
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
            <Icon name="next" />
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
            className="progress-track"
            id="progress-track"
            role="slider"
            aria-label="播放进度"
            aria-valuemin={0}
            aria-valuemax={Math.max(0, Math.round(duration))}
            aria-valuenow={Math.round(currentTime)}
            tabIndex={0}
            ref={trackRef}
            onClick={(event) => seekFromClientX(event.clientX)}
            onKeyDown={(event) => {
              if (event.key === "ArrowRight") {
                event.preventDefault();
                seek(currentTime + 10);
              }
              if (event.key === "ArrowLeft") {
                event.preventDefault();
                seek(currentTime - 10);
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
          className={`icon-button download-panel-toggle${
            pendingDownloadCount > 0 ? " is-active" : ""
          }`}
          type="button"
          aria-label={downloadPanelOpen ? "关闭下载进度" : "打开下载进度"}
          aria-pressed={downloadPanelOpen}
          title={
            downloadTaskCount === 0
              ? "暂无下载任务"
              : pendingDownloadCount > 0
                ? `${pendingDownloadCount} 个下载任务待处理`
                : "查看下载任务"
          }
          disabled={downloadTaskCount === 0}
          onClick={onToggleDownloadPanel}
        >
          <Icon name="download" />
        </button>
        <button
          className="icon-button"
          type="button"
          aria-label="歌词"
          title="歌词"
          onClick={onOpenLyrics}
        >
          <Icon name="lyrics" />
        </button>
        <label className="volume-wrap">
          <Icon name="volume" />
          <input
            className="volume"
            type="range"
            min="0"
            max="100"
            value={Math.round(volume * 100)}
            aria-label="音量"
            onChange={(event) => setVolume(Number(event.target.value) / 100)}
          />
        </label>
      </div>
    </footer>
  );
}
