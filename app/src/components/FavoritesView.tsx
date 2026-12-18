// v1.2 ｜ 2026-12-12 ｜ 收藏夹列表与详情切换补退场淡出

import { invoke } from "@tauri-apps/api/core";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type FormEvent,
} from "react";
import { startTrackDownload } from "../downloadActions";
import { usePlayerStore, type PlayerTrack } from "../playerStore";
import { isLikedPlaylist, usePlaylistStore } from "../playlistStore";
import { useHeldValue, useHoldForExit } from "../useExitMotion";
import type { BiliAccount } from "../types";
import { ConfirmDialog } from "./ConfirmDialog";
import { Icon } from "./Icon";
import { ModalOverlay } from "./ModalOverlay";
import { RemoteArtwork } from "./RemoteArtwork";
import { useSongContextMenu } from "./SongContextMenu";
import { TrackActions } from "./TrackActions";

interface FavoritesViewProps {
  account: BiliAccount | null;
  onOpenAccount: () => void;
  onNotify: (message: string) => void;
  /** 从空歌单跳过来时的目标歌单 id；为空时保持原有「导入为歌单」行为。 */
  importPlaylistId?: string | null;
  /** 导入完成或用户取消后清掉目标歌单。 */
  onClearImportTarget?: () => void;
  /** 整夹导入到目标歌单成功后，打开该歌单详情。 */
  onImportedToPlaylist?: (playlistId: string) => void;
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
  aid: number;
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
  playCount: number;
  page: number;
  pageSize: number;
  hasMore: boolean;
  items: FavoriteMedia[];
}

interface FavoriteFoldersCache {
  folders: FavoriteFolder[];
  cachedAt: number;
}

interface FavoritePageCache {
  page: FavoritePage;
  cachedAt: number;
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

type BulkAction = "play" | "playlist" | "download" | null;
type FavoriteOrder = "mtime" | "view" | "pubtime";

interface FavoriteDownloadRequest {
  action: "all" | "selected";
  folderTitle: string;
  count: number;
}

const PAGE_SIZE = 20;
const MAX_IMPORT_ITEMS = 600;
const BATCH_RESOLVE_CONCURRENCY = 4;
const FAVORITE_CACHE_TTL_MS = 5 * 60 * 1000;
const FAVORITE_ORDER_LABELS: Record<FavoriteOrder, string> = {
  mtime: "最近收藏",
  view: "最多播放",
  pubtime: "最新投稿",
};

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

function immediateTrackFromMedia(media: FavoriteMedia) {
  return media.partCount <= 1 && media.firstCid
    ? trackFromMedia(media, media.firstCid)
    : null;
}

function menuTrackFromMedia(media: FavoriteMedia): PlayerTrack {
  return {
    id: `bilibili:${media.bvid}:pending`,
    title: media.title,
    artist: media.artist || "B站视频",
    album: "B站收藏夹",
    coverUrl: media.coverUrl || null,
    sourceCoverUrl: media.sourceCoverUrl || null,
    streamUrl: "",
    durationSeconds: media.durationSeconds,
    source: "bilibili",
    bilibili: null,
  };
}

export function FavoritesView({
  account,
  onOpenAccount,
  onNotify,
  importPlaylistId = null,
  onClearImportTarget,
  onImportedToPlaylist,
}: FavoritesViewProps) {
  const { openSongMenu } = useSongContextMenu();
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
  const [busyPartCid, setBusyPartCid] = useState<number | null>(null);
  const [bulkAction, setBulkAction] = useState<BulkAction>(null);
  const [bulkProgress, setBulkProgress] = useState("");
  const [downloadConfirm, setDownloadConfirm] = useState<FavoriteDownloadRequest | null>(null);
  const [selectedBvids, setSelectedBvids] = useState<string[]>([]);
  const [isSelectionDownloading, setIsSelectionDownloading] = useState(false);
  const [order, setOrder] = useState<FavoriteOrder>("mtime");
  const [managingTracks, setManagingTracks] = useState(false);
  const [createFolderOpen, setCreateFolderOpen] = useState(false);
  const [newFolderTitle, setNewFolderTitle] = useState("");
  const [newFolderIntro, setNewFolderIntro] = useState("");
  const [isCreatingFolder, setIsCreatingFolder] = useState(false);
  const [deleteFolderOpen, setDeleteFolderOpen] = useState(false);
  const [isDeletingFolder, setIsDeletingFolder] = useState(false);
  const [removeTarget, setRemoveTarget] = useState<FavoriteMedia | null>(null);
  const [isRemovingItem, setIsRemovingItem] = useState(false);
  const folderSequence = useRef(0);
  const itemSequence = useRef(0);
  const detailSequence = useRef(0);
  const detailCache = useRef(new Map<string, VideoDetail>());
  const detailPanel = useRef<HTMLElement>(null);
  const viewRef = useRef<HTMLDivElement>(null);
  const listScrollTop = useRef(0);
  const playQueue = usePlayerStore((state) => state.playQueue);
  const createPlaylist = usePlaylistStore((state) => state.createPlaylist);
  const addTracks = usePlaylistStore((state) => state.addTracks);
  const targetPlaylist = usePlaylistStore((state) =>
    importPlaylistId
      ? state.playlists.find(
          (playlist) => playlist.id === importPlaylistId && !isLikedPlaylist(playlist),
        ) ?? null
      : null,
  );

  const selectedFolder =
    folders.find((folder) => folder.id === selectedFolderId) ?? null;

  // 列表与收藏夹详情切换时先让旧页面淡出，再换内容。
  const { held: viewFolderId, exiting: viewExiting } = useHoldForExit(selectedFolderId);
  const viewSelectedFolder =
    folders.find((folder) => folder.id === viewFolderId) ?? selectedFolder;
  const shownDownloadConfirm = useHeldValue(downloadConfirm);

  // 列表和详情是两个页面，不能沿用同一个 .view 的滚动位置：
  // 进详情固定从顶部开始，返回列表时回到进入前看到的收藏夹。
  useLayoutEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    view.scrollTop = viewFolderId === null ? listScrollTop.current : 0;
  }, [viewFolderId]);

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

  const applyFavoritePage = useCallback((result: FavoritePage, append: boolean) => {
    setMediaCount(result.mediaCount);
    setFolders((current) =>
      current.map((folder) =>
        folder.id === result.folderId
          ? {
              ...folder,
              mediaCount: result.mediaCount,
              playCount: result.playCount,
            }
          : folder,
      ),
    );
    setPage(result.page);
    setHasMore(result.hasMore);
    setItems((current) => {
      if (!append) return result.items;
      const seen = new Set(current.map((item) => item.bvid));
      return [...current, ...result.items.filter((item) => !seen.has(item.bvid))];
    });
  }, []);

  const loadFolderPage = useCallback(
    async (
      folderId: number,
      nextPage: number,
      append: boolean,
      nextOrder: FavoriteOrder = order,
      silent = false,
    ) => {
      const sequence = ++itemSequence.current;
      if (append) {
        setIsLoadingMore(true);
      } else {
        setIsLoadingItems(true);
        setSelectedMedia(null);
        setSelectedVideo(null);
      }
      setError("");
      try {
        const result = await invoke<FavoritePage>("get_bilibili_favorite_items", {
          mediaId: folderId,
          page: nextPage,
          pageSize: PAGE_SIZE,
          order: nextOrder,
        });
        if (sequence !== itemSequence.current) return;
        applyFavoritePage(result, append);
      } catch (loadError) {
        if (sequence !== itemSequence.current) return;
        const message = errorMessage(loadError, "读取收藏夹内容失败。");
        setError(message);
        if (!silent) onNotify(message);
      } finally {
        if (sequence === itemSequence.current) {
          setIsLoadingItems(false);
          setIsLoadingMore(false);
        }
      }
    },
    [applyFavoritePage, onNotify, order],
  );

  const loadFolders = useCallback(async (silent = false) => {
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
      if (!silent) onNotify(message);
    } finally {
      if (sequence === folderSequence.current) setIsLoadingFolders(false);
    }
  }, [onNotify]);

  const openCreateFolder = () => {
    setNewFolderTitle("");
    setNewFolderIntro("");
    setCreateFolderOpen(true);
  };

  const submitCreateFolder = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const title = newFolderTitle.trim();
    if (!title || isCreatingFolder) return;
    setIsCreatingFolder(true);
    try {
      const created = await invoke<FavoriteFolder>("create_bilibili_favorite_folder", {
        title,
        intro: newFolderIntro.trim(),
      });
      setFolders((current) => [...current, created]);
      setCreateFolderOpen(false);
      setNewFolderTitle("");
      setNewFolderIntro("");
      onNotify(`已新建 B站收藏夹「${created.title}」`);
    } catch (createError) {
      onNotify(errorMessage(createError, "新建 B站收藏夹失败。"));
    } finally {
      setIsCreatingFolder(false);
    }
  };

  const changeOrder = (nextOrder: FavoriteOrder) => {
    if (nextOrder === order) return;
    setOrder(nextOrder);
    if (selectedFolderId) {
      void loadFolderPage(selectedFolderId, 1, false, nextOrder);
    }
  };

  const startManagingTracks = () => {
    detailSequence.current += 1;
    setSelectedMedia(null);
    setSelectedVideo(null);
    setManagingTracks(true);
  };

  const confirmDeleteFolder = async () => {
    if (!selectedFolderId || isDeletingFolder) return;
    setIsDeletingFolder(true);
    try {
      await invoke("delete_bilibili_favorite_folder", { mediaId: selectedFolderId });
      setFolders((current) => current.filter((folder) => folder.id !== selectedFolderId));
      closeFolder();
      onNotify("B站收藏夹已删除");
    } catch (deleteError) {
      onNotify(errorMessage(deleteError, "删除 B站收藏夹失败。"));
    } finally {
      setIsDeletingFolder(false);
    }
  };

  const confirmRemoveItem = async () => {
    if (!selectedFolderId || !removeTarget || isRemovingItem) return;
    const target = removeTarget;
    setIsRemovingItem(true);
    try {
      await invoke("remove_bilibili_favorite_items", {
        mediaId: selectedFolderId,
        aids: [target.aid],
      });
      setItems((current) => current.filter((item) => item.bvid !== target.bvid));
      setMediaCount((current) => Math.max(0, current - 1));
      setFolders((current) =>
        current.map((folder) =>
          folder.id === selectedFolderId
            ? { ...folder, mediaCount: Math.max(0, folder.mediaCount - 1) }
            : folder,
        ),
      );
      setRemoveTarget(null);
      onNotify(`已从收藏夹移除《${target.title}》`);
      if (hasMore) {
        await loadFolderPage(selectedFolderId, 1, false);
      }
    } catch (removeError) {
      onNotify(errorMessage(removeError, "移除收藏视频失败。"));
    } finally {
      setIsRemovingItem(false);
    }
  };

  useEffect(() => {
    const mid = account?.mid;
    folderSequence.current += 1;
    itemSequence.current += 1;
    detailSequence.current += 1;
    setFolders([]);
    setMediaCount(0);
    setSelectedFolderId(null);
    setItems([]);
    setPage(1);
    setHasMore(false);
    setSelectedMedia(null);
    setSelectedVideo(null);
    setManagingTracks(false);
    setDownloadConfirm(null);
    setCreateFolderOpen(false);
    setRemoveTarget(null);
    setDeleteFolderOpen(false);
    setError("");
    setIsLoadingFolders(false);
    setIsLoadingItems(false);
    setIsLoadingMore(false);
    if (!account?.isLoggedIn || !mid) return;

    let cancelled = false;
    void (async () => {
      let cachedAt = 0;
      try {
        const cached = await invoke<FavoriteFoldersCache | null>(
          "get_cached_bilibili_favorite_folders",
          { mid },
        );
        if (cancelled) return;
        if (cached) {
          setFolders(cached.folders);
          setError("");
          cachedAt = cached.cachedAt;
        }
      } catch {
        if (cancelled) return;
      }
      if (cancelled) return;
      if (!cachedAt || Date.now() - cachedAt >= FAVORITE_CACHE_TTL_MS) {
        void loadFolders(cachedAt > 0);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [account?.isLoggedIn, account?.mid, loadFolders]);

  useEffect(() => {
    setSelectedBvids([]);
  }, [selectedFolderId, managingTracks]);

  useEffect(() => {
    setSelectedBvids((current) => {
      const available = new Set(items.map((item) => item.bvid));
      const next = current.filter((bvid) => available.has(bvid));
      return next.length === current.length ? current : next;
    });
  }, [items]);

  const openFolder = (folderId: number) => {
    const sequence = ++itemSequence.current;
    detailSequence.current += 1;
    listScrollTop.current = viewRef.current?.scrollTop ?? 0;
    setSelectedFolderId(folderId);
    setMediaCount(0);
    setItems([]);
    setPage(1);
    setHasMore(false);
    setSelectedMedia(null);
    setSelectedVideo(null);
    setManagingTracks(false);
    setDownloadConfirm(null);
    setError("");
    setIsLoadingItems(false);
    setIsLoadingMore(false);
    void (async () => {
      let cachedAt = 0;
      try {
        const cached = await invoke<FavoritePageCache | null>(
          "get_cached_bilibili_favorite_items",
          {
            mediaId: folderId,
            page: 1,
            pageSize: PAGE_SIZE,
            order,
          },
        );
        if (sequence !== itemSequence.current) return;
        if (cached) {
          applyFavoritePage(cached.page, false);
          cachedAt = cached.cachedAt;
        }
      } catch {
        if (sequence !== itemSequence.current) return;
      }
      if (sequence !== itemSequence.current) return;
      if (!cachedAt || Date.now() - cachedAt >= FAVORITE_CACHE_TTL_MS) {
        void loadFolderPage(folderId, 1, false, order, cachedAt > 0);
      }
    })();
  };

  const closeFolder = useCallback(() => {
    folderSequence.current += 1;
    itemSequence.current += 1;
    detailSequence.current += 1;
    setSelectedFolderId(null);
    setManagingTracks(false);
    setDownloadConfirm(null);
    setRemoveTarget(null);
    setDeleteFolderOpen(false);
    setError("");
    // 详情页要先淡出再消失，列表等退场结束再清空，避免淡出过程中内容塌掉。
    const sequence = itemSequence.current;
    window.setTimeout(() => {
      if (itemSequence.current !== sequence) return;
      setItems([]);
      setSelectedMedia(null);
      setSelectedVideo(null);
    }, 200);
  }, []);

  // Esc 从收藏夹详情退回列表，和歌单详情保持一致；弹窗、输入框里按 Esc 仍由它们自己处理。
  useEffect(() => {
    if (selectedFolderId === null) return;
    const handleKeydown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      if (
        deleteFolderOpen ||
        removeTarget !== null ||
        document.querySelector("[aria-modal='true'], .song-context-backdrop")
      ) {
        return;
      }
      const target = event.target;
      if (
        target instanceof HTMLElement &&
        target.closest(
          "textarea, select, input:not([type='checkbox']):not([type='radio']), [contenteditable='true']",
        )
      ) {
        return;
      }
      event.preventDefault();
      closeFolder();
    };
    window.addEventListener("keydown", handleKeydown);
    return () => window.removeEventListener("keydown", handleKeydown);
  }, [selectedFolderId, deleteFolderOpen, removeTarget, closeFolder]);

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
    try {
      await playFolderFrom(media.bvid);
    } catch (playError) {
      onNotify(errorMessage(playError, "无法播放这个收藏视频。"));
    }
  };

  const playPart = async (part: VideoPart) => {
    if (!selectedVideo) return;
    setBusyPartCid(part.cid);
    try {
      const track = trackFromPart(selectedVideo, part);
      await playFolderFrom(selectedVideo.bvid, track);
    } catch (playError) {
      onNotify(errorMessage(playError, "无法播放这个分 P。"));
    } finally {
      setBusyPartCid(null);
    }
  };

  const resolveMediaTracks = useCallback(
    async (
      mediaItems: FavoriteMedia[],
      onProgress?: (finished: number, total: number) => void,
    ) => {
      const resolved: Array<PlayerTrack | null> = mediaItems.map(() => null);
      let cursor = 0;
      let finished = 0;
      const workers = Array.from(
        { length: Math.min(BATCH_RESOLVE_CONCURRENCY, mediaItems.length) },
        async () => {
          while (cursor < mediaItems.length) {
            const index = cursor;
            cursor += 1;
            try {
              resolved[index] = await firstPartTrack(mediaItems[index]);
            } catch {
              resolved[index] = null;
            }
            finished += 1;
            onProgress?.(finished, mediaItems.length);
          }
        },
      );
      await Promise.all(workers);
      return resolved;
    },
    [firstPartTrack],
  );

  const collectFolderTracks = async (
    folderId: number,
    onProgress?: (finished: number, total: number) => void,
  ) => {
    const allItems: FavoriteMedia[] = [];
    const seen = new Set<string>();
    let nextPage = 1;
    let more = true;
    while (more) {
      const result = await invoke<FavoritePage>("get_bilibili_favorite_items", {
        mediaId: folderId,
        page: nextPage,
        pageSize: PAGE_SIZE,
        order,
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

    const resolved = await resolveMediaTracks(allItems, onProgress);
    return {
      tracks: resolved.filter((track): track is PlayerTrack => track !== null),
      failed: resolved.filter((track) => track === null).length,
    };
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
    setBulkProgress("");
    try {
      const { tracks, failed } = await collectFolderTracks(
        selectedFolderId,
        action === "download"
          ? (finished, total) => setBulkProgress(`${finished}/${total}`)
          : undefined,
      );
      if (tracks.length === 0) {
        throw new Error("这个收藏夹里没有可以导入的视频。");
      }

      if (action === "play") {
        await playQueue(tracks, 0);
      } else if (action === "download") {
        let queued = 0;
        for (const track of tracks) {
          try {
            await startTrackDownload(track);
            queued += 1;
          } catch {
            // 单曲入队失败不阻塞其余视频。
          }
        }
        if (queued === 0) throw new Error("没有可以下载的视频。");
        const skipped = failed + (tracks.length - queued);
        onNotify(
          skipped > 0
            ? `已加入下载队列 ${queued} 首，${skipped} 个视频读取失败已跳过，可在下载中心查看进度`
            : `已加入下载队列 ${queued} 首，可在下载中心查看进度`,
        );
        return;
      } else if (targetPlaylist) {
        const added = addTracks(targetPlaylist.id, tracks);
        const notes: string[] = [];
        if (failed > 0) notes.push(`${failed} 个视频读取失败已跳过`);
        if (tracks.length - added > 0) notes.push(`${tracks.length - added} 首已在歌单中`);
        const note = notes.length > 0 ? `，${notes.join("，")}` : "";
        onNotify(
          added > 0
            ? `已将 ${added} 首音乐导入「${targetPlaylist.title}」${note}`
            : `没有新歌可导入「${targetPlaylist.title}」${note}`,
        );
        setBulkAction(null);
        if (onImportedToPlaylist) {
          onImportedToPlaylist(targetPlaylist.id);
        } else {
          onClearImportTarget?.();
        }
        return;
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
      onNotify(`开始播放 ${tracks.length} 个视频${failedNote}`);
    } catch (importError) {
      onNotify(errorMessage(importError, "整理整个收藏夹失败。"));
    } finally {
      setBulkAction(null);
      setBulkProgress("");
    }
  };

  const selectedMediaItems = items.filter((media) => selectedBvids.includes(media.bvid));
  const allMediaSelected = items.length > 0 && selectedBvids.length === items.length;

  const toggleMediaSelected = (bvid: string) => {
    setSelectedBvids((current) =>
      current.includes(bvid)
        ? current.filter((item) => item !== bvid)
        : [...current, bvid],
    );
  };

  const toggleSelectAllMedia = () => {
    setSelectedBvids(allMediaSelected ? [] : items.map((item) => item.bvid));
  };

  const downloadSelectedMedia = async () => {
    if (
      selectedMediaItems.length === 0 ||
      isSelectionDownloading ||
      bulkAction !== null
    ) {
      return;
    }
    const targets = selectedMediaItems;
    setIsSelectionDownloading(true);
    setBulkProgress(`0/${targets.length}`);
    try {
      const resolved = await resolveMediaTracks(targets, (finished, total) => {
        setBulkProgress(`${finished}/${total}`);
      });
      let queued = 0;
      for (const track of resolved) {
        if (!track) continue;
        try {
          await startTrackDownload(track);
          queued += 1;
        } catch {
          // 单曲入队失败不阻塞其余视频。
        }
      }
      if (queued === 0) {
        onNotify("没有可以下载的视频。");
        return;
      }
      const skipped = targets.length - queued;
      setSelectedBvids([]);
      onNotify(
        skipped > 0
          ? `已加入下载队列 ${queued} 首，${skipped} 个视频读取失败已跳过，可在下载中心查看进度`
          : `已加入下载队列 ${queued} 首，可在下载中心查看进度`,
      );
    } finally {
      setIsSelectionDownloading(false);
      setBulkProgress("");
    }
  };

  const requestFolderDownload = () => {
    if (!selectedFolder || bulkAction !== null || isSelectionDownloading) return;
    setDownloadConfirm({
      action: "all",
      folderTitle: selectedFolder.title,
      count: Math.min(mediaCount, MAX_IMPORT_ITEMS),
    });
  };

  const requestSelectedDownload = () => {
    if (
      selectedMediaItems.length === 0 ||
      isSelectionDownloading ||
      bulkAction !== null
    ) {
      return;
    }
    setDownloadConfirm({
      action: "selected",
      folderTitle: selectedFolder?.title ?? "",
      count: selectedMediaItems.length,
    });
  };

  const confirmFavoriteDownload = () => {
    const request = downloadConfirm;
    if (!request) return;
    setDownloadConfirm(null);
    if (request.action === "all") {
      void importFolder("download");
    } else {
      void downloadSelectedMedia();
    }
  };

  const isLoggedIn = Boolean(account?.isLoggedIn);
  const isBulkBusy = bulkAction !== null;

  if (!viewFolderId) {
    return (
      <div
        key="favorites-list"
        ref={viewRef}
        className={`view source-page collection-page is-active${
          viewExiting ? " is-exiting" : ""
        }`}
        data-panel="favorites"
      >
        <header className="view-head">
          <div className="favorites-title-block">
            <h1>B站收藏夹</h1>
            <div className="favorites-subtitle-row">
              <div
                className={`source-status is-plain ${isLoggedIn ? "is-green" : "is-orange"}`}
              >
                <span className="dot" aria-hidden="true" />
                {isLoggedIn ? `已登录 ${account?.name}` : "需要登录 B站账号"}
              </div>
              <p>新增或删除都将同步到关联账号。</p>
            </div>
          </div>
          <div className="collection-head-actions">
            <button
              className="collection-secondary"
              type="button"
              disabled={!isLoggedIn || isLoadingFolders}
              onClick={openCreateFolder}
            >
              <span className="collection-add-mark">+</span>
              新建收藏夹
            </button>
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
            {error ? (
              <button
                className="collection-primary"
                type="button"
                onClick={() => void loadFolders()}
              >
                再试一次
              </button>
            ) : (
              <button className="collection-primary" type="button" onClick={openCreateFolder}>
                新建收藏夹
              </button>
            )}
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

          <ModalOverlay
            open={createFolderOpen}
            className="playlist-modal-backdrop"
            onClose={() => setCreateFolderOpen(false)}
          >
            <form className="playlist-modal playlist-info-form" onSubmit={submitCreateFolder}>
              <header className="playlist-modal-head">
                <div className="playlist-modal-title-wrap">
                  <h2 className="playlist-modal-title">新建收藏夹</h2>
                </div>
                <button
                  className="playlist-modal-close"
                  type="button"
                  aria-label="关闭"
                  onClick={() => setCreateFolderOpen(false)}
                >
                  <Icon name="close" />
                </button>
              </header>
              <label>
                <span>名称</span>
                <input
                  value={newFolderTitle}
                  maxLength={20}
                  autoFocus
                  placeholder="给收藏夹起个名字"
                  onChange={(event) => setNewFolderTitle(event.target.value)}
                />
              </label>
              <label>
                <span>简介（可选）</span>
                <input
                  value={newFolderIntro}
                  maxLength={200}
                  placeholder="一句话介绍"
                  onChange={(event) => setNewFolderIntro(event.target.value)}
                />
              </label>
              <div className="folder-create-footer">
                <p className="folder-create-note">
                  保存到当前 B站账号 · 默认公开
                </p>
                <div className="playlist-create-actions">
                  <button type="button" onClick={() => setCreateFolderOpen(false)}>
                    取消
                  </button>
                  <button
                    className="is-primary"
                    type="submit"
                    disabled={!newFolderTitle.trim() || isCreatingFolder}
                  >
                    {isCreatingFolder ? "正在创建..." : "创建"}
                  </button>
                </div>
              </div>
            </form>
          </ModalOverlay>
      </div>
    );
  }

  return (
    <div
      key={`favorites-folder-${viewFolderId}`}
      ref={viewRef}
      className={`view source-page collection-page has-crumb is-active${
        viewExiting ? " is-exiting" : ""
      }`}
      data-panel="favorites"
    >
      <nav className="collection-crumb" aria-label="返回收藏夹列表">
        <button
          className="collection-crumb-back"
          type="button"
          aria-label="返回收藏夹列表"
          onClick={closeFolder}
        >
          <Icon name="arrow" />
        </button>
        <span>B站收藏夹</span>
      </nav>
      <header className="collection-detail-head">
        <RemoteArtwork
          className="collection-detail-cover"
          src={viewSelectedFolder?.sourceCoverUrl || viewSelectedFolder?.coverUrl}
          fallbackIcon="bookmark"
          variant="card"
        />
        <div className="collection-detail-copy">
          <h1>{viewSelectedFolder?.title || "正在读取..."}</h1>
          {managingTracks ? (
            <p>
              可勾选视频批量下载首 P，或逐首移除收藏。B站暂不支持手动拖动排序，请使用下方的站内排序方式。
            </p>
          ) : null}
          <small>
            {formatCount(mediaCount)} 首音乐 · {formatCount(viewSelectedFolder?.playCount ?? 0)} 次播放
          </small>
          {managingTracks ? null : (
            <div className="collection-detail-inline-actions">
              <button
                className="collection-primary collection-play-all"
                type="button"
                disabled={isBulkBusy || mediaCount === 0}
                onClick={() => void importFolder("play")}
              >
                <Icon name="play" />
                {bulkAction === "play" ? "正在整理..." : "播放全部"}
              </button>
              {targetPlaylist ? null : (
                <button
                  className="collection-secondary"
                  type="button"
                  disabled={isBulkBusy || mediaCount === 0}
                  onClick={() => void importFolder("playlist")}
                >
                  {bulkAction === "playlist" ? "正在生成..." : "导入为歌单"}
                </button>
              )}
            </div>
          )}
        </div>
        <div className="collection-detail-action-stack">
          <div className="collection-detail-actions">
            {managingTracks ? (
              <>
                <button
                  className="collection-danger"
                  type="button"
                  onClick={() => setDeleteFolderOpen(true)}
                >
                  删除收藏夹
                </button>
                <button
                  className="collection-primary"
                  type="button"
                  onClick={() => setManagingTracks(false)}
                >
                  完成
                </button>
              </>
            ) : (
              <button
                className="collection-secondary"
                type="button"
                onClick={startManagingTracks}
              >
                <Icon name="settings" />
                歌曲管理
              </button>
            )}
          </div>
          {!managingTracks ? (
            <div className="collection-detail-actions">
              <button
                className="collection-secondary"
                type="button"
                disabled={isBulkBusy || mediaCount === 0}
                onClick={requestFolderDownload}
              >
                {bulkAction === "download"
                  ? bulkProgress
                    ? `准备中 ${bulkProgress}`
                    : "正在整理..."
                  : "全部下载"}
              </button>
            </div>
          ) : null}
        </div>
      </header>

      {targetPlaylist ? (
        <div className="fav-import-guide" role="status">
          <span className="fav-import-guide-icon">
            <Icon name="playlist-plus" />
          </span>
          <div className="fav-import-guide-copy">
            <strong>把收藏夹导入到歌单「{targetPlaylist.title}」</strong>
            <span>点「导入歌单」，这个收藏夹里的全部歌曲都会加入该歌单。</span>
          </div>
          <div className="fav-import-guide-actions">
            {onClearImportTarget ? (
              <button
                className="collection-secondary"
                type="button"
                disabled={isBulkBusy}
                onClick={onClearImportTarget}
              >
                取消导入
              </button>
            ) : null}
            <button
              className="collection-primary"
              type="button"
              disabled={isBulkBusy || mediaCount === 0}
              onClick={() => void importFolder("playlist")}
            >
              {bulkAction === "playlist" ? "正在导入..." : "导入歌单"}
            </button>
          </div>
        </div>
      ) : null}

      <div className="fav-list-toolbar">
        <div className="fav-order-picker">
          <span>排序方式</span>
          <div className="fav-order-options" role="group" aria-label="排序方式">
            {Object.entries(FAVORITE_ORDER_LABELS).map(([value, label]) => (
              <button
                key={value}
                className={order === value ? "is-active" : ""}
                type="button"
                aria-pressed={order === value}
                disabled={isLoadingItems}
                onClick={() => changeOrder(value as FavoriteOrder)}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
        <small>顺序由 B站提供，暂不支持手动拖动排序。</small>
      </div>

      {managingTracks ? (
        <div className="bili-select-bar" role="toolbar" aria-label="批量操作">
          <button
            type="button"
            disabled={isSelectionDownloading}
            onClick={toggleSelectAllMedia}
          >
            {allMediaSelected ? "取消全选" : "全选已加载"}
          </button>
          <span>
            已选 {selectedBvids.length} / {items.length}
          </span>
          <div className="bili-select-bar-actions">
            <button
              type="button"
              disabled={
                selectedBvids.length === 0 || isSelectionDownloading || isBulkBusy
              }
              onClick={requestSelectedDownload}
            >
              {isSelectionDownloading ? `准备中 ${bulkProgress}` : "下载所选"}
            </button>
          </div>
        </div>
      ) : null}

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
                    {selectedVideo.bvid}
                    {selectedVideo.parts.length > 1
                      ? ` · ${selectedVideo.parts.length} P`
                      : ""}{" "}
                    ·{" "}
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
              <div
                className="fav-parts"
                aria-label={selectedVideo.parts.length > 1 ? "选择分 P" : "视频歌曲"}
              >
                {selectedVideo.parts.map((part) => {
                  const partTrack = trackFromPart(selectedVideo, part);
                  return (
                    <article
                      className="fav-part-row"
                      key={part.cid}
                      onContextMenu={(event) =>
                        openSongMenu(event, {
                          track: partTrack,
                          allowEdit: false,
                          onPlay: () => playPart(part),
                          move: {
                            bilibiliVideo: {
                              bvid: selectedVideo.bvid,
                              title: selectedVideo.title,
                            },
                          },
                        })
                      }
                    >
                      <button
                        className={`fav-part-main${
                          selectedVideo.parts.length === 1 ? " is-single" : ""
                        }`}
                        type="button"
                        disabled={busyPartCid !== null}
                        onClick={() => void playPart(part)}
                      >
                        {selectedVideo.parts.length > 1 ? (
                          <span className="fav-part-index">P{part.page}</span>
                        ) : null}
                        <span className="fav-part-title">{part.title}</span>
                        <span className="fav-part-duration">
                          {formatDuration(part.durationSeconds)}
                        </span>
                      </button>
                      <TrackActions
                        className="is-compact"
                        track={partTrack}
                        onNotify={onNotify}
                        bilibiliVideo={{
                          bvid: selectedVideo.bvid,
                          title: selectedVideo.title,
                        }}
                        account={account}
                        onOpenAccount={onOpenAccount}
                      />
                    </article>
                  );
                })}
              </div>
            </>
          ) : null}
        </section>
      ) : null}

      {isLoadingItems && items.length === 0 ? (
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
          <span>去 B站收藏一些视频，或在 B站搜索里直接收藏到这里。</span>
        </div>
      ) : (
        <>
          <div className="fav-list">
            {items.map((media) => {
              const immediateTrack = immediateTrackFromMedia(media);
              return (
                <article
                  className={`fav-item${managingTracks ? " is-managing" : ""}${
                    selectedMedia?.bvid === media.bvid ? " is-selected" : ""
                  }${selectedBvids.includes(media.bvid) ? " is-marked" : ""}`}
                  key={media.bvid}
                  onContextMenu={(event) =>
                    openSongMenu(event, {
                      track: immediateTrack ?? menuTrackFromMedia(media),
                      allowEdit: false,
                      onPlay: () => playMedia(media),
                      resolveTrack: () => firstPartTrack(media),
                      move: {
                        bilibiliVideo: {
                          bvid: media.bvid,
                          title: media.title,
                        },
                      },
                      // 移除会写回 B站账号，统一走本页的确认弹窗，菜单不自己提示。
                      delete: {
                        label: "从收藏夹移除",
                        successMessage: null,
                        run: () => setRemoveTarget(media),
                      },
                    })
                  }
                >
                  {managingTracks ? (
                    <label
                      className="fav-item-select"
                      title={
                        selectedBvids.includes(media.bvid) ? "取消选择" : "选择视频"
                      }
                    >
                      <input
                        type="checkbox"
                        checked={selectedBvids.includes(media.bvid)}
                        aria-label={`${
                          selectedBvids.includes(media.bvid) ? "取消选择" : "选择"
                        } ${media.title}`}
                        onChange={() => toggleMediaSelected(media.bvid)}
                      />
                    </label>
                  ) : null}
                  <button
                    className="fav-item-main"
                    type="button"
                    disabled={managingTracks}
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
                    {managingTracks ? (
                      <button
                        className="fav-item-remove"
                        type="button"
                        disabled={media.aid <= 0}
                        aria-label={`从收藏夹移除 ${media.title}`}
                        title="从收藏夹移除"
                        onClick={() => setRemoveTarget(media)}
                      >
                        <Icon name="trash" />
                      </button>
                    ) : (
                      <TrackActions
                        className="is-compact"
                        track={immediateTrack}
                        resolveTrack={() => firstPartTrack(media)}
                        onNotify={onNotify}
                        bilibiliVideo={{ bvid: media.bvid, title: media.title }}
                        account={account}
                        onOpenAccount={onOpenAccount}
                      />
                    )}
                  </div>
                </article>
              );
            })}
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

      <ConfirmDialog
        open={deleteFolderOpen}
        eyebrow="危险操作"
        title="删除这个 B站收藏夹？"
        confirmLabel={isDeletingFolder ? "正在删除..." : "删除收藏夹"}
        confirmDisabled={isDeletingFolder}
        onClose={() => setDeleteFolderOpen(false)}
        onConfirm={() => void confirmDeleteFolder()}
      >
        <p>
          「{selectedFolder?.title || "这个收藏夹"}」及其中的{" "}
          {formatCount(mediaCount)} 个收藏会从 B站账号移除，视频本身不会被删除。此操作无法撤销。
        </p>
      </ConfirmDialog>

      <ConfirmDialog
        open={Boolean(removeTarget)}
        title="从这个收藏夹移除？"
        showClose={false}
        confirmLabel={isRemovingItem ? "正在移除..." : "移除视频"}
        confirmDisabled={isRemovingItem}
        onClose={() => setRemoveTarget(null)}
        onConfirm={() => void confirmRemoveItem()}
      >
        <p>
          将从收藏夹移除《{removeTarget?.title}》，此操作会同步 B站收藏夹。
        </p>
      </ConfirmDialog>

      <ConfirmDialog
        open={downloadConfirm !== null}
        eyebrow="批量下载"
        title={
          shownDownloadConfirm?.action === "selected"
            ? "下载选中的视频？"
            : "下载收藏夹全部视频？"
        }
        confirmLabel="开始下载"
        confirmTone="primary"
        onClose={() => setDownloadConfirm(null)}
        onConfirm={confirmFavoriteDownload}
      >
        {shownDownloadConfirm ? (
          <p>
            {shownDownloadConfirm.action === "selected"
              ? `将把「${shownDownloadConfirm.folderTitle}」中选中的 ${shownDownloadConfirm.count} 个视频加入下载队列。`
              : `将把收藏夹「${shownDownloadConfirm.folderTitle}」中的 ${shownDownloadConfirm.count} 个视频加入下载队列。`}
            {" "}每个视频默认下载首 P，可在「下载中心」查看进度。
          </p>
        ) : null}
      </ConfirmDialog>
    </div>
  );
}
