import { invoke } from "@tauri-apps/api/core";
import { useCallback, useEffect, useRef, useState } from "react";
import { usePlayerStore, type PlayerTrack } from "../playerStore";
import { usePlaylistStore } from "../playlistStore";
import type { BiliAccount } from "../types";
import { Icon } from "./Icon";
import { PlaylistPickerDialog } from "./PlaylistPickerDialog";
import { RemoteArtwork } from "./RemoteArtwork";

interface FavoritesViewProps {
  account: BiliAccount | null;
  onOpenAccount: () => void;
  onNotify: (message: string) => void;
}

interface FavoriteFolder {
  id: number;
  title: string;
  coverUrl: string;
  sourceCoverUrl: string;
  mediaCount: number;
  playCount: number;
}

interface FavoriteMedia {
  bvid: string;
  title: string;
  artist: string;
  coverUrl: string;
  sourceCoverUrl: string;
  durationSeconds: number;
  partCount: number;
  firstCid: number | null;
  description: string;
}

interface FavoritePage {
  folderId: number;
  folderTitle: string;
  mediaCount: number;
  page: number;
  pageSize: number;
  hasMore: boolean;
  items: FavoriteMedia[];
}

interface VideoPart {
  cid: number;
  page: number;
  title: string;
  durationSeconds: number;
}

interface VideoDetail {
  bvid: string;
  aid: number;
  title: string;
  artist: string;
  coverUrl: string;
  sourceCoverUrl: string;
  description: string;
  playCount: number;
  parts: VideoPart[];
}

type BulkAction = "play" | "queue" | "playlist" | null;

const PAGE_SIZE = 20;
const MAX_IMPORT_ITEMS = 600;

function formatDuration(seconds: number) {
  const safe = Math.max(0, Math.floor(seconds));
  const hours = Math.floor(safe / 3600);
  const minutes = Math.floor((safe % 3600) / 60);
  const rest = safe % 60;
  if (hours > 0) {
    return `${hours}:${String(minutes).padStart(2, "0")}:${String(rest).padStart(2, "0")}`;
  }
  return `${minutes}:${String(rest).padStart(2, "0")}`;
}

function formatCount(value: number) {
  if (value >= 100_000_000) return `${(value / 100_000_000).toFixed(1)} 亿`;
  if (value >= 10_000) return `${(value / 10_000).toFixed(1)} 万`;
  return value.toLocaleString("zh-CN");
}

function errorMessage(error: unknown, fallback: string) {
  return typeof error === "string" ? error : error instanceof Error ? error.message : fallback;
}

function trackFromPart(video: VideoDetail, part: VideoPart): PlayerTrack {
  const isCollection = video.parts.length > 1;
  return {
    id: `bilibili:${video.bvid}:${part.cid}`,
    title: isCollection ? part.title : video.title,
    artist: video.artist || "B站视频",
    album: isCollection ? `收藏夹 · ${video.title}` : "B站收藏夹",
    coverUrl: video.coverUrl || null,
    sourceCoverUrl: video.sourceCoverUrl || null,
    streamUrl: "",
    durationSeconds: part.durationSeconds,
    source: "bilibili",
    bilibili: { bvid: video.bvid, cid: part.cid },
  };
}

function trackFromMedia(media: FavoriteMedia, cid: number): PlayerTrack {
  return {
    id: `bilibili:${media.bvid}:${cid}`,
    title: media.title,
    artist: media.artist || "B站视频",
    album: "B站收藏夹",
    coverUrl: media.coverUrl || null,
    sourceCoverUrl: media.sourceCoverUrl || null,
    streamUrl: "",
    durationSeconds: media.durationSeconds,
    source: "bilibili",
    bilibili: { bvid: media.bvid, cid },
  };
}

export function FavoritesView({ account, onOpenAccount, onNotify }: FavoritesViewProps) {
  const [folders, setFolders] = useState<FavoriteFolder[]>([]);
  const [selectedFolderId, setSelectedFolderId] = useState<number | null>(null);
  const [mediaCount, setMediaCount] = useState(0);
  const [items, setItems] = useState<FavoriteMedia[]>([]);
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(false);
  const [isLoadingFolders, setIsLoadingFolders] = useState(false);
  const [isLoadingItems, setIsLoadingItems] = useState(false);
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const [error, setError] = useState("");
  const [selectedMedia, setSelectedMedia] = useState<FavoriteMedia | null>(null);
  const [selectedVideo, setSelectedVideo] = useState<VideoDetail | null>(null);
  const [isLoadingDetail, setIsLoadingDetail] = useState(false);
  const [busyBvid, setBusyBvid] = useState("");
  const [busyPartCid, setBusyPartCid] = useState<number | null>(null);
  const [bulkAction, setBulkAction] = useState<BulkAction>(null);
  const [pickerTracks, setPickerTracks] = useState<PlayerTrack[] | null>(null);
  const folderSequence = useRef(0);
  const itemSequence = useRef(0);
  const detailSequence = useRef(0);
  const detailCache = useRef(new Map<string, VideoDetail>());
  const detailPanel = useRef<HTMLElement>(null);
  const playQueue = usePlayerStore((state) => state.playQueue);
  const enqueueTracks = usePlayerStore((state) => state.enqueueTracks);
  const createPlaylist = usePlaylistStore((state) => state.createPlaylist);
  const addTracks = usePlaylistStore((state) => state.addTracks);

  const selectedFolder =
    folders.find((folder) => folder.id === selectedFolderId) ?? null;

  const loadVideo = useCallback(async (media: FavoriteMedia) => {
    const cached = detailCache.current.get(media.bvid);
    if (cached) return cached;
    const video = await invoke<VideoDetail>("get_bilibili_parts", { bvid: media.bvid });
    detailCache.current.set(media.bvid, video);
    return video;
  }, []);

  const firstPartTrack = useCallback(
    async (media: FavoriteMedia) => {
      if (media.partCount <= 1 && media.firstCid) {
        return trackFromMedia(media, media.firstCid);
      }
      const video = await loadVideo(media);
      const part = video.parts[0];
      if (!part) throw new Error("这个视频没有可播放的分 P。");
      return trackFromPart(video, part);
    },
    [loadVideo],
  );

  const loadFolderPage = useCallback(
    async (folderId: number, nextPage: number, append: boolean) => {
      const sequence = ++itemSequence.current;
      if (append) {
        setIsLoadingMore(true);
      } else {
        setIsLoadingItems(true);
        setItems([]);
        setPage(1);
        setHasMore(false);
        setSelectedMedia(null);
        setSelectedVideo(null);
      }
      setError("");
      try {
        const result = await invoke<FavoritePage>("get_bilibili_favorite_items", {
          mediaId: folderId,
          page: nextPage,
          pageSize: PAGE_SIZE,
        });
        if (sequence !== itemSequence.current) return;
        setMediaCount(result.mediaCount);
        setPage(result.page);
        setHasMore(result.hasMore);
        setItems((current) => {
          if (!append) return result.items;
          const seen = new Set(current.map((item) => item.bvid));
          return [...current, ...result.items.filter((item) => !seen.has(item.bvid))];
        });
      } catch (loadError) {
        if (sequence !== itemSequence.current) return;
        const message = errorMessage(loadError, "读取收藏夹内容失败。");
        setError(message);
        onNotify(message);
      } finally {
        if (sequence === itemSequence.current) {
          setIsLoadingItems(false);
          setIsLoadingMore(false);
        }
      }
    },
    [onNotify],
  );

  const loadFolders = useCallback(async () => {
    const sequence = ++folderSequence.current;
    setIsLoadingFolders(true);
    setError("");
    try {
      const nextFolders = await invoke<FavoriteFolder[]>("get_bilibili_favorite_folders");
      if (sequence !== folderSequence.current) return;
      setFolders(nextFolders);
    } catch (loadError) {
      if (sequence !== folderSequence.current) return;
      const message = errorMessage(loadError, "读取 B站收藏夹失败。");
      setError(message);
      onNotify(message);
    } finally {
      if (sequence === folderSequence.current) setIsLoadingFolders(false);
    }
  }, [onNotify]);

  useEffect(() => {
    if (!account?.isLoggedIn) {
      folderSequence.current += 1;
      itemSequence.current += 1;
      detailSequence.current += 1;
      setFolders([]);
      setSelectedFolderId(null);
      setItems([]);
      setSelectedMedia(null);
      setSelectedVideo(null);
      setError("");
      return;
    }
    void loadFolders();
  }, [account?.isLoggedIn, account?.mid, loadFolders]);

  const openFolder = (folderId: number) => {
    detailSequence.current += 1;
    setSelectedFolderId(folderId);
    setSelectedMedia(null);
    setSelectedVideo(null);
    void loadFolderPage(folderId, 1, false);
  };

  const closeFolder = () => {
    folderSequence.current += 1;
    itemSequence.current += 1;
    detailSequence.current += 1;
    setSelectedFolderId(null);
    setItems([]);
    setSelectedMedia(null);
    setSelectedVideo(null);
    setError("");
  };

  const openMedia = async (media: FavoriteMedia) => {
    const sequence = ++detailSequence.current;
    setSelectedMedia(media);
    setSelectedVideo(null);
    setIsLoadingDetail(true);
    try {
      const video = await loadVideo(media);
      if (sequence !== detailSequence.current) return;
      setSelectedVideo(video);
      window.setTimeout(() => {
        detailPanel.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
      }, 60);
    } catch (loadError) {
      if (sequence !== detailSequence.current) return;
      onNotify(errorMessage(loadError, "读取视频分 P 失败。"));
      setSelectedMedia(null);
    } finally {
      if (sequence === detailSequence.current) setIsLoadingDetail(false);
    }
  };

  const playMedia = async (media: FavoriteMedia) => {
    if (media.partCount > 1) {
      await openMedia(media);
      onNotify(`这个视频有 ${media.partCount} 个分 P，请选择要播放的一段`);
      return;
    }
    setBusyBvid(media.bvid);
    try {
      await playFolderFrom(media.bvid);
    } catch (playError) {
      onNotify(errorMessage(playError, "无法播放这个收藏视频。"));
    } finally {
      setBusyBvid("");
    }
  };

  const openMediaPicker = async (media: FavoriteMedia) => {
    setBusyBvid(media.bvid);
    try {
      setPickerTracks([await firstPartTrack(media)]);
    } catch (pickerError) {
      onNotify(errorMessage(pickerError, "读取歌曲信息失败。"));
    } finally {
      setBusyBvid("");
    }
  };

  const playPart = async (part: VideoPart) => {
    if (!selectedVideo) return;
    setBusyBvid(selectedVideo.bvid);
    setBusyPartCid(part.cid);
    try {
      const track = trackFromPart(selectedVideo, part);
      await playFolderFrom(selectedVideo.bvid, track);
    } catch (playError) {
      onNotify(errorMessage(playError, "无法播放这个分 P。"));
    } finally {
      setBusyBvid("");
      setBusyPartCid(null);
    }
  };

  const openPartPicker = (part: VideoPart) => {
    if (!selectedVideo) return;
    setPickerTracks([trackFromPart(selectedVideo, part)]);
  };

  const collectFolderTracks = async (folderId: number) => {
    const allItems: FavoriteMedia[] = [];
    const seen = new Set<string>();
    let nextPage = 1;
    let more = true;
    while (more) {
      const result = await invoke<FavoritePage>("get_bilibili_favorite_items", {
        mediaId: folderId,
        page: nextPage,
        pageSize: PAGE_SIZE,
      });
      for (const item of result.items) {
        if (!seen.has(item.bvid) && allItems.length < MAX_IMPORT_ITEMS) {
          seen.add(item.bvid);
          allItems.push(item);
        }
      }
      more = result.hasMore && nextPage < 40 && allItems.length < MAX_IMPORT_ITEMS;
      nextPage += 1;
    }

    const tracks: PlayerTrack[] = [];
    let failed = 0;
    for (let index = 0; index < allItems.length; index += 4) {
      const chunk = allItems.slice(index, index + 4);
      const resolved = await Promise.all(
        chunk.map(async (media) => {
          try {
            return await firstPartTrack(media);
          } catch {
            return null;
          }
        }),
      );
      for (const track of resolved) {
        if (track) {
          tracks.push(track);
        } else {
          failed += 1;
        }
      }
    }
    return { tracks, failed };
  };

  const playFolderFrom = async (anchorBvid: string, preferredTrack?: PlayerTrack) => {
    if (!selectedFolderId) throw new Error("请先打开一个收藏夹。");
    const { tracks, failed } = await collectFolderTracks(selectedFolderId);
    if (tracks.length === 0) {
      throw new Error("这个收藏夹里没有可以播放的视频。");
    }

    const queueTracks = preferredTrack
      ? tracks.map((track) =>
          track.bilibili?.bvid === anchorBvid ? preferredTrack : track,
        )
      : tracks;
    const startIndex = queueTracks.findIndex(
      (track) => track.bilibili?.bvid === anchorBvid,
    );
    if (startIndex < 0) {
      throw new Error("这首歌暂时无法加入收藏夹播放队列。");
    }

    await playQueue(queueTracks, startIndex);
    const failedNote = failed > 0 ? `，${failed} 个视频读取失败已跳过` : "";
    onNotify(
      `正在播放《${queueTracks[startIndex].title}》 · 收藏夹 ${queueTracks.length} 首已加入队列${failedNote}`,
    );
  };

  const importFolder = async (action: Exclude<BulkAction, null>) => {
    if (!selectedFolderId) return;
    setBulkAction(action);
    try {
      const { tracks, failed } = await collectFolderTracks(selectedFolderId);
      if (tracks.length === 0) {
        throw new Error("这个收藏夹里没有可以导入的视频。");
      }

      if (action === "play") {
        await playQueue(tracks, 0);
      } else if (action === "queue") {
        enqueueTracks(tracks);
      } else {
        const playlist = createPlaylist({
          title: selectedFolder?.title || "B站收藏夹",
          description: `从 B站收藏夹「${selectedFolder?.title || "收藏夹"}」导入`,
          coverUrl: selectedFolder?.sourceCoverUrl || selectedFolder?.coverUrl || null,
        });
        addTracks(playlist.id, tracks);
        onNotify(
          `已生成歌单「${playlist.title}」，共 ${tracks.length} 首音乐${
            failed > 0 ? `，${failed} 个视频读取失败已跳过` : ""
          }`,
        );
        setBulkAction(null);
        return;
      }

      const failedNote = failed > 0 ? `，${failed} 个视频读取失败已跳过` : "";
      onNotify(
        `${action === "play" ? "开始播放" : "已加入播放队列"} ${tracks.length} 个视频${failedNote}`,
      );
    } catch (importError) {
      onNotify(errorMessage(importError, "整理整个收藏夹失败。"));
    } finally {
      setBulkAction(null);
    }
  };

  const isLoggedIn = Boolean(account?.isLoggedIn);
  const isBulkBusy = bulkAction !== null;

  if (!selectedFolderId) {
    return (
      <div className="view source-page collection-page is-active" data-panel="favorites">
        <header className="view-head">
          <div>
            <h1>B站收藏夹</h1>
            <p>点开收藏夹，可以整夹生成歌单，也可以把喜欢的视频逐首加入歌单。</p>
          </div>
          <div className="collection-head-actions">
            <div className="source-status">
              <span className="dot" aria-hidden="true" />
              {isLoggedIn ? `已登录 ${account?.name}` : "需要登录 B站账号"}
            </div>
            <button
              className="collection-secondary"
              type="button"
              disabled={!isLoggedIn || isLoadingFolders}
              onClick={() => void loadFolders()}
            >
              <Icon name="repeat" />
              {isLoadingFolders ? "读取中..." : "刷新"}
            </button>
          </div>
        </header>

        {!isLoggedIn ? (
          <section className="collection-empty-detail">
            <span>
              <Icon name="bookmark" />
            </span>
            <h2>登录后读取你的收藏</h2>
            <p>收藏夹和视频信息只在本机读取，登录 Cookie 也已保存在本机应用数据目录。</p>
            <button className="collection-primary" type="button" onClick={onOpenAccount}>
              登录 B站账号
            </button>
          </section>
        ) : isLoadingFolders && folders.length === 0 ? (
          <div className="collection-loading" aria-busy="true">
            <span className="bili-spinner" aria-hidden="true" />
            <span>正在读取收藏夹...</span>
          </div>
        ) : folders.length === 0 ? (
          <section className="collection-empty-detail">
            <span>
              <Icon name="bookmark" />
            </span>
            <h2>{error ? "收藏夹读取失败" : "还没有收藏夹"}</h2>
            <p>{error || "在 B站收藏视频后，回到这里点击刷新就能看到。"}</p>
            <button className="collection-primary" type="button" onClick={() => void loadFolders()}>
              再试一次
            </button>
          </section>
        ) : (
          <div className="collection-grid">
            {folders.map((folder) => (
              <button
                className="collection-card"
                type="button"
                key={folder.id}
                onClick={() => openFolder(folder.id)}
              >
                <RemoteArtwork
                  className="collection-card-cover"
                  src={folder.sourceCoverUrl || folder.coverUrl}
                  fallbackIcon="bookmark"
                  variant="card"
                />
                <span className="collection-card-copy">
                  <strong>{folder.title}</strong>
                  <span>
                    {formatCount(folder.mediaCount)} 首音乐 · {formatCount(folder.playCount)} 次播放
                  </span>
                </span>
              </button>
            ))}
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="view source-page collection-page is-active" data-panel="favorites">
      <header className="collection-detail-head">
        <button
          className="collection-back"
          type="button"
          aria-label="返回收藏夹列表"
          onClick={closeFolder}
        >
          <Icon name="arrow" />
        </button>
        <RemoteArtwork
          className="collection-detail-cover"
          src={selectedFolder?.sourceCoverUrl || selectedFolder?.coverUrl}
          fallbackIcon="bookmark"
          variant="card"
        />
        <div className="collection-detail-copy">
          <span>B站收藏夹</span>
          <h1>{selectedFolder?.title || "正在读取..."}</h1>
          <p>
            点播任意歌曲会把整个收藏夹加入播放队列；整夹生成歌单时，每个视频默认取首 P。
          </p>
          <small>
            {formatCount(mediaCount)} 首音乐 · {formatCount(selectedFolder?.playCount ?? 0)} 次播放
          </small>
        </div>
        <div className="collection-detail-actions">
          <button
            className="collection-secondary"
            type="button"
            disabled={isBulkBusy || mediaCount === 0}
            onClick={() => void importFolder("playlist")}
          >
            {bulkAction === "playlist" ? "正在生成..." : "导入为歌单"}
          </button>
          <button
            className="collection-secondary"
            type="button"
            disabled={isBulkBusy || mediaCount === 0}
            onClick={() => void importFolder("queue")}
          >
            {bulkAction === "queue" ? "正在整理..." : "全部加入队列"}
          </button>
          <button
            className="collection-primary"
            type="button"
            disabled={isBulkBusy || mediaCount === 0}
            onClick={() => void importFolder("play")}
          >
            <Icon name="play" />
            {bulkAction === "play" ? "正在整理..." : "播放全部"}
          </button>
        </div>
      </header>

      {selectedMedia ? (
        <section className="fav-detail" ref={detailPanel} aria-busy={isLoadingDetail}>
          {isLoadingDetail ? (
            <div className="fav-detail-loading">
              <span className="bili-spinner" aria-hidden="true" />
              <span>正在读取视频分 P...</span>
            </div>
          ) : selectedVideo ? (
            <>
              <div className="fav-detail-summary">
                <RemoteArtwork
                  className="fav-detail-cover"
                  src={selectedVideo.sourceCoverUrl || selectedVideo.coverUrl}
                  fallbackIcon="search-play"
                  variant="card"
                />
                <div className="fav-detail-copy">
                  <span>
                    {selectedVideo.bvid} · {selectedVideo.parts.length} P ·{" "}
                    {formatCount(selectedVideo.playCount)} 播放
                  </span>
                  <h3>{selectedVideo.title}</h3>
                  <p>{selectedVideo.artist}</p>
                </div>
                <button
                  className="fav-detail-close"
                  type="button"
                  aria-label="关闭视频详情"
                  onClick={() => {
                    detailSequence.current += 1;
                    setSelectedMedia(null);
                    setSelectedVideo(null);
                  }}
                >
                  ×
                </button>
              </div>
              <div className="fav-parts" aria-label="选择分 P">
                {selectedVideo.parts.map((part) => (
                  <div className="fav-part-row" key={part.cid}>
                    <button
                      className="fav-part-main"
                      type="button"
                      disabled={busyPartCid !== null}
                      onClick={() => void playPart(part)}
                    >
                      <span className="fav-part-index">P{part.page}</span>
                      <span className="fav-part-title">{part.title}</span>
                      <span className="fav-part-duration">
                        {formatDuration(part.durationSeconds)}
                      </span>
                      <span className="fav-part-play" aria-hidden="true">
                        {busyPartCid === part.cid ? (
                          <span className="bili-spinner" />
                        ) : (
                          <Icon name="play" />
                        )}
                      </span>
                    </button>
                    <button
                      className="fav-part-add"
                      type="button"
                      aria-label={`将 P${part.page} 加入歌单`}
                      title="加入歌单"
                      onClick={() => openPartPicker(part)}
                    >
                      +
                    </button>
                  </div>
                ))}
              </div>
            </>
          ) : null}
        </section>
      ) : null}

      {isLoadingItems ? (
        <div className="fav-list">
          {Array.from({ length: 5 }, (_, index) => (
            <div className="fav-item fav-item-skeleton" key={index}>
              <span className="bili-skeleton-cover" />
              <span className="bili-skeleton-copy">
                <i />
                <i />
                <i />
              </span>
            </div>
          ))}
        </div>
      ) : error && items.length === 0 ? (
        <div className="fav-inline-error" role="status">
          <Icon name="bookmark" />
          <strong>这次没有读取成功</strong>
          <span>{error}</span>
          <button type="button" onClick={() => selectedFolderId && void loadFolderPage(selectedFolderId, 1, false)}>
            重新读取
          </button>
        </div>
      ) : items.length === 0 ? (
        <div className="fav-inline-error">
          <Icon name="bookmark" />
          <strong>这个收藏夹还是空的</strong>
          <span>换个收藏夹看看，或者去 B站收藏一些视频。</span>
        </div>
      ) : (
        <>
          <div className="fav-list">
            {items.map((media) => (
              <article
                className={`fav-item${selectedMedia?.bvid === media.bvid ? " is-selected" : ""}`}
                key={media.bvid}
              >
                <button
                  className="fav-item-main"
                  type="button"
                  onClick={() => void playMedia(media)}
                >
                  <span className="fav-item-cover-wrap">
                    <RemoteArtwork
                      className="fav-item-cover"
                      src={media.sourceCoverUrl || media.coverUrl}
                      fallbackIcon="search-play"
                      variant="card"
                    />
                    <span className="fav-item-cover-duration">
                      {formatDuration(media.durationSeconds)}
                    </span>
                  </span>
                  <span className="fav-item-copy">
                    <strong>{media.title}</strong>
                    <span>{media.artist || "B站视频"}</span>
                    <small>
                      {media.partCount > 1 ? `合集 ${media.partCount} P · ` : ""}
                      {media.description || "点击播放，整夹会加入队列"}
                    </small>
                  </span>
                </button>
                <div className="fav-item-actions">
                  <button
                    className="fav-item-add"
                    type="button"
                    disabled={busyBvid === media.bvid}
                    aria-label={`将 ${media.title} 加入歌单`}
                    title="加入歌单"
                    onClick={() => void openMediaPicker(media)}
                  >
                    +
                  </button>
                  <button
                    className="fav-item-play"
                    type="button"
                    disabled={busyBvid === media.bvid}
                    aria-label={`播放 ${media.title}`}
                    onClick={() => void playMedia(media)}
                  >
                    {busyBvid === media.bvid ? (
                      <span className="bili-spinner" />
                    ) : (
                      <Icon name="play" />
                    )}
                  </button>
                </div>
              </article>
            ))}
          </div>
          {hasMore ? (
            <button
              className="fav-load-more"
              type="button"
              disabled={isLoadingMore}
              onClick={() => selectedFolderId && void loadFolderPage(selectedFolderId, page + 1, true)}
            >
              {isLoadingMore ? "正在读取..." : "加载更多"}
            </button>
          ) : null}
        </>
      )}

      <PlaylistPickerDialog
        open={Boolean(pickerTracks)}
        tracks={pickerTracks ?? []}
        onClose={() => setPickerTracks(null)}
        onNotify={onNotify}
      />
    </div>
  );
}
