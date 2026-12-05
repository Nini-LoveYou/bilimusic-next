import { invoke } from "@tauri-apps/api/core";
import {
  createDownloadId,
  useDownloadStore,
  type DownloadRequest,
} from "./downloadStore";
import type { PlayerTrack } from "./playerStore";

function errorMessage(error: unknown, fallback: string) {
  return typeof error === "string" ? error : error instanceof Error ? error.message : fallback;
}

function savedBilibiliQuality() {
  try {
    const value = Number(localStorage.getItem("music-quality"));
    return Number.isFinite(value) ? value : 0;
  } catch {
    return 0;
  }
}

function requestForTrack(track: PlayerTrack): DownloadRequest {
  if (track.source === "bilibili") {
    if (!track.bilibili) throw new Error("找不到这首 B站歌曲的来源。");
    return {
      kind: "bilibili",
      bvid: track.bilibili.bvid,
      cid: track.bilibili.cid,
      qualityId: savedBilibiliQuality(),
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
    useDownloadStore.getState().fail(id, errorMessage(error, "下载歌曲失败。"));
  }
}

export async function startTrackDownload(track: PlayerTrack) {
  const request = requestForTrack(track);
  const id = createDownloadId();
  useDownloadStore.getState().begin(id, track.title, request);
  await runDownload(id, request);
}

export async function retryDownload(id: string) {
  const task = useDownloadStore.getState().tasks.find((item) => item.id === id);
  if (!task?.request) return false;
  useDownloadStore.getState().retry(id);
  await runDownload(id, task.request, task.totalBytes);
  return true;
}
