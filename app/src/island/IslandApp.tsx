// v1.0 ｜ 2026-12-15 ｜ 灵动岛胶囊：任务栏上的最小化播放形态
//
// 这个组件运行在独立的 "island" 窗口里，绝不能 import playerStore——
// 那个模块一加载就会 new Audio()，会破坏「全局只有一个播放音频元素」的约束。
// 播放控制全部通过事件桥交给主窗口执行，这里只收快照、发指令。

import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { emitTo, listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { Icon, IconSprite } from "../components/Icon";
import "../App.css";
import {
  EMPTY_ISLAND_SNAPSHOT,
  ISLAND_BACKGROUND_EVENT,
  ISLAND_CONTROL_EVENT,
  ISLAND_READY_EVENT,
  ISLAND_STATE_EVENT,
  type IslandControlAction,
  type IslandSnapshot,
} from "./protocol";

function sendControl(action: IslandControlAction) {
  void emitTo("main", ISLAND_CONTROL_EVENT, { action }).catch(() => {
    // 浏览器预览模式下没有主窗口，控制键静默失效。
  });
}

function restoreMainWindow() {
  void invoke("island_leave").catch(() => {});
}

export function IslandApp() {
  const [snapshot, setSnapshot] = useState<IslandSnapshot>(EMPTY_ISLAND_SNAPSHOT);
  const [theme, setTheme] = useState<"light" | "dark">("light");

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
    const unlisten = listen<IslandSnapshot>(ISLAND_STATE_EVENT, (event) => {
      setSnapshot(event.payload);
    });
    void emitTo("main", ISLAND_READY_EVENT).catch(() => {});
    return () => {
      disposed = true;
      void unlisten.then((off) => {
        if (disposed) off();
      });
    };
  }, []);

  const { hasTrack, title, artist, coverUrl, isPlaying, isLoading, currentTime, duration } =
    snapshot;
  const progress = duration > 0 ? Math.min(1, currentTime / duration) : 0;
  const displayTitle = hasTrack ? title : "未在播放";
  const displayArtist = hasTrack ? artist : "BiliMusic Next";

  return (
    <div
      className="island-root"
      data-playing={isPlaying ? "true" : "false"}
      data-theme={theme}
    >
      <IconSprite />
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
          <span className="island-title" key={snapshot.trackId || "idle"}>
            {displayTitle}
            {displayArtist ? <span className="island-artist"> · {displayArtist}</span> : null}
          </span>
          <span className="island-progress" aria-hidden="true">
            <span
              className="island-progress-fill"
              style={{
                width: `${progress * 100}%`,
                transition: isPlaying ? "width 1s linear" : "none",
              }}
            />
          </span>
        </button>
        <span className="island-wave" aria-hidden="true" data-loading={isLoading ? "true" : "false"}>
          <i />
          <i />
          <i />
          <i />
        </span>
        <div className="island-controls">
          <button
            className="island-control"
            type="button"
            aria-label="上一首"
            title="上一首"
            disabled={!hasTrack}
            onClick={() => sendControl("previous")}
          >
            <Icon name="prev" size={15} />
          </button>
          <button
            className="island-control island-control-main"
            type="button"
            aria-label={isPlaying ? "暂停" : "播放"}
            title={isPlaying ? "暂停" : "播放"}
            disabled={!hasTrack}
            onClick={() => sendControl("toggle")}
          >
            <Icon name={isPlaying ? "pause" : "play"} size={17} />
          </button>
          <button
            className="island-control"
            type="button"
            aria-label="下一首"
            title="下一首"
            disabled={!hasTrack}
            onClick={() => sendControl("next")}
          >
            <Icon name="next" size={15} />
          </button>
        </div>
      </div>
    </div>
  );
}
