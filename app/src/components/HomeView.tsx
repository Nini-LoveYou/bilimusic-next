import { useMemo, type CSSProperties } from "react";
import {
  historyTrackToPlayerTrack,
  selectUniqueHistory,
  useHistoryStore,
} from "../historyStore";
import { formatRecentPlayedAt } from "../historyTime";
import { usePlayerStore } from "../playerStore";
import { useCoverAccent } from "../coverAccent";
import { CoverImage, useCoverImage } from "./CoverImage";
import { Icon } from "./Icon";
import { RemoteArtwork } from "./RemoteArtwork";
import { TrackActions } from "./TrackActions";

interface HomeViewProps {
  liked: boolean;
  runtimeLabel: string;
  onLikeToggle: () => void;
  onNotify: (message: string) => void;
  onAddToPlaylist: () => void;
  onOpenLocal: () => void;
  onOpenHistory: () => void;
  onOpenQueue: () => void;
}

const artClasses = ["art-a", "art-b", "art-c", "art-d", "art-e"];

function formatTime(seconds: number) {
  const safe = Math.max(0, Math.floor(seconds));
  return `${Math.floor(safe / 60)}:${String(safe % 60).padStart(2, "0")}`;
}

export function HomeView({
  liked,
  runtimeLabel,
  onLikeToggle,
  onNotify,
  onAddToPlaylist,
  onOpenLocal,
  onOpenHistory,
  onOpenQueue,
}: HomeViewProps) {
  const currentTrack = usePlayerStore((state) => state.queue[state.currentIndex] ?? null);
  const queue = usePlayerStore((state) => state.queue);
  const currentIndex = usePlayerStore((state) => state.currentIndex);
  const isPlaying = usePlayerStore((state) => state.isPlaying);
  const currentTime = usePlayerStore((state) => state.currentTime);
  const duration = usePlayerStore((state) => state.duration);
  const toggle = usePlayerStore((state) => state.toggle);
  const playTrackAt = usePlayerStore((state) => state.playTrackAt);
  const playQueue = usePlayerStore((state) => state.playQueue);
  const historyEntries = useHistoryStore((state) => state.entries);
  const currentCover = currentTrack?.sourceCoverUrl || currentTrack?.coverUrl;
  const cardCover = useCoverImage(currentCover, "card");
  const coverAccent = useCoverAccent(cardCover.src);
  const recentHistory = useMemo(
    () => selectUniqueHistory(historyEntries, 6),
    [historyEntries],
  );

  const queuePreviewCount = Math.min(4, queue.length);
  const queuePreviewStart = Math.min(
    Math.max(0, currentIndex - 1),
    Math.max(0, queue.length - queuePreviewCount),
  );
  const queuePreview = queue.slice(
    queuePreviewStart,
    queuePreviewStart + queuePreviewCount,
  );

  const totalDuration = duration || currentTrack?.durationSeconds || 0;
  const progress = totalDuration > 0 ? Math.min(100, (currentTime / totalDuration) * 100) : 0;
  const trackMeta = currentTrack
    ? [currentTrack.artist, currentTrack.album || (currentTrack.source === "local" ? "本地音乐" : "B站音乐")]
        .filter(Boolean)
        .join(" / ")
    : "从 B站搜索或本地导入一首歌，播放内核就开始工作了";
  const playStatusLabel = currentTrack && isPlaying ? "正在播放" : "接着上次";

  const handlePlayToggle = () => {
    if (!currentTrack) {
      onOpenLocal();
      return;
    }
    void toggle();
  };

  const playRecent = async (index: number) => {
    const target = recentHistory[index];
    if (!target) return;
    await playQueue(
      recentHistory.map((entry) => historyTrackToPlayerTrack(entry.track)),
      index,
    );
    onNotify(`正在播放《${target.track.title}》`);
  };

  return (
    <div className="view is-active" data-panel="home">
      <header className="view-head">
        <div>
          <h1>晚上好</h1>
          <p>从上次停下的地方继续，或者去 B 站找点新的声音。</p>
        </div>
        <div className="source-status">
          <span className="dot" aria-hidden="true" />
          {runtimeLabel}
        </div>
      </header>

      <div className="hero-grid">
        <section
          className="continue-card"
          style={{ "--home-accent": coverAccent } as CSSProperties}
          aria-labelledby="continue-title"
        >
          <div className="continue-copy">
            <div className="now-status">
              <div className="now-flag">
                <span className="equalizer" aria-hidden="true">
                  <i />
                  <i />
                  <i />
                  <i />
                </span>
                {playStatusLabel}
              </div>
              {currentTrack?.qualityLabel ? (
                <span className="quality-pill">{currentTrack.qualityLabel}</span>
              ) : null}
            </div>
            <h2 id="continue-title">{currentTrack?.title ?? "让播放器开始工作"}</h2>
            <p className="track-meta">{trackMeta}</p>
            <div
              className="hero-progress"
              aria-label={`播放进度 ${formatTime(currentTime)}，总长 ${formatTime(totalDuration)}`}
            >
              <div className="bar">
                <span style={{ width: `${progress}%` }} />
              </div>
              <span>
                {formatTime(currentTime)} / {formatTime(totalDuration)}
              </span>
            </div>
            <div className="hero-actions">
              <button className="play-main" id="hero-play" type="button" onClick={handlePlayToggle}>
                <Icon name="pause" className="icon-pause" />
                <Icon name="play" className="icon-play" />
                <span>{currentTrack ? (isPlaying ? "暂停播放" : "继续播放") : "去本地导入"}</span>
              </button>
              <button
                className={`round-action favorite-button${liked ? " is-liked" : ""}`}
                id="hero-like"
                type="button"
                title={liked ? "取消喜欢" : "加入我喜欢的音乐"}
                aria-label={`${liked ? "取消喜欢" : "喜欢"}${currentTrack?.title ?? "当前歌曲"}`}
                aria-pressed={liked}
                onClick={onLikeToggle}
              >
                <Icon name="heart" />
              </button>
              <button
                className="round-action"
                type="button"
                aria-label="加入歌单"
                title="加入歌单"
                onClick={onAddToPlaylist}
              >
                <Icon name="playlist" />
              </button>
            </div>
          </div>
          <div className="continue-art" aria-hidden="true">
            <span className="continue-orbit" />
            <span className="vinyl-record">
              <span className="vinyl-label" />
            </span>
            <span className={`continue-cover${cardCover.src ? "" : " is-empty"}`}>
              {cardCover.src ? (
                <img
                  src={cardCover.src}
                  alt=""
                  loading="eager"
                  onError={cardCover.handleError}
                />
              ) : (
                <span className="continue-cover-fallback">
                  <Icon name="disc" />
                </span>
              )}
            </span>
          </div>
        </section>

        <section className="queue-card" aria-labelledby="queue-title">
          <div className="queue-head">
            <h2 id="queue-title">播放队列</h2>
            <span>{queue.length > 0 ? `${queue.length} 首音乐` : "还没有导入"}</span>
          </div>
          <ol className="queue-list">
            {queue.length > 0 ? (
              queuePreview.map((track, offset) => {
                const index = queuePreviewStart + offset;
                return (
                  <li
                    className={`queue-item${index === currentIndex ? " is-current" : ""}`}
                    key={track.id}
                  >
                    <button
                      className="queue-item-main"
                      type="button"
                      aria-label={`播放 ${track.title}`}
                      onClick={() => void playTrackAt(index)}
                    >
                      <span className={`mini-art ${artClasses[index % artClasses.length]}`}>
                        <CoverImage
                          src={track.sourceCoverUrl || track.coverUrl}
                          variant="thumb"
                          fallback={String(index + 1).padStart(2, "0")}
                        />
                      </span>
                      <span className="queue-meta">
                        <strong>{track.title}</strong>
                        <span>{track.artist}</span>
                      </span>
                      <span className="queue-time">{formatTime(track.durationSeconds)}</span>
                    </button>
                    <TrackActions
                      className="is-compact"
                      track={track}
                      onPlay={() => void playTrackAt(index)}
                      onNotify={onNotify}
                      playTitle={`播放 ${track.title}`}
                    />
                  </li>
                );
              })
            ) : (
              <li className="queue-empty">导入本地音乐后，播放队列会出现在这里。</li>
            )}
          </ol>
          <button
            className="queue-more"
            type="button"
            onClick={() => (queue.length > 0 ? onOpenQueue() : onOpenLocal())}
          >
            {queue.length > 0 ? "打开完整队列" : "去本地导入"}
            <Icon name="arrow" />
          </button>
        </section>
      </div>

      <div className="section-head">
        <h2>最近播放</h2>
        <button type="button" onClick={onOpenHistory}>
          查看全部
          <Icon name="arrow" />
        </button>
      </div>

      {recentHistory.length === 0 ? (
        <div className="recent-empty">
          <span>
            <Icon name="clock" />
          </span>
          <div>
            <strong>还没有最近播放</strong>
            <p>开始播放一首歌，这里会自动留下最近的足迹。</p>
          </div>
        </div>
      ) : (
        <div className="recent-grid">
          {recentHistory.map((entry, index) => (
            <article className="recent-track" key={entry.track.id}>
              <button
                className="recent-track-main"
                type="button"
                onClick={() => void playRecent(index)}
              >
                <RemoteArtwork
                  className="recent-cover"
                  src={entry.track.sourceCoverUrl || entry.track.coverUrl}
                  fallbackIcon={entry.track.source === "local" ? "import" : "search-play"}
                  variant="thumb"
                />
                <span className="recent-copy">
                  <strong>{entry.track.title}</strong>
                  <span>
                    {entry.track.artist || "未知艺人"} /{" "}
                    {formatRecentPlayedAt(entry.playedAt)}
                  </span>
                </span>
                <span
                  className={`source-pill${
                    entry.track.source === "bilibili" ? " is-bili" : ""
                  }`}
                >
                  {entry.track.source === "bilibili" ? "B站" : "本地"}
                </span>
              </button>
              <TrackActions
                className="is-compact"
                track={historyTrackToPlayerTrack(entry.track)}
                onPlay={() => void playRecent(index)}
                onNotify={onNotify}
                playTitle={`播放 ${entry.track.title}`}
              />
            </article>
          ))}
        </div>
      )}
    </div>
  );
}
