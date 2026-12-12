// @vitest-environment jsdom
// v1.0 ｜ 2026-12-12 ｜ 下载内容页：进行中任务与进度

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

const mocks = vi.hoisted(() => ({
  invoke: vi.fn(),
  openSongMenu: vi.fn(),
}));

vi.mock("@tauri-apps/api/core", () => ({ invoke: mocks.invoke }));
vi.mock("./SongContextMenu", () => ({
  useSongContextMenu: () => ({ openSongMenu: mocks.openSongMenu }),
}));

import { useDownloadStore, type DownloadTask } from "../downloadStore";
import { DownloadsView } from "./DownloadsView";

const downloadSettings = {
  directory: "D:\\Music\\BiliMusic Next",
  defaultDirectory: "C:\\Users\\Example\\Downloads\\BiliMusic Next",
  isCustom: false,
  fileNameRule: "artist-title" as const,
  deleteLocalFileOnRemove: false,
};

const downloadedTrack = {
  id: "local:downloaded-1",
  title: "已下载的歌",
  artist: "测试歌手",
  album: null,
  coverUrl: null,
  durationSeconds: 200,
  streamUrl: "http://127.0.0.1:14200/stream/downloaded",
  path: "D:\\Music\\BiliMusic Next\\测试歌手-已下载的歌.flac",
  source: "local" as const,
  fileName: "测试歌手-已下载的歌.flac",
  sizeBytes: 4_000_000,
  modifiedAt: 0,
};

function downloadTask(
  id: string,
  title: string,
  overrides: Partial<DownloadTask> = {},
): DownloadTask {
  return {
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
    message: null,
    error: null,
    temporaryFile: null,
    request: null,
    startedAt: 0,
    updatedAt: 0,
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  useDownloadStore.setState({
    tasks: [],
    completionRevision: 0,
    completionBadge: false,
  });
  mocks.invoke.mockImplementation((command: string) => {
    if (command === "list_downloaded_tracks") return Promise.resolve([]);
    if (command === "get_download_settings") return Promise.resolve(downloadSettings);
    return Promise.resolve(null);
  });
});

afterEach(() => {
  cleanup();
});

describe("DownloadsView", () => {
  it("显示进行中的下载任务、进度与继续入口", async () => {
    useDownloadStore.setState({
      tasks: [
        downloadTask("download:1", "正在下载的歌", {
          stage: "downloading",
          percent: 42,
          downloadedBytes: 4_194_304,
          totalBytes: 10_485_760,
          speedBytesPerSecond: 2_097_152,
          temporaryFile: "download-1.part",
        }),
        downloadTask("download:2", "中断的歌", {
          stage: "interrupted",
          message: "上次下载已中断，可继续下载",
          request: {
            kind: "bilibili",
            bvid: "BV1xx411c7mD",
            cid: 123,
            qualityId: 30280,
            title: "中断的歌",
            artist: "测试歌手",
            coverUrl: null,
            album: null,
          },
        }),
      ],
      completionRevision: 0,
      completionBadge: false,
    });

    render(<DownloadsView onNotify={() => {}} />);

    expect(await screen.findByText("进行中")).toBeTruthy();
    expect(screen.getByText("正在下载的歌")).toBeTruthy();
    expect(screen.getByText("下载中")).toBeTruthy();
    expect(screen.getByText("42%")).toBeTruthy();
    expect(screen.getByText("中断的歌")).toBeTruthy();
    expect(screen.getByText("继续")).toBeTruthy();
    expect(screen.getByText("1 个进行中 · 1 个已中断")).toBeTruthy();
    expect(screen.queryByText("还没有下载内容")).toBeNull();
  });

  it("没有任务时保持原有空状态", async () => {
    render(<DownloadsView onNotify={() => {}} />);

    expect(await screen.findByText("还没有下载内容")).toBeTruthy();
    expect(screen.queryByText("进行中")).toBeNull();
  });

  it("已完成的任务不重复出现在进行中区块", async () => {
    useDownloadStore.setState({
      tasks: [
        downloadTask("download:1", "已完成的歌", {
          stage: "completed",
          percent: 100,
          fileName: "已完成-歌.flac",
          message: "已保存到下载目录",
        }),
      ],
      completionRevision: 1,
      completionBadge: false,
    });

    render(<DownloadsView onNotify={() => {}} />);

    expect(await screen.findByText("还没有下载内容")).toBeTruthy();
    expect(screen.queryByText("已完成的歌")).toBeNull();
  });

  it("勾选同时删除本地文件后，删除下载内容直接删文件且不弹窗", async () => {
    mocks.invoke.mockImplementation((command: string) => {
      if (command === "list_downloaded_tracks") {
        return Promise.resolve([downloadedTrack]);
      }
      if (command === "get_download_settings") {
        return Promise.resolve({
          ...downloadSettings,
          deleteLocalFileOnRemove: true,
        });
      }
      return Promise.resolve(null);
    });

    render(<DownloadsView onNotify={() => {}} />);

    fireEvent.click(
      await screen.findByRole("button", { name: "删除《已下载的歌》" }),
    );

    await waitFor(() => {
      expect(mocks.invoke).toHaveBeenCalledWith("remove_downloaded_track", {
        path: downloadedTrack.path,
        deleteFile: true,
      });
    });
    expect(screen.queryByText("这首歌曲会从下载内容中移除。")).toBeNull();
  });

  it("未勾选设置时删除仍弹窗，勾选框默认为否，确认后只清除记录", async () => {
    mocks.invoke.mockImplementation((command: string) => {
      if (command === "list_downloaded_tracks") {
        return Promise.resolve([downloadedTrack]);
      }
      if (command === "get_download_settings") {
        return Promise.resolve(downloadSettings);
      }
      return Promise.resolve(null);
    });

    render(<DownloadsView onNotify={() => {}} />);

    fireEvent.click(
      await screen.findByRole("button", { name: "删除《已下载的歌》" }),
    );

    expect(
      await screen.findByText("这首歌曲会从下载内容中移除。"),
    ).toBeTruthy();
    const checkbox = screen.getByRole("checkbox", {
      name: /同时删除本地文件/,
    }) as HTMLInputElement;
    expect(checkbox.checked).toBe(false);

    fireEvent.click(screen.getByRole("button", { name: "删除" }));

    await waitFor(() => {
      expect(mocks.invoke).toHaveBeenCalledWith("remove_downloaded_track", {
        path: downloadedTrack.path,
        deleteFile: false,
      });
    });
  });

  it("弹窗内勾选同时删除本地文件后确认，会删掉本地文件", async () => {
    mocks.invoke.mockImplementation((command: string) => {
      if (command === "list_downloaded_tracks") {
        return Promise.resolve([downloadedTrack]);
      }
      if (command === "get_download_settings") {
        return Promise.resolve(downloadSettings);
      }
      return Promise.resolve(null);
    });

    render(<DownloadsView onNotify={() => {}} />);

    fireEvent.click(
      await screen.findByRole("button", { name: "删除《已下载的歌》" }),
    );

    fireEvent.click(
      await screen.findByRole("checkbox", { name: /同时删除本地文件/ }),
    );
    fireEvent.click(screen.getByRole("button", { name: "删除" }));

    await waitFor(() => {
      expect(mocks.invoke).toHaveBeenCalledWith("remove_downloaded_track", {
        path: downloadedTrack.path,
        deleteFile: true,
      });
    });
  });

  it("右键菜单包含删除下载歌曲，执行后进入确认流程", async () => {
    mocks.invoke.mockImplementation((command: string) => {
      if (command === "list_downloaded_tracks") {
        return Promise.resolve([downloadedTrack]);
      }
      if (command === "get_download_settings") {
        return Promise.resolve(downloadSettings);
      }
      return Promise.resolve(null);
    });

    render(<DownloadsView onNotify={() => {}} />);

    const row = (await screen.findByText("已下载的歌")).closest("button");
    expect(row).toBeTruthy();
    fireEvent.contextMenu(row as HTMLButtonElement);

    expect(mocks.openSongMenu).toHaveBeenCalledTimes(1);
    const target = mocks.openSongMenu.mock.calls[0][1] as {
      delete?: { label?: string; run: () => void | Promise<void> };
    };
    expect(target.delete?.label).toBe("删除下载歌曲");

    await act(async () => {
      await target.delete?.run();
    });

    expect(
      await screen.findByText("这首歌曲会从下载内容中移除。"),
    ).toBeTruthy();
  });
});