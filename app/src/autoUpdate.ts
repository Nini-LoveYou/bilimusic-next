// v1.0 ｜ 2026-12-19 ｜ 应用内自动更新的前端入口、进度事件与展示辅助

import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";

/** 与 Rust `updater::UPDATE_PROGRESS_EVENT` 保持一致。 */
export const UPDATE_PROGRESS_EVENT = "update-progress";

export type UpdateStage = "downloading" | "installing";

export interface AvailableUpdate {
  version: string;
  currentVersion: string;
  notes: string | null;
}

export interface UpdateProgress {
  stage: UpdateStage;
  downloadedBytes: number;
  totalBytes: number | null;
}

/** 只查询已发布的正式更新；没有新版本时后端返回 null。 */
export function checkForUpdate(): Promise<AvailableUpdate | null> {
  return invoke<AvailableUpdate | null>("check_for_update");
}

/** 仅在用户确认后调用；Windows 安装阶段应用会退出并由安装器重启。 */
export function installUpdate(expectedVersion: string): Promise<void> {
  return invoke<void>("install_update", { expectedVersion });
}

export function listenUpdateProgress(
  handler: (progress: UpdateProgress) => void,
): Promise<UnlistenFn> {
  return listen<UpdateProgress>(UPDATE_PROGRESS_EVENT, (event) => {
    handler(event.payload);
  });
}

export function formatVersion(version: string) {
  return `v${version.trim().replace(/^v/i, "")}`;
}

export function formatUpdateBytes(bytes: number) {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  const units = ["KB", "MB", "GB"];
  let value = bytes / 1024;
  let unitIndex = 0;
  while (value >= 1024 && unitIndex < units.length - 1) {
    value /= 1024;
    unitIndex += 1;
  }
  return `${value.toFixed(value >= 10 ? 0 : 1)} ${units[unitIndex]}`;
}

/** 下载中未知总大小时返回 null（进度条走不确定态），安装阶段固定为 100。 */
export function updateProgressPercent(progress: UpdateProgress | null): number | null {
  if (!progress) return null;
  if (progress.stage === "installing") return 100;
  if (
    progress.totalBytes === null ||
    !Number.isFinite(progress.totalBytes) ||
    progress.totalBytes <= 0
  ) {
    return null;
  }
  const ratio = progress.downloadedBytes / progress.totalBytes;
  return Math.max(0, Math.min(100, Math.floor(ratio * 100)));
}

export function updateProgressText(progress: UpdateProgress | null): string {
  if (!progress) return "正在准备下载…";
  if (progress.stage === "installing") return "下载完成，正在校验签名并安装…";
  const downloaded = formatUpdateBytes(progress.downloadedBytes);
  const percent = updateProgressPercent(progress);
  if (percent === null) {
    return progress.downloadedBytes > 0
      ? `已下载 ${downloaded}`
      : "正在连接下载服务器…";
  }
  const total =
    progress.totalBytes === null ? "" : `（${downloaded} / ${formatUpdateBytes(progress.totalBytes)}）`;
  return `已下载 ${percent}%${total}`;
}
