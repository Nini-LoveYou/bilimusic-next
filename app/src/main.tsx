import React from "react";
import ReactDOM from "react-dom/client";
import { applyAccentHue, readStoredAccentHue } from "./accentTheme";
import { AppErrorBoundary } from "./components/AppErrorBoundary";
import { installGlobalErrorHandlers } from "./errorReporting";
import { installScrollQuiet } from "./scrollQuiet";

installGlobalErrorHandlers();

const root = ReactDOM.createRoot(document.getElementById("root") as HTMLElement);

// 灵动岛胶囊与桌面歌词窗走独立入口：不能静态 import App，否则 playerStore 会在
// 这些窗口里也 new Audio()，破坏「全局只有一个播放音频元素」的约束。
const windowParam = new URLSearchParams(window.location.search);
if (windowParam.has("desktoplyrics")) {
  document.documentElement.dataset.desktopLyrics = "true";
  void import("./desktopLyrics/DesktopLyricsApp").then(({ DesktopLyricsApp }) => {
    root.render(
      <React.StrictMode>
        <DesktopLyricsApp />
      </React.StrictMode>,
    );
  });
} else if (windowParam.has("islandcard")) {
  document.documentElement.dataset.island = "true";
  void import("./island/IslandCardApp").then(({ IslandCardApp }) => {
    root.render(
      <React.StrictMode>
        <IslandCardApp />
      </React.StrictMode>,
    );
  });
} else if (windowParam.has("island")) {
  document.documentElement.dataset.island = "true";
  void import("./island/IslandApp").then(({ IslandApp }) => {
    root.render(
      <React.StrictMode>
        <IslandApp />
      </React.StrictMode>,
    );
  });
} else {
  installScrollQuiet();
  // 首帧前先回放已存色相，避免先闪一下默认蓝再切到用户选的颜色。
  applyAccentHue(readStoredAccentHue(), { persist: false });
  void import("./App").then(({ default: App }) => {
    root.render(
      <React.StrictMode>
        <AppErrorBoundary>
          <App />
        </AppErrorBoundary>
      </React.StrictMode>,
    );
  });
}