import { invoke } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { Icon } from "./Icon";

type WindowAction = "minimize" | "maximize" | "close";

export function WindowControls() {
  const runAction = (action: WindowAction) => {
    const appWindow = getCurrentWindow();
    if (action === "minimize") {
      // 最小化即收进任务栏灵动岛；命令不可用时退回普通最小化。
      void invoke("island_enter").catch(() => {
        void appWindow.minimize().catch(() => {});
      });
      return;
    }
    const operation =
      action === "maximize" ? appWindow.toggleMaximize() : appWindow.close();

    void operation.catch(() => {
      // Window controls are inert when the UI is opened in a normal browser.
    });
  };

  return (
    <div className="window-controls" aria-label="窗口控制">
      <button
        className="window-control"
        type="button"
        aria-label="最小化"
        title="最小化"
        onClick={() => runAction("minimize")}
      >
        <Icon name="minimize" />
      </button>
      <button
        className="window-control"
        type="button"
        aria-label="最大化或还原"
        title="最大化或还原"
        onClick={() => runAction("maximize")}
      >
        <Icon name="maximize" />
      </button>
      <button
        className="window-control window-control-close"
        type="button"
        aria-label="关闭"
        title="关闭"
        onClick={() => runAction("close")}
      >
        <Icon name="close" />
      </button>
    </div>
  );
}
