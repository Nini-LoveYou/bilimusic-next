// v1.0 ｜ 2026-12-12 ｜ 下载任务行抽出，任务浮层与下载内容页共用

import { cancelDownload, pauseDownload, retryDownload } from "../downloadActions";
import {
  isFinishedDownload,
  isInterruptedDownload,
  type DownloadTask,
} from "../downloadStore";

export const DOWNLOAD_STAGE_LABELS: Record<DownloadTask["stage"], string> = {
  queued: "排队中",
  downloading: "下载中",
  transcoding: "转码中",
  embedding: "封面嵌入中",
  completed: "已完成",
  failed: "失败",
  interrupted: "已中断",
};

export function formatDownloadBytes(bytes: number | null) {
  if (bytes === null || !Number.isFinite(bytes) || bytes <= 0) return "0 MB";
  if (bytes >= 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024 * 1024)).toFixed(1)} GB`;
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

export function formatDownloadSpeed(bytesPerSecond: number | null) {
  if (bytesPerSecond === null || !Number.isFinite(bytesPerSecond) || bytesPerSecond <= 0) {
    return "--";
  }
  return `${formatDownloadBytes(bytesPerSecond)}/s`;
}

export function downloadTaskDetail(task: DownloadTask) {
  if (task.stage === "queued") return task.message || "等待下载";
  if (task.stage === "failed") return task.error || task.message || "下载失败";
  if (isInterruptedDownload(task.stage)) {
    const progress =
      task.downloadedBytes > 0
        ? task.totalBytes
          ? `${formatDownloadBytes(task.downloadedBytes)} / ${formatDownloadBytes(task.totalBytes)}`
          : `已下载 ${formatDownloadBytes(task.downloadedBytes)}`
        : "";
    return [task.message || "上次下载已中断，可继续下载", progress]
      .filter(Boolean)
      .join(" · ");
  }
  if (task.stage === "completed") {
    const parts = [task.message || "已保存到下载目录"];
    if (task.fileName) parts.push(task.fileName);
    return parts.join(" · ");
  }
  if (task.stage === "transcoding" || task.stage === "embedding") {
    return task.message || DOWNLOAD_STAGE_LABELS[task.stage];
  }
  const downloaded = formatDownloadBytes(task.downloadedBytes);
  const total = task.totalBytes === null ? "未知总量" : formatDownloadBytes(task.totalBytes);
  return `${downloaded} / ${total} · 当前速度 ${formatDownloadSpeed(task.speedBytesPerSecond)}`;
}

export function downloadTaskPercent(task: DownloadTask) {
  if (task.stage === "completed") return 100;
  return task.percent === null ? null : Math.min(100, Math.max(0, task.percent));
}

interface DownloadTaskRowProps {
  task: DownloadTask;
}

export function DownloadTaskRow({ task }: DownloadTaskRowProps) {
  const isProcessing = task.stage === "transcoding" || task.stage === "embedding";
  const finished = isFinishedDownload(task.stage) || isInterruptedDownload(task.stage);
  const canRetry =
    Boolean(task.request) && (task.stage === "failed" || task.stage === "interrupted");
  const percent = downloadTaskPercent(task);
  const indeterminate = !finished && (isProcessing || percent === null);

  return (
    <article
      className={`download-task is-${task.stage}${indeterminate ? " is-indeterminate" : ""}`}
    >
      <div className="download-task-topline">
        <strong title={task.title}>{task.title || "下载音乐"}</strong>
        <span className="download-task-stage">{DOWNLOAD_STAGE_LABELS[task.stage]}</span>
      </div>
      <div className="download-task-progress" aria-hidden="true">
        <i style={percent === null ? undefined : { width: `${percent}%` }} />
      </div>
      <div className="download-task-detail">
        <span title={downloadTaskDetail(task)}>{downloadTaskDetail(task)}</span>
        {task.stage === "downloading" && percent !== null ? (
          <b>{Math.round(percent)}%</b>
        ) : null}
      </div>
      {canRetry ? (
        <div className="download-task-row-actions">
          <button
            className="download-task-retry"
            type="button"
            onClick={() => void retryDownload(task.id)}
          >
            {task.stage === "interrupted" ? "继续" : "重试"}
          </button>
          <button
            className="download-task-cancel"
            type="button"
            onClick={() => void cancelDownload(task.id)}
          >
            移除
          </button>
        </div>
      ) : task.stage === "downloading" || task.stage === "queued" ? (
        <div className="download-task-row-actions">
          {task.stage === "downloading" ? (
            <button
              className="download-task-retry"
              type="button"
              onClick={() => void pauseDownload(task.id)}
            >
              暂停
            </button>
          ) : null}
          <button
            className="download-task-cancel"
            type="button"
            onClick={() => void cancelDownload(task.id)}
          >
            取消
          </button>
        </div>
      ) : null}
    </article>
  );
}