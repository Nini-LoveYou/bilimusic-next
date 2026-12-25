import { useCallback, useEffect, useRef, useState } from "react";
import {
  checkForUpdate,
  formatVersion,
  installUpdate,
  listenUpdateProgress,
  type AvailableUpdate,
  type UpdateProgress,
} from "../autoUpdate";
import { reportError, reportErrorOnce } from "../errorReporting";
import { UpdateDialog, type UpdateDialogPhase } from "./UpdateDialog";

/** 页面停留期间重新聚焦时，最快一分钟才再查一次，避免反复切窗造成请求密集。 */
const AUTO_RECHECK_INTERVAL = 60_000;

type UpdateState =
  | { name: "idle" }
  | { name: "available"; update: AvailableUpdate; dialogOpen: boolean }
  | { name: "installing"; update: AvailableUpdate; progress: UpdateProgress | null }
  | { name: "failed"; update: AvailableUpdate; message: string; dialogOpen: boolean };

function errorMessage(error: unknown, fallback: string) {
  if (typeof error === "string" && error.trim()) return error;
  if (error instanceof Error && error.message.trim()) return error.message;
  return fallback;
}

/**
 * 自动检查不占界面：没有新版或检查失败时只保留版本号，不出现入口。
 * 发现新版时在版本号后显示「新版本✨」；是否安装始终由确认弹窗决定。
 * 从主面板顶部入口跳进设置时，用 `launchUpdate` 直接打开对应新版本的弹窗。
 */
interface UpdateEntryProps {
  launchUpdate?: AvailableUpdate | null;
  onLaunchConsumed?: () => void;
}

export function UpdateEntry({
  launchUpdate = null,
  onLaunchConsumed,
}: UpdateEntryProps = {}) {
  const [state, setState] = useState<UpdateState>({ name: "idle" });
  const checkingRef = useRef(false);
  const installingRef = useRef(false);
  const mountedRef = useRef(true);
  const lastCheckedAtRef = useRef(0);
  const launchHandledRef = useRef<AvailableUpdate | null>(null);
  // 带着已发现的新版进入设置页时直接展示弹窗，不再重复请求更新源。
  const launchedOnMountRef = useRef(launchUpdate !== null);

  const checkUpdate = useCallback(async (force = false) => {
    // 静默复查可以被用户确认更新打断，但安装期间不再发起检查。
    if (checkingRef.current || installingRef.current) return;
    const now = Date.now();
    if (!force && now - lastCheckedAtRef.current < AUTO_RECHECK_INTERVAL) return;
    lastCheckedAtRef.current = now;
    checkingRef.current = true;
    try {
      const update = await checkForUpdate();
      if (!mountedRef.current) return;
      if (update) {
        setState((current) => {
          if (current.name === "installing") return current;
          if (
            (current.name === "available" || current.name === "failed") &&
            current.dialogOpen
          ) {
            return current;
          }
          return { name: "available", update, dialogOpen: false };
        });
      } else {
        setState((current) =>
          current.name === "installing" ||
          ((current.name === "available" || current.name === "failed") &&
            current.dialogOpen)
            ? current
            : { name: "idle" },
        );
      }
    } catch (error) {
      // 自动检查失败不打扰用户、不显示入口；仅记录一次便于排查。
      reportErrorOnce("settings-auto-update-check", "settings-check-update", error);
    } finally {
      checkingRef.current = false;
    }
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    if (launchedOnMountRef.current) {
      lastCheckedAtRef.current = Date.now();
    } else {
      void checkUpdate(true);
    }
    const handleFocus = () => {
      void checkUpdate();
    };
    window.addEventListener("focus", handleFocus);
    return () => {
      mountedRef.current = false;
      window.removeEventListener("focus", handleFocus);
    };
  }, [checkUpdate]);

  useEffect(() => {
    if (!launchUpdate || launchHandledRef.current === launchUpdate) return;
    launchHandledRef.current = launchUpdate;
    if (installingRef.current) return;
    setState({ name: "available", update: launchUpdate, dialogOpen: true });
    onLaunchConsumed?.();
  }, [launchUpdate, onLaunchConsumed]);

  const startInstall = async (update: AvailableUpdate) => {
    if (installingRef.current) return;
    installingRef.current = true;
    if (mountedRef.current) {
      setState({ name: "installing", update, progress: null });
    }

    let unlisten: (() => void) | null = null;
    try {
      // 先注册进度监听再调用安装命令，避免漏掉第一批下载事件；监听失败不阻断更新。
      try {
        unlisten = await listenUpdateProgress((progress) => {
          if (!mountedRef.current) return;
          setState((current) =>
            current.name === "installing"
              ? { ...current, progress }
              : current,
          );
        });
      } catch (error) {
        reportError("settings-update-progress-listener", error);
      }

      await installUpdate(update.version);
    } catch (error) {
      reportError("settings-install-update", error);
      if (mountedRef.current) {
        setState({
          name: "failed",
          update,
          message: errorMessage(error, "请稍后重试。"),
          dialogOpen: true,
        });
      }
    } finally {
      unlisten?.();
      installingRef.current = false;
    }
  };

  const handleOpen = () => {
    if (state.name === "available" || state.name === "failed") {
      setState({ ...state, dialogOpen: true });
    }
  };

  const handleDialogClose = () => {
    setState((current) => {
      if (current.name === "available" || current.name === "failed") {
        return { ...current, dialogOpen: false };
      }
      return current;
    });
  };

  const handleRetry = () => {
    if (state.name === "failed" && state.dialogOpen) {
      void startInstall(state.update);
    }
  };

  const phase: UpdateDialogPhase | null =
    state.name === "available"
      ? { kind: "available", update: state.update }
      : state.name === "installing"
        ? { kind: "installing", update: state.update, progress: state.progress }
        : state.name === "failed"
          ? { kind: "failed", update: state.update, message: state.message }
          : null;
  const dialogOpen =
    state.name === "installing" ||
    ((state.name === "available" || state.name === "failed") && state.dialogOpen);
  const currentUpdate = state.name === "idle" ? null : state.update;

  return (
    <>
      {currentUpdate ? (
        <button
          className="version-update-entry"
          type="button"
          aria-haspopup="dialog"
          disabled={state.name === "installing"}
          title={`发现新版本 ${formatVersion(currentUpdate.version)}`}
          onClick={handleOpen}
        >
          新版本✨
        </button>
      ) : null}

      <UpdateDialog
        open={dialogOpen}
        phase={phase}
        onConfirm={() => {
          if (state.name === "available" && state.dialogOpen) {
            void startInstall(state.update);
          }
        }}
        onRetry={handleRetry}
        onClose={handleDialogClose}
      />
    </>
  );
}
