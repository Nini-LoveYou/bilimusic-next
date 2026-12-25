import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type MouseEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { createPortal } from "react-dom";
import { invoke } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { useLyricsStore } from "../lyricsStore";
import { usePlayerStore } from "../playerStore";
import { useActiveLyricIndex } from "../useActiveLyricIndex";
import { useExitPresence } from "../useExitMotion";
import { useLikePulse } from "../useLikePulse";
import { useTrackLyrics } from "../useTrackLyrics";
import { usePlayIconSwap } from "../usePlayIconSwap";
import { CoverCarousel, type CoverOriginRect } from "./CoverCarousel";
import { useCoverImage } from "./CoverImage";
import { Icon } from "./Icon";
import { LikeHeart } from "./LikeHeart";
import { LyricsAlignBar } from "./LyricsAlignBar";
import { LyricsChooser } from "./LyricsChooser";
import { LyricsToolsMenu } from "./LyricsToolsMenu";
import { PLAY_MODE_LABELS } from "./Player";
import { SyncedVideo } from "./SyncedVideo";
import { VolumeIcon } from "./VolumeIcon";
import { WindowControls } from "./WindowControls";

interface NowPlayingViewProps {
  open: boolean;
  liked: boolean;
  onClose: () => void;
  onLikeToggle: () => void;
  onNotify: (message: string) => void;
  onOpenQueue: () => void;
}

/** 铺底封面：挂载时动画不跑（首载下载期间会把 0.5s 耗光），
    decode 完成且 reveal 放行才挂 is-loaded 起淡入；缓存命中同样淡入。
    reveal=false 用于轮播收回期间：新背景先备好，封面落位后才淡入。 */
function BackgroundCover({
  src,
  reveal,
  onError,
}: {
  src: string;
  reveal: boolean;
  onError: () => void;
}) {
  const ref = useRef<HTMLImageElement>(null);
  const [loaded, setLoaded] = useState(false);
  useEffect(() => {
    const img = ref.current;
    if (!img) return;
    let cancelled = false;
    const revealNow = () => {
      if (!cancelled) setLoaded(true);
    };
    if (typeof img.decode === "function") {
      img.decode().then(revealNow, () => {});
    } else if (img.complete && img.naturalWidth > 0) {
      revealNow();
    }
    return () => {
      cancelled = true;
    };
  }, [src]);
  return (
    <img
      ref={ref}
      className={loaded && reveal ? "is-loaded" : undefined}
      src={src}
      alt=""
      onLoad={() => setLoaded(true)}
      onError={onError}
    />
  );
}

/** 长按填满进度圈的时长；与 App.css 中 cover-hold-fill 动画时长一致。 */
const HOLD_FILL_MS = 550;
/** 进度圈延迟出现的时长：快速单击不闪圈、不吞封面↔视频切换。 */
const HOLD_RING_DELAY_MS = 140;
/** 指针在播放页窗口内活动后，收起入口短暂停留的时长。 */
const COLLAPSE_HINT_LINGER_MS = 2000;
/** 指针位移不超过这个距离视为手抖，不唤醒收起入口。 */
const COLLAPSE_HINT_JITTER_PX = 4;
/** 手动翻看歌词后，没有新的滚轮/触摸操作多久自动回当前句。 */
const LYRICS_RETURN_DELAY_MS = 2000;

function formatTime(seconds: number) {
  const safe = Math.max(0, Math.floor(seconds));
  return `${Math.floor(safe / 60)}:${String(safe % 60).padStart(2, "0")}`;
}

/** 全屏页之上还可能叠抽屉/弹窗；它们在场时 Esc 归它们处理。 */
const UPPER_OVERLAYS =
  ".queue-drawer-backdrop, .lyrics-drawer-backdrop, .account-modal-backdrop, .playlist-modal-backdrop, .clipboard-video-backdrop, .song-context-backdrop, .lyrics-chooser-backdrop";

export function NowPlayingView({
  open,
  liked,
  onClose,
  onLikeToggle,
  onNotify,
  onOpenQueue,
}: NowPlayingViewProps) {
  const currentTrack = usePlayerStore(
    (state) => state.queue[state.currentIndex] ?? null,
  );
  const queue = usePlayerStore((state) => state.queue);
  const currentIndex = usePlayerStore((state) => state.currentIndex);
  const playTrackAt = usePlayerStore((state) => state.playTrackAt);
  const isPlaying = usePlayerStore((state) => state.isPlaying);
  const playIconArmed = usePlayIconSwap(isPlaying, open);
  const likePulse = useLikePulse(liked, currentTrack?.id ?? null, open);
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

  const {
    lyrics,
    loading,
    error,
    kind,
    subtitleChoices,
    subtitleLanguage,
    selectSubtitleLanguage,
    notice,
    biasMs,
    aligning,
    canAlign,
    beginAlign,
    cancelAlign,
    alignLineAt,
    adjustBias,
    resetBias,
  } = useTrackLyrics(open);
  const [chooserOpen, setChooserOpen] = useState(false);
  const hasSavedLyrics = useLyricsStore((state) =>
    currentTrack ? Boolean(state.saved[currentTrack.id]) : false,
  );
  const [scrubbing, setScrubbing] = useState(false);
  const [scrubTime, setScrubTime] = useState(0);
  const scrubTimeRef = useRef(0);
  // 封面 ↔ 视频：偏好持久化；B 站源且有 cid 才允许切视频，失败按曲目退回封面。
  const [mediaPreference, setMediaPreference] = useState<"cover" | "video">(() =>
    localStorage.getItem("bilimusic-now-playing-media") === "video" ? "video" : "cover",
  );
  const [videoFailedId, setVideoFailedId] = useState<string | null>(null);
  const [videoSource, setVideoSource] = useState<{ id: string; url: string } | null>(null);
  const [videoReady, setVideoReady] = useState(false);
  const videoRequest = useRef(0);
  // 进场后收起入口先亮 1 秒；之后全隐，靠本窗口内指针移动唤醒（停手 2 秒 / 离开窗口即隐）。
  const [introVisible, setIntroVisible] = useState(false);
  const [collapseHintVisible, setCollapseHintVisible] = useState(false);
  const collapseHintTimer = useRef<number | null>(null);
  const lastPointer = useRef<{ x: number; y: number } | null>(null);
  // 长按封面/视频 → 光标旁进度圈填满 → 松开进入队列封面轮播。
  const [carouselOpen, setCarouselOpen] = useState(false);
  const [carouselClosing, setCarouselClosing] = useState(false);
  const [carouselOrigin, setCarouselOrigin] = useState<CoverOriginRect | null>(null);
  const coverRef = useRef<HTMLDivElement>(null);
  const [holdRing, setHoldRing] = useState<{ x: number; y: number } | null>(null);
  const [holdReady, setHoldReady] = useState(false);
  const holdTimer = useRef<number | null>(null);
  const holdRingTimer = useRef<number | null>(null);
  const holdStart = useRef(0);
  const holdOrigin = useRef<{ x: number; y: number } | null>(null);
  const holdArmed = useRef(false);
  const suppressCoverClick = useRef(false);
  const cover = useCoverImage(
    currentTrack?.sourceCoverUrl || currentTrack?.coverUrl,
    "detail",
  );
  // 收回期间垫底的旧铺底：切歌瞬间 cover.src 已换新，旧图多留到淡入完成。
  const lastBgSrc = useRef("");
  if (cover.src && !carouselClosing) lastBgSrc.current = cover.src;
  const heldBgSrc = carouselClosing ? lastBgSrc.current : "";
  const { mounted, exiting } = useExitPresence(open);

  const bilibiliSource =
    currentTrack?.source === "bilibili" ? (currentTrack.bilibili ?? null) : null;
  const canVideo = Boolean(bilibiliSource?.bvid && bilibiliSource.cid > 0);
  const mediaMode =
    canVideo && videoFailedId !== currentTrack?.id ? mediaPreference : "cover";

  const toggleMedia = useCallback(() => {
    if (!currentTrack) return;
    if (!canVideo) {
      onNotify(
        currentTrack.source === "local"
          ? "本地音频没有视频画面"
          : "这首曲目缺少 B 站视频信息，无法播放画面",
      );
      return;
    }
    const next = mediaPreference === "video" ? "cover" : "video";
    setMediaPreference(next);
    localStorage.setItem("bilimusic-now-playing-media", next);
    // 手动切回视频视为重试：清掉上一次的失败标记。
    if (next === "video") setVideoFailedId(null);
  }, [currentTrack, canVideo, mediaPreference, onNotify]);

  useEffect(() => {
    setVideoReady(false);
    if (!open || mediaMode !== "video" || !bilibiliSource || !currentTrack) return;
    const request = ++videoRequest.current;
    const trackId = currentTrack.id;
    invoke<{ videoUrl: string }>("get_bilibili_video_source", {
      bvid: bilibiliSource.bvid,
      cid: bilibiliSource.cid,
    })
      .then((source) => {
        if (request !== videoRequest.current) return;
        setVideoSource({ id: trackId, url: source.videoUrl });
      })
      .catch(() => {
        if (request !== videoRequest.current) return;
        setVideoFailedId(trackId);
        onNotify("视频画面加载失败，已退回封面");
      });
    return () => {
      videoRequest.current += 1;
    };
  }, [open, mediaMode, currentTrack, bilibiliSource, onNotify]);

  const cancelHold = useCallback(() => {
    if (holdTimer.current !== null) {
      window.clearTimeout(holdTimer.current);
      holdTimer.current = null;
    }
    if (holdRingTimer.current !== null) {
      window.clearTimeout(holdRingTimer.current);
      holdRingTimer.current = null;
    }
    holdOrigin.current = null;
    holdArmed.current = false;
    setHoldReady(false);
    setHoldRing(null);
  }, []);

  const handleCoverPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || queue.length <= 1 || carouselOpen) return;
    suppressCoverClick.current = false;
    holdOrigin.current = { x: event.clientX, y: event.clientY };
    holdStart.current = performance.now();
    holdArmed.current = false;
    // 指针捕获：移出封面或松开在窗口外都能收到 up/cancel，不会留下悬着的圈。
    event.currentTarget.setPointerCapture(event.pointerId);
    holdRingTimer.current = window.setTimeout(() => {
      holdRingTimer.current = null;
      if (holdOrigin.current) setHoldRing({ ...holdOrigin.current });
    }, HOLD_RING_DELAY_MS);
    holdTimer.current = window.setTimeout(() => {
      holdTimer.current = null;
      holdArmed.current = true;
      setHoldReady(true);
    }, HOLD_FILL_MS);
  };

  const handleCoverPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const origin = holdOrigin.current;
    if (!origin) return;
    // 长按期间光标大幅移动视为普通拖动/误触，撤销进度圈。
    if (Math.hypot(event.clientX - origin.x, event.clientY - origin.y) > 14) cancelHold();
  };

  const handleCoverPointerUp = () => {
    const armed = holdArmed.current;
    const heldMs = holdOrigin.current ? performance.now() - holdStart.current : 0;
    cancelHold();
    if (armed) {
      suppressCoverClick.current = true;
      const rect = coverRef.current?.getBoundingClientRect();
      setCarouselOrigin(
        rect ? { left: rect.left, top: rect.top, width: rect.width, height: rect.height } : null,
      );
      setCarouselOpen(true);
    } else if (heldMs >= HOLD_RING_DELAY_MS) {
      // 圈已出现但没按满：吞掉这次 click，避免顺手触发封面↔视频切换；
      // 快速单击（圈未出现）不受影响。
      suppressCoverClick.current = true;
    }
  };

  useEffect(
    () => () => {
      if (holdTimer.current !== null) window.clearTimeout(holdTimer.current);
      if (holdRingTimer.current !== null) window.clearTimeout(holdRingTimer.current);
    },
    [],
  );

  useEffect(() => {
    if (!open) {
      cancelHold();
      setCarouselOpen(false);
      setCarouselClosing(false);
    }
  }, [open, cancelHold]);

  const rootRef = useRef<HTMLDivElement>(null);
  const trackRef = useRef<HTMLDivElement>(null);
  const lyricsScrollRef = useRef<HTMLElement>(null);
  const lineRefs = useRef<Array<HTMLButtonElement | null>>([]);
  // 上一次成功定位对应的歌词对象与行号：同一份歌词往后换句才平滑跟随；
  // 重新打开、换歌词或列表被 loading 卸掉重挂后必须直接居中。
  const positionedLyricsRef = useRef<{ lyrics: typeof lyrics; line: number } | null>(null);
  // following = 自动跟着当前句；up/down = 用户手动翻了歌词，暂停跟随并提示
  // 当前句在可视区的上方还是下方（箭头朝向）。
  const [lyricsFollow, setLyricsFollow] = useState<"following" | "up" | "down">("following");
  const volumeInputRef = useRef<HTMLInputElement>(null);
  const [volumeHudVisible, setVolumeHudVisible] = useState(false);
  const [volumePulse, setVolumePulse] = useState(0);
  const volumeHudTimer = useRef<number | null>(null);

  useEffect(() => {
    if (!open) return;
    rootRef.current?.focus();
    const handleKeydown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      // 轮播在场时 Esc 只关轮播（它自己在捕获阶段处理），不能连播放页一起收。
      if (carouselOpen) return;
      if (document.querySelector(UPPER_OVERLAYS)) return;
      if (aligning) {
        event.preventDefault();
        cancelAlign();
        return;
      }
      onClose();
    };
    window.addEventListener("keydown", handleKeydown);
    return () => window.removeEventListener("keydown", handleKeydown);
  }, [open, onClose, carouselOpen, aligning, cancelAlign]);

  useEffect(() => {
    if (!open) return;
    setIntroVisible(true);
    const timer = window.setTimeout(() => setIntroVisible(false), 1000);
    return () => window.clearTimeout(timer);
  }, [open]);

  // 开关播放页都清掉上一次的指针提示，避免关页后残留的计时器把入口点亮。
  useEffect(() => {
    setCollapseHintVisible(false);
    lastPointer.current = null;
    return () => {
      if (collapseHintTimer.current !== null) {
        window.clearTimeout(collapseHintTimer.current);
        collapseHintTimer.current = null;
      }
    };
  }, [open]);

  // 拖动期间显示纯预览、精确跟手；松手才 seek，避免播放进度推着 UI「加速跑」。
  const displayTime = scrubbing ? scrubTime : currentTime;
  const activeIndex = useActiveLyricIndex(
    lyrics?.synced ? lyrics.lines : null,
    open,
    scrubbing ? scrubTime : null,
  );

  const measureLyricsReturnDirection = useCallback((): "up" | "down" | null => {
    const box = lyricsScrollRef.current;
    const line = activeIndex >= 0 ? lineRefs.current[activeIndex] : null;
    if (!box || !line) return null;
    const boxRect = box.getBoundingClientRect();
    const lineRect = line.getBoundingClientRect();
    return (lineRect.top + lineRect.bottom) / 2 < (boxRect.top + boxRect.bottom) / 2
      ? "up"
      : "down";
  }, [activeIndex]);

  const lyricsReturnTimer = useRef<number | null>(null);
  const clearLyricsReturnTimer = useCallback(() => {
    if (lyricsReturnTimer.current !== null) {
      window.clearTimeout(lyricsReturnTimer.current);
      lyricsReturnTimer.current = null;
    }
  }, []);
  const armLyricsReturnTimer = useCallback(() => {
    clearLyricsReturnTimer();
    lyricsReturnTimer.current = window.setTimeout(() => {
      lyricsReturnTimer.current = null;
      setLyricsFollow("following");
    }, LYRICS_RETURN_DELAY_MS);
  }, [clearLyricsReturnTimer]);

  // 重新打开播放页、切歌或歌词重新加载后，回到自动跟随。
  useLayoutEffect(() => {
    clearLyricsReturnTimer();
    setLyricsFollow("following");
    return clearLyricsReturnTimer;
  }, [open, currentTrack?.id, loading, lyrics, clearLyricsReturnTimer]);

  useLayoutEffect(() => {
    if (!mounted || !open || loading || activeIndex < 0) {
      positionedLyricsRef.current = null;
      return;
    }
    // 手动翻看期间不自动定位，但保留暂停前的定位记录：回位时仍按同一份歌词的
    // “继续跟随”处理，平滑滚回当前句，而不是瞬间跳回去。
    if (lyricsFollow !== "following") return;
    const line = lineRefs.current[activeIndex];
    const box = lyricsScrollRef.current;
    if (!line || !box) {
      positionedLyricsRef.current = null;
      return;
    }
    // 只滚歌词容器：scrollIntoView 会连 overflow:hidden 的祖先一起滚，把整页顶上去。
    const lineRect = line.getBoundingClientRect();
    const boxRect = box.getBoundingClientRect();
    const target =
      box.scrollTop + (lineRect.top - boxRect.top) - (box.clientHeight - lineRect.height) / 2;
    const previous = positionedLyricsRef.current;
    const firstPlacement = !previous || previous.lyrics !== lyrics;
    box.scrollTo({ top: Math.max(0, target), behavior: firstPlacement ? "auto" : "smooth" });
    positionedLyricsRef.current = { lyrics, line: activeIndex };
    // mounted 必须进依赖：open 变 true 的首帧组件还是 null、拿不到 refs，
    // 只盯 open/activeIndex 会错过这次定位，要等下一句高亮变化才补上。
  }, [mounted, open, loading, activeIndex, lyrics, lyricsFollow]);

  // 暂停跟随后当前句还会往前播：高亮换行时同步箭头朝向，只有尺寸变化时才 setState。
  useLayoutEffect(() => {
    if (lyricsFollow === "following") return;
    const direction = measureLyricsReturnDirection();
    if (direction && direction !== lyricsFollow) setLyricsFollow(direction);
  }, [lyricsFollow, measureLyricsReturnDirection]);

  const pauseLyricsFollow = () => {
    if (!lyrics?.synced || activeIndex < 0) return;
    if (lyricsFollow === "following") {
      setLyricsFollow(measureLyricsReturnDirection() ?? "down");
    }
    // 每次滚轮/触摸都重新计时；停手满 2 秒自动回当前句。
    armLyricsReturnTimer();
  };

  const handleLyricsScroll = () => {
    if (lyricsFollow === "following") return;
    const direction = measureLyricsReturnDirection();
    if (!direction) return;
    setLyricsFollow((previous) =>
      previous === "following" || previous === direction ? previous : direction,
    );
  };

  const resumeLyricsFollow = () => {
    clearLyricsReturnTimer();
    setLyricsFollow("following");
  };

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

  // 与播放栏一致：原生 range 不响应滚轮，这里补 1% 微调。
  useEffect(() => {
    const element = volumeInputRef.current;
    if (!element) return;
    const handleWheel = (event: WheelEvent) => {
      if (event.deltaY === 0) return;
      event.preventDefault();
      const step = event.deltaY < 0 ? 0.01 : -0.01;
      const nextVolume = Math.round((usePlayerStore.getState().volume + step) * 100) / 100;
      setVolume(nextVolume);
      revealVolumeHud();
    };
    element.addEventListener("wheel", handleWheel, { passive: false });
    return () => element.removeEventListener("wheel", handleWheel);
  }, [revealVolumeHud, setVolume, mounted]);

  // 顶栏被盖住后由这条横带接管窗口拖动，双击最大化，与 Topbar 同一套后端命令。
  const handleTopMouseDown = (event: MouseEvent<HTMLElement>) => {
    if (event.button !== 0 || event.detail > 2) return;
    const target = event.target as HTMLElement;
    if (target.closest("button, input, [role='slider']")) return;
    event.preventDefault();
    const appWindow = getCurrentWindow();
    if (event.detail === 2) {
      void appWindow.toggleMaximize().catch(() => {});
      return;
    }
    void invoke("start_window_drag").catch(() => {
      void appWindow.startDragging().catch(() => {});
    });
  };

  const clearCollapseHintTimer = () => {
    if (collapseHintTimer.current !== null) {
      window.clearTimeout(collapseHintTimer.current);
      collapseHintTimer.current = null;
    }
  };

  // 只认播放页自己窗口里的指针：pointermove 来自当前 WebView，鼠标在主屏或别的
  // 窗口上移动收不到，副屏的收起入口不会被唤出。
  const handleCollapsePointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!open || event.pointerType === "touch") return;
    const previous = lastPointer.current;
    if (previous) {
      const dx = event.clientX - previous.x;
      const dy = event.clientY - previous.y;
      if (dx * dx + dy * dy < COLLAPSE_HINT_JITTER_PX * COLLAPSE_HINT_JITTER_PX) return;
    }
    lastPointer.current = { x: event.clientX, y: event.clientY };
    setCollapseHintVisible(true);
    clearCollapseHintTimer();
    collapseHintTimer.current = window.setTimeout(() => {
      collapseHintTimer.current = null;
      setCollapseHintVisible(false);
    }, COLLAPSE_HINT_LINGER_MS);
  };

  const hideCollapseHint = () => {
    lastPointer.current = null;
    clearCollapseHintTimer();
    setCollapseHintVisible(false);
  };

  if (!mounted) return null;

  const hasTrack = Boolean(currentTrack);
  const progress = duration > 0 ? Math.min(100, (displayTime / duration) * 100) : 0;
  const remaining = Math.max(0, (duration || currentTrack?.durationSeconds || 0) - displayTime);
  const subtitle = currentTrack
    ? [
        currentTrack.artist,
        currentTrack.album || (currentTrack.source === "local" ? "本地音乐" : "B站音乐"),
      ]
        .filter(Boolean)
        .join(" / ")
    : "还没有选择音乐";
  const isMuted = muted || volume <= 0;
  const volumePercent = Math.round(volume * 100);

  const timeFromClientX = (clientX: number) => {
    const element = trackRef.current;
    if (!element || duration <= 0) return null;
    const rect = element.getBoundingClientRect();
    const ratio = (clientX - rect.left) / rect.width;
    return Math.min(duration, Math.max(0, ratio * duration));
  };

  let emptyTitle = "还没有选择音乐";
  let emptyText = "从 B站搜索或本地导入播放歌曲后，这里会显示歌词。";
  if (currentTrack && currentTrack.source !== "local") {
    emptyTitle = "没找到歌词";
    emptyText = "这段视频没有字幕，在线也没匹配到。";
  } else if (currentTrack) {
    emptyTitle = "没有找到歌词";
    emptyText = "把同名 .lrc 放在音频旁边，或把歌词写入音频标签。";
  }

  return createPortal(
    <div
      className={`now-playing${exiting ? " is-exiting" : ""}${carouselOpen ? " is-carousel" : ""}${carouselClosing ? " is-carousel-closing" : ""}`}
      role="dialog"
      aria-modal="true"
      aria-label="正在播放"
      ref={rootRef}
      tabIndex={-1}
      onPointerMove={handleCollapsePointerMove}
      onPointerLeave={hideCollapseHint}
    >
      <div className="now-playing-bg" aria-hidden="true">
        {/* 收回期间旧背景垫底不卸：新背景（缓存命中也）等封面落位、
            carouselClosing 结束才起淡入，叠在旧图上淡入完成后旧的才退。 */}
        {heldBgSrc && heldBgSrc !== cover.src ? (
          <img key={`old:${heldBgSrc}`} className="is-loaded bg-outgoing" src={heldBgSrc} alt="" />
        ) : null}
        {cover.src ? (
          <BackgroundCover
            key={cover.src}
            src={cover.src}
            reveal={!carouselClosing}
            onError={cover.handleError}
          />
        ) : null}
      </div>
      <div className="now-playing-scrim" aria-hidden="true" />

      <header className="now-playing-top" onMouseDown={handleTopMouseDown}>
        <div className="now-playing-top-actions">
          <WindowControls />
        </div>
      </header>

      <div className="now-playing-body">
        <section className="now-playing-left" aria-label="播放控制">
          <div
            ref={coverRef}
            className={`now-playing-cover${canVideo ? " is-switchable" : ""}${mediaMode === "video" ? " is-video" : ""}`}
            role={canVideo ? "button" : undefined}
            tabIndex={canVideo ? 0 : undefined}
            aria-label={
              canVideo ? (mediaMode === "video" ? "显示封面" : "播放视频") : undefined
            }
            title={
              canVideo ? (mediaMode === "video" ? "显示封面" : "播放视频") : undefined
            }
            onPointerDown={handleCoverPointerDown}
            onPointerMove={handleCoverPointerMove}
            onPointerUp={handleCoverPointerUp}
            onPointerCancel={cancelHold}
            onClick={
              canVideo
                ? () => {
                    if (suppressCoverClick.current) {
                      suppressCoverClick.current = false;
                      return;
                    }
                    toggleMedia();
                  }
                : undefined
            }
            onKeyDown={
              canVideo
                ? (event) => {
                    if (event.key === "Enter" || event.key === " ") {
                      event.preventDefault();
                      toggleMedia();
                    }
                  }
                : undefined
            }
          >
            {cover.src ? (
              <img src={cover.src} alt={currentTrack?.title ?? "封面"} onError={cover.handleError} />
            ) : (
              <div className="now-playing-cover-fallback" aria-hidden="true">
                <Icon name="disc" />
              </div>
            )}
            {mediaMode === "video" && videoSource?.id === currentTrack?.id && (
              <SyncedVideo
                key={videoSource.url}
                src={videoSource.url}
                onReady={() => setVideoReady(true)}
                onFailed={(message) => {
                  setVideoFailedId(currentTrack.id);
                  onNotify(message);
                }}
              />
            )}
            {canVideo && (
              <span className="now-playing-media-hint" aria-hidden="true">
                <Icon name={mediaMode === "video" ? "image" : "video"} />
                {mediaMode === "video"
                  ? videoReady
                    ? "显示封面"
                    : "视频加载中…"
                  : "播放视频"}
              </span>
            )}
          </div>

          <div className="now-playing-meta">
            <div className="now-playing-copy">
              <strong>{currentTrack?.title ?? "尚未播放"}</strong>
              <span>{subtitle}</span>
            </div>
            <div className="now-playing-actions">
              <button
                className={`now-playing-icon favorite-button like-button${liked ? " is-liked" : ""}`}
                type="button"
                title={liked ? "取消喜欢" : "加入我喜欢的音乐"}
                aria-label={`${liked ? "取消喜欢" : "喜欢"}${currentTrack?.title ?? "当前歌曲"}`}
                aria-pressed={liked}
                onClick={onLikeToggle}
              >
                <LikeHeart liked={liked} pulse={likePulse} />
              </button>
              {hasTrack && (
                <LyricsToolsMenu
                  triggerClassName="now-playing-icon"
                  kind={kind}
                  notice={notice}
                  subtitleChoices={subtitleChoices}
                  subtitleLanguage={subtitleLanguage}
                  onSelectLanguage={selectSubtitleLanguage}
                  onOpenChooser={() => setChooserOpen(true)}
                hasSaved={hasSavedLyrics}
                onClearSaved={() => {
                  if (currentTrack) useLyricsStore.getState().clear(currentTrack.id);
                }}
                biasMs={biasMs}
                aligning={aligning}
                canAlign={canAlign}
                onStartAlign={beginAlign}
                onCancelAlign={cancelAlign}
                onAdjustBias={adjustBias}
                onResetBias={resetBias}
              />
              )}
            </div>
          </div>

          <div className="now-playing-timeline">
            <div
              className={`now-playing-progress${scrubbing ? " is-scrubbing" : ""}`}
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
              <span className="now-playing-progress-fill" style={{ width: `${progress}%` }} />
              <span className="now-playing-progress-thumb" style={{ left: `${progress}%` }} />
            </div>
            <div className="now-playing-times">
              <span>{formatTime(displayTime)}</span>
              <span>-{formatTime(remaining)}</span>
            </div>
          </div>

          <div className="now-playing-transport" aria-busy={isLoading}>
            <button
              className="now-playing-icon"
              type="button"
              aria-label={`${PLAY_MODE_LABELS[playMode]}，点击切换播放模式`}
              title={PLAY_MODE_LABELS[playMode]}
              onClick={() => {
                const nextMode = cyclePlayMode();
                onNotify(`已切换到${PLAY_MODE_LABELS[nextMode]}`);
              }}
            >
              <Icon name={playMode} />
            </button>
            <button
              className="now-playing-icon"
              type="button"
              aria-label="上一首"
              disabled={!hasTrack}
              onClick={() => void previous()}
            >
              <Icon name="prev" className="icon-prev" />
            </button>
            <button
              className={`now-playing-icon play-button${playIconArmed ? " play-icon-armed" : ""}`}
              type="button"
              aria-label={isPlaying ? "暂停" : "播放"}
              onClick={() => {
                if (!hasTrack) {
                  onNotify("请先在「B站搜索」或「本地导入」选择音乐");
                  return;
                }
                void toggle();
              }}
            >
              <Icon name="pause" className="icon-pause" />
              <Icon name="play" className="icon-play" />
            </button>
            <button
              className="now-playing-icon"
              type="button"
              aria-label="下一首"
              disabled={!hasTrack}
              onClick={() => void next()}
            >
              <Icon name="next" className="icon-next" />
            </button>
            <button
              className="now-playing-icon"
              type="button"
              aria-label="播放队列"
              title="播放队列"
              onClick={onOpenQueue}
            >
              <Icon name="queue" />
            </button>
          </div>

          <div className="now-playing-volume">
            <button
              className={`now-playing-icon${isMuted ? " is-muted" : ""}`}
              type="button"
              aria-label={isMuted ? "取消静音" : "静音"}
              aria-pressed={isMuted}
              title={isMuted ? "取消静音" : "静音"}
              onClick={() => {
                setVolumePulse((value) => value + 1);
                toggleMute();
              }}
            >
              <VolumeIcon muted={isMuted} volume={volume} pulse={volumePulse} />
            </button>
            <input
              className="now-playing-volume-range"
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
            />
            <span
              className={`now-playing-volume-value${volumeHudVisible ? " is-visible" : ""}`}
              aria-hidden="true"
            >
              {isMuted ? "MUTE" : `${volumePercent}%`}
            </span>
          </div>
        </section>

        <section
          className="now-playing-lyrics"
          aria-label="歌词"
          ref={lyricsScrollRef}
          onWheel={(event) => {
            if (event.deltaY !== 0) pauseLyricsFollow();
          }}
          onTouchMove={pauseLyricsFollow}
          onScroll={handleLyricsScroll}
        >
          {aligning && <LyricsAlignBar onCancel={cancelAlign} />}
          {loading ? (
            <div className="now-playing-lyrics-state">
              <strong>正在读取歌词…</strong>
            </div>
          ) : error ? (
            <div className="now-playing-lyrics-state">
              <strong>读取歌词失败</strong>
              <p>{error}</p>
            </div>
          ) : !lyrics || lyrics.lines.length === 0 ? (
            <div className="now-playing-lyrics-state">
              <strong>{emptyTitle}</strong>
              <p>{emptyText}</p>
              {hasTrack && (
                <button
                  className="lyrics-empty-action"
                  type="button"
                  onClick={() => setChooserOpen(true)}
                >
                  挑选歌词
                </button>
              )}
            </div>
          ) : (
            <ol
              className={`now-playing-lines${lyrics.synced ? " is-synced" : ""}${
                aligning ? " is-aligning" : ""
              }`}
            >
              {lyrics.lines.map((line, index) => {
                const active = index === activeIndex;
                return (
                  <li key={`${index}:${line.time}`}>
                    <button
                      className={`now-playing-line${active ? " is-active" : ""}`}
                      type="button"
                      aria-current={active ? "true" : undefined}
                      disabled={line.time < 0}
                      ref={(node) => {
                        lineRefs.current[index] = node;
                      }}
                      title={aligning ? "把这一句对齐到当前播放时间" : undefined}
                      onClick={() => {
                        if (aligning) {
                          alignLineAt(index);
                          return;
                        }
                        if (line.time < 0) return;
                        seek(line.time);
                        resumeLyricsFollow();
                      }}
                    >
                      {line.text || "♪"}
                    </button>
                  </li>
                );
              })}
            </ol>
          )}
          {lyricsFollow !== "following" && lyrics?.synced && activeIndex >= 0 && (
            <button
              className={`now-playing-lyrics-return${lyricsFollow === "up" ? " is-up" : ""}`}
              type="button"
              aria-label="回到当前句"
              title="回到当前句"
              onClick={resumeLyricsFollow}
            >
              <Icon name="chevron-down" />
            </button>
          )}
        </section>
      </div>

      {holdRing && (
        <span
          className={`cover-hold-ring${holdReady ? " is-armed" : ""}`}
          style={{ left: holdRing.x, top: holdRing.y }}
          aria-hidden="true"
        >
          <svg viewBox="0 0 40 40">
            <circle className="cover-hold-track" cx="20" cy="20" r="16" />
            <circle className="cover-hold-fill" cx="20" cy="20" r="16" />
          </svg>
        </span>
      )}

      <CoverCarousel
        open={carouselOpen && open}
        tracks={queue}
        currentIndex={currentIndex}
        isPlaying={isPlaying}
        origin={carouselOrigin}
        onClosingChange={setCarouselClosing}
        onClose={() => setCarouselOpen(false)}
        onPlay={(index) => {
          if (index === usePlayerStore.getState().currentIndex) void toggle();
          else void playTrackAt(index);
        }}
      />

      <LyricsChooser
        open={chooserOpen}
        onClose={() => setChooserOpen(false)}
        track={currentTrack}
        subtitleChoices={subtitleChoices}
        onSelectLanguage={selectSubtitleLanguage}
      />

      {/* 收起入口：与播放栏封面同位（左下 48px 方块）。平时全隐不碍眼；
          进场头 1 秒、指针在窗口内活动后的 2 秒、悬停左下热区或键盘聚焦时浮现。 */}
      <div
        className={`now-playing-collapse-zone${introVisible ? " is-intro" : ""}${collapseHintVisible ? " is-pointer-hint" : ""}`}
      >
        <span className="now-playing-collapse-label" aria-hidden="true">
          收起播放页
        </span>
        <button
          className="now-playing-collapse"
          type="button"
          aria-label="收起播放页"
          title="收起播放页（Esc）"
          onClick={onClose}
        >
          <Icon name="chevron-down" />
        </button>
      </div>
    </div>,
    document.body,
  );
}
