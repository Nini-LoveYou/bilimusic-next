// v1.2 ｜ 2026-12-06 ｜ 下载并发队列、暂停取消、重试与离线索引

import { invoke } from "@tauri-apps/api/core";
import {
  createDownloadId,
  useDownloadStore,
  type DownloadRequest,
} from "./downloadStore";
import { readPreferredQualityId } from "./playbackPreferences";
import type { PlayerTrack } from "./playerStore";

const maxConcurrentDownloads = 2;
const pausedError = "下载已暂停";
const cancelledError = "下载已取消";

interface QueuedDownload {
  id: string;
  request: DownloadRequest;
  expectedTotalBytes: number | null;
}

const pendingDownloads: QueuedDownload[] = [];
let activeDownloads = 0;

function errorMessage(error: unknown, fallback: string) {
  return typeof error === "string" ? error : error instanceof Error ? error.message : fallback;
}

function requestForTrack(track: PlayerTrack): DownloadRequest {
  if (track.source === "bilibili") {
    if (!track.bilibili) throw new Error("找不到这首 B站歌曲的来源。");
    return {
      kind: "bilibili",
      bvid: track.bilibili.bvid,
      cid: track.bilibili.cid,
      qualityId: readPreferredQualityId(),
      title: track.title,
      artist: track.artist,
      coverUrl: track.sourceCoverUrl?.startsWith("https://")
        ? track.sourceCoverUrl
        : track.coverUrl?.startsWith("https://")
          ? track.coverUrl
          : null,
      album: track.album,
    };
  }
  if (track.source === "local") {
    if (!track.localPath) throw new Error("找不到这个本地音频文件的路径。");
    return {
      kind: "local",
      path: track.localPath,
      title: track.title,
      artist: track.artist,
    };
  }
  throw new Error("这首歌曲不支持下载。");
}

async function runDownload(
  id: string,
  request: DownloadRequest,
  expectedTotalBytes: number | null = null,
) {
  try {
    if (request.kind === "bilibili") {
      await invoke("download_bilibili_audio", {
        bvid: request.bvid,
        cid: request.cid,
        qualityId: request.qualityId,
        title: request.title,
        artist: request.artist,
        coverUrl: request.coverUrl,
        album: request.album,
        downloadId: id,
        expectedTotalBytes,
      });
    } else {
      await invoke("download_local_track", {
        path: request.path,
        title: request.title,
        artist: request.artist,
        downloadId: id,
      });
    }
  } catch (error) {
    const message = errorMessage(error, "下载歌曲失败。");
    const store = useDownloadStore.getState();
    if (message === pausedError) {
      store.pause(id);
    } else if (message === cancelledError) {
      store.removeTask(id);
    } else {
      store.fail(id, message);
    }
  }
}

function removeQueuedDownload(id: string) {
  const index = pendingDownloads.findIndex((item) => item.id === id);
  if (index >= 0) pendingDownloads.splice(index, 1);
}

function pumpDownloads() {
  while (activeDownloads < maxConcurrentDownloads && pendingDownloads.length > 0) {
    const item = pendingDownloads.shift();
    if (!item) break;
    const task = useDownloadStore.getState().tasks.find((entry) => entry.id === item.id);
    if (!task || task.stage !== "queued") continue;
    activeDownloads += 1;
    void runDownload(item.id, item.request, item.expectedTotalBytes).finally(() => {
      activeDownloads -= 1;
      pumpDownloads();
    });
  }
}

function enqueueDownload(
  id: string,
  request: DownloadRequest,
  expectedTotalBytes: number | null = null,
) {
  removeQueuedDownload(id);
  pendingDownloads.push({ id, request, expectedTotalBytes });
  pumpDownloads();
}

export async function startTrackDownload(track: PlayerTrack) {
  const request = requestForTrack(track);
  const id = createDownloadId();
  useDownloadStore.getState().begin(id, track.title, request);
  enqueueDownload(id, request);
}

export async function retryDownload(id: string) {
  const task = useDownloadStore.getState().tasks.find((item) => item.id === id);
  if (!task?.request) return false;
  if (task.stage !== "failed" && task.stage !== "interrupted") return false;
  useDownloadStore.getState().enqueue(id);
  enqueueDownload(id, task.request, task.totalBytes);
  return true;
}

export async function pauseDownload(id: string) {
  const store = useDownloadStore.getState();
  const task = store.tasks.find((item) => item.id === id);
  if (!task) return;
  if (task.stage === "queued") {
    removeQueuedDownload(id);
    store.pause(id);
    return;
  }
  if (task.stage !== "downloading") return;
  try {
    await invoke("pause_download", { downloadId: id });
  } catch (error) {
    store.fail(id, errorMessage(error, "暂停下载失败。"));
  }
}

export async function cancelDownload(id: string) {
  const store = useDownloadStore.getState();
  const task = store.tasks.find((item) => item.id === id);
  if (!task) return;
  if (task.stage === "queued") {
    removeQueuedDownload(id);
    store.removeTask(id);
    return;
  }
  if (task.stage === "downloading") {
    try {
      await invoke("cancel_download", { downloadId: id });
    } catch (error) {
      store.fail(id, errorMessage(error, "取消下载失败。"));
    }
    return;
  }
  if (task.stage === "transcoding" || task.stage === "embedding") return;
  if (task.temporaryFile) {
    void invoke("remove_download_temporary", { fileName: task.temporaryFile }).catch(() => {
      // 临时文件清理失败不影响从列表移除任务。
    });
  }
  store.removeTask(id);
}
