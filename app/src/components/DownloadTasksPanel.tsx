// v1.3 ｜ 2026-12-12 ｜ 任务行改用共用组件，与下载内容页保持一致

import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { useEffect } from "react";
import {
  DOWNLOAD_PROGRESS_EVENT,
  isActiveDownload,
  isInterruptedDownload,
  useDownloadStore,
  type DownloadProgressEvent,
} from "../downloadStore";
import { EXIT_MS, useExitPresence } from "../useExitMotion";
import { DownloadTaskRow } from "./DownloadTaskRow";
import { Icon } from "./Icon";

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
        {tasks.map((task) => (
          <DownloadTaskRow key={task.id} task={task} />
        ))}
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
