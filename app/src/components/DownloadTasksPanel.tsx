// v1.2 ｜ 2026-12-12 ｜ 关闭时先播放退场动画再卸载

import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { useEffect } from "react";
import {
  DOWNLOAD_PROGRESS_EVENT,
  isActiveDownload,
  isFinishedDownload,
  isInterruptedDownload,
  useDownloadStore,
  type DownloadProgressEvent,
  type DownloadTask,
} from "../downloadStore";
import { EXIT_MS, useExitPresence } from "../useExitMotion";
import { cancelDownload, pauseDownload, retryDownload } from "../downloadActions";
import { Icon } from "./Icon";

const STAGE_LABELS: Record<DownloadTask["stage"], string> = {
  queued: "排队中",
  downloading: "下载中",
  transcoding: "转码中",
  embedding: "封面嵌入中",
  completed: "已完成",
  failed: "失败",
  interrupted: "已中断",
};

function formatBytes(bytes: number | null) {
  if (bytes === null || !Number.isFinite(bytes) || bytes <= 0) return "0 MB";
  if (bytes >= 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024 * 1024)).toFixed(1)} GB`;
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

function formatSpeed(bytesPerSecond: number | null) {
  if (bytesPerSecond === null || !Number.isFinite(bytesPerSecond) || bytesPerSecond <= 0) {
    return "--";
  }
  return `${formatBytes(bytesPerSecond)}/s`;
}

function taskDetail(task: DownloadTask) {
  if (task.stage === "queued") return task.message || "等待下载";
  if (task.stage === "failed") return task.error || task.message || "下载失败";
  if (isInterruptedDownload(task.stage)) {
    const progress =
      task.downloadedBytes > 0
        ? task.totalBytes
          ? `${formatBytes(task.downloadedBytes)} / ${formatBytes(task.totalBytes)}`
          : `已下载 ${formatBytes(task.downloadedBytes)}`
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
    return task.message || STAGE_LABELS[task.stage];
  }
  const downloaded = formatBytes(task.downloadedBytes);
  const total = task.totalBytes === null ? "未知总量" : formatBytes(task.totalBytes);
  return `${downloaded} / ${total} · 当前速度 ${formatSpeed(task.speedBytesPerSecond)}`;
}

function taskPercent(task: DownloadTask) {
  if (task.stage === "completed") return 100;
  return task.percent === null ? null : Math.min(100, Math.max(0, task.percent));
}

interface DownloadTasksPanelProps {
  open: boolean;
  onClose: () => void;
  onOpenDownloads: () => void;
  onNotify: (message: string) => void;
}

export function DownloadTasksPanel({
  open,
  onClose,
  onOpenDownloads,
  onNotify,
}: DownloadTasksPanelProps) {
  const tasks = useDownloadStore((state) => state.tasks);
  const upsert = useDownloadStore((state) => state.upsert);
  const clearFinished = useDownloadStore((state) => state.clearFinished);

  useEffect(() => {
    let disposed = false;
    let unlisten: (() => void) | undefined;
    void listen<DownloadProgressEvent>(DOWNLOAD_PROGRESS_EVENT, (event) => {
      if (!disposed) upsert(event.payload);
    }).then((removeListener) => {
      if (disposed) removeListener();
      else unlisten = removeListener;
    });
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, [upsert]);

  const allCompleted =
    tasks.length > 0 && tasks.every((task) => task.stage === "completed");

  useEffect(() => {
    if (!allCompleted) return;
    const timer = window.setTimeout(() => {
      // 先关闭让面板淡出，保留任务行，退场结束再清空。
      onClose();
      window.setTimeout(clearFinished, EXIT_MS);
    }, 5000);
    return () => window.clearTimeout(timer);
  }, [allCompleted, clearFinished, onClose]);

  const { mounted, exiting } = useExitPresence(open && tasks.length > 0);

  if (!mounted) return null;

  const activeCount = tasks.filter((task) => isActiveDownload(task.stage)).length;
  const interruptedCount = tasks.filter((task) =>
    isInterruptedDownload(task.stage),
  ).length;
  const failedCount = tasks.filter((task) => task.stage === "failed").length;
  const finishedCount = tasks.length - activeCount;
  const heading = allCompleted
    ? "下载完成"
    : activeCount > 0
      ? "下载任务"
      : "下载未完成";
  const meta = allCompleted
    ? `${tasks.length} 首音乐已保存`
    : activeCount > 0
      ? `${activeCount} 个进行中${interruptedCount > 0 ? ` · ${interruptedCount} 个可继续` : ""}`
      : interruptedCount > 0
        ? `${interruptedCount} 个可继续`
        : failedCount > 0
          ? `${failedCount} 个任务失败`
          : "任务已结束";

  return (
    <section
      className={`download-task-panel${allCompleted ? " is-complete" : ""}${
        exiting ? " is-exiting" : ""
      }`}
      aria-label={heading}
      aria-live="polite"
    >
      <header className="download-task-head">
        <span className="download-task-heading">
          <Icon name="download" />
          {heading}
        </span>
        <span className="download-task-head-meta">{meta}</span>
        {finishedCount > 0 && !allCompleted ? (
          <button
            className="download-task-clear"
            type="button"
            onClick={clearFinished}
            title="清除已完成、失败和中断的任务"
          >
            清除
          </button>
        ) : null}
      </header>

      <div className="download-task-list">
        {tasks.map((task) => {
          const isProcessing = task.stage === "transcoding" || task.stage === "embedding";
          const finished = isFinishedDownload(task.stage) || isInterruptedDownload(task.stage);
          const canRetry =
            Boolean(task.request) &&
            (task.stage === "failed" || task.stage === "interrupted");
          const percent = taskPercent(task);
          const indeterminate = !finished && (isProcessing || percent === null);
          return (
            <article
              className={`download-task is-${task.stage}${
                indeterminate ? " is-indeterminate" : ""
              }`}
              key={task.id}
            >
              <div className="download-task-topline">
                <strong title={task.title}>{task.title || "下载音乐"}</strong>
                <span className="download-task-stage">{STAGE_LABELS[task.stage]}</span>
              </div>
              <div className="download-task-progress" aria-hidden="true">
                <i style={percent === null ? undefined : { width: `${percent}%` }} />
              </div>
              <div className="download-task-detail">
                <span title={taskDetail(task)}>{taskDetail(task)}</span>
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
        })}
      </div>

      {allCompleted ? (
        <div className="download-task-actions">
          <button
            className="download-task-action is-primary"
            type="button"
            onClick={() => {
              clearFinished();
              onClose();
              onOpenDownloads();
            }}
          >
            打开下载中心
          </button>
          <button
            className="download-task-action"
            type="button"
            onClick={() => {
              void invoke("open_download_folder")
                .then(() => {
                  clearFinished();
                  onClose();
                })
                .catch((error) => {
                  onNotify(
                    typeof error === "string" ? error : "无法打开下载文件夹。",
                  );
                });
            }}
          >
            <Icon name="folder" />
            打开文件夹
          </button>
        </div>
      ) : null}
    </section>
  );
}
