// v1.0 ｜ 2026-12-12 ｜ 下载完成提示：全部任务完成后弹出，5 秒自动收起

import { invoke } from "@tauri-apps/api/core";
import { useEffect, useState } from "react";
import { useDownloadStore } from "../downloadStore";
import { useExitPresence } from "../useExitMotion";
import { DownloadTaskRow } from "./DownloadTaskRow";
import { Icon } from "./Icon";

export const DOWNLOAD_COMPLETE_AUTO_HIDE_MS = 5000;

interface DownloadCompleteToastProps {
  onOpenDownloads: () => void;
  onNotify: (message: string) => void;
}

export function DownloadCompleteToast({
  onOpenDownloads,
  onNotify,
}: DownloadCompleteToastProps) {
  const tasks = useDownloadStore((state) => state.tasks);
  const [dismissed, setDismissed] = useState(false);

  const allCompleted =
    tasks.length > 0 && tasks.every((task) => task.stage === "completed");

  useEffect(() => {
    if (!allCompleted) {
      setDismissed(false);
      return;
    }
    const timer = window.setTimeout(
      () => setDismissed(true),
      DOWNLOAD_COMPLETE_AUTO_HIDE_MS,
    );
    return () => window.clearTimeout(timer);
  }, [allCompleted]);

  const { mounted, exiting } = useExitPresence(allCompleted && !dismissed);

  if (!mounted) return null;

  const openDownloads = () => {
    setDismissed(true);
    onOpenDownloads();
  };

  const openFolder = () => {
    void invoke("open_download_folder")
      .then(() => setDismissed(true))
      .catch((error) => {
        onNotify(typeof error === "string" ? error : "无法打开下载文件夹。");
      });
  };

  return (
    <section
      className={`download-task-panel is-complete${exiting ? " is-exiting" : ""}`}
      aria-label="下载完成"
      aria-live="polite"
    >
      <header className="download-task-head">
        <span className="download-task-heading">
          <Icon name="download" />
          下载完成
        </span>
        <span className="download-task-head-meta">{tasks.length} 首音乐已保存</span>
      </header>

      <div className="download-task-list">
        {tasks.map((task) => (
          <DownloadTaskRow key={task.id} task={task} />
        ))}
      </div>

      <div className="download-task-actions">
        <button
          className="download-task-action is-primary"
          type="button"
          onClick={openDownloads}
        >
          打开下载中心
        </button>
        <button className="download-task-action" type="button" onClick={openFolder}>
          <Icon name="folder" />
          打开文件夹
        </button>
      </div>
    </section>
  );
}