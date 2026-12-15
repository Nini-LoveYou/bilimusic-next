// v1.1 ｜ 2026-12-15 ｜ 悬停展开卡片：封面骑沿 + 运输键 + 标题/喜欢/进度/音量
//
// 这个组件运行在独立的 "island" 窗口里，绝不能 import playerStore——
// 那个模块一加载就会 new Audio()，会破坏「全局只有一个播放音频元素」的约束。
// 播放控制全部通过事件桥交给主窗口执行，这里只收快照、发指令。

import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { emit, emitTo, listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { Icon, IconSprite } from "../components/Icon";
import "../App.css";
import {
  EMPTY_ISLAND_SNAPSHOT,
  ISLAND_BACKGROUND_EVENT,
  ISLAND_CONTROL_EVENT,
  ISLAND_READY_EVENT,
  ISLAND_RESET_EVENT,
  ISLAND_STATE_EVENT,
  type IslandControl,
  type IslandSnapshot,
} from "./protocol";

function sendControl(control: IslandControl) {
  void emitTo("main", ISLAND_CONTROL_EVENT, control).catch(() => {
    // 浏览器预览模式下没有主窗口，控制键静默失效。
  });
}

function restoreMainWindow() {
  void invoke("island_leave").catch(() => {});
}

function setWindowExpanded(expanded: boolean) {
  void invoke("island_set_expanded", { expanded }).catch(() => {});
}

export function IslandApp() {
  const [snapshot, setSnapshot] = useState<IslandSnapshot>(EMPTY_ISLAND_SNAPSHOT);
  const [theme, setTheme] = useState<"light" | "dark">("light");
  const [expanded, setExpanded] = useState(false);
  const expandTimer = useRef<number | null>(null);
  const collapseTimer = useRef<number | null>(null);
  const seekBar = useRef<HTMLDivElement | null>(null);
  // 拖动期间纯预览、精确跟手，松手才 seek——和主播放栏同一套手感，
  // 避免每帧 seek 让音频跟着鼠标「快进」。
  const [scrubbing, setScrubbing] = useState(false);
  const [scrubTime, setScrubTime] = useState(0);
  const scrubTimeRef = useRef(0);
  // 松手后快照最多 1 秒才到，先按住松手位置，等快照追上再放开，防回跳。
  const [holdTime, setHoldTime] = useState<number | null>(null);

  useEffect(() => {
    const appWindow = getCurrentWindow();
    void appWindow
      .theme()
      .then((next) => setTheme(next === "dark" ? "dark" : "light"))
      .catch(() => {});
    const unlisten = appWindow
      .onThemeChanged((event) => setTheme(event.payload === "dark" ? "dark" : "light"))
      .catch(() => () => {});
    return () => {
      void unlisten.then((off) => off());
    };
  }, []);

  // 系统主题只是首帧兜底；Rust 每秒采样胶囊旁任务栏的真实亮度，
  // 深底白字、浅底黑字，以采样结果为准。
  useEffect(() => {
    let disposed = false;
    const unlisten = listen<{ dark: boolean }>(ISLAND_BACKGROUND_EVENT, (event) => {
      setTheme(event.payload?.dark ? "dark" : "light");
    });
    return () => {
      disposed = true;
      void unlisten.then((off) => {
        if (disposed) off();
      });
    };
  }, []);

  useEffect(() => {
    let disposed = false;
    const unlistenState = listen<IslandSnapshot>(ISLAND_STATE_EVENT, (event) => {
      setSnapshot(event.payload);
    });
    const unlistenReset = listen(ISLAND_RESET_EVENT, () => {
      if (expandTimer.current !== null) window.clearTimeout(expandTimer.current);
      if (collapseTimer.current !== null) window.clearTimeout(collapseTimer.current);
      expandTimer.current = null;
      collapseTimer.current = null;
      setExpanded(false);
      setScrubbing(false);
      setHoldTime(null);
    });
    void emitTo("main", ISLAND_READY_EVENT).catch(() => {});
    return () => {
      disposed = true;
      void unlistenState.then((off) => {
        if (disposed) off();
      });
      void unlistenReset.then((off) => {
        if (disposed) off();
      });
    };
  }, []);

  useEffect(
    () => () => {
      if (expandTimer.current !== null) window.clearTimeout(expandTimer.current);
      if (collapseTimer.current !== null) window.clearTimeout(collapseTimer.current);
    },
    [],
  );

  // 心跳诊断：每 2 秒向 Rust 报一次自身状态，卡死时用来定位是哪层断了。
  useEffect(() => {
    const timer = window.setInterval(() => {
      void emit("island:ping", {
        expanded,
        hasTrack: snapshot.hasTrack,
        playing: snapshot.isPlaying,
      }).catch(() => {});
    }, 2000);
    return () => window.clearInterval(timer);
  }, [expanded, snapshot.hasTrack, snapshot.isPlaying]);

  // 停住 150ms 才展开，划过任务栏不误触；离开 180ms 才收起，防边缘抖动。
  const handleEnter = () => {
    if (collapseTimer.current !== null) {
      window.clearTimeout(collapseTimer.current);
      collapseTimer.current = null;
    }
    if (expanded || expandTimer.current !== null) return;
    expandTimer.current = window.setTimeout(() => {
      expandTimer.current = null;
      setExpanded(true);
      setWindowExpanded(true);
    }, 150);
  };

  const handleLeave = () => {
    if (expandTimer.current !== null) {
      window.clearTimeout(expandTimer.current);
      expandTimer.current = null;
    }
    if (!expanded || collapseTimer.current !== null) return;
    collapseTimer.current = window.setTimeout(() => {
      collapseTimer.current = null;
      setExpanded(false);
      setWindowExpanded(false);
    }, 180);
  };

  const timeFromClientX = (clientX: number) => {
    const bar = seekBar.current;
    if (!bar || snapshot.duration <= 0) return null;
    const rect = bar.getBoundingClientRect();
    const ratio = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
    return ratio * snapshot.duration;
  };

  // 快照追上松手位置（或 2 秒兜底）后放开按住值。
  useEffect(() => {
    if (holdTime === null) return;
    if (Math.abs(snapshot.currentTime - holdTime) < 1.5) {
      setHoldTime(null);
      return;
    }
    const timer = window.setTimeout(() => setHoldTime(null), 2000);
    return () => window.clearTimeout(timer);
  }, [holdTime, snapshot.currentTime]);

  useEffect(() => {
    setHoldTime(null);
  }, [snapshot.trackId]);

  const {
    hasTrack,
    title,
    artist,
    coverUrl,
    isPlaying,
    currentTime,
    duration,
    liked,
    muted,
    lyric,
  } = snapshot;
  const displayTitle = hasTrack ? title : "未在播放";
  const displayArtist = hasTrack ? artist : "BiliMusic Next";
  const displayTime = scrubbing ? scrubTime : (holdTime ?? currentTime);
  const displayProgress = duration > 0 ? Math.min(1, displayTime / duration) : 0;
  const progressStyle = {
    width: `${displayProgress * 100}%`,
    transition: isPlaying && !scrubbing && holdTime === null ? "width 1s linear" : "none",
  };

  return (
    <div
      className="island-root"
      data-playing={isPlaying ? "true" : "false"}
      data-theme={theme}
      data-expanded={expanded ? "true" : "false"}
      onMouseEnter={handleEnter}
      onMouseLeave={handleLeave}
    >
      <IconSprite />
      {expanded && (
        <div className="island-card" data-card-theme={snapshot.theme}>
          <button
            className="island-card-cover"
            type="button"
            aria-label="回到主窗口"
            title="回到主窗口"
            onClick={restoreMainWindow}
          >
            {coverUrl ? (
              <img src={coverUrl} alt="" draggable={false} />
            ) : (
              <Icon name="disc" size={30} />
            )}
          </button>
          <div className="island-card-transport">
            <button
              className="island-control"
              type="button"
              aria-label="上一首"
              title="上一首"
              disabled={!hasTrack}
              onClick={() => sendControl({ action: "previous" })}
            >
              <Icon name="prev" size={15} />
            </button>
            <button
              className="island-card-play"
              type="button"
              aria-label={isPlaying ? "暂停" : "播放"}
              title={isPlaying ? "暂停" : "播放"}
              disabled={!hasTrack}
              onClick={() => sendControl({ action: "toggle" })}
            >
              <Icon name={isPlaying ? "pause" : "play"} size={14} />
            </button>
            <button
              className="island-control"
              type="button"
              aria-label="下一首"
              title="下一首"
              disabled={!hasTrack}
              onClick={() => sendControl({ action: "next" })}
            >
              <Icon name="next" size={15} />
            </button>
          </div>
          <span className="island-card-divider" aria-hidden="true" />
          <div className="island-card-body">
            <div className="island-card-head">
              <span className="island-card-title" title={title}>
                {displayTitle}
              </span>
              <button
                className={`island-heart${liked ? " is-liked" : ""}`}
                type="button"
                aria-label={liked ? "从我喜欢的音乐移除" : "加入我喜欢的音乐"}
                title={liked ? "从我喜欢的音乐移除" : "加入我喜欢的音乐"}
                disabled={!hasTrack}
                onClick={() => sendControl({ action: "like" })}
              >
                <Icon name="heart" size={15} />
              </button>
            </div>
            <div className="island-card-artist">{displayArtist}</div>
            <div className="island-card-progressrow">
              <div
                className="island-card-seek"
                ref={seekBar}
                role="slider"
                aria-label="播放进度"
                aria-valuemin={0}
                aria-valuemax={Math.round(duration)}
                aria-valuenow={Math.round(displayTime)}
                onPointerDown={(event) => {
                  const target = timeFromClientX(event.clientX);
                  if (target === null) return;
                  event.preventDefault();
                  event.currentTarget.setPointerCapture(event.pointerId);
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
                  if (event.currentTarget.hasPointerCapture(event.pointerId)) {
                    event.currentTarget.releasePointerCapture(event.pointerId);
                  }
                  sendControl({ action: "seek", seconds: scrubTimeRef.current });
                  setHoldTime(scrubTimeRef.current);
                  setScrubbing(false);
                }}
                onPointerCancel={() => setScrubbing(false)}
                onLostPointerCapture={() => setScrubbing(false)}
              >
                <span className="island-card-seek-fill" style={progressStyle}>
                  <i className="island-card-seek-knob" />
                </span>
              </div>
              <button
                className="island-card-volume"
                type="button"
                aria-label={muted ? "取消静音" : "静音"}
                title={muted ? "取消静音" : "静音"}
                onClick={() => sendControl({ action: "mute" })}
              >
                <Icon name={muted ? "volume-mute" : "volume"} size={15} />
              </button>
            </div>
          </div>
        </div>
      )}
      <div className="island-pill">
          <button
            className="island-cover"
            type="button"
            aria-label="回到主窗口"
            title="回到主窗口"
            onClick={restoreMainWindow}
          >
            {coverUrl ? (
              <img src={coverUrl} alt="" draggable={false} />
            ) : (
              <Icon name="disc" size={18} />
            )}
          </button>
          <button
            className="island-meta"
            type="button"
            aria-label="回到主窗口"
            title={hasTrack ? `${title} · ${artist}` : "回到主窗口"}
            onClick={restoreMainWindow}
          >
            <span className="island-title" key={lyric ?? (snapshot.trackId || "idle")}>
              {lyric ?? displayTitle}
            </span>
          </button>
        </div>
    </div>
  );
}
