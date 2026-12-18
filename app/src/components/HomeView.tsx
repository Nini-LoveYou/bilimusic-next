import {
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type MouseEvent as ReactMouseEvent,
} from "react";
import { useGreeting } from "../greeting";
import { usePlayerStore } from "../playerStore";
import { usePlaylistStore, isLikedPlaylist, type MusicPlaylist } from "../playlistStore";
import { useCoverAccent } from "../coverAccent";
import { useHeldValue } from "../useExitMotion";
import { usePlayIconSwap } from "../usePlayIconSwap";
import type { BiliAccount } from "../types";
import { CoverImage, useCoverImage } from "./CoverImage";
import { Icon } from "./Icon";
import { PlaylistArtwork } from "./PlaylistArtwork";
import { PlaylistCreateDialog } from "./PlaylistCreateDialog";
import { PlaylistHideConfirmDialog } from "./PlaylistHideConfirmDialog";
import { usePlaylistContextMenu, useSongContextMenu } from "./SongContextMenu";

interface HomeViewProps {
  account: BiliAccount | null;
  liked: boolean;
  runtimeLabel: string;
  onNotify: (message: string) => void;
  onLikeToggle: () => void;
  onAddToPlaylist: () => void;
  onOpenLocal: () => void;
  onOpenQueue: () => void;
  onOpenPlaylists: () => void;
  onOpenPlaylist: (playlistId: string) => void;
}

// 一行 6 格铺满；超出的歌单交给右上角「全部歌单」。
const HOME_PLAYLIST_LIMIT = 6;

const artClasses = ["art-a", "art-b", "art-c", "art-d", "art-e"];

function formatTime(seconds: number) {
  const safe = Math.max(0, Math.floor(seconds));
  return `${Math.floor(safe / 60)}:${String(safe % 60).padStart(2, "0")}`;
}

export function HomeView({
  account,
  liked,
  runtimeLabel,
  onNotify,
  onLikeToggle,
  onAddToPlaylist,
  onOpenLocal,
  onOpenQueue,
  onOpenPlaylists,
  onOpenPlaylist,
}: HomeViewProps) {
  const { openSongMenu } = useSongContextMenu();
  const { openPlaylistMenu } = usePlaylistContextMenu();
  const greeting = useGreeting();
  const displayName = account?.isLoggedIn ? account.name.trim() : "";
  const playlists = usePlaylistStore((state) => state.playlists);
  // 顺序跟「我的歌单」页面一致：那边拖动排过序，首页不再自己算一套。
  const visiblePlaylists = useMemo(
    () => playlists.filter((playlist) => !playlist.hidden),
    [playlists],
  );
  const homePlaylists = useMemo(
    () => visiblePlaylists.slice(0, HOME_PLAYLIST_LIMIT),
    [visiblePlaylists],
  );
  // 首页只给「没有可见的用户歌单」补创建卡（「我喜欢的音乐」不算），
  // 避免全部隐藏后整块歌单区消失、留下空白。
  const showCreateCard = visiblePlaylists.every((playlist) => isLikedPlaylist(playlist));
  const setPlaylistHidden = usePlaylistStore((state) => state.setPlaylistHidden);
  const [createOpen, setCreateOpen] = useState(false);
  const [hideTarget, setHideTarget] = useState<MusicPlaylist | null>(null);
  const shownHideTarget = useHeldValue(hideTarget);
  // 首页歌单卡右键：只给系统歌单「我喜欢的音乐」多一项隐藏/显示。
  const openHomePlaylistMenu = (
    event: ReactMouseEvent<HTMLElement>,
    playlist: MusicPlaylist,
  ) => {
    const likedPlaylist = isLikedPlaylist(playlist);
    const toggleHidden = () => {
      // 显示不用确认；隐藏先弹二次确认，避免误点把卡片收走。
      if (!playlist.hidden) {
        setHideTarget(playlist);
        return;
      }
      setPlaylistHidden(playlist.id, false);
      onNotify(`已显示「${playlist.title}」`);
    };
    openPlaylistMenu(event, {
      title: playlist.title,
      meta: `${playlist.tracks.length} 首音乐 · ${likedPlaylist ? "系统歌单" : "我的歌单"}`,
      system: likedPlaylist,
      hidden: Boolean(playlist.hidden),
      onOpen: () => onOpenPlaylist(playlist.id),
      onToggleHidden: likedPlaylist ? toggleHidden : undefined,
    });
  };
  const confirmHidePlaylist = () => {
    if (!hideTarget) return;
    setPlaylistHidden(hideTarget.id, true);
    onNotify(`已隐藏「${hideTarget.title}」`);
    setHideTarget(null);
  };
  const currentTrack = usePlayerStore((state) => state.queue[state.currentIndex] ?? null);
  const queue = usePlayerStore((state) => state.queue);
  const currentIndex = usePlayerStore((state) => state.currentIndex);
  const isPlaying = usePlayerStore((state) => state.isPlaying);
  const playIconArmed = usePlayIconSwap(isPlaying);
  const currentTime = usePlayerStore((state) => state.currentTime);
  const duration = usePlayerStore((state) => state.duration);
  const toggle = usePlayerStore((state) => state.toggle);
  const playTrackAt = usePlayerStore((state) => state.playTrackAt);
  const removeTrackAt = usePlayerStore((state) => state.removeTrackAt);
  const currentCover = currentTrack?.sourceCoverUrl || currentTrack?.coverUrl;
  const cardCover = useCoverImage(currentCover, "card");
  const coverAccent = useCoverAccent(cardCover.src);
  const [titleScrollDistance, setTitleScrollDistance] = useState(0);
  const titleViewportRef = useRef<HTMLHeadingElement>(null);
  const titleTrackRef = useRef<HTMLSpanElement>(null);
  const heroTitle = currentTrack?.title ?? "让播放器开始工作";
  const titleOverflowing = titleScrollDistance > 0;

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
              <button
                className={`play-main${playIconArmed ? " play-icon-armed" : ""}`}
                id="hero-play"
                type="button"
                onClick={handlePlayToggle}
              >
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

      <section className="home-playlists" aria-labelledby="home-playlists-title">
        <div className="home-section-head">
          <h2 id="home-playlists-title">我的歌单</h2>
          <span className="home-section-count">{visiblePlaylists.length} 个歌单</span>
          <button className="home-section-link" type="button" onClick={onOpenPlaylists}>
            全部歌单
            <Icon name="arrow" />
          </button>
        </div>
        <div className="home-playlist-row">
          {homePlaylists.map((playlist) => (
            <button
              key={playlist.id}
              className="home-playlist-card"
              type="button"
              aria-label={`打开歌单《${playlist.title}》`}
              onClick={() => onOpenPlaylist(playlist.id)}
              onContextMenu={(event) => openHomePlaylistMenu(event, playlist)}
            >
              <PlaylistArtwork playlist={playlist} className="home-playlist-cover" />
              <span className="home-playlist-copy">
                <strong>{playlist.title}</strong>
                <span>{playlist.tracks.length} 首音乐</span>
              </span>
            </button>
          ))}
          {showCreateCard ? (
            <button
              className="home-playlist-card"
              type="button"
              onClick={() => setCreateOpen(true)}
            >
              <span className="home-playlist-cover collection-create-cover">
                <Icon name="playlist-plus" />
              </span>
              <span className="home-playlist-copy">
                <strong>新建歌单</strong>
                <span>从空白开始整理</span>
              </span>
            </button>
          ) : null}
        </div>
      </section>

      <PlaylistCreateDialog
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        onCreated={(playlist) => {
          setCreateOpen(false);
          onNotify(`已新建歌单「${playlist.title}」`);
          onOpenPlaylist(playlist.id);
        }}
      />

      {shownHideTarget ? (
        <PlaylistHideConfirmDialog
          open={hideTarget !== null}
          playlistTitle={shownHideTarget.title}
          onConfirm={confirmHidePlaylist}
          onClose={() => setHideTarget(null)}
        />
      ) : null}
    </div>
  );
}
