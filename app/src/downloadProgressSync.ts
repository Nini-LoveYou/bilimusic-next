// v1.0 ｜ 2026-12-12 ｜ 下载进度事件订阅改为全局单例

import { listen } from "@tauri-apps/api/event";
import {
  DOWNLOAD_PROGRESS_EVENT,
  useDownloadStore,
  type DownloadProgressEvent,
} from "./downloadStore";

let unlisten: (() => void) | null = null;
let subscribing = false;

export function ensureDownloadProgressSync() {
  if (unlisten || subscribing) return;
  subscribing = true;
  void listen<DownloadProgressEvent>(DOWNLOAD_PROGRESS_EVENT, (event) => {
    useDownloadStore.getState().upsert(event.payload);
  })
    .then((removeListener) => {
      unlisten = removeListener;
    })
    .catch(() => {
      // 事件接口不可用时不影响界面，下载内容页仍从磁盘读取已完成文件。
    })
    .finally(() => {
      subscribing = false;
    });
}
