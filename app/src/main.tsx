import React from "react";
import ReactDOM from "react-dom/client";
import { applyAccentHue, readStoredAccentHue } from "./accentTheme";
import App from "./App";
import { AppErrorBoundary } from "./components/AppErrorBoundary";
import { installGlobalErrorHandlers } from "./errorReporting";
import { installScrollQuiet } from "./scrollQuiet";

installGlobalErrorHandlers();
installScrollQuiet();
// 首帧前先回放已存色相，避免先闪一下默认蓝再切到用户选的颜色。
applyAccentHue(readStoredAccentHue(), { persist: false });

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <AppErrorBoundary>
      <App />
    </AppErrorBoundary>
  </React.StrictMode>,
);
