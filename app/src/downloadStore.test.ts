import { describe, expect, it } from "vitest";
import {
  createDownloadId,
  isActiveDownload,
  isFinishedDownload,
  isInterruptedDownload,
  isPendingDownload,
} from "./downloadStore";

describe("downloadStore", () => {
  it("区分完成、进行中和待处理状态", () => {
    expect(isFinishedDownload("completed")).toBe(true);
    expect(isFinishedDownload("failed")).toBe(true);
    expect(isActiveDownload("downloading")).toBe(true);
    expect(isActiveDownload("transcoding")).toBe(true);
    expect(isInterruptedDownload("interrupted")).toBe(true);
    expect(isPendingDownload("completed")).toBe(false);
    expect(isPendingDownload("failed")).toBe(true);
    expect(isPendingDownload("interrupted")).toBe(true);
  });

  it("下载 ID 带固定前缀且不重复", () => {
    const first = createDownloadId();
    const second = createDownloadId();

    expect(first.startsWith("download:")).toBe(true);
    expect(first).not.toBe(second);
  });
});