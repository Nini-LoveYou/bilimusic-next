import { recentTracks } from "../data";
import { usePlayerStore } from "../playerStore";
import { CoverImage } from "./CoverImage";
import { Icon } from "./Icon";

interface HomeViewProps {
  liked: boolean;
  runtimeLabel: string;
  onLikeToggle: () => void;
  onNotify: (message: string) => void;
  onOpenLocal: () => void;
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
  onOpenLocal,
}: HomeViewProps) {
  const currentTrack = usePlayerStore((state) => state.queue[state.currentIndex] ?? null);
  const queue = usePlayerStore((state) => state.queue);
  const currentIndex = usePlayerStore((state) => state.currentIndex);
  const isPlaying = usePlayerStore((state) => state.isPlaying);
  const currentTime = usePlayerStore((state) => state.currentTime);
  const duration = usePlayerStore((state) => state.duration);
  const toggle = usePlayerStore((state) => state.toggle);
  const playTrackAt = usePlayerStore((state) => state.playTrackAt);

  const totalDuration = duration || currentTrack?.durationSeconds || 0;
  const progress = totalDuration > 0 ? Math.min(100, (currentTime / totalDuration) * 100) : 0;
  const trackMeta = currentTrack
    ? [currentTrack.artist, currentTrack.album || (currentTrack.source === "local" ? "本地音乐" : "B站音乐")]
        .filter(Boolean)
        .join(" / ")
    : "从 B站搜索或本地导入一首歌，播放内核就开始工作了";

  const handlePlayToggle = () => {
    if (!currentTrack) {
      onOpenLocal();
      return;
    }
    void toggle();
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
        <section className="continue-card" aria-labelledby="continue-title">
          <div className="continue-copy">
            <div className="now-flag">
              <span className="equalizer" aria-hidden="true">
                <i />
                <i />
                <i />
                <i />
              </span>
              接着上次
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
                aria-label={`${liked ? "取消收藏" : "收藏"}${currentTrack?.title ?? "当前歌曲"}`}
                aria-pressed={liked}
                onClick={onLikeToggle}
              >
                <Icon name="heart" />
              </button>
              <button
                className="round-action"
                type="button"
                aria-label="更多操作"
                onClick={() => onNotify("更多操作将在这里展开")}
              >
                <Icon name="more" />
              </button>
            </div>
          </div>
          <div className="record-wrap" aria-hidden="true">
            <div className="record">
              <div className="record-label">
                NOW
                <br />
                PLAYING
              </div>
              <span className="record-hole" />
            </div>
          </div>
        </section>

        <section className="queue-card" aria-labelledby="queue-title">
          <div className="queue-head">
            <h2 id="queue-title">播放队列</h2>
            <span>{queue.length > 0 ? `${queue.length} 首待播` : "还没有导入"}</span>
          </div>
          <ol className="queue-list">
            {queue.length > 0 ? (
              queue.slice(0, 4).map((track, index) => (
                <li
                  className={`queue-item${index === currentIndex ? " is-current" : ""}`}
                  key={track.id}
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
                </li>
              ))
            ) : (
              <li className="queue-empty">导入本地音乐后，播放队列会出现在这里。</li>
            )}
          </ol>
          <button
            className="queue-more"
            type="button"
            onClick={() => (queue.length > 0 ? onNotify("完整播放队列将在这里打开") : onOpenLocal())}
          >
            {queue.length > 0 ? "打开完整队列" : "去本地导入"}
            <Icon name="arrow" />
          </button>
        </section>
      </div>

      <div className="section-head">
        <h2>最近播放</h2>
        <button type="button" onClick={() => onNotify("正在打开完整播放历史")}>
          查看全部
          <Icon name="arrow" />
        </button>
      </div>

      <div className="recent-grid">
        {recentTracks.map((track) => (
          <button
            className="recent-track"
            type="button"
            key={track.id}
            onClick={() => onNotify(`播放《${track.title}》`)}
          >
            <span className={`recent-cover ${track.artClass}`} />
            <span className="recent-copy">
              <strong>{track.title}</strong>
              <span>
                {track.artist} / {track.playedAt}
              </span>
            </span>
            <span className={`source-pill${track.source === "bilibili" ? " is-bili" : ""}`}>
              {track.sourceLabel}
            </span>
          </button>
        ))}
      </div>
    </div>
  );
}
