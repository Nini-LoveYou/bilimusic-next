// @vitest-environment jsdom
// v1.0 ｜ 2026-12-18 ｜ B站搜索多选下载先弹确认弹窗：取消不入队，确认后才加入下载队列

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";

const mocks = vi.hoisted(() => ({
  invoke: vi.fn(),
  openSongMenu: vi.fn(),
  startTrackDownload: vi.fn(),
}));

vi.mock("@tauri-apps/api/core", () => ({ invoke: mocks.invoke }));
vi.mock("./SongContextMenu", () => ({
  useSongContextMenu: () => ({ openSongMenu: mocks.openSongMenu }),
}));
vi.mock("./TrackActions", () => ({ TrackActions: () => null }));
vi.mock("./PlaylistPickerDialog", () => ({ PlaylistPickerDialog: () => null }));
vi.mock("../downloadActions", () => ({
  startTrackDownload: mocks.startTrackDownload,
}));
vi.mock("../playerStore", () => ({
  usePlayerStore: (selector: (state: Record<string, unknown>) => unknown) =>
    selector({ playQueue: vi.fn(), queue: [], currentIndex: -1 }),
}));

import {
  clearBiliSearchSession,
  writeBiliSearchSession,
  type BiliSearchItem,
} from "../bilibiliSearchSession";
import { BilibiliView } from "./BilibiliView";

const items: BiliSearchItem[] = [
  {
    bvid: "BV1download0001",
    title: "第一首搜索结果",
    artist: "测试 UP 主",
    coverUrl: "",
    sourceCoverUrl: "",
    durationSeconds: 180,
    playCount: 10,
    description: "",
    category: "音乐",
  },
  {
    bvid: "BV1download0002",
    title: "第二首搜索结果",
    artist: "测试 UP 主",
    coverUrl: "",
    sourceCoverUrl: "",
    durationSeconds: 200,
    playCount: 20,
    description: "",
    category: "音乐",
  },
];

function videoFor(bvid: string) {
  const item = items.find((entry) => entry.bvid === bvid);
  if (!item) return null;
  return {
    bvid,
    aid: bvid === items[0].bvid ? 2001 : 2002,
    title: item.title,
    artist: item.artist,
    coverUrl: "",
    sourceCoverUrl: "",
    description: "",
    playCount: item.playCount,
    parts: [
      {
        cid: bvid === items[0].bvid ? 201001 : 202001,
        page: 1,
        title: item.title,
        durationSeconds: item.durationSeconds,
      },
    ],
  };
}

function renderSelectedResults(notify = vi.fn()) {
  writeBiliSearchSession({
    keyword: "测试",
    results: items,
    total: items.length,
    hasSearched: true,
    searchMode: "music",
    searchError: "",
    page: 1,
    hasMore: false,
    selectedBvid: "",
    selectedVideo: null,
    selectMode: true,
    selectedBvids: items.map((item) => item.bvid),
    lastPlayed: null,
  });
  render(
    <BilibiliView
      searchRequest={{ query: "", requestId: 0 }}
      account={null}
      onNotify={notify}
      onOpenAccount={() => {}}
    />,
  );
  return notify;
}

async function expectDialogGone(name: string) {
  await waitFor(() => expect(screen.queryByRole("dialog", { name })).toBeNull());
}

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  clearBiliSearchSession();
  mocks.startTrackDownload.mockResolvedValue(undefined);
  mocks.invoke.mockImplementation((command: string, args?: Record<string, unknown>) => {
    if (command === "get_bilibili_parts") {
      return Promise.resolve(videoFor(String(args?.bvid)));
    }
    return Promise.resolve(null);
  });
});

afterEach(() => {
  cleanup();
  clearBiliSearchSession();
});

describe("B站搜索多选下载确认", () => {
  it("下载所选先弹确认，取消不入队，确认后才入队", async () => {
    renderSelectedResults();
    expect(screen.getByText("已选 2 / 2")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "下载所选" }));
    const dialog = await screen.findByRole("dialog", { name: "下载所选视频？" });
    expect(within(dialog).getByText(/将把选中的 2 个视频加入下载队列/)).toBeTruthy();
    expect(mocks.startTrackDownload).not.toHaveBeenCalled();
    expect(mocks.invoke).not.toHaveBeenCalledWith("get_bilibili_parts", expect.anything());

    fireEvent.click(within(dialog).getByRole("button", { name: "取消" }));
    await expectDialogGone("下载所选视频？");
    expect(mocks.startTrackDownload).not.toHaveBeenCalled();
    expect(screen.getByText("已选 2 / 2")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "下载所选" }));
    const reopened = await screen.findByRole("dialog", { name: "下载所选视频？" });
    expect(mocks.startTrackDownload).not.toHaveBeenCalled();
    fireEvent.click(within(reopened).getByRole("button", { name: "开始下载" }));

    await waitFor(() => expect(mocks.startTrackDownload).toHaveBeenCalledTimes(2));
    expect(mocks.startTrackDownload.mock.calls[0][0].title).toBe("第一首搜索结果");
    expect(mocks.startTrackDownload.mock.calls[1][0].title).toBe("第二首搜索结果");
  });
});
