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
  completionBadge: boolean;
  begin: (id: string, title: string) => void;
  upsert: (progress: DownloadProgressEvent) => void;
  fail: (id: string, error: string) => void;
  clearCompletionBadge: () => void;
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

function allDownloadsCompleted(tasks: DownloadTask[]) {
  return tasks.length > 0 && tasks.every((task) => task.stage === "completed");
}

export const useDownloadStore = create<DownloadStore>((set) => ({
  tasks: [],
  completionRevision: 0,
  completionBadge: false,
  begin: (id, title) =>
    set((state) => {
      if (state.tasks.some((task) => task.id === id)) return state;
      const now = Date.now();
      const remainingTasks = state.tasks.filter((task) => !isFinishedDownload(task.stage));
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
          ...remainingTasks,
        ],
        completionBadge: false,
      };
    }),
  upsert: (progress) =>
    set((state) => {
      const now = Date.now();
      const index = state.tasks.findIndex((task) => task.id === progress.id);
      if (index < 0) {
        const tasks = [
          { ...progress, startedAt: now, updatedAt: now },
          ...state.tasks,
        ];
        return {
          tasks,
          completionRevision: state.completionRevision + (progress.stage === "completed" ? 1 : 0),
          completionBadge: allDownloadsCompleted(tasks),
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
      return { tasks, completionBadge: false };
    }),
  clearCompletionBadge: () => set({ completionBadge: false }),
  clearFinished: () =>
    set((state) => ({
      tasks: state.tasks.filter((task) => !isFinishedDownload(task.stage)),
    })),
}));
