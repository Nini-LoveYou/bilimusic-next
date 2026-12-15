// v2.0 ｜ 2026-12-15 ｜ 胶囊窗：封面+歌词/歌名一行字；悬停只上报，卡片在独立窗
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
  ISLAND_READY_EVENT,
  ISLAND_RESET_EVENT,
  ISLAND_STATE_EVENT,
  type IslandSnapshot,
} from "./protocol";

function restoreMainWindow() {
  void invoke("island_leave").catch(() => {});
}

export function IslandApp() {
  const [snapshot, setSnapshot] = useState<IslandSnapshot>(EMPTY_ISLAND_SNAPSHOT);
  const [theme, setTheme] = useState<"light" | "dark">("light");
  const pillRef = useRef<HTMLDivElement | null>(null);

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
    const unlistenReset = listen(ISLAND_RESET_EVENT, () => {});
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

  // 心跳诊断：每 2 秒向 Rust 报一次自身状态，卡死时用来定位是哪层断了。
  useEffect(() => {
    const timer = window.setInterval(() => {
      void emit("island:ping", {
        hasTrack: snapshot.hasTrack,
        playing: snapshot.isPlaying,
      }).catch(() => {});
    }, 2000);
    return () => window.clearInterval(timer);
  }, [snapshot.hasTrack, snapshot.isPlaying]);

  const { hasTrack, title, coverUrl, lyric } = snapshot;
  const displayTitle = hasTrack ? title : "未在播放";

  return (
    <div
      className="island-root"
      data-playing={snapshot.isPlaying ? "true" : "false"}
      data-theme={theme}
      data-side={snapshot.side}
    >
      <IconSprite />
      <div
        className="island-pill"
        ref={pillRef}
        onMouseEnter={() => {
          // 量一次可见胶囊，交给 Rust 校准卡片中心；展开期间不再变。
          const rect = pillRef.current?.getBoundingClientRect();
          void invoke("island_hover_enter", {
            pillLeft: rect?.left ?? 0,
            pillWidth: rect?.width ?? 0,
          }).catch(() => {});
        }}
        onMouseLeave={() => void invoke("island_hover_leave").catch(() => {})}
      >
        <button
          className="island-cover"
          type="button"
          aria-label="回到主窗口"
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
