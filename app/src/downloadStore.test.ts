// @vitest-environment jsdom

import { beforeEach, describe, expect, it } from "vitest";
import {
  createDownloadId,
  isActiveDownload,
  isFinishedDownload,
  isInterruptedDownload,
  isPendingDownload,
  useDownloadStore,
  type DownloadProgressEvent,
} from "./downloadStore";

const request = {
  kind: "bilibili" as const,
  bvid: "BV1xx411c7mD",
  cid: 123,
  qualityId: 30280,
  title: "测试歌曲",
  artist: "测试歌手",
  coverUrl: null,
  album: null,
};

function progressEvent(
  id: string,
  stage: DownloadProgressEvent["stage"],
): DownloadProgressEvent {
  return {
    id,
    title: "测试歌曲",
    stage,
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
  };
}

beforeEach(() => {
  localStorage.clear();
  useDownloadStore.setState({
    tasks: [],
    completionRevision: 0,
    completionBadge: false,
  });
});

describe("downloadStore", () => {
  it("区分完成、进行中和待处理状态", () => {
    expect(isFinishedDownload("completed")).toBe(true);
    expect(isFinishedDownload("failed")).toBe(true);
    expect(isActiveDownload("queued")).toBe(true);
    expect(isActiveDownload("downloading")).toBe(true);
    expect(isActiveDownload("transcoding")).toBe(true);
    expect(isInterruptedDownload("interrupted")).toBe(true);
    expect(isPendingDownload("completed")).toBe(false);
    expect(isPendingDownload("failed")).toBe(true);
    expect(isPendingDownload("interrupted")).toBe(true);
  });

  it("新任务先排队，可暂停并可移除", () => {
    const id = createDownloadId();
    useDownloadStore.getState().begin(id, "测试歌曲", request);
    expect(useDownloadStore.getState().tasks[0]?.stage).toBe("queued");

    useDownloadStore.getState().upsert(progressEvent(id, "downloading"));
    expect(useDownloadStore.getState().tasks[0]?.stage).toBe("downloading");

    useDownloadStore.getState().pause(id);
    expect(useDownloadStore.getState().tasks[0]?.stage).toBe("interrupted");
    expect(useDownloadStore.getState().tasks[0]?.message).toContain("已暂停");

    useDownloadStore.getState().removeTask(id);
    expect(useDownloadStore.getState().tasks).toHaveLength(0);

    useDownloadStore.getState().upsert(progressEvent(id, "downloading"));
    expect(useDownloadStore.getState().tasks).toHaveLength(0);
  });

  it("下载 ID 带固定前缀且不重复", () => {
    const first = createDownloadId();
    const second = createDownloadId();

    expect(first.startsWith("download:")).toBe(true);
    expect(first).not.toBe(second);
  });
});