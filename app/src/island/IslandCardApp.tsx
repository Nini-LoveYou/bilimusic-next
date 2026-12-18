// v1.0 ｜ 2026-12-15 ｜ 悬停卡片窗：独立窗口只 show/hide 不 resize，杜绝缩窗闪白
//
// 运行在 "island-card" 窗口。与胶囊窗一样绝不 import playerStore；
// 快照/控制走事件桥，悬停进出上报给 Rust 统一管宽限收起。

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { emitTo, listen } from "@tauri-apps/api/event";
import { Icon, IconSprite } from "../components/Icon";
import { LikeHeart } from "../components/LikeHeart";
import { VolumeIcon } from "../components/VolumeIcon";
import "../App.css";
import { useLikePulse } from "../useLikePulse";
import {
  EMPTY_ISLAND_SNAPSHOT,
  ISLAND_CONTROL_EVENT,
  ISLAND_READY_EVENT,
  ISLAND_RESET_EVENT,
  ISLAND_STATE_EVENT,
  type IslandControl,
  type IslandSnapshot,
} from "./protocol";

function sendControl(control: IslandControl) {
  void emitTo("main", ISLAND_CONTROL_EVENT, control).catch(() => {});
}

function restoreMainWindow() {
  void invoke("island_leave").catch(() => {});
}

/** 卡片快照没有音量数值：静音切换由 muted 回包触发脉冲，有声时按缺省满音量显示双波。 */
function IslandVolumeButton({ muted }: { muted: boolean }) {
  const [pulse, setPulse] = useState(0);
  const previousMuted = useRef(muted);

  useLayoutEffect(() => {
    if (previousMuted.current === muted) return;
    previousMuted.current = muted;
    setPulse((value) => value + 1);
  }, [muted]);

  return (
    <button
      className="island-card-volume"
      type="button"
      aria-label={muted ? "取消静音" : "静音"}
      onClick={() => sendControl({ action: "mute" })}
    >
      <VolumeIcon muted={muted} pulse={pulse} />
    </button>
  );
}

export function IslandCardApp() {
  const [snapshot, setSnapshot] = useState<IslandSnapshot>(EMPTY_ISLAND_SNAPSHOT);
  const seekBar = useRef<HTMLDivElement | null>(null);
  // 拖动期间纯预览、精确跟手，松手才 seek——和主播放栏同一套手感，
  // 避免每帧 seek 让音频跟着鼠标「快进」。
  const [scrubbing, setScrubbing] = useState(false);
  const [scrubTime, setScrubTime] = useState(0);
  const scrubTimeRef = useRef(0);
  // 入场靠 remount 重放生长动画；退场由 Rust 事件驱动，播完它才 hide 窗。
  const [enterKey, setEnterKey] = useState(0);
  const [exiting, setExiting] = useState(false);
  // 只有「真隐藏过」再 enter 才重放入场；胶囊→卡片跨间隙的 enter
  // 卡片还挂在墙上，重放会看起来像收起又长出。
  const hiddenRef = useRef(true);
  // 松手后快照最多 1 秒才到，先按住松手位置，等快照追上再放开，防回跳。
  const [holdTime, setHoldTime] = useState<number | null>(null);

  useEffect(() => {
    let disposed = false;
    const unlistenState = listen<IslandSnapshot>(ISLAND_STATE_EVENT, (event) => {
      setSnapshot(event.payload);
    });
    const unlistenReset = listen(ISLAND_RESET_EVENT, () => {
      setScrubbing(false);
      setHoldTime(null);
      setExiting(false);
      hiddenRef.current = true;
    });
    const unlistenEnter = listen("island:card-enter", () => {
      setExiting(false);
      if (hiddenRef.current) {
        hiddenRef.current = false;
        setEnterKey((key) => key + 1);
      }
    });
    const unlistenExit = listen("island:card-exit", () => {
      setExiting(true);
    });
    const unlistenHidden = listen("island:card-hidden", () => {
      hiddenRef.current = true;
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
      void unlistenEnter.then((off) => {
        if (disposed) off();
      });
      void unlistenExit.then((off) => {
        if (disposed) off();
      });
      void unlistenHidden.then((off) => {
        if (disposed) off();
      });
    };
  }, []);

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
  } = snapshot;
  const likePulse = useLikePulse(snapshot.liked, snapshot.trackId || null);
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
      className="island-card-root"
      onMouseEnter={() => void invoke("island_hover_enter").catch(() => {})}
      onMouseLeave={() => void invoke("island_hover_leave").catch(() => {})}
    >
      <IconSprite />
      <div
        key={enterKey}
        className={`island-card${exiting ? " is-exiting" : ""}`}
        data-card-theme={snapshot.theme}
      >
        <button
          className="island-card-cover"
          type="button"
          aria-label="回到主窗口"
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
            disabled={!hasTrack}
            onClick={() => sendControl({ action: "previous" })}
          >
            <Icon name="prev" size={15} />
          </button>
          <button
            className="island-card-play"
            type="button"
            aria-label={isPlaying ? "暂停" : "播放"}
            disabled={!hasTrack}
            onClick={() => sendControl({ action: "toggle" })}
          >
            <Icon name={isPlaying ? "pause" : "play"} size={14} />
          </button>
          <button
            className="island-control"
            type="button"
            aria-label="下一首"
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
              className={`island-heart like-button${liked ? " is-liked" : ""}`}
              type="button"
              aria-label={liked ? "从我喜欢的音乐移除" : "加入我喜欢的音乐"}
              disabled={!hasTrack}
              onClick={() => sendControl({ action: "like" })}
            >
              <LikeHeart liked={liked} pulse={likePulse} />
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
            <IslandVolumeButton muted={muted} />
          </div>
        </div>
      </div>
    </div>
  );
}
