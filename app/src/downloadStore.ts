import { create } from "zustand";

export const DOWNLOAD_PROGRESS_EVENT = "download-progress";

export type DownloadStage =
  | "downloading"
  | "transcoding"
  | "embedding"
  | "completed"
  | "failed";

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
}

export interface DownloadTask extends DownloadProgressEvent {
  startedAt: number;
  updatedAt: number;
}

interface DownloadStore {
  tasks: DownloadTask[];
  completionRevision: number;
  begin: (id: string, title: string) => void;
  upsert: (progress: DownloadProgressEvent) => void;
  fail: (id: string, error: string) => void;
  dismiss: (id: string) => void;
  clearFinished: () => void;
}

export function createDownloadId() {
  return typeof crypto.randomUUID === "function"
    ? `download:${crypto.randomUUID()}`
    : `download:${Date.now()}:${Math.random().toString(16).slice(2)}`;
}

export function isFinishedDownload(stage: DownloadStage) {
  return stage === "completed" || stage === "failed";
}

export const useDownloadStore = create<DownloadStore>((set) => ({
  tasks: [],
  completionRevision: 0,
  begin: (id, title) =>
    set((state) => {
      if (state.tasks.some((task) => task.id === id)) return state;
      const now = Date.now();
      return {
        tasks: [
          {
            id,
            title,
            stage: "downloading",
            percent: null,
            downloadedBytes: 0,
            totalBytes: null,
            speedBytesPerSecond: null,
            fileName: null,
            format: null,
            qualityLabel: null,
            coverEmbedded: null,
            message: "正在准备下载",
            error: null,
            startedAt: now,
            updatedAt: now,
          },
          ...state.tasks,
        ],
      };
    }),
  upsert: (progress) =>
    set((state) => {
      const now = Date.now();
      const index = state.tasks.findIndex((task) => task.id === progress.id);
      if (index < 0) {
        return {
          tasks: [{ ...progress, startedAt: now, updatedAt: now }, ...state.tasks],
          completionRevision: state.completionRevision + (progress.stage === "completed" ? 1 : 0),
        };
      }
      const current = state.tasks[index];
      const tasks = state.tasks.slice();
      tasks[index] = { ...current, ...progress, updatedAt: now };
      return {
        tasks,
        completionRevision:
          state.completionRevision +
          (progress.stage === "completed" && current.stage !== "completed" ? 1 : 0),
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
      return { tasks };
    }),
  dismiss: (id) =>
    set((state) => ({
      tasks: state.tasks.filter((task) => task.id !== id || !isFinishedDownload(task.stage)),
    })),
  clearFinished: () =>
    set((state) => ({
      tasks: state.tasks.filter((task) => !isFinishedDownload(task.stage)),
    })),
}));
