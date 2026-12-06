// v1.1 ｜ 2026-12-06 ｜ 下载状态增加排队、暂停、移除与并发调度配合

import { invoke } from "@tauri-apps/api/core";
import { create } from "zustand";

export const DOWNLOAD_PROGRESS_EVENT = "download-progress";
const DOWNLOAD_TASKS_STORAGE_KEY = "bilimusic-download-tasks-v1";

export type DownloadStage =
  | "queued"
  | "downloading"
  | "transcoding"
  | "embedding"
  | "completed"
  | "failed"
  | "interrupted";

export type DownloadRequest =
  | {
      kind: "bilibili";
      bvid: string;
      cid: number;
      qualityId: number;
      title: string;
      artist: string;
      coverUrl: string | null;
      album: string | null;
    }
  | {
      kind: "local";
      path: string;
      title: string;
      artist: string;
    };

export interface DownloadProgressEvent {
  id: string;
  title: string;
  stage: DownloadStage;
  percent: number | null;
  downloadedBytes: number;
  totalBytes: number | null;
  speedBytesPerSecond: number | null;
  fileName: string | null;
  format: string | null;
  qualityLabel: string | null;
  coverEmbedded: boolean | null;
  message: string | null;
  error: string | null;
  temporaryFile: string | null;
}

export interface DownloadTask extends DownloadProgressEvent {
  request: DownloadRequest | null;
  startedAt: number;
  updatedAt: number;
}

interface DownloadStore {
  tasks: DownloadTask[];
  completionRevision: number;
  completionBadge: boolean;
  begin: (id: string, title: string, request?: DownloadRequest | null) => void;
  upsert: (progress: DownloadProgressEvent) => void;
  fail: (id: string, error: string) => void;
  enqueue: (id: string) => void;
  pause: (id: string) => void;
  removeTask: (id: string) => void;
  clearCompletionBadge: () => void;
  clearFinished: () => void;
}

interface PersistedDownloadTask {
  id: string;
  title: string;
  request: Extract<DownloadRequest, { kind: "bilibili" }>;
  stage: DownloadStage;
  percent: number | null;
  downloadedBytes: number;
  totalBytes: number | null;
  temporaryFile: string | null;
  message: string | null;
  error: string | null;
  startedAt: number;
  updatedAt: number;
}

interface PersistedDownloadFile {
  version: 1;
  tasks: PersistedDownloadTask[];
}

export function createDownloadId() {
  return typeof crypto.randomUUID === "function"
    ? `download:${crypto.randomUUID()}`
    : `download:${Date.now()}:${Math.random().toString(16).slice(2)}`;
}

export function isFinishedDownload(stage: DownloadStage) {
  return stage === "completed" || stage === "failed";
}

export function isActiveDownload(stage: DownloadStage) {
  return (
    stage === "queued" ||
    stage === "downloading" ||
    stage === "transcoding" ||
    stage === "embedding"
  );
}

export function isInterruptedDownload(stage: DownloadStage) {
  return stage === "interrupted";
}

export function isPendingDownload(stage: DownloadStage) {
  return stage !== "completed";
}

function allDownloadsCompleted(tasks: DownloadTask[]) {
  return tasks.length > 0 && tasks.every((task) => task.stage === "completed");
}

function isBilibiliDownloadRequest(
  value: unknown,
): value is Extract<DownloadRequest, { kind: "bilibili" }> {
  if (!value || typeof value !== "object") return false;
  const request = value as Record<string, unknown>;
  return (
    request.kind === "bilibili" &&
    typeof request.bvid === "string" &&
    request.bvid.length > 0 &&
    typeof request.cid === "number" &&
    Number.isFinite(request.cid) &&
    typeof request.qualityId === "number" &&
    Number.isFinite(request.qualityId) &&
    typeof request.title === "string" &&
    typeof request.artist === "string" &&
    (request.coverUrl === null || typeof request.coverUrl === "string") &&
    (request.album === null || typeof request.album === "string")
  );
}

function finiteNumber(value: unknown, fallback: number) {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function nullableNumber(value: unknown) {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function restoreTasks() {
  try {
    const raw = localStorage.getItem(DOWNLOAD_TASKS_STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return [];
    const file = parsed as { version?: unknown; tasks?: unknown };
    if (file.version !== 1 || !Array.isArray(file.tasks)) return [];
    const seen = new Set<string>();
    const tasks: DownloadTask[] = [];
    for (const value of file.tasks) {
      if (!value || typeof value !== "object") continue;
      const record = value as Record<string, unknown>;
      if (
        typeof record.id !== "string" ||
        record.id.length === 0 ||
        seen.has(record.id) ||
        typeof record.title !== "string" ||
        !isBilibiliDownloadRequest(record.request)
      ) {
        continue;
      }
      if (record.stage === "completed") continue;
      seen.add(record.id);
      const failed = record.stage === "failed";
      tasks.push({
        id: record.id,
        title: record.title,
        stage: failed ? "failed" : "interrupted",
        percent: nullableNumber(record.percent),
        downloadedBytes: Math.max(0, finiteNumber(record.downloadedBytes, 0)),
        totalBytes: nullableNumber(record.totalBytes),
        speedBytesPerSecond: null,
        fileName: null,
        format: null,
        qualityLabel: null,
        coverEmbedded: null,
        message: failed
          ? typeof record.message === "string"
            ? record.message
            : "下载失败"
          : "上次下载已中断，可继续下载",
        error: failed && typeof record.error === "string" ? record.error : null,
        temporaryFile:
          typeof record.temporaryFile === "string" ? record.temporaryFile : null,
        request: record.request,
        startedAt: finiteNumber(record.startedAt, Date.now()),
        updatedAt: finiteNumber(record.updatedAt, Date.now()),
      });
    }
    tasks.sort((left, right) => right.updatedAt - left.updatedAt);
    return tasks;
  } catch {
    return [];
  }
}

function persistTasks(tasks: DownloadTask[]) {
  const persisted: PersistedDownloadTask[] = [];
  for (const task of tasks) {
    if (task.request?.kind !== "bilibili" || task.stage === "completed") continue;
    persisted.push({
      id: task.id,
      title: task.title,
      request: task.request,
      stage: task.stage,
      percent: task.percent,
      downloadedBytes: task.downloadedBytes,
      totalBytes: task.totalBytes,
      temporaryFile: task.temporaryFile,
      message: task.message,
      error: task.error,
      startedAt: task.startedAt,
      updatedAt: task.updatedAt,
    });
  }
  try {
    const file: PersistedDownloadFile = { version: 1, tasks: persisted };
    localStorage.setItem(DOWNLOAD_TASKS_STORAGE_KEY, JSON.stringify(file));
  } catch {
    // 本地存储不可用时不影响当前下载，只是重启后无法恢复任务。
  }
}

function cleanupTemporaryFiles(tasks: DownloadTask[]) {
  for (const task of tasks) {
    if (task.stage === "completed" || !task.temporaryFile) continue;
    void invoke("remove_download_temporary", { fileName: task.temporaryFile }).catch(() => {
      // 清理失败不阻断任务状态更新，下次启动可继续处理。
    });
  }
}

const restoredTasks = restoreTasks();
const ignoredTaskIds = new Set<string>();

export const useDownloadStore = create<DownloadStore>((set) => ({
  tasks: restoredTasks,
  completionRevision: 0,
  completionBadge: false,
  begin: (id, title, request = null) => {
    ignoredTaskIds.delete(id);
    set((state) => {
      if (state.tasks.some((task) => task.id === id)) return state;
      const now = Date.now();
      const keptTasks = state.tasks.filter(
        (task) =>
          isActiveDownload(task.stage) ||
          isInterruptedDownload(task.stage) ||
          task.stage === "failed",
      );
      const keptIds = new Set(keptTasks.map((task) => task.id));
      cleanupTemporaryFiles(state.tasks.filter((task) => !keptIds.has(task.id)));
      const tasks: DownloadTask[] = [
        {
          id,
          title,
          stage: "queued",
          percent: null,
          downloadedBytes: 0,
          totalBytes: null,
          speedBytesPerSecond: null,
          fileName: null,
          format: null,
          qualityLabel: null,
          coverEmbedded: null,
          message: "等待下载",
          error: null,
          temporaryFile: null,
          request,
          startedAt: now,
          updatedAt: now,
        },
        ...keptTasks,
      ];
      persistTasks(tasks);
      return { tasks, completionBadge: false };
    });
  },
  upsert: (progress) =>
    set((state) => {
      if (ignoredTaskIds.has(progress.id)) return state;
      const now = Date.now();
      const index = state.tasks.findIndex((task) => task.id === progress.id);
      let tasks: DownloadTask[];
      let completedNow = false;
      if (index < 0) {
        completedNow = progress.stage === "completed";
        tasks = [{ ...progress, request: null, startedAt: now, updatedAt: now }, ...state.tasks];
      } else {
        const current = state.tasks[index];
        tasks = state.tasks.slice();
        completedNow = progress.stage === "completed" && current.stage !== "completed";
        tasks[index] = { ...current, ...progress, updatedAt: now };
      }
      persistTasks(tasks);
      return {
        tasks,
        completionRevision: state.completionRevision + (completedNow ? 1 : 0),
        completionBadge: allDownloadsCompleted(tasks),
      };
    }),
  fail: (id, error) =>
    set((state) => {
      const index = state.tasks.findIndex((task) => task.id === id);
      if (index < 0) return state;
      const tasks = state.tasks.slice();
      tasks[index] = {
        ...tasks[index],
        stage: "failed",
        percent: null,
        speedBytesPerSecond: null,
        message: "下载失败",
        error,
        updatedAt: Date.now(),
      };
      persistTasks(tasks);
      return { tasks, completionBadge: false };
    }),
  enqueue: (id) => {
    ignoredTaskIds.delete(id);
    set((state) => {
      const index = state.tasks.findIndex((task) => task.id === id);
      if (index < 0) return state;
      const tasks = state.tasks.slice();
      tasks[index] = {
        ...tasks[index],
        stage: "queued",
        percent: null,
        speedBytesPerSecond: null,
        message: "等待下载",
        error: null,
        updatedAt: Date.now(),
      };
      persistTasks(tasks);
      return { tasks, completionBadge: false };
    });
  },
  pause: (id) =>
    set((state) => {
      const index = state.tasks.findIndex((task) => task.id === id);
      if (index < 0) return state;
      const tasks = state.tasks.slice();
      tasks[index] = {
        ...tasks[index],
        stage: "interrupted",
        speedBytesPerSecond: null,
        message: "已暂停，可继续下载",
        error: null,
        updatedAt: Date.now(),
      };
      persistTasks(tasks);
      return { tasks, completionBadge: false };
    }),
  removeTask: (id) => {
    ignoredTaskIds.add(id);
    set((state) => {
      const tasks = state.tasks.filter((task) => task.id !== id);
      persistTasks(tasks);
      return { tasks };
    });
  },
  clearCompletionBadge: () => set({ completionBadge: false }),
  clearFinished: () =>
    set((state) => {
      const removed = state.tasks.filter((task) => !isActiveDownload(task.stage));
      cleanupTemporaryFiles(removed);
      const tasks = state.tasks.filter((task) => isActiveDownload(task.stage));
      persistTasks(tasks);
      return { tasks };
    }),
}));
