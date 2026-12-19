// v1.0 ｜ 2026-12-19 ｜ 自动更新展示辅助：版本格式、下载量与进度文案

import { describe, expect, it } from "vitest";
import {
  formatUpdateBytes,
  formatVersion,
  updateProgressPercent,
  updateProgressText,
  type UpdateProgress,
} from "./autoUpdate";

function progress(overrides: Partial<UpdateProgress>): UpdateProgress {
  return {
    stage: "downloading",
    downloadedBytes: 0,
    totalBytes: null,
    ...overrides,
  };
}

describe("自动更新展示辅助", () => {
  it("版本号统一展示一个 v 前缀", () => {
    expect(formatVersion("0.3.0")).toBe("v0.3.0");
    expect(formatVersion(" v1.2.3 ")).toBe("v1.2.3");
    expect(formatVersion("V2.0.0")).toBe("v2.0.0");
  });

  it("下载量按 1024 进制换算", () => {
    expect(formatUpdateBytes(0)).toBe("0 B");
    expect(formatUpdateBytes(Number.NaN)).toBe("0 B");
    expect(formatUpdateBytes(512)).toBe("512 B");
    expect(formatUpdateBytes(1024)).toBe("1.0 KB");
    expect(formatUpdateBytes(10 * 1024)).toBe("10 KB");
    expect(formatUpdateBytes(1_048_576)).toBe("1.0 MB");
    expect(formatUpdateBytes(25 * 1024 * 1024)).toBe("25 MB");
  });

  it("总大小未知时保持不确定进度，已知时向下取整并限制在 0..100", () => {
    expect(updateProgressPercent(null)).toBeNull();
    expect(updateProgressPercent(progress({ totalBytes: null }))).toBeNull();
    expect(updateProgressPercent(progress({ totalBytes: 0, downloadedBytes: 12 }))).toBeNull();
    expect(
      updateProgressPercent(progress({ downloadedBytes: 256, totalBytes: 1024 })),
    ).toBe(25);
    expect(
      updateProgressPercent(progress({ downloadedBytes: 2048, totalBytes: 1024 })),
    ).toBe(100);
    expect(
      updateProgressPercent(
        progress({ stage: "installing", downloadedBytes: 512, totalBytes: 1024 }),
      ),
    ).toBe(100);
  });

  it("进度文案区分准备中、未知总量、已知总量和安装阶段", () => {
    expect(updateProgressText(null)).toBe("正在准备下载…");
    expect(updateProgressText(progress({ downloadedBytes: 0 }))).toBe(
      "正在连接下载服务器…",
    );
    expect(updateProgressText(progress({ downloadedBytes: 2048 }))).toBe(
      "已下载 2.0 KB",
    );
    expect(
      updateProgressText(
        progress({ downloadedBytes: 524_288, totalBytes: 1_048_576 }),
      ),
    ).toBe("已下载 50%（512 KB / 1.0 MB）");
    expect(
      updateProgressText(
        progress({ stage: "installing", downloadedBytes: 1_048_576 }),
      ),
    ).toBe("下载完成，正在校验签名并安装…");
  });
});
