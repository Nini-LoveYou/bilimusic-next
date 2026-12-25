//
// 这个组件运行在独立的 "desktop-lyrics" 窗口里，绝不能 import playerStore——
// 那个模块一加载就会 new Audio()，会破坏「全局只有一个播放音频元素」的约束。
// 播放控制与歌词快照全部通过事件桥和主窗口同步；这里只负责逐帧滚动高亮与窗口交互。

import { useEffect, useRef, useState, type CSSProperties, type MouseEvent as ReactMouseEvent } from "react";
import { invoke } from "@tauri-apps/api/core";
import { emitTo, listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { Icon, IconSprite } from "../components/Icon";
import "../App.css";
import {
  clampDesktopLyricsFontSize,
  MAX_DESKTOP_LYRICS_FONT_SIZE,
  MIN_DESKTOP_LYRICS_FONT_SIZE,
  normalizeDesktopLyricsColor,
  readDesktopLyricsColor,
  readDesktopLyricsFontSize,
  readDesktopLyricsPosition,
  writeDesktopLyricsColor,
  writeDesktopLyricsFontSize,
  writeDesktopLyricsPosition,
  type DesktopLyricsPosition,
} from "../desktopLyricsPreferences";
import { findActiveLyric, type LyricLine } from "../lyrics";
import {
  DESKTOP_LYRICS_CONTROL_EVENT,
  DESKTOP_LYRICS_LOCKED_EVENT,
  DESKTOP_LYRICS_READY_EVENT,
  DESKTOP_LYRICS_STATE_EVENT,
  EMPTY_DESKTOP_LYRICS_SNAPSHOT,
  type DesktopLyricsControlAction,
  type DesktopLyricsSnapshot,
} from "./protocol";

const LEAVE_ANIM_MS = 220;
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
  const [locked, setLocked] = useState(false);
  const [leaving, setLeaving] = useState<{ id: number; text: string } | null>(null);
  const [badge, setBadge] = useState<{ id: number; text: string } | null>(null);

  const snapshotRef = useRef<DesktopLyricsSnapshot>(EMPTY_DESKTOP_LYRICS_SNAPSHOT);
  const anchorRef = useRef({ time: 0, receivedAt: performance.now(), playing: false });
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
      anchorRef.current = {
        time: next.currentTime,
        receivedAt: performance.now(),
        playing: next.isPlaying,
      };
      const lines = next.lines;
      if (!next.hasTrack || !lines || lines.length === 0) {
        if (activeIndexRef.current !== -1) {
          activeIndexRef.current = -1;
          setActiveIndex(-1);
        }
        return;
      }
      const index = findActiveLyric(lines, next.currentTime);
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

  // 逐帧插值当前时间，只用来在整句时间点精确切换当前句；
  // 扫光本身是固定时长的 CSS 动画，不跟歌曲快慢绑定（LRC 没有逐字时间戳）。
  useEffect(() => {
    let frame = 0;
    const tick = () => {
      const current = snapshotRef.current;
      const lines = current.lines;
      if (current.hasTrack && lines && lines.length > 0) {
        const anchor = anchorRef.current;
        const localTime =
          anchor.time + (anchor.playing ? (performance.now() - anchor.receivedAt) / 1000 : 0);
        const index = findActiveLyric(lines, localTime);
        if (index !== activeIndexRef.current) {
          activeIndexRef.current = index;
          setActiveIndex(index);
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

  // 恢复上次位置；拖动结束后防抖保存物理坐标。
  useEffect(() => {
    const appWindow = getCurrentWindow();
    const saved = readDesktopLyricsPosition();
    if (saved) {
      void invoke("desktop_lyrics_set_position", { x: saved.x, y: saved.y }).catch(() => {});
    }
    let saveTimer: number | null = null;
    let latest: DesktopLyricsPosition | null = null;
    const unlisten = appWindow
      .onMoved((event) => {
        latest = { x: Math.round(event.payload.x), y: Math.round(event.payload.y) };
        if (saveTimer !== null) window.clearTimeout(saveTimer);
        saveTimer = window.setTimeout(() => {
          saveTimer = null;
          if (latest) writeDesktopLyricsPosition(latest);
        }, POSITION_SAVE_DEBOUNCE_MS);
      })
      .catch(() => () => {});
    return () => {
      if (saveTimer !== null) window.clearTimeout(saveTimer);
      if (latest) writeDesktopLyricsPosition(latest);
      void unlisten.then((off) => off());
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

  const changeFontSize = (delta: number) => {
    setFontSize((previous) => {
      const next = clampDesktopLyricsFontSize(previous + delta);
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

  const handleCardMouseDown = (event: ReactMouseEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    if ((event.target as HTMLElement).closest("button, input, label, .dl-color-popover")) {
      return;
    }
    event.preventDefault();
    // 与主窗口标题栏共用 window_shell::start_window_drag，避开 tao 的单向拖拽门闩。
    void invoke("start_window_drag").catch(() => {});
  };

  const rootStyle = {
    "--dl-hue": snapshot.accentHue,
    "--dl-font-size": `${fontSize}px`,
    "--dl-color": lyricColor,
  } as CSSProperties;

  const canShrink = fontSize > MIN_DESKTOP_LYRICS_FONT_SIZE;
  const canGrow = fontSize < MAX_DESKTOP_LYRICS_FONT_SIZE;

  return (
    <div
      className={`dl-root${locked ? " is-locked" : ""}`}
      style={rootStyle}
      data-playing={snapshot.isPlaying ? "true" : "false"}
    >
      <IconSprite />
      <div
        className="dl-card"
        onMouseDown={handleCardMouseDown}
        onMouseLeave={() => setColorPickerOpen(false)}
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

        <div className="dl-stage" aria-live="polite">
          <div className="dl-line-slot">
            {leaving ? (
              <div key={`leave-${leaving.id}`} className="dl-line dl-line-leaving" aria-hidden="true">
                <span className="dl-line-text">{leaving.text}</span>
              </div>
            ) : null}
            <div
              key={lineKey}
              className={`dl-line dl-line-current${steady ? " is-steady" : ""}`}
            >
              <span className="dl-line-text">{mainText}</span>
              {!steady && !beforeFirstLine ? (
                <span className="dl-line-text dl-line-sung" aria-hidden="true">
                  {mainText}
                </span>
              ) : null}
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
            <Icon name="prev" size={12} />
          </button>
          <button
            className="dl-control dl-control-main"
            type="button"
            aria-label={snapshot.isPlaying ? "暂停" : "播放"}
            disabled={!snapshot.hasTrack}
            onClick={() => sendControl("toggle")}
          >
            <Icon name={snapshot.isPlaying ? "pause" : "play"} size={11} />
          </button>
          <button
            className="dl-control"
            type="button"
            aria-label="下一首"
            disabled={!snapshot.hasTrack}
            onClick={() => sendControl("next")}
          >
            <Icon name="next" size={12} />
          </button>
          <span className="dl-toolbar-divider" aria-hidden="true" />
          <button
            className="dl-control"
            type="button"
            aria-label="缩小歌词字号"
            disabled={!canShrink}
            onClick={() => changeFontSize(-2)}
          >
            <Icon name="font-minus" size={14} />
          </button>
          <button
            className="dl-control"
            type="button"
            aria-label="放大歌词字号"
            disabled={!canGrow}
            onClick={() => changeFontSize(2)}
          >
            <Icon name="font-plus" size={14} />
          </button>
          <button
            className={`dl-control dl-color-trigger${colorPickerOpen ? " is-active" : ""}`}
            type="button"
            aria-label="歌词颜色"
            aria-haspopup="dialog"
            aria-expanded={colorPickerOpen}
            title="歌词颜色"
            onClick={() => setColorPickerOpen((open) => !open)}
          >
            <Icon name="palette" size={14} />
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
            <Icon name="lock" size={13} />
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
            <Icon name="close" size={13} />
          </button>
        </div>

        <div
          className={`dl-color-popover${colorPickerOpen ? " is-open" : ""}`}
          role="dialog"
          aria-label="选择歌词颜色"
        >
          <div className="dl-color-head">
            <span>歌词颜色</span>
            <span className="dl-color-current">{lyricColor.toUpperCase()}</span>
          </div>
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
          <label className="dl-color-custom">
            <span>自定义</span>
            <input
              className="dl-color-input"
              type="color"
              value={lyricColor}
              aria-label="自定义歌词颜色"
              onChange={(event) => changeLyricColor(event.target.value)}
            />
          </label>
        </div>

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
