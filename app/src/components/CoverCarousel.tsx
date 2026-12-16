// v1.0 ｜ 2026-12-16 ｜ 氛围播放页长按呼出的队列封面轮播：底对齐一排、中间最大，
// 点击侧封/滚轮把目标滑到中间，中央悬停播放键点击才真正切歌；不改动播放状态。

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import { createPortal } from "react-dom";
import type { PlayerTrack } from "../playerStore";
import { useCoverImage } from "./CoverImage";
import { Icon } from "./Icon";

interface CoverCarouselProps {
  open: boolean;
  tracks: PlayerTrack[];
  currentIndex: number;
  isPlaying: boolean;
  onClose: () => void;
  onPlay: (index: number) => void;
}

interface CoverItemProps {
  track: PlayerTrack;
  distance: number;
  offsetPx: number;
  sizePx: number;
  visible: boolean;
  isCurrent: boolean;
  isPlaying: boolean;
  onSelect: () => void;
}

/** 中央方块边长：跟窗口宽高走，两侧按 0.618^距离 逐级缩小。 */
const CENTER_RATIO = 0.618;
const MAX_VISIBLE_DISTANCE = 4;
const WHEEL_STEP_PX = 60;
const EXIT_MS = 180;

function centerSizeFor(width: number, height: number) {
  return Math.round(Math.min(Math.max(Math.min(width * 0.3, height * 0.5), 180), 380));
}

function CoverItem({
  track,
  distance,
  offsetPx,
  sizePx,
  visible,
  isCurrent,
  isPlaying,
  onSelect,
}: CoverItemProps) {
  const cover = useCoverImage(track.sourceCoverUrl || track.coverUrl, "card");
  const abs = Math.abs(distance);
  const centered = distance === 0;
  const style = {
    "--cover-x": `${Math.round(offsetPx)}px`,
    "--cover-size": `${Math.round(sizePx)}px`,
    "--cover-opacity": visible ? (centered ? 1 : Math.max(0.42, 0.82 - (abs - 1) * 0.14)) : 0,
    "--cover-blur": centered ? "0px" : `${Math.min(2.4, (abs - 1) * 0.8)}px`,
    zIndex: 20 - abs,
    pointerEvents: visible ? "auto" : "none",
  } as CSSProperties;
  return (
    <div
      className={`cover-carousel-item${centered ? " is-center" : ""}${isCurrent ? " is-current" : ""}`}
      style={style}
      aria-hidden={!visible}
    >
      <button
        className="cover-carousel-cover"
        type="button"
        tabIndex={visible && !centered ? 0 : -1}
        title={track.title}
        aria-label={`${track.title}，移到中间`}
        onClick={onSelect}
      >
        {cover.src ? (
          <img src={cover.src} alt="" loading="lazy" onError={cover.handleError} />
        ) : (
          <span className="cover-carousel-fallback" aria-hidden="true">
            <Icon name="disc" />
          </span>
        )}
        {isCurrent && (
          <span className="cover-carousel-badge" aria-hidden="true">
            <Icon name={isPlaying ? "pause" : "play"} />
          </span>
        )}
        {centered && (
          <span className="cover-carousel-play" aria-hidden="true">
            <Icon name="play" />
          </span>
        )}
      </button>
    </div>
  );
}

export function CoverCarousel({
  open,
  tracks,
  currentIndex,
  isPlaying,
  onClose,
  onPlay,
}: CoverCarouselProps) {
  const [selected, setSelected] = useState(currentIndex);
  const [exiting, setExiting] = useState(false);
  const [centerSize, setCenterSize] = useState(() =>
    centerSizeFor(window.innerWidth, window.innerHeight),
  );
  const rootRef = useRef<HTMLDivElement>(null);
  const exitTimer = useRef<number | null>(null);
  const wheelAccum = useRef(0);
  const count = tracks.length;

  const requestClose = useCallback(() => {
    if (exitTimer.current !== null) return;
    setExiting(true);
    exitTimer.current = window.setTimeout(() => {
      exitTimer.current = null;
      setExiting(false);
      onClose();
    }, EXIT_MS);
  }, [onClose]);

  // 每次打开都从正在播的那首开始；卸载时清掉退场计时。
  useEffect(() => {
    if (open) setSelected(currentIndex);
  }, [open, currentIndex]);
  useEffect(
    () => () => {
      if (exitTimer.current !== null) window.clearTimeout(exitTimer.current);
    },
    [],
  );

  useEffect(() => {
    if (!open) return;
    const measure = () =>
      setCenterSize(centerSizeFor(window.innerWidth, window.innerHeight));
    measure();
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, [open]);

  // Esc 返回；上层还叠着抽屉/弹窗时 Esc 归它们。左右方向键与滚轮同义。
  useEffect(() => {
    if (!open) return;
    rootRef.current?.focus({ preventScroll: true });
    const handleKeydown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        if (
          document.querySelector(
            ".queue-drawer-backdrop, .lyrics-drawer-backdrop, .account-modal-backdrop, .playlist-modal-backdrop, .clipboard-video-backdrop, .song-context-backdrop, .lyrics-chooser-backdrop",
          )
        )
          return;
        event.preventDefault();
        event.stopPropagation();
        requestClose();
        return;
      }
      if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
      event.preventDefault();
      event.stopPropagation();
      const step = event.key === "ArrowLeft" ? -1 : 1;
      setSelected((value) => Math.min(count - 1, Math.max(0, value + step)));
    };
    window.addEventListener("keydown", handleKeydown, true);
    return () => window.removeEventListener("keydown", handleKeydown, true);
  }, [open, count, requestClose]);

  // 滚轮累计过阈值才走一格，触控板的细碎 delta 不会连跳。
  useEffect(() => {
    const element = rootRef.current;
    if (!open || !element) return;
    const handleWheel = (event: WheelEvent) => {
      event.preventDefault();
      const delta = Math.abs(event.deltaY) >= Math.abs(event.deltaX) ? event.deltaY : event.deltaX;
      if (delta === 0) return;
      if (Math.sign(delta) !== Math.sign(wheelAccum.current)) wheelAccum.current = 0;
      wheelAccum.current += delta;
      if (Math.abs(wheelAccum.current) < WHEEL_STEP_PX) return;
      const step = wheelAccum.current > 0 ? 1 : -1;
      wheelAccum.current = 0;
      setSelected((value) => Math.min(count - 1, Math.max(0, value + step)));
    };
    element.addEventListener("wheel", handleWheel, { passive: false });
    return () => element.removeEventListener("wheel", handleWheel);
  }, [open, count]);

  if (!open || count === 0) return null;

  const safeSelected = Math.min(count - 1, Math.max(0, selected));
  const selectedTrack = tracks[safeSelected];
  const gap = Math.max(10, Math.round(centerSize * 0.045));
  const sizeAt = (distance: number) =>
    centerSize * Math.pow(CENTER_RATIO, Math.abs(distance));
  // 底对齐一排：中心偏移 = 半个中央宽 + 途经方块宽 + 间距，方向随正负。
  const offsetAt = (distance: number) => {
    if (distance === 0) return 0;
    const sign = Math.sign(distance);
    let offset = centerSize / 2 + gap + sizeAt(distance) / 2;
    for (let k = 1; k < Math.abs(distance); k += 1) {
      offset += sizeAt(k) + gap;
    }
    return sign * offset;
  };
  const subtitle = [selectedTrack.artist, selectedTrack.source === "local" ? "本地音乐" : "B站音乐"]
    .filter(Boolean)
    .join(" / ");

  return createPortal(
    <div
      className={`cover-carousel${exiting ? " is-exiting" : ""}`}
      role="dialog"
      aria-modal="true"
      aria-label="浏览播放队列"
      ref={rootRef}
      tabIndex={-1}
      onClick={(event) => {
        if (event.target === event.currentTarget) requestClose();
      }}
    >
      <button
        className="cover-carousel-close"
        type="button"
        aria-label="返回播放页"
        title="返回播放页（Esc）"
        onClick={requestClose}
      >
        <Icon name="close" />
      </button>
      <div
        className="cover-carousel-stage"
        style={{ "--stage-height": `${centerSize}px` } as CSSProperties}
        onClick={(event) => {
          if (event.target === event.currentTarget) requestClose();
        }}
      >
        {tracks.map((track, index) => {
          const distance = index - safeSelected;
          // 只挂中心附近的方块（多渲染一格屏幕外的，滑入时不闪现），
          // 大队列不会一次性解析全部封面。
          if (Math.abs(distance) > MAX_VISIBLE_DISTANCE + 1) return null;
          const visible = Math.abs(distance) <= MAX_VISIBLE_DISTANCE;
          const centered = distance === 0;
          return (
            <CoverItem
              key={track.id}
              track={track}
              distance={distance}
              offsetPx={offsetAt(distance)}
              sizePx={sizeAt(distance)}
              visible={visible}
              isCurrent={index === currentIndex}
              isPlaying={isPlaying}
              onSelect={() => {
                if (centered) {
                  onPlay(index);
                  requestClose();
                } else setSelected(index);
              }}
            />
          );
        })}
      </div>
      <div className="cover-carousel-meta" aria-live="polite">
        <strong>{selectedTrack.title}</strong>
        <span>{subtitle}</span>
        <span className="cover-carousel-count">
          {safeSelected + 1} / {count}
        </span>
      </div>
      <span className="cover-carousel-hint" aria-hidden="true">
        滚轮或点击切换 · 点中央封面播放 · Esc 返回
      </span>
    </div>,
    document.body,
  );
}