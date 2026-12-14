import {
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import {
  historyTrackToPlayerTrack,
  selectUniqueHistory,
  useHistoryStore,
} from "../historyStore";
import { formatRecentPlayedAt } from "../historyTime";
import { useGreeting } from "../greeting";
import { usePlayerStore } from "../playerStore";
import { useCoverAccent } from "../coverAccent";
import type { BiliAccount } from "../types";
import { CoverImage, useCoverImage } from "./CoverImage";
import { Icon } from "./Icon";
import { RemoteArtwork } from "./RemoteArtwork";
import { useSongContextMenu } from "./SongContextMenu";

interface HomeViewProps {
  account: BiliAccount | null;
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
  account,
  liked,
  runtimeLabel,
  onLikeToggle,
  onNotify,
  onAddToPlaylist,
  onOpenLocal,
  onOpenHistory,
  onOpenQueue,
}: HomeViewProps) {
  const { openSongMenu } = useSongContextMenu();
  const greeting = useGreeting();
  const displayName = account?.isLoggedIn ? account.name.trim() : "";
  const currentTrack = usePlayerStore((state) => state.queue[state.currentIndex] ?? null);
  const queue = usePlayerStore((state) => state.queue);
  const currentIndex = usePlayerStore((state) => state.currentIndex);
  const isPlaying = usePlayerStore((state) => state.isPlaying);
  const currentTime = usePlayerStore((state) => state.currentTime);
  const duration = usePlayerStore((state) => state.duration);
  const toggle = usePlayerStore((state) => state.toggle);
  const playTrackAt = usePlayerStore((state) => state.playTrackAt);
  const removeTrackAt = usePlayerStore((state) => state.removeTrackAt);
  const playQueue = usePlayerStore((state) => state.playQueue);
  const historyEntries = useHistoryStore((state) => state.entries);
  const removeHistoryTrack = useHistoryStore((state) => state.removeTrack);
  const currentCover = currentTrack?.sourceCoverUrl || currentTrack?.coverUrl;
  const cardCover = useCoverImage(currentCover, "card");
  const coverAccent = useCoverAccent(cardCover.src);
  const [titleScrollDistance, setTitleScrollDistance] = useState(0);
  const titleViewportRef = useRef<HTMLHeadingElement>(null);
  const titleTrackRef = useRef<HTMLSpanElement>(null);
  const heroTitle = currentTrack?.title ?? "让播放器开始工作";
  const titleOverflowing = titleScrollDistance > 0;
  const recentHistory = useMemo(
    () => selectUniqueHistory(historyEntries, 4),
    [historyEntries],
  );

  const queueListRef = useRef<HTMLOListElement | null>(null);
  // 第一次定位直接落位，之后才用平滑滚动，免得进页面时列表自己滑一下。
  const queueScrollReady = useRef(false);

  // 队列卡只露 4 行，但整条队列都渲染在里面。切歌时把当前曲目平滑滚到
  // 第二个位置——原来是把 4 行切片整体挪一格，所以看着像整块跳了一下。
  useLayoutEffect(() => {
    const list = queueListRef.current;
    if (!list || list.children.length === 0) return;
    const first = list.children[0] as HTMLElement;
    const second = list.children[1] as HTMLElement | undefined;
    // 行高从实际布局量，避免以后改了间距这里算错。
    const step = second ? second.offsetTop - first.offsetTop : 47;
    const maxTop = Math.max(0, (queue.length - 4) * step);
    const top = Math.min(Math.max(0, (currentIndex - 1) * step), maxTop);
    list.scrollTo({ top, behavior: queueScrollReady.current ? "smooth" : "auto" });
    queueScrollReady.current = true;
  }, [currentIndex, queue.length]);

  const totalDuration = duration || currentTrack?.durationSeconds || 0;
  const progress = totalDuration > 0 ? Math.min(100, (currentTime / totalDuration) * 100) : 0;
  const trackMeta = currentTrack
    ? [currentTrack.artist, currentTrack.album || (currentTrack.source === "local" ? "本地音乐" : "B站音乐")]
        .filter(Boolean)
        .join(" / ")
    : "从 B站搜索或本地导入一首歌，播放内核就开始工作了";
  const playStatusLabel = currentTrack && isPlaying ? "正在播放" : "接着上次";
  const qualityLabel = currentTrack?.qualityLabel?.trim() || "";
  const isBilibiliTrack = currentTrack?.source === "bilibili";
  const [displayedQualityLabel, setDisplayedQualityLabel] = useState("");

  useLayoutEffect(() => {
    if (qualityLabel) {
      setDisplayedQualityLabel(qualityLabel);
      return;
    }
    if (!currentTrack || !isBilibiliTrack) {
      setDisplayedQualityLabel("");
    }
  }, [currentTrack?.id, isBilibiliTrack, qualityLabel]);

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

  useLayoutEffect(() => {
    const viewport = titleViewportRef.current;
    const titleContent = titleTrackRef.current?.firstElementChild as HTMLElement | null;
    if (!viewport || !titleContent) {
      setTitleScrollDistance(0);
      return;
    }

    const measure = () => {
      const overflow = titleContent.scrollWidth - viewport.clientWidth;
      setTitleScrollDistance(overflow > 1 ? overflow : 0);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(viewport);
    window.addEventListener("resize", measure);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, [heroTitle]);

  return (
    <div className="view is-active home-view" data-panel="home">
      <header className="view-head">
        <div>
          <h1>{displayName ? `${greeting}，${displayName}` : greeting}</h1>
          <p>从上次停下的地方继续，或者去 B 站找点新的声音。</p>
        </div>
        <div className="source-status is-blue">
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
              {displayedQualityLabel ? (
                <span className="quality-pill">
                  <span key={displayedQualityLabel} className="quality-pill-text">
                    {displayedQualityLabel}
                  </span>
                </span>
              ) : null}
            </div>
            <h2
              id="continue-title"
              ref={titleViewportRef}
              className={titleOverflowing ? "is-marquee" : undefined}
              style={{ "--continue-title-shift": `${-titleScrollDistance}px` } as CSSProperties}
            >
              <span
                ref={titleTrackRef}
                key={heroTitle}
                className={`continue-title-track${
                  titleOverflowing ? " is-scrolling" : ""
                }`}
              >
                <span>{heroTitle}</span>
              </span>
            </h2>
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
                <Icon name="playlist-plus" />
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
          <ol className="queue-list" ref={queueListRef}>
            {queue.length > 0 ? (
              queue.map((track, index) => {
                const isCurrent = index === currentIndex;
                // 标记只跟着「正在响」走：暂停时 equalizer 和缩进一起收回去，
                // 只有歌名保留主色，表示这是当前这首。
                const isNowPlaying = isCurrent && isPlaying;
                return (
                  <li
                    className={`queue-item${isCurrent ? " is-current" : ""}${
                      isNowPlaying ? " is-playing" : ""
                    }`}
                    key={track.id}
                  >
                    <button
                      className="queue-item-main"
                      type="button"
                      aria-current={isCurrent ? "true" : undefined}
                      aria-label={`${
                        isCurrent ? (isPlaying ? "正在播放" : "继续播放") : "播放"
                      } ${track.title}`}
                      onClick={() => void playTrackAt(index)}
                      onContextMenu={(event) =>
                        openSongMenu(event, {
                          track,
                          onPlay: () => playTrackAt(index),
                          move: {
                            label: "加入歌单",
                          },
                          delete: {
                            label: "从播放队列移除",
                            successMessage: `已从播放队列移除《${track.title}》`,
                            run: () => removeTrackAt(index),
                          },
                        })
                      }
                    >
                      <span className="queue-item-flag" aria-hidden="true">
                        {isCurrent ? (
                          <span className="equalizer queue-item-equalizer">
                            <i />
                            <i />
                            <i />
                            <i />
                          </span>
                        ) : null}
                      </span>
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
            <button
              className="recent-track"
              type="button"
              key={entry.track.id}
              onClick={() => void playRecent(index)}
              onContextMenu={(event) =>
                openSongMenu(event, {
                  track: historyTrackToPlayerTrack(entry.track),
                  onPlay: () => playRecent(index),
                  move: {
                    label: "加入歌单",
                  },
                  delete: {
                    label: "从播放历史移除",
                    successMessage: `已从播放历史移除《${entry.track.title}》`,
                    run: () => removeHistoryTrack(entry.track.id),
                  },
                })
              }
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
              <span className="source-pill">
                {entry.track.source === "bilibili" ? "B站" : "本地"}
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
