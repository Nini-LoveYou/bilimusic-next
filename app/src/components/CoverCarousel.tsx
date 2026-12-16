// v1.1 ｜ 2026-12-16 ｜ 氛围播放页长按呼出的队列封面轮播：原地变形，不另开覆盖层。
// 封面从原位飞到页面中央，其余封面从它背后展开；歌词/控制淡出、背景不动。
// 点击侧封/滚轮把目标滑到中间，中央悬停播放键点击才真正切歌；不改动播放状态。

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import type { PlayerTrack } from "../playerStore";
import { useCoverImage } from "./CoverImage";
import { Icon } from "./Icon";

export interface CoverOriginRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

interface CoverCarouselProps {
  open: boolean;
  tracks: PlayerTrack[];
  currentIndex: number;
  isPlaying: boolean;
  /** 封面在视口中的原始位置：进场从这里飞出，退场收回这里。 */
  origin: CoverOriginRect | null;
  onClose: () => void;
  onPlay: (index: number) => void;
  /** 关闭动画期间要不要把播放页其余部分先藏住（切歌会换封面，藏住避免闪变）。 */
  onClosingChange: (closing: boolean) => void;
}

interface CoverItemProps {
  track: PlayerTrack;
  distance: number;
  x: number;
  y: number;
  sizePx: number;
  opacity: number;
  visible: boolean;
  isCurrent: boolean;
  isPlaying: boolean;
  onSelect: () => void;
}

/** 中央方块边长上限系数：两侧按 0.618^距离 逐级缩小。 */
const CENTER_RATIO = 0.618;
const MAX_VISIBLE_DISTANCE = 4;
const WHEEL_STEP_PX = 60;
/** 与 App.css 顶部横带高度一致：轮播不遮顶栏，窗口三键仍可用。 */
const TOP_BAR = 64;
/** 位移/尺寸过渡时长；退场等它播完再卸载。 */
const MORPH_MS = 380;

function measureLayout() {
  const width = window.innerWidth;
  const height = Math.max(240, window.innerHeight - TOP_BAR);
  const centerSize = Math.round(
    Math.min(Math.max(Math.min(width * 0.3, height * 0.52), 180), 400),
  );
  // 中央略偏上，给下方标题/提示留位。
  const bottomY = Math.round(height * 0.46 + centerSize / 2);
  return { width, height, centerSize, bottomY };
}

function CoverItem({
  track,
  distance,
  x,
  y,
  sizePx,
  opacity,
  visible,
  isCurrent,
  isPlaying,
  onSelect,
}: CoverItemProps) {
  const cover = useCoverImage(track.sourceCoverUrl || track.coverUrl, "card");
  const abs = Math.abs(distance);
  const centered = distance === 0;
  const style = {
    width: Math.round(sizePx),
    height: Math.round(sizePx),
    transform: `translate(${Math.round(x)}px, ${Math.round(y)}px)`,
    opacity,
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
  origin,
  onClose,
  onPlay,
  onClosingChange,
}: CoverCarouselProps) {
  const [selected, setSelected] = useState(currentIndex);
  // enter：全部叠在封面原位 → settled：展开到位 → exit：收回原位后卸载。
  const [phase, setPhase] = useState<"enter" | "settled" | "exit">("enter");
  const [layout, setLayout] = useState(measureLayout);
  const rootRef = useRef<HTMLDivElement>(null);
  const exitTimer = useRef<number | null>(null);
  const wheelAccum = useRef(0);
  const count = tracks.length;
  // 退场收回的目标位置：播放页在轮播期间可能已切歌/改布局，关闭时重新量。
  const [exitOrigin, setExitOrigin] = useState<CoverOriginRect | null>(null);

  // 退场中切歌不能打断收回动画：用 ref 挡住重入与重置。
  const closingRef = useRef(false);
  const requestClose = useCallback(() => {
    if (closingRef.current) return;
    closingRef.current = true;
    const rect = document
      .querySelector(".now-playing-cover")
      ?.getBoundingClientRect();
    setExitOrigin(
      rect ? { left: rect.left, top: rect.top, width: rect.width, height: rect.height } : null,
    );
    onClosingChange(true);
    setPhase("exit");
    exitTimer.current = window.setTimeout(() => {
      exitTimer.current = null;
      closingRef.current = false;
      onClosingChange(false);
      onClose();
    }, MORPH_MS);
  }, [onClose, onClosingChange]);

  // 每次打开：从正在播的那首、封面原位开始，下一帧展开（transition 接管飞行）。
  // 只依赖 open：退场期间切歌改了 currentIndex 也不重置收回动画。
  useEffect(() => {
    if (!open || closingRef.current) return;
    setSelected(currentIndex);
    setPhase("enter");
    setLayout(measureLayout());
    let inner = 0;
    const outer = requestAnimationFrame(() => {
      inner = requestAnimationFrame(() => setPhase("settled"));
    });
    return () => {
      cancelAnimationFrame(outer);
      cancelAnimationFrame(inner);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  useEffect(
    () => () => {
      if (exitTimer.current !== null) window.clearTimeout(exitTimer.current);
    },
    [],
  );

  useEffect(() => {
    if (!open) return;
    const measure = () => setLayout(measureLayout());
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
  const { width, centerSize, bottomY } = layout;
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
  // 封面原位换算到轮播坐标系（轮播从顶栏下方开始）。
  const activeOrigin = phase === "exit" ? (exitOrigin ?? origin) : origin;
  const originBox = activeOrigin
    ? { x: activeOrigin.left, y: activeOrigin.top - TOP_BAR, size: activeOrigin.width }
    : { x: width / 2 - centerSize / 2, y: bottomY - centerSize, size: centerSize };
  const settled = phase === "settled";
  const subtitle = [selectedTrack.artist, selectedTrack.source === "local" ? "本地音乐" : "B站音乐"]
    .filter(Boolean)
    .join(" / ");

  return (
    <div
      className={`cover-carousel is-${phase}`}
      role="dialog"
      aria-modal="true"
      aria-label="浏览播放队列"
      ref={rootRef}
      tabIndex={-1}
      onClick={(event) => {
        if (event.target === event.currentTarget) requestClose();
      }}
    >
      {tracks.map((track, index) => {
        const distance = index - safeSelected;
        // 只挂中心附近的方块（多渲染一格屏幕外的，滑入时不闪现），
        // 大队列不会一次性解析全部封面。
        if (Math.abs(distance) > MAX_VISIBLE_DISTANCE + 1) return null;
        const visible = settled && Math.abs(distance) <= MAX_VISIBLE_DISTANCE;
        const centered = distance === 0;
        const size = settled ? sizeAt(distance) : originBox.size;
        const x = settled
          ? width / 2 + offsetAt(distance) - size / 2
          : originBox.x;
        const y = settled ? bottomY - size : originBox.y;
        const opacity = settled
          ? centered
            ? 1
            : Math.max(0.42, 0.82 - (Math.abs(distance) - 1) * 0.14)
          : centered
            ? 1
            : 0;
        return (
          <CoverItem
            key={track.id}
            track={track}
            distance={distance}
            x={x}
            y={y}
            sizePx={size}
            opacity={opacity}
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
      <div
        className="cover-carousel-meta"
        style={{ top: bottomY + 26 }}
        aria-live="polite"
      >
        <strong>{selectedTrack.title}</strong>
        <span>{subtitle}</span>
        <span className="cover-carousel-count">
          {safeSelected + 1} / {count}
        </span>
      </div>
      <span className="cover-carousel-hint" aria-hidden="true">
        滚轮或点击切换 · 点中央封面播放 · Esc 返回
      </span>
    </div>
  );
}