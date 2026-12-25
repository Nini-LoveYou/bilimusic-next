//
// 这个组件运行在独立的 "desktop-lyrics" 窗口里，绝不能 import playerStore——
// 那个模块一加载就会 new Audio()，会破坏「全局只有一个播放音频元素」的约束。
// 播放控制与歌词快照全部通过事件桥和主窗口同步；这里只负责逐帧滚动高亮与窗口交互。

import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { invoke } from "@tauri-apps/api/core";
import { emitTo, listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { Icon, IconSprite } from "../components/Icon";
import "../App.css";
import {
  clampDesktopLyricsFontSize,
  desktopLyricsFontSizeStep,
  desktopLyricsHsvToHex,
  hexToDesktopLyricsHsv,
  MIN_DESKTOP_LYRICS_FONT_SIZE,
  normalizeDesktopLyricsColor,
  readDesktopLyricsColor,
  readDesktopLyricsFontSize,
  readDesktopLyricsPosition,
  readDesktopLyricsSize,
  writeDesktopLyricsColor,
  writeDesktopLyricsFontSize,
  writeDesktopLyricsPosition,
  writeDesktopLyricsSize,
  type DesktopLyricsHsv,
  type DesktopLyricsPosition,
  type DesktopLyricsSize,
} from "../desktopLyricsPreferences";
import { findActiveLyric, type LyricLine } from "../lyrics";
import { lyricClockTime, syncLyricAnchor, type LyricClockAnchor } from "./clock";
import { computeMarqueeShift, lyricLineProgress, lyricLineSpan } from "./marquee";
import {
  DESKTOP_LYRICS_CONTROL_EVENT,
  DESKTOP_LYRICS_LOCKED_EVENT,
  DESKTOP_LYRICS_READY_EVENT,
  DESKTOP_LYRICS_STATE_EVENT,
  EMPTY_DESKTOP_LYRICS_SNAPSHOT,
  type DesktopLyricsControlAction,
  type DesktopLyricsSnapshot,
} from "./protocol";

const LEAVE_ANIM_MS = 240;
const POSITION_SAVE_DEBOUNCE_MS = 160;

const LYRIC_COLOR_PRESETS = [
  { value: "#ffffff", label: "纯白" },
  { value: "#ffe9b5", label: "暖黄" },
  { value: "#ffb4a2", label: "珊瑚" },
  { value: "#ffb3d9", label: "樱粉" },
  { value: "#d2c2ff", label: "薰衣草" },
  { value: "#a9d4ff", label: "天空蓝" },
  { value: "#a8f0d8", label: "薄荷" },
  { value: "#e8f59a", label: "青柠" },
] as const;

function lyricText(lines: LyricLine[], index: number) {
  const text = lines[index]?.text.trim();
  return text || "♪";
}

function sendControl(action: DesktopLyricsControlAction) {
  void emitTo("main", DESKTOP_LYRICS_CONTROL_EVENT, { action }).catch(() => {});
}

export function DesktopLyricsApp() {
  const [snapshot, setSnapshot] = useState<DesktopLyricsSnapshot>(EMPTY_DESKTOP_LYRICS_SNAPSHOT);
  const [activeIndex, setActiveIndex] = useState(-1);
  const [fontSize, setFontSize] = useState(readDesktopLyricsFontSize);
  const [lyricColor, setLyricColor] = useState(readDesktopLyricsColor);
  const [colorPickerOpen, setColorPickerOpen] = useState(false);
  const [customPickerOpen, setCustomPickerOpen] = useState(false);
  const [customHsv, setCustomHsv] = useState<DesktopLyricsHsv>(() =>
    hexToDesktopLyricsHsv(readDesktopLyricsColor()),
  );
  const svPickerRef = useRef<HTMLDivElement | null>(null);
  const huePickerRef = useRef<HTMLDivElement | null>(null);
  const [locked, setLocked] = useState(false);
  const [leaving, setLeaving] = useState<{ id: number; text: string } | null>(null);
  const [badge, setBadge] = useState<{ id: number; text: string } | null>(null);
  const [lineMarqueeShift, setLineMarqueeShift] = useState<number | null>(null);

  const lineViewportRef = useRef<HTMLDivElement | null>(null);
  const lineTrackRef = useRef<HTMLDivElement | null>(null);
  const lineMarqueeRef = useRef<number | null>(null);

  const snapshotRef = useRef<DesktopLyricsSnapshot>(EMPTY_DESKTOP_LYRICS_SNAPSHOT);
  const anchorRef = useRef<LyricClockAnchor>({
    time: 0,
    receivedAt: performance.now(),
    playing: false,
    trackId: "",
  });
  const activeIndexRef = useRef(-1);
  const leaveIdRef = useRef(0);
  const leaveTimersRef = useRef<number[]>([]);
  const previousLineRef = useRef<{ key: string; text: string } | null>(null);
  const badgeIdRef = useRef(0);

  const showBadge = (text: string) => {
    badgeIdRef.current += 1;
    setBadge({ id: badgeIdRef.current, text });
  };

  // 快照与歌词馈送（含偏移校准）。
  useEffect(() => {
    let disposed = false;
    const unlisten = listen<DesktopLyricsSnapshot>(DESKTOP_LYRICS_STATE_EVENT, (event) => {
      if (disposed) return;
      const next = event.payload;
      if (!next) return;
      snapshotRef.current = next;
      setSnapshot(next);
      const receivedAt = performance.now();
      const playing = next.isPlaying && !next.isLoading;
      // 快照里的 currentTime 是主窗口发送那一刻的音频时间；跨窗口事件有传输延迟，
      // 播放中把这段延迟补回锚点，桌面歌词才不会比主窗口/氛围页慢半拍。
      const sentAt = typeof next.sentAt === "number" ? next.sentAt : 0;
      const transitSeconds =
        playing && sentAt > 0
          ? Math.min(0.5, Math.max(0, (Date.now() - sentAt) / 1000))
          : 0;
      const anchor = syncLyricAnchor(
        anchorRef.current,
        {
          time: next.currentTime + transitSeconds,
          playing,
          trackId: next.trackId,
        },
        receivedAt,
      );
      anchorRef.current = anchor;
      const lines = next.lines;
      if (!next.hasTrack || !lines || lines.length === 0) {
        if (activeIndexRef.current !== -1) {
          activeIndexRef.current = -1;
          setActiveIndex(-1);
        }
        return;
      }
      const index = findActiveLyric(lines, anchor.time);
      if (index !== activeIndexRef.current) {
        activeIndexRef.current = index;
        setActiveIndex(index);
      }
    });
    void emitTo("main", DESKTOP_LYRICS_READY_EVENT).catch(() => {});
    return () => {
      disposed = true;
      void unlisten.then((off) => {
        if (disposed) off();
      });
    };
  }, []);

  // 逐帧插值当前时间：在整句时间点精确切换当前句，并驱动长句横向滚动。
  // 一句歌词的持续时间取到下一句开始时间（末句用歌曲总时长兜底），
  // 长句在这段时间内线性从头滚到尾，下一句开始时刚好滚完，不循环、不回头。
  useEffect(() => {
    let frame = 0;
    const tick = () => {
      const current = snapshotRef.current;
      const lines = current.lines;
      if (current.hasTrack && lines && lines.length > 0) {
        const localTime = lyricClockTime(anchorRef.current, performance.now());
        const index = findActiveLyric(lines, localTime);
        if (index !== activeIndexRef.current) {
          activeIndexRef.current = index;
          setActiveIndex(index);
        }
        const track = lineTrackRef.current;
        const shift = lineMarqueeRef.current;
        if (track) {
          if (shift !== null) {
            const span =
              index >= 0 ? lyricLineSpan(lines, index, current.duration) : null;
            const progress = span ? lyricLineProgress(localTime, span.start, span.end) : 0;
            track.style.transform = `translate3d(${(-shift * progress).toFixed(2)}px, 0, 0)`;
          } else if (track.style.transform) {
            track.style.transform = "";
          }
        }
      }
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, []);

  // 锁定态与提示徽标：锁定由 Rust 做鼠标穿透，窗口只能靠徽标告知状态。
  useEffect(() => {
    let disposed = false;
    void invoke<{ enabled: boolean; locked: boolean }>("desktop_lyrics_status")
      .then((status) => {
        if (!disposed && status) setLocked(Boolean(status.locked));
      })
      .catch(() => {});
    const unlisten = listen<{ locked: boolean }>(DESKTOP_LYRICS_LOCKED_EVENT, (event) => {
      if (disposed) return;
      const next = Boolean(event.payload?.locked);
      setLocked(next);
      if (next) {
        setColorPickerOpen(false);
        setCustomPickerOpen(false);
      }
      showBadge(
        next
          ? "歌词已锁定 · 可在托盘菜单解锁"
          : "歌词已解锁 · 可以拖动和操作了",
      );
    });
    return () => {
      disposed = true;
      void unlisten.then((off) => {
        if (disposed) off();
      });
    };
  }, []);

  // 恢复上次位置和窗口尺寸；拖动/缩放结束后防抖保存。
  useEffect(() => {
    const appWindow = getCurrentWindow();
    let disposed = false;
    let positionTimer: number | null = null;
    let latestPosition: DesktopLyricsPosition | null = null;
    let sizeTimer: number | null = null;
    let latestSize: DesktopLyricsSize | null = null;
    let unlistenMoved: (() => void) | null = null;
    let unlistenResized: (() => void) | null = null;

    const restore = async () => {
      const savedSize = readDesktopLyricsSize();
      if (savedSize) {
        await invoke("desktop_lyrics_set_size", {
          width: savedSize.width,
          height: savedSize.height,
        }).catch(() => {});
      }
      const savedPosition = readDesktopLyricsPosition();
      if (savedPosition) {
        await invoke("desktop_lyrics_set_position", {
          x: savedPosition.x,
          y: savedPosition.y,
        }).catch(() => {});
      }
    };

    void restore().then(async () => {
      if (disposed) return;
      const offMoved = await appWindow
        .onMoved((event) => {
          latestPosition = { x: Math.round(event.payload.x), y: Math.round(event.payload.y) };
          if (positionTimer !== null) window.clearTimeout(positionTimer);
          positionTimer = window.setTimeout(() => {
            positionTimer = null;
            if (latestPosition) writeDesktopLyricsPosition(latestPosition);
          }, POSITION_SAVE_DEBOUNCE_MS);
        })
        .catch(() => null);
      if (disposed) {
        offMoved?.();
        return;
      }
      unlistenMoved = offMoved;
      const offResized = await appWindow
        .onResized((event) => {
          const scale = window.devicePixelRatio || 1;
          const width = Math.round(event.payload.width / scale);
          const height = Math.round(event.payload.height / scale);
          if (!(width > 0 && height > 0)) return;
          latestSize = { width, height };
          if (sizeTimer !== null) window.clearTimeout(sizeTimer);
          sizeTimer = window.setTimeout(() => {
            sizeTimer = null;
            if (latestSize) writeDesktopLyricsSize(latestSize);
          }, POSITION_SAVE_DEBOUNCE_MS);
        })
        .catch(() => null);
      if (disposed) {
        offResized?.();
        return;
      }
      unlistenResized = offResized;
    });

    return () => {
      disposed = true;
      if (positionTimer !== null) window.clearTimeout(positionTimer);
      if (latestPosition) writeDesktopLyricsPosition(latestPosition);
      if (sizeTimer !== null) window.clearTimeout(sizeTimer);
      if (latestSize) writeDesktopLyricsSize(latestSize);
      unlistenMoved?.();
      unlistenResized?.();
    };
  }, []);

  useEffect(
    () => () => {
      leaveTimersRef.current.forEach((timer) => window.clearTimeout(timer));
      leaveTimersRef.current = [];
    },
    [],
  );

  const lines = snapshot.lines;
  const hasLines = Boolean(lines && lines.length > 0);
  const displayIndex = hasLines ? (activeIndex >= 0 ? activeIndex : 0) : -1;
  const steady = !snapshot.hasTrack || !hasLines;
  const beforeFirstLine = hasLines && activeIndex < 0;

  let mainText = "";
  let nextText = "";
  if (!snapshot.hasTrack) {
    mainText = "桌面歌词已就绪";
    nextText = "在主窗口播放歌曲后，这里会同步显示歌词";
  } else if (!hasLines || !lines) {
    mainText = "暂无同步歌词";
    nextText = "可在歌词面板中挑选或对齐歌词";
  } else {
    mainText = lyricText(lines, displayIndex);
    nextText = displayIndex + 1 < lines.length ? lyricText(lines, displayIndex + 1) : "";
  }

  const lineKey = hasLines
    ? `${snapshot.trackId}:${displayIndex}`
    : `steady:${snapshot.trackId}:${mainText}`;

  // 当前句放不下一整行时横向滚动展示完整歌词；短句保持居中静止。
  // 窗口可调整大小：宽度变化后重新测量，放得下就停止滚动，放不下才继续滚。
  useLayoutEffect(() => {
    const viewport = lineViewportRef.current;
    const track = lineTrackRef.current;
    if (!hasLines || !viewport || !track) {
      lineMarqueeRef.current = null;
      setLineMarqueeShift(null);
      return;
    }
    const reducedMotion =
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const measure = () => {
      const next = computeMarqueeShift(track.scrollWidth, viewport.clientWidth, reducedMotion);
      lineMarqueeRef.current = next;
      setLineMarqueeShift((previous) => (previous === next ? previous : next));
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(viewport);
    observer.observe(track);
    return () => observer.disconnect();
  }, [fontSize, hasLines, lineKey, mainText, steady]);

  // 换句时让上一句淡出，再让新句上浮进场（离开动画播完才卸载）。
  useEffect(() => {
    if (!hasLines || displayIndex < 0) {
      previousLineRef.current = null;
      return;
    }
    const key = `${snapshot.trackId}:${displayIndex}:${mainText}`;
    const previous = previousLineRef.current;
    if (previous && previous.key !== key) {
      leaveIdRef.current += 1;
      const id = leaveIdRef.current;
      setLeaving({ id, text: previous.text });
      const timer = window.setTimeout(() => {
        setLeaving((current) => (current?.id === id ? null : current));
      }, LEAVE_ANIM_MS);
      leaveTimersRef.current.push(timer);
    }
    previousLineRef.current = { key, text: mainText };
  }, [displayIndex, hasLines, mainText, snapshot.trackId]);

  const changeFontSize = (direction: 1 | -1) => {
    setFontSize((previous) => {
      const step = desktopLyricsFontSizeStep(previous);
      const next = clampDesktopLyricsFontSize(previous + direction * step);
      if (next !== previous) writeDesktopLyricsFontSize(next);
      return next;
    });
  };

  const changeLyricColor = (value: string) => {
    const normalized = normalizeDesktopLyricsColor(value);
    if (!normalized) return;
    setLyricColor(normalized);
    writeDesktopLyricsColor(normalized);
  };

  const toggleColorPicker = () => {
    if (colorPickerOpen) {
      setColorPickerOpen(false);
      setCustomPickerOpen(false);
      return;
    }
    setCustomHsv(hexToDesktopLyricsHsv(lyricColor));
    setCustomPickerOpen(false);
    setColorPickerOpen(true);
  };

  const openCustomPicker = () => {
    setCustomHsv(hexToDesktopLyricsHsv(lyricColor));
    setCustomPickerOpen(true);
  };

  const closeColorPicker = () => {
    setColorPickerOpen(false);
    setCustomPickerOpen(false);
  };

  const applyCustomHsv = (patch: Partial<DesktopLyricsHsv>) => {
    const next = { ...customHsv, ...patch };
    setCustomHsv(next);
    changeLyricColor(desktopLyricsHsvToHex(next.h, next.s, next.v));
  };

  const updateSvFromPointer = (event: ReactPointerEvent<HTMLDivElement>) => {
    const rect = svPickerRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0 || rect.height <= 0) return;
    const x = Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width));
    const y = Math.min(1, Math.max(0, (event.clientY - rect.top) / rect.height));
    applyCustomHsv({ s: Math.round(x * 100), v: Math.round((1 - y) * 100) });
  };

  const updateHueFromPointer = (event: ReactPointerEvent<HTMLDivElement>) => {
    const rect = huePickerRef.current?.getBoundingClientRect();
    if (!rect || rect.height <= 0) return;
    const y = Math.min(1, Math.max(0, (event.clientY - rect.top) / rect.height));
    applyCustomHsv({ h: Math.round(y * 360) });
  };

  const handleCardMouseDown = (event: ReactMouseEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    if (
      (event.target as HTMLElement).closest(
        "button, input, label, .dl-color-popover, .dl-resize-handle",
      )
    ) {
      return;
    }
    event.preventDefault();
    // 与主窗口标题栏共用 window_shell::start_window_drag，避开 tao 的单向拖拽门闩。
    void invoke("start_window_drag").catch(() => {});
  };

  const handleResizeMouseDown = (event: ReactMouseEvent<HTMLButtonElement>) => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    void getCurrentWindow().startResizeDragging("SouthEast").catch(() => {});
  };

  const rootStyle = {
    "--dl-hue": snapshot.accentHue,
    "--dl-font-size": `${fontSize}px`,
    "--dl-color": lyricColor,
  } as CSSProperties;

  const canShrink = fontSize > MIN_DESKTOP_LYRICS_FONT_SIZE;
  const fontStep = desktopLyricsFontSizeStep(fontSize);

  return (
    <div
      className={`dl-root${locked ? " is-locked" : ""}`}
      style={rootStyle}
      data-playing={snapshot.isPlaying ? "true" : "false"}
    >
      <IconSprite />
      <div
        className={`dl-card${colorPickerOpen ? " is-coloring" : ""}${customPickerOpen ? " is-custom-coloring" : ""}`}
        onMouseDown={handleCardMouseDown}
        onMouseLeave={closeColorPicker}
      >
        <div className="dl-meta">
          <span className="dl-cover" aria-hidden="true">
            {snapshot.coverUrl ? (
              <img src={snapshot.coverUrl} alt="" draggable={false} />
            ) : (
              <Icon name={snapshot.hasTrack ? "disc" : "music"} size={13} />
            )}
          </span>
          <span className="dl-status-dot" aria-hidden="true" />
          <span className="dl-title">
            {snapshot.hasTrack ? snapshot.title || "未知歌曲" : "BiliMusic Next"}
          </span>
          {snapshot.hasTrack && snapshot.artist ? (
            <>
              <span className="dl-meta-sep" aria-hidden="true">
                ·
              </span>
              <span className="dl-artist">{snapshot.artist}</span>
            </>
          ) : !snapshot.hasTrack ? (
            <>
              <span className="dl-meta-sep" aria-hidden="true">
                ·
              </span>
              <span className="dl-artist">桌面歌词</span>
            </>
          ) : null}
        </div>

        <div className={`dl-stage${leaving ? " is-changing" : ""}`} aria-live="polite">
          <div className="dl-line-slot">
            {leaving ? (
              <div key={`leave-${leaving.id}`} className="dl-line dl-line-leaving" aria-hidden="true">
                <div className="dl-line-viewport">
                  <div className="dl-line-track">
                    <span className="dl-line-text">{leaving.text}</span>
                  </div>
                </div>
              </div>
            ) : null}
            <div
              key={lineKey}
              className={`dl-line dl-line-current${steady ? " is-steady" : ""}`}
            >
              <div
                ref={lineViewportRef}
                className={`dl-line-viewport${lineMarqueeShift !== null ? " is-marquee" : ""}`}
              >
                <div ref={lineTrackRef} className="dl-line-track">
                  <span className="dl-line-text">{mainText}</span>
                  {!steady && !beforeFirstLine ? (
                    <span className="dl-line-text dl-line-sung" aria-hidden="true">
                      {mainText}
                    </span>
                  ) : null}
                </div>
              </div>
            </div>
          </div>
          <div className="dl-next-line">{nextText}</div>
        </div>

        <div className="dl-toolbar" role="toolbar" aria-label="桌面歌词控制">
          <button
            className="dl-control"
            type="button"
            aria-label="上一首"
            disabled={!snapshot.hasTrack}
            onClick={() => sendControl("previous")}
          >
            <Icon name="prev" size={16} />
          </button>
          <button
            className="dl-control dl-control-main"
            type="button"
            aria-label={snapshot.isPlaying ? "暂停" : "播放"}
            disabled={!snapshot.hasTrack}
            onClick={() => sendControl("toggle")}
          >
            <Icon name={snapshot.isPlaying ? "pause" : "play"} size={17} />
          </button>
          <button
            className="dl-control"
            type="button"
            aria-label="下一首"
            disabled={!snapshot.hasTrack}
            onClick={() => sendControl("next")}
          >
            <Icon name="next" size={16} />
          </button>
          <span className="dl-toolbar-divider" aria-hidden="true" />
          <button
            className="dl-control"
            type="button"
            aria-label="缩小歌词字号"
            title={`缩小字号（-${fontStep}px）`}
            disabled={!canShrink}
            onClick={() => changeFontSize(-1)}
          >
            <Icon name="font-minus" />
          </button>
          <button
            className="dl-control"
            type="button"
            aria-label="放大歌词字号"
            title={`放大字号（+${fontStep}px）`}
            onClick={() => changeFontSize(1)}
          >
            <Icon name="font-plus" />
          </button>
          <button
            className={`dl-control dl-color-trigger${colorPickerOpen ? " is-active" : ""}`}
            type="button"
            aria-label="歌词颜色"
            aria-haspopup="dialog"
            aria-expanded={colorPickerOpen}
            title="歌词颜色"
            onClick={toggleColorPicker}
          >
            <Icon name="palette" />
          </button>
          <span className="dl-toolbar-divider" aria-hidden="true" />
          <button
            className="dl-control"
            type="button"
            aria-label="锁定桌面歌词"
            title="锁定后鼠标穿透，可在托盘菜单解锁"
            onClick={() => {
              void invoke("desktop_lyrics_set_locked", { locked: true }).catch(() => {});
            }}
          >
            <Icon name="lock" />
          </button>
          <button
            className="dl-control dl-control-close"
            type="button"
            aria-label="关闭桌面歌词"
            title="关闭桌面歌词"
            onClick={() => {
              void invoke("desktop_lyrics_set_enabled", { enabled: false }).catch(() => {});
            }}
          >
            <Icon name="dl-close" />
          </button>
        </div>

        {colorPickerOpen ? (
          <div
            className={`dl-color-popover${customPickerOpen ? " is-custom" : ""}`}
            role="dialog"
            aria-label={customPickerOpen ? "自定义歌词颜色" : "选择歌词颜色"}
          >
            {customPickerOpen ? (
              <>
                <div className="dl-color-head">
                  <div className="dl-color-head-left">
                    <button
                      className="dl-color-back"
                      type="button"
                      aria-label="返回预设颜色"
                      onClick={() => setCustomPickerOpen(false)}
                    >
                      ‹ 预设
                    </button>
                    <span className="dl-color-title">自定义颜色</span>
                  </div>
                  <button
                    className="dl-control dl-color-done"
                    type="button"
                    aria-label="收起颜色面板"
                    title="收起"
                    onClick={closeColorPicker}
                  >
                    <Icon name="dl-close" />
                  </button>
                </div>
                <div className="dl-color-body">
                  <div
                    ref={svPickerRef}
                    className="dl-sv-picker"
                    style={{
                      background: `linear-gradient(to top, #000, rgba(0, 0, 0, 0)), linear-gradient(to right, #fff, rgba(255, 255, 255, 0)), hsl(${customHsv.h} 100% 50%)`,
                    }}
                    onPointerDown={(event) => {
                      event.preventDefault();
                      event.currentTarget.setPointerCapture(event.pointerId);
                      updateSvFromPointer(event);
                    }}
                    onPointerMove={(event) => {
                      if (event.currentTarget.hasPointerCapture(event.pointerId)) {
                        updateSvFromPointer(event);
                      }
                    }}
                    onPointerUp={(event) => {
                      if (event.currentTarget.hasPointerCapture(event.pointerId)) {
                        event.currentTarget.releasePointerCapture(event.pointerId);
                      }
                    }}
                  >
                    <span
                      className="dl-sv-pointer"
                      style={{
                        left: `${customHsv.s}%`,
                        top: `${100 - customHsv.v}%`,
                      }}
                    />
                  </div>
                  <div
                    ref={huePickerRef}
                    className="dl-hue-picker"
                    role="slider"
                    aria-label="色相"
                    aria-valuemin={0}
                    aria-valuemax={360}
                    aria-valuenow={customHsv.h}
                    tabIndex={0}
                    onPointerDown={(event) => {
                      event.preventDefault();
                      event.currentTarget.setPointerCapture(event.pointerId);
                      updateHueFromPointer(event);
                    }}
                    onPointerMove={(event) => {
                      if (event.currentTarget.hasPointerCapture(event.pointerId)) {
                        updateHueFromPointer(event);
                      }
                    }}
                    onPointerUp={(event) => {
                      if (event.currentTarget.hasPointerCapture(event.pointerId)) {
                        event.currentTarget.releasePointerCapture(event.pointerId);
                      }
                    }}
                  >
                    <span
                      className="dl-hue-pointer"
                      style={{ top: `${(customHsv.h / 360) * 100}%` }}
                    />
                  </div>
                </div>
              </>
            ) : (
              <div className="dl-color-row">
                <span className="dl-color-title">歌词颜色</span>
                <div className="dl-color-swatches" role="group" aria-label="预设颜色">
                  {LYRIC_COLOR_PRESETS.map((preset) => (
                    <button
                      key={preset.value}
                      className={`dl-swatch${lyricColor === preset.value ? " is-active" : ""}`}
                      type="button"
                      style={{ background: preset.value }}
                      aria-label={preset.label}
                      title={preset.label}
                      onClick={() => changeLyricColor(preset.value)}
                    />
                  ))}
                </div>
                <button
                  className="dl-color-custom"
                  type="button"
                  title="自定义颜色"
                  onClick={openCustomPicker}
                >
                  <span>自定义颜色</span>
                  <span
                    className="dl-color-preview"
                    style={{ background: lyricColor }}
                    aria-hidden="true"
                  />
                </button>
                <button
                  className="dl-control dl-color-done"
                  type="button"
                  aria-label="收起颜色面板"
                  title="收起"
                  onClick={closeColorPicker}
                >
                  <Icon name="dl-close" />
                </button>
              </div>
            )}
          </div>
        ) : null}

        <button
          className="dl-resize-handle"
          type="button"
          aria-label="拖动调整歌词框大小"
          title="拖动调整大小"
          onMouseDown={handleResizeMouseDown}
        >
          <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
            <path
              d="M14 5.5 5.5 14M14 9.5 9.5 14"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.6"
              strokeLinecap="round"
            />
          </svg>
        </button>

        {badge ? (
          <div
            key={badge.id}
            className="dl-badge"
            role="status"
            onAnimationEnd={() => setBadge((current) => (current?.id === badge.id ? null : current))}
          >
            <Icon name={locked ? "lock" : "lyrics"} size={13} />
            <span>{badge.text}</span>
          </div>
        ) : null}
      </div>
    </div>
  );
}
