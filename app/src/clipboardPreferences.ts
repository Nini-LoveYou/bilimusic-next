// v1.0 ｜ 2026-12-12 ｜ 剪贴板分享识别的开关读写与跨组件同步

const WATCH_STORAGE_KEY = "bilimusic-clipboard-watch";
const WATCH_CHANGE_EVENT = "bilimusic-clipboard-watch-change";

export function readClipboardWatchEnabled(): boolean {
  try {
    return localStorage.getItem(WATCH_STORAGE_KEY) !== "off";
  } catch {
    return true;
  }
}

export function writeClipboardWatchEnabled(enabled: boolean): boolean {
  try {
    localStorage.setItem(WATCH_STORAGE_KEY, enabled ? "on" : "off");
  } catch {
    return false;
  }
  window.dispatchEvent(
    new CustomEvent<boolean>(WATCH_CHANGE_EVENT, { detail: enabled }),
  );
  return true;
}

export function subscribeClipboardWatchChange(listener: (enabled: boolean) => void) {
  const handleChange = (event: Event) => {
    const detail = (event as CustomEvent<unknown>).detail;
    if (typeof detail === "boolean") listener(detail);
  };
  window.addEventListener(WATCH_CHANGE_EVENT, handleChange);
  return () => window.removeEventListener(WATCH_CHANGE_EVENT, handleChange);
}
