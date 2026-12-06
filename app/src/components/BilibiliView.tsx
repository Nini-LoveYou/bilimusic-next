import { invoke } from "@tauri-apps/api/core";
import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { reportErrorOnce } from "../errorReporting";
import { usePlayerStore, type PlayerTrack } from "../playerStore";
import type { BiliAccount, GlobalSearchRequest } from "../types";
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

interface SearchItem {
  bvid: string;
  title: string;
  artist: string;
  coverUrl: string;
  sourceCoverUrl: string;
  durationSeconds: number;
  playCount: number;
  description: string;
  category: string;
}

interface SearchPage {
  items: SearchItem[];
  page: number;
  total: number;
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

type SearchMode = "music" | "all";

const fallbackSuggestions = ["周杰伦", "纯音乐", "Hi-Res 无损", "City Pop"];
const recentSearchesStorageKey = "bilimusic-bili-recent-searches";
const suggestionCount = 4;
const QUALITY_STORAGE_KEY = "music-quality";
const qualityChoices = [
  { id: 0, label: "自动 · 最高 AAC", shortLabel: "自动" },
  { id: 30251, label: "Hi-Res 无损 · FLAC（大会员）", shortLabel: "Hi-Res" },
  { id: 30280, label: "高品质 · AAC 192K", shortLabel: "192K" },
  { id: 30232, label: "标准 · AAC 132K", shortLabel: "132K" },
  { id: 30216, label: "流畅 · AAC 64K", shortLabel: "64K" },
];

function getInitialQuality() {
  try {
    const saved = Number(localStorage.getItem(QUALITY_STORAGE_KEY));
    return qualityChoices.some((choice) => choice.id === saved) ? saved : 0;
  } catch {
    return 0;
  }
}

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

function trackFromVideoPart(
  video: VideoDetail,
  part: VideoPart,
  streamUrl = "",
  qualityLabel?: string,
): PlayerTrack {
  const isCollection = video.parts.length > 1;
  return {
    id: `bilibili:${video.bvid}:${part.cid}`,
    title: isCollection ? part.title : video.title,
    artist: video.artist,
    album: isCollection ? `合集 · ${video.title}` : "B站音乐",
    coverUrl: video.coverUrl || null,
    sourceCoverUrl: video.sourceCoverUrl || null,
    streamUrl,
    durationSeconds: part.durationSeconds,
    source: "bilibili",
    qualityLabel,
    bilibili: { bvid: video.bvid, cid: part.cid },
  };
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
  const [keyword, setKeyword] = useState("");
  const [results, setResults] = useState<SearchItem[]>([]);
  const [total, setTotal] = useState(0);
  const [hasSearched, setHasSearched] = useState(false);
  const [isSearching, setIsSearching] = useState(false);
  const [searchError, setSearchError] = useState("");
  const [searchMode, setSearchMode] = useState<SearchMode>("music");
  const [selectedBvid, setSelectedBvid] = useState("");
  const [selectedVideo, setSelectedVideo] = useState<VideoDetail | null>(null);
  const [isLoadingVideo, setIsLoadingVideo] = useState(false);
  const [playingCid, setPlayingCid] = useState<number | null>(null);
  const [preferredQualityId, setPreferredQualityId] = useState(getInitialQuality);
  const [recentSearches, setRecentSearches] = useState<string[]>(
    getInitialRecentSearches,
  );
  const [lastPlayed, setLastPlayed] = useState<{ video: VideoDetail; part: VideoPart } | null>(
    null,
  );
  const [currentPlayback, setCurrentPlayback] = useState<PlaybackContext | null>(null);
  const searchSequence = useRef(0);
  const detailSequence = useRef(0);
  const detailPanel = useRef<HTMLElement>(null);
  const playQueue = usePlayerStore((state) => state.playQueue);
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
    setSelectedBvid("");
    setSelectedVideo(null);

    try {
      const page = await invoke<SearchPage>("search_bilibili", {
        keyword: query,
        page: 1,
        musicOnly: mode === "music",
      });
      if (sequence !== searchSequence.current) return;
      setResults(page.items);
      setTotal(page.total);
      if (page.items.length === 0) {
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

  useEffect(() => {
    if (!searchRequest.requestId || !searchRequest.query.trim()) return;
    void runSearch(searchRequest.query);
    // The request id is the trigger; query may repeat.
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
    try {
      localStorage.setItem(QUALITY_STORAGE_KEY, String(qualityId));
    } catch (error) {
      reportErrorOnce("quality-preference-storage", "local-storage", error);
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
              ? `相关度优先 · B站约 ${formatCount(total)} 个 · 显示 ${results.length} 个`
              : `找到 ${formatCount(total)} 个结果 · 显示前 ${results.length} 个`}
          </span>
        ) : null}
      </div>

      {selectedBvid ? (
        <section className="bili-video-panel" ref={detailPanel} aria-busy={isLoadingVideo}>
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
                  onClick={() => {
                    detailSequence.current += 1;
                    setSelectedBvid("");
                    setSelectedVideo(null);
                    setIsLoadingVideo(false);
                  }}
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
                  return (
                    <div
                      className={`bili-result-card${
                        selectedBvid === item.bvid ? " is-selected" : ""
                      }`}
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
                        onClick={() => void openVideo(item)}
                      >
                        <span className="bili-result-cover">
                          <CoverImage
                            src={item.sourceCoverUrl || item.coverUrl}
                            variant="card"
                          />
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
        )}
      </section>
    </div>
  );
}
