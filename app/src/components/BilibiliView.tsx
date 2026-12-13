// v1.5 ｜ 2026-12-12 ｜ 切走再回来沿用搜索会话，不再重搜顶栏关键词

import { invoke } from "@tauri-apps/api/core";
import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import {
  trackFromVideoPart,
  type BiliVideoDetail as VideoDetail,
  type BiliVideoPart as VideoPart,
} from "../bilibiliTrack";
import {
  consumeSearchRequest,
  readBiliSearchSession,
  writeBiliSearchSession,
  type BiliPlayedVideo,
  type BiliSearchItem as SearchItem,
  type BiliSearchMode as SearchMode,
} from "../bilibiliSearchSession";
import { startTrackDownload } from "../downloadActions";
import { reportErrorOnce } from "../errorReporting";
import {
  qualityChoices,
  readPreferredQualityId,
  subscribeQualityChange,
  writePreferredQualityId,
} from "../playbackPreferences";
import { usePlayerStore, type PlayerTrack } from "../playerStore";
import type { BiliAccount, GlobalSearchRequest } from "../types";
import { useHoldForExit } from "../useExitMotion";
import { CoverImage } from "./CoverImage";
import { Icon } from "./Icon";
import { useSongContextMenu } from "./SongContextMenu";
import { TrackActions } from "./TrackActions";

interface BilibiliViewProps {
  searchRequest: GlobalSearchRequest;
  account: BiliAccount | null;
  onNotify: (message: string) => void;
  onOpenAccount: () => void;
}

interface SearchPage {
  items: SearchItem[];
  page: number;
  total: number;
}

interface Playback {
  streamUrl: string;
  requestedQualityId: number;
  qualityId: number;
  qualityLabel: string;
  bandwidth: number;
  mimeType: string;
  lossless: boolean;
  fallback: boolean;
  fallbackMessage: string;
  options: AudioOption[];
}

interface AudioOption {
  id: number;
  label: string;
  lossless: boolean;
  bandwidth: number;
}

interface PlaybackContext {
  bvid: string;
  cid: number;
  playback: Playback;
}

interface LocalTrackFallback {
  streamUrl: string;
  path: string;
  album: string | null;
  coverUrl: string | null;
  durationSeconds: number;
}

const fallbackSuggestions = ["周杰伦", "纯音乐", "Hi-Res 无损", "City Pop"];
const recentSearchesStorageKey = "bilimusic-bili-recent-searches";
const suggestionCount = 4;
const searchMaxPage = 50;
const batchResolveConcurrency = 3;

function getInitialRecentSearches() {
  try {
    const saved = JSON.parse(
      localStorage.getItem(recentSearchesStorageKey) ?? "[]",
    ) as unknown;
    if (!Array.isArray(saved)) return [];
    const seen = new Set<string>();
    return saved
      .filter((item): item is string => typeof item === "string")
      .map((item) => item.trim())
      .filter((item) => {
        const key = item.toLocaleLowerCase();
        if (!item || seen.has(key)) return false;
        seen.add(key);
        return true;
      })
      .slice(0, suggestionCount);
  } catch {
    return [];
  }
}

function mergeSuggestions(recentSearches: string[]) {
  const seen = new Set<string>();
  return [...recentSearches, ...fallbackSuggestions]
    .filter((item) => {
      const key = item.toLocaleLowerCase();
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .slice(0, suggestionCount);
}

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

function trackFromSearchItem(item: SearchItem): PlayerTrack {
  return {
    id: `bilibili:${item.bvid}:pending`,
    title: item.title,
    artist: item.artist,
    album: "B站音乐",
    coverUrl: item.coverUrl || null,
    sourceCoverUrl: item.sourceCoverUrl || null,
    streamUrl: "",
    durationSeconds: item.durationSeconds,
    source: "bilibili",
    bilibili: null,
  };
}

export function BilibiliView({
  searchRequest,
  account,
  onNotify,
  onOpenAccount,
}: BilibiliViewProps) {
  const { openSongMenu } = useSongContextMenu();
  // 视图切换会卸载本组件，先从会话缓存复原上一次的搜索现场。
  const [restoredSession] = useState(readBiliSearchSession);
  const [keyword, setKeyword] = useState(restoredSession?.keyword ?? "");
  const [results, setResults] = useState<SearchItem[]>(restoredSession?.results ?? []);
  const [total, setTotal] = useState(restoredSession?.total ?? 0);
  const [hasSearched, setHasSearched] = useState(restoredSession?.hasSearched ?? false);
  const [isSearching, setIsSearching] = useState(false);
  const [searchError, setSearchError] = useState(restoredSession?.searchError ?? "");
  const [searchMode, setSearchMode] = useState<SearchMode>(
    restoredSession?.searchMode ?? "music",
  );
  const [selectedBvid, setSelectedBvid] = useState(restoredSession?.selectedBvid ?? "");
  const [selectedVideo, setSelectedVideo] = useState<VideoDetail | null>(
    restoredSession?.selectedVideo ?? null,
  );
  const [isLoadingVideo, setIsLoadingVideo] = useState(false);
  const [playingCid, setPlayingCid] = useState<number | null>(null);
  const [preferredQualityId, setPreferredQualityId] = useState(readPreferredQualityId);
  const [recentSearches, setRecentSearches] = useState<string[]>(
    getInitialRecentSearches,
  );
  const [lastPlayed, setLastPlayed] = useState<BiliPlayedVideo | null>(
    restoredSession?.lastPlayed ?? null,
  );
  const [currentPlayback, setCurrentPlayback] = useState<PlaybackContext | null>(null);
  const [page, setPage] = useState(restoredSession?.page ?? 0);
  const [hasMore, setHasMore] = useState(restoredSession?.hasMore ?? false);
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const [selectMode, setSelectMode] = useState(restoredSession?.selectMode ?? false);
  const [selectedBvids, setSelectedBvids] = useState<string[]>(
    restoredSession?.selectedBvids ?? [],
  );
  const [batchAction, setBatchAction] = useState<"queue" | "download" | null>(null);
  const [batchProgress, setBatchProgress] = useState("");
  const searchSequence = useRef(0);
  const detailSequence = useRef(0);
  const detailPanel = useRef<HTMLElement>(null);
  const playQueue = usePlayerStore((state) => state.playQueue);
  const enqueueTracks = usePlayerStore((state) => state.enqueueTracks);
  const currentTrack = usePlayerStore((state) => state.queue[state.currentIndex] ?? null);
  const activePlayback =
    currentPlayback &&
    currentTrack?.id === `bilibili:${currentPlayback.bvid}:${currentPlayback.cid}`
      ? currentPlayback
      : null;
  const suggestions = useMemo(
    () => mergeSuggestions(recentSearches),
    [recentSearches],
  );

  useEffect(() => subscribeQualityChange(setPreferredQualityId), []);

  function rememberSearch(query: string) {
    setRecentSearches((current) => {
      const normalized = query.toLocaleLowerCase();
      const next = [
        query,
        ...current.filter((item) => item.toLocaleLowerCase() !== normalized),
      ].slice(0, suggestionCount);
      try {
        localStorage.setItem(recentSearchesStorageKey, JSON.stringify(next));
      } catch (error) {
        reportErrorOnce("search-history-storage", "local-storage", error);
      }
      return next;
    });
  }

  async function runSearch(value: string, mode: SearchMode = searchMode) {
    const query = value.trim();
    if (!query) {
      setSearchError("先输入歌名、UP 主或视频关键词。");
      return;
    }

    const sequence = ++searchSequence.current;
    rememberSearch(query);
    detailSequence.current += 1;
    setKeyword(query);
    setSearchMode(mode);
    setIsSearching(true);
    setHasSearched(true);
    setSearchError("");
    setResults([]);
    setTotal(0);
    setPage(0);
    setHasMore(false);
    setIsLoadingMore(false);
    setSelectMode(false);
    setSelectedBvids([]);
    setBatchAction(null);
    setBatchProgress("");
    setSelectedBvid("");
    setSelectedVideo(null);

    try {
      const result = await invoke<SearchPage>("search_bilibili", {
        keyword: query,
        page: 1,
        musicOnly: mode === "music",
      });
      if (sequence !== searchSequence.current) return;
      setResults(result.items);
      setTotal(result.total);
      setPage(result.page);
      setHasMore(result.items.length > 0 && result.page < searchMaxPage);
      if (result.items.length === 0) {
        setSearchError(
          mode === "music"
            ? "音乐相关结果里没有找到匹配的视频，可以换个关键词或查看全部 B 站结果。"
            : "没有找到匹配的视频，换个关键词试试。",
        );
      }
    } catch (error) {
      if (sequence !== searchSequence.current) return;
      setSearchError(errorMessage(error, "搜索 B站失败。"));
    } finally {
      if (sequence === searchSequence.current) setIsSearching(false);
    }
  }

  async function loadMore() {
    if (isSearching || isLoadingMore || !hasMore) return;
    const query = keyword.trim();
    if (!query) return;
    const sequence = searchSequence.current;
    setIsLoadingMore(true);
    let nextPage = page + 1;
    let collected: SearchItem[] = [];

    try {
      // 音乐模式会过滤非音乐条目，单页可能为空；自动向后多取几页，避免误报「没有更多」。
      for (let attempt = 0; attempt < 5 && nextPage <= searchMaxPage; attempt += 1) {
        const result = await invoke<SearchPage>("search_bilibili", {
          keyword: query,
          page: nextPage,
          musicOnly: searchMode === "music",
        });
        if (sequence !== searchSequence.current) return;
        nextPage = Math.max(nextPage, result.page) + 1;
        collected = result.items;
        if (result.total > 0) setTotal(result.total);
        if (collected.length > 0 || result.page >= searchMaxPage) break;
      }
      if (sequence !== searchSequence.current) return;
      if (collected.length === 0) {
        setHasMore(false);
        onNotify("没有更多搜索结果了。");
        return;
      }
      setResults((current) => {
        const seen = new Set(current.map((item) => item.bvid));
        return [...current, ...collected.filter((item) => !seen.has(item.bvid))];
      });
      setPage(nextPage - 1);
      setHasMore(nextPage <= searchMaxPage);
    } catch (error) {
      if (sequence !== searchSequence.current) return;
      onNotify(errorMessage(error, "加载更多失败。"));
    } finally {
      if (sequence === searchSequence.current) setIsLoadingMore(false);
    }
  }

  async function resolveTracksForItems(items: SearchItem[]) {
    const resolved: Array<PlayerTrack | null> = items.map(() => null);
    let cursor = 0;
    let finished = 0;
    const workers = Array.from(
      { length: Math.min(batchResolveConcurrency, items.length) },
      async () => {
        while (cursor < items.length) {
          const index = cursor;
          cursor += 1;
          try {
            resolved[index] = await resolveTrackForItem(items[index]);
          } catch (error) {
            reportErrorOnce("bilibili-batch-resolve", "bilibili", error, items[index].bvid);
          }
          finished += 1;
          setBatchProgress(`${finished}/${items.length}`);
        }
      },
    );
    await Promise.all(workers);
    return resolved.filter((track): track is PlayerTrack => track !== null);
  }

  async function enqueueItems(items: SearchItem[]) {
    if (items.length === 0 || batchAction) return;
    setBatchAction("queue");
    setBatchProgress(`0/${items.length}`);
    try {
      const tracks = await resolveTracksForItems(items);
      if (tracks.length === 0) {
        onNotify("没有读取到可加入队列的歌曲。");
        return;
      }
      enqueueTracks(tracks);
      setSelectedBvids([]);
      onNotify(
        tracks.length === items.length
          ? `已加入播放队列 ${tracks.length} 首`
          : `已加入播放队列 ${tracks.length} 首，${items.length - tracks.length} 首读取失败`,
      );
    } finally {
      setBatchAction(null);
      setBatchProgress("");
    }
  }

  async function downloadItems(items: SearchItem[]) {
    if (items.length === 0 || batchAction) return;
    setBatchAction("download");
    setBatchProgress(`0/${items.length}`);
    try {
      const tracks = await resolveTracksForItems(items);
      if (tracks.length === 0) {
        onNotify("没有可以下载的歌曲。");
        return;
      }
      let queued = 0;
      for (const track of tracks) {
        try {
          await startTrackDownload(track);
          queued += 1;
        } catch {
          // 入队失败不阻塞其余歌曲。
        }
      }
      setSelectedBvids([]);
      onNotify(
        queued === items.length
          ? `已加入下载队列 ${queued} 首，可在下载中心查看进度`
          : `已加入下载队列 ${queued} 首，${items.length - queued} 首读取失败，可在下载中心查看进度`,
      );
    } finally {
      setBatchAction(null);
      setBatchProgress("");
    }
  }

  async function playOfflineCopy(video: VideoDetail, part: VideoPart) {
    const path = await invoke<string | null>("find_downloaded_bilibili_track", {
      bvid: video.bvid,
      cid: part.cid,
    });
    if (!path) return false;
    const [resolved] = await invoke<LocalTrackFallback[]>("register_local_tracks", {
      paths: [path],
    });
    if (!resolved?.streamUrl) return false;
    const track: PlayerTrack = {
      ...trackFromVideoPart(video, part, resolved.streamUrl, "离线副本"),
      album: resolved.album ?? "B站音乐",
      coverUrl: resolved.coverUrl ?? video.coverUrl,
      durationSeconds: resolved.durationSeconds || part.durationSeconds,
      localPath: resolved.path,
    };
    setLastPlayed({ video, part });
    await playQueue([track], 0);
    onNotify(`B站音频不可用，正在播放《${track.title}》的本地副本`);
    return true;
  }

  async function playPart(
    video: VideoDetail,
    part: VideoPart,
    qualityId: number = preferredQualityId,
  ) {
    setPlayingCid(part.cid);
    try {
      const playback = await invoke<Playback>("get_bilibili_playback", {
        bvid: video.bvid,
        cid: part.cid,
        qualityId,
      });
      const track = trackFromVideoPart(
        video,
        part,
        playback.streamUrl,
        playback.qualityLabel,
      );
      setLastPlayed({ video, part });
      setCurrentPlayback({ bvid: video.bvid, cid: part.cid, playback });
      await playQueue([track], 0);
      const fallbackNote = playback.fallback ? ` · ${playback.fallbackMessage}` : "";
      onNotify(`正在播放《${track.title}》 · ${playback.qualityLabel}${fallbackNote}`);
    } catch (error) {
      try {
        if (await playOfflineCopy(video, part)) return;
      } catch {
        // 离线副本读取失败时继续显示原始播放错误。
      }
      const message = errorMessage(error, "无法播放这个视频。");
      onNotify(message);
      setSearchError(message);
    } finally {
      setPlayingCid(null);
    }
  }

  function immediateTrackForItem(item: SearchItem) {
    const video =
      selectedVideo?.bvid === item.bvid
        ? selectedVideo
        : lastPlayed?.video.bvid === item.bvid
          ? lastPlayed.video
          : null;
    if (!video) return null;
    const preferredPart =
      lastPlayed?.video.bvid === video.bvid
        ? video.parts.find((part) => part.cid === lastPlayed.part.cid) ?? video.parts[0]
        : video.parts[0];
    return preferredPart ? trackFromVideoPart(video, preferredPart) : null;
  }

  async function resolveTrackForItem(item: SearchItem) {
    const video =
      selectedVideo?.bvid === item.bvid
        ? selectedVideo
        : await invoke<VideoDetail>("get_bilibili_parts", { bvid: item.bvid });
    const preferredPart =
      lastPlayed?.video.bvid === video.bvid
        ? video.parts.find((part) => part.cid === lastPlayed.part.cid) ?? video.parts[0]
        : video.parts[0];
    if (!preferredPart) throw new Error("这个视频没有可以加入歌单的分 P。");
    return trackFromVideoPart(video, preferredPart);
  }

  async function openVideo(item: SearchItem) {
    const sequence = ++detailSequence.current;
    setSelectedBvid(item.bvid);
    setSelectedVideo(null);
    setIsLoadingVideo(true);
    setSearchError("");
    try {
      const video = await invoke<VideoDetail>("get_bilibili_parts", { bvid: item.bvid });
      if (sequence !== detailSequence.current) return;
      setSelectedVideo(video);
      if (video.parts.length === 1) {
        await playPart(video, video.parts[0]);
      } else {
        window.setTimeout(() => {
          detailPanel.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
        }, 60);
        onNotify(`这个视频有 ${video.parts.length} 个分 P，请选择要播放的一段`);
      }
    } catch (error) {
      if (sequence !== detailSequence.current) return;
      const message = errorMessage(error, "读取视频分 P 失败。");
      onNotify(message);
      setSearchError(message);
      setSelectedBvid("");
    } finally {
      if (sequence === detailSequence.current) setIsLoadingVideo(false);
    }
  }

  // 详情面板要先淡出再消失，这里让渲染比选中状态慢一拍。
  const { held: shownBvid, exiting: panelExiting } = useHoldForExit(selectedBvid);

  function closeVideoPanel() {
    detailSequence.current += 1;
    setSelectedBvid("");
    setIsLoadingVideo(false);
    // 面板还在淡出，等退场结束再清空详情，避免淡出过程中内容塌掉。
    const sequence = detailSequence.current;
    window.setTimeout(() => {
      if (detailSequence.current === sequence) setSelectedVideo(null);
    }, 200);
  }

  // 会话缓存跟着状态走，切走时不需要额外保存。
  useEffect(() => {
    writeBiliSearchSession({
      keyword,
      results,
      total,
      hasSearched,
      searchMode,
      searchError,
      page,
      hasMore,
      selectedBvid,
      selectedVideo,
      selectMode,
      selectedBvids,
      lastPlayed,
    });
  }, [
    keyword,
    results,
    total,
    hasSearched,
    searchMode,
    searchError,
    page,
    hasMore,
    selectedBvid,
    selectedVideo,
    selectMode,
    selectedBvids,
    lastPlayed,
  ]);

  useEffect(() => {
    // 只有顶栏新发起的一次搜索才重跑；从别的页面切回来沿用会话缓存。
    if (consumeSearchRequest(searchRequest.requestId)) {
      if (searchRequest.query.trim()) void runSearch(searchRequest.query);
      return;
    }
    // 上次搜索还没回来就被切走，回来补跑一次，免得停在空白页。
    if (
      restoredSession?.hasSearched &&
      restoredSession.keyword.trim() &&
      restoredSession.results.length === 0 &&
      !restoredSession.searchError
    ) {
      void runSearch(restoredSession.keyword, restoredSession.searchMode);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchRequest.requestId]);

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    void runSearch(keyword);
  };

  const changeSearchMode = (mode: SearchMode) => {
    if (mode === searchMode) return;
    setSearchMode(mode);
    if (hasSearched && keyword.trim()) void runSearch(keyword, mode);
  };

  const changeQuality = (
    qualityId: number,
    target: { video: VideoDetail; part: VideoPart } | null = lastPlayed,
  ) => {
    setPreferredQualityId(qualityId);
    if (!writePreferredQualityId(qualityId)) {
      reportErrorOnce(
        "quality-preference-storage",
        "local-storage",
        new Error("音质偏好写入本地存储失败"),
      );
    }
    const choice = qualityChoices.find((item) => item.id === qualityId);
    const isCurrentBilibiliTrack =
      target && currentTrack?.id === `bilibili:${target.video.bvid}:${target.part.cid}`;
    if (isCurrentBilibiliTrack && target) {
      onNotify(`正在切换音质到「${choice?.shortLabel ?? "自动"}」...`);
      void playPart(target.video, target.part, qualityId);
    } else {
      onNotify(`音质偏好已设置为「${choice?.shortLabel ?? "自动"}」`);
    }
  };

  const toggleSelected = (bvid: string) => {
    setSelectedBvids((current) =>
      current.includes(bvid)
        ? current.filter((item) => item !== bvid)
        : [...current, bvid],
    );
  };

  const selectedItems = results.filter((item) => selectedBvids.includes(item.bvid));
  const allSelected =
    results.length > 0 && selectedBvids.length === results.length;
  const toggleSelectAll = () => {
    setSelectedBvids(allSelected ? [] : results.map((item) => item.bvid));
  };

  return (
    <div className="view source-page bili-page is-active" data-panel="bilibili">
      <header className="view-head">
        <div>
          <h1>B站搜索</h1>
          <p>不用复制 BV 号，直接搜索歌曲或视频，点开就能听。</p>
        </div>
        <div className="bili-head-actions">
          <label
            className="bili-quality-picker"
            title="Hi-Res 需要大会员；不可用时会自动回退到当前账号可用的最高 AAC。"
          >
            <span>音质</span>
            <select
              value={preferredQualityId}
              disabled={playingCid !== null}
              onChange={(event) => changeQuality(Number(event.target.value))}
              aria-label="B站播放音质"
            >
              {qualityChoices.map((choice) => (
                <option value={choice.id} key={choice.id}>
                  {choice.label}
                </option>
              ))}
            </select>
          </label>
          <div className={`source-status ${account?.isLoggedIn ? "is-green" : "is-orange"}`}>
            <span className="dot" aria-hidden="true" />
            {account?.isLoggedIn ? `已登录 ${account.name}` : "匿名搜索"} · 音频经本地代理播放
          </div>
        </div>
      </header>

      <form className="bili-search-panel" autoComplete="off" onSubmit={handleSubmit}>
        <label className="bili-search-field">
          <Icon name="search" />
          <input
            id="bili-search"
            type="text"
            inputMode="search"
            enterKeyHint="search"
            value={keyword}
            autoComplete="off"
            autoCorrect="off"
            autoCapitalize="none"
            spellCheck={false}
            placeholder="搜歌名、歌手、UP 主，例如「夜曲 周杰伦」"
            autoFocus
            onChange={(event) => setKeyword(event.target.value)}
            aria-label="搜索 B站视频"
          />
          {keyword ? (
            <button
              className="bili-clear"
              type="button"
              aria-label="清空搜索"
              onClick={() => {
                setKeyword("");
                setSearchError("");
              }}
            >
              清除
            </button>
          ) : null}
        </label>
        <button className="bili-search-submit" type="submit" disabled={isSearching}>
          <Icon name="search-play" />
          {isSearching ? "搜索中..." : "搜索 B站"}
        </button>
      </form>

      <div className="bili-search-tip">
        <span>
          {searchMode === "music"
            ? "音乐优先：保留音乐区结果，按标题和 UP 主相关度重排，过滤教学与谱例"
            : "全部 B站：显示 B站原生视频搜索结果"}
        </span>
        {hasSearched && !isSearching && total > 0 ? (
          <span>
            {searchMode === "music"
              ? `相关度优先 · B站约 ${formatCount(total)} 个 · 已加载 ${results.length} 个`
              : `找到 ${formatCount(total)} 个结果 · 已加载 ${results.length} 个`}
          </span>
        ) : null}
      </div>

      {shownBvid ? (
        <section
          className={`bili-video-panel${panelExiting ? " is-exiting" : ""}`}
          ref={detailPanel}
          aria-busy={isLoadingVideo}
        >
          {isLoadingVideo ? (
            <div className="bili-video-loading">
              <span className="bili-spinner" aria-hidden="true" />
              <span>正在读取视频和分 P...</span>
            </div>
          ) : selectedVideo ? (
            <>
              <div className="bili-video-summary">
                <div className="bili-video-cover">
                  <CoverImage
                    src={selectedVideo.sourceCoverUrl || selectedVideo.coverUrl}
                    variant="card"
                    fallback={<Icon name="search-play" />}
                  />
                </div>
                <div className="bili-video-copy">
                  <span className="bili-video-eyebrow">
                    {selectedVideo.bvid} · {selectedVideo.parts.length} P ·{" "}
                    {formatCount(selectedVideo.playCount)} 播放
                  </span>
                  <h2>{selectedVideo.title}</h2>
                  <p>{selectedVideo.artist}</p>
                  {selectedVideo.description ? (
                    <p className="bili-video-description">{selectedVideo.description}</p>
                  ) : null}
                  {activePlayback?.bvid === selectedVideo.bvid ? (
                    <div className="bili-audio-details">
                      <div className="bili-audio-current">
                        <span className={activePlayback.playback.lossless ? "is-lossless" : ""}>
                          {activePlayback.playback.qualityLabel}
                        </span>
                        {activePlayback.playback.fallback ? (
                          <small>{activePlayback.playback.fallbackMessage}</small>
                        ) : null}
                      </div>
                      {activePlayback.playback.options.length > 0 ? (
                        <div className="bili-audio-options" aria-label="当前视频可用音质">
                          <span>可用音质 · 点击切换</span>
                          {activePlayback.playback.options.map((option) => (
                            <button
                              type="button"
                              className={[
                                option.lossless ? "is-lossless" : "",
                                option.id === activePlayback.playback.qualityId ? "is-current" : "",
                              ]
                                .filter(Boolean)
                                .join(" ")}
                              disabled={
                                playingCid !== null ||
                                option.id === activePlayback.playback.qualityId
                              }
                              aria-pressed={option.id === activePlayback.playback.qualityId}
                              key={option.id}
                              onClick={() => {
                                const part = selectedVideo.parts.find(
                                  (item) => item.cid === activePlayback.cid,
                                );
                                if (part) changeQuality(option.id, { video: selectedVideo, part });
                              }}
                            >
                              {option.label}
                            </button>
                          ))}
                        </div>
                      ) : null}
                    </div>
                  ) : null}
                </div>
                <button
                  className="bili-video-close"
                  type="button"
                  aria-label="关闭视频详情"
                  onClick={closeVideoPanel}
                >
                  ×
                </button>
              </div>
              <div className="bili-parts" aria-label="视频分 P">
                {selectedVideo.parts.map((part) => {
                  const isPlaying = playingCid === part.cid;
                  const track = trackFromVideoPart(selectedVideo, part);
                  return (
                    <article
                      className="bili-part-row"
                      key={part.cid}
                      onContextMenu={(event) =>
                        openSongMenu(event, {
                          track,
                          onPlay: () => playPart(selectedVideo, part),
                          move: {
                            label: "加入歌单",
                          },
                        })
                      }
                    >
                      <button
                        className="bili-part"
                        type="button"
                        disabled={playingCid !== null}
                        onClick={() => void playPart(selectedVideo, part)}
                      >
                        <span className="bili-part-index">P{part.page}</span>
                        <span className="bili-part-title">{part.title}</span>
                        <span className="bili-part-duration">
                          {formatDuration(part.durationSeconds)}
                        </span>
                      </button>
                      <TrackActions
                        className="is-compact"
                        track={track}
                        onPlay={() => void playPart(selectedVideo, part)}
                        onNotify={onNotify}
                        playTitle={`播放 ${part.title}`}
                        playDisabled={playingCid !== null}
                        playBusy={isPlaying}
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

      <section className="bili-results-section">
        <div className="bili-results-head">
          <div>
            <h2>{hasSearched ? "搜索结果" : "从这里开始"}</h2>
            <span>
              {hasSearched
                ? isSearching
                  ? "正在向 B站发起搜索..."
                  : results.length > 0
                    ? "点击直接播放；歌单图标收藏、爱心喜欢；多 P 视频会展开分 P"
                    : "没有可以显示的条目"
                : "搜索后会显示视频封面、UP 主和时长"}
            </span>
          </div>
          <div className="bili-results-tools">
            {hasSearched && results.length > 0 ? (
              <div className="bili-batch-actions">
                <button
                  type="button"
                  disabled={batchAction !== null}
                  onClick={() => void enqueueItems(results)}
                >
                  {batchAction === "queue" ? `准备中 ${batchProgress}` : "全部加入队列"}
                </button>
                <button
                  type="button"
                  disabled={batchAction !== null}
                  onClick={() => void downloadItems(results)}
                >
                  {batchAction === "download" ? `准备中 ${batchProgress}` : "全部下载"}
                </button>
                <button
                  className={selectMode ? "is-active" : ""}
                  type="button"
                  aria-pressed={selectMode}
                  disabled={batchAction !== null}
                  onClick={() => {
                    setSelectMode((current) => !current);
                    setSelectedBvids([]);
                  }}
                >
                  {selectMode ? "退出选择" : "批量管理"}
                </button>
              </div>
            ) : null}
            <div className="bili-filter-toggle" role="group" aria-label="搜索范围">
              <button
                className={searchMode === "music" ? "is-active" : ""}
                type="button"
                aria-pressed={searchMode === "music"}
                onClick={() => changeSearchMode("music")}
              >
                音乐优先
              </button>
              <button
                className={searchMode === "all" ? "is-active" : ""}
                type="button"
                aria-pressed={searchMode === "all"}
                onClick={() => changeSearchMode("all")}
              >
                全部 B站
              </button>
            </div>
          </div>
        </div>

        {selectMode && results.length > 0 ? (
          <div className="bili-select-bar" role="toolbar" aria-label="批量操作">
            <button type="button" onClick={toggleSelectAll}>
              {allSelected ? "取消全选" : "全选已加载"}
            </button>
            <span>
              已选 {selectedBvids.length} / {results.length}
            </span>
            <div className="bili-select-bar-actions">
              <button
                type="button"
                disabled={selectedBvids.length === 0 || batchAction !== null}
                onClick={() => void enqueueItems(selectedItems)}
              >
                {batchAction === "queue" ? `准备中 ${batchProgress}` : "加入队列"}
              </button>
              <button
                type="button"
                disabled={selectedBvids.length === 0 || batchAction !== null}
                onClick={() => void downloadItems(selectedItems)}
              >
                {batchAction === "download" ? `准备中 ${batchProgress}` : "下载所选"}
              </button>
            </div>
          </div>
        ) : null}

        {!hasSearched ? (
          <div className="bili-discover">
            <div className="bili-discover-symbol">
              <Icon name="search-play" />
            </div>
            <h3>想听什么，直接搜</h3>
            <p>输入歌名、歌手或 UP 主。找不到时试试加上「完整版」「纯享」「无损」。</p>
            <div
              className="bili-suggestions"
              aria-label={recentSearches.length > 0 ? "最近搜索" : "搜索建议"}
            >
              {suggestions.map((item) => (
                <button
                  type="button"
                  key={item}
                  onClick={() => {
                    setKeyword(item);
                    void runSearch(item);
                  }}
                >
                  {item}
                </button>
              ))}
            </div>
          </div>
        ) : searchError && results.length === 0 ? (
          <div className="bili-empty" role="status">
            <div className="bili-empty-icon">
              <Icon name="search" />
            </div>
            <h3>{isSearching ? "正在搜索..." : "这次没有搜到"}</h3>
            <p>{searchError}</p>
            {!isSearching ? (
              <div className="bili-empty-actions">
                <button type="button" onClick={() => void runSearch(keyword)}>
                  再试一次
                </button>
                {searchMode === "music" ? (
                  <button type="button" onClick={() => void runSearch(keyword, "all")}>
                    查看全部 B站
                  </button>
                ) : null}
              </div>
            ) : null}
          </div>
        ) : (
          <>
          <div className={`bili-results${isSearching ? " is-loading" : ""}`} aria-busy={isSearching}>
            {isSearching
              ? Array.from({ length: 4 }, (_, index) => (
                  <div className="bili-result-card is-skeleton" key={index}>
                    <span className="bili-skeleton-cover" />
                    <span className="bili-skeleton-copy">
                      <i />
                      <i />
                      <i />
                    </span>
                  </div>
                ))
              : results.map((item) => {
                  const immediateTrack = immediateTrackForItem(item);
                  const menuTrack = immediateTrack ?? trackFromSearchItem(item);
                  const marked = selectedBvids.includes(item.bvid);
                  return (
                    <div
                      className={`bili-result-card${
                        selectedBvid === item.bvid ? " is-selected" : ""
                      }${marked ? " is-marked" : ""}${selectMode ? " is-selecting" : ""}`}
                      key={item.bvid}
                      onContextMenu={(event) =>
                        openSongMenu(event, {
                          track: menuTrack,
                          onPlay: () => openVideo(item),
                          resolveTrack: () => resolveTrackForItem(item),
                          move: {
                            label: "加入歌单",
                          },
                        })
                      }
                    >
                      <button
                        className="bili-result-main"
                        type="button"
                        aria-pressed={selectMode ? marked : undefined}
                        onClick={() => {
                          if (selectMode) {
                            toggleSelected(item.bvid);
                          } else {
                            void openVideo(item);
                          }
                        }}
                      >
                        <span className="bili-result-cover">
                          <CoverImage
                            src={item.sourceCoverUrl || item.coverUrl}
                            variant="card"
                          />
                          {selectMode ? (
                            <span
                              className={`bili-result-check${marked ? " is-checked" : ""}`}
                              aria-hidden="true"
                            >
                              {marked ? "✓" : ""}
                            </span>
                          ) : null}
                          <span className="bili-result-duration">
                            {formatDuration(item.durationSeconds)}
                          </span>
                        </span>
                        <span className="bili-result-copy">
                          <strong>{item.title}</strong>
                          <span>{item.artist}</span>
                          <small>
                            {item.category ? `${item.category} · ` : ""}
                            {formatCount(item.playCount)} 次播放
                          </small>
                        </span>
                      </button>
                      <div className="bili-result-actions">
                        <TrackActions
                          className="is-compact"
                          track={immediateTrack}
                          resolveTrack={() => resolveTrackForItem(item)}
                          onPlay={() => void openVideo(item)}
                          onNotify={onNotify}
                          playTitle={`播放 ${item.title}`}
                          playDisabled={isLoadingVideo && selectedBvid === item.bvid}
                          playBusy={isLoadingVideo && selectedBvid === item.bvid}
                          bilibiliVideo={{ bvid: item.bvid, title: item.title }}
                          account={account}
                          onOpenAccount={onOpenAccount}
                        />
                      </div>
                    </div>
                  );
                })}
          </div>
          <div className="bili-load-more">
            {hasMore ? (
              <button
                type="button"
                disabled={isLoadingMore}
                onClick={() => void loadMore()}
              >
                {isLoadingMore ? "正在加载..." : `加载更多（已加载 ${results.length} 个）`}
              </button>
            ) : results.length > 0 && !isSearching ? (
              <span>已加载全部 {results.length} 个结果</span>
            ) : null}
          </div>
          </>
        )}
      </section>
    </div>
  );
}
