// @vitest-environment jsdom
// v1.0 ｜ 2026-12-12 ｜ 下载完成提示：单任务完成即弹，多任务等全部完成

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen } from "@testing-library/react";

const mocks = vi.hoisted(() => ({
  invoke: vi.fn(),
}));

vi.mock("@tauri-apps/api/core", () => ({ invoke: mocks.invoke }));

import { useDownloadStore, type DownloadTask } from "../downloadStore";
import { EXIT_MS } from "../useExitMotion";
import {
  DOWNLOAD_COMPLETE_AUTO_HIDE_MS,
  DownloadCompleteToast,
} from "./DownloadCompleteToast";

function task(
  id: string,
  title: string,
  stage: DownloadTask["stage"],
  overrides: Partial<DownloadTask> = {},
): DownloadTask {
  return {
    id,
    title,
    stage,
    percent: stage === "completed" ? 100 : null,
    downloadedBytes: 0,
    totalBytes: null,
    speedBytesPerSecond: null,
    fileName: stage === "completed" ? `${title}.flac` : null,
    format: "flac",
    qualityLabel: null,
    coverEmbedded: null,
    message: stage === "completed" ? "已保存到下载目录" : "等待下载",
    error: null,
    temporaryFile: null,
    request: null,
    startedAt: 0,
    updatedAt: 0,
    ...overrides,
  };
}

const noopNotify = () => {};
const noopOpenDownloads = () => {};

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  useDownloadStore.setState({
    tasks: [],
    completionRevision: 0,
    completionBadge: false,
  });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("DownloadCompleteToast", () => {
  it("单个下载完成立即弹出", () => {
    useDownloadStore.setState({
      tasks: [task("download:1", "一首歌", "completed")],
      completionRevision: 1,
      completionBadge: true,
    });

    render(
      <DownloadCompleteToast
        onOpenDownloads={noopOpenDownloads}
        onNotify={noopNotify}
      />,
    );

    expect(screen.getByText("下载完成")).toBeTruthy();
    expect(screen.getByText("1 首音乐已保存")).toBeTruthy();
    expect(screen.getByText("一首歌")).toBeTruthy();
    expect(screen.getByText("打开下载中心")).toBeTruthy();
  });

  it("还有任务在下载时不弹出", () => {
    useDownloadStore.setState({
      tasks: [
        task("download:1", "已经完成的歌", "completed"),
        task("download:2", "还在下载的歌", "downloading"),
      ],
      completionRevision: 1,
      completionBadge: false,
    });

    render(
      <DownloadCompleteToast
        onOpenDownloads={noopOpenDownloads}
        onNotify={noopNotify}
      />,
    );

    expect(screen.queryByText("下载完成")).toBeNull();
  });

  it("多个任务全部完成后一起弹出", () => {
    useDownloadStore.setState({
      tasks: [
        task("download:1", "第一首", "completed"),
        task("download:2", "第二首", "completed"),
      ],
      completionRevision: 2,
      completionBadge: true,
    });

    render(
      <DownloadCompleteToast
        onOpenDownloads={noopOpenDownloads}
        onNotify={noopNotify}
      />,
    );

    expect(screen.getByText("2 首音乐已保存")).toBeTruthy();
    expect(screen.getByText("第一首")).toBeTruthy();
    expect(screen.getByText("第二首")).toBeTruthy();
  });

  it("弹出 5 秒后自动收起", () => {
    vi.useFakeTimers();
    useDownloadStore.setState({
      tasks: [task("download:1", "一首歌", "completed")],
      completionRevision: 1,
      completionBadge: true,
    });

    render(
      <DownloadCompleteToast
        onOpenDownloads={noopOpenDownloads}
        onNotify={noopNotify}
      />,
    );

    expect(screen.getByText("下载完成")).toBeTruthy();

    act(() => {
      vi.advanceTimersByTime(DOWNLOAD_COMPLETE_AUTO_HIDE_MS);
    });
    act(() => {
      vi.advanceTimersByTime(EXIT_MS + 50);
    });

    expect(screen.queryByText("下载完成")).toBeNull();
  });
});