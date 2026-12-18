// @vitest-environment jsdom
// v1.0 ｜ 2026-12-18 ｜ 收藏夹批量下载先弹确认弹窗：取消不入队，确认后才加入下载队列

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
vi.mock("../downloadActions", () => ({
  startTrackDownload: mocks.startTrackDownload,
}));
vi.mock("../playerStore", () => ({
  usePlayerStore: (selector: (state: Record<string, unknown>) => unknown) =>
    selector({ playQueue: vi.fn(), isPlaying: false, queue: [], currentIndex: -1 }),
}));

import { FavoritesView } from "./FavoritesView";
import type { BiliAccount } from "../types";

const account: BiliAccount = {
  isLoggedIn: true,
  mid: 123,
  name: "测试账号",
  avatarUrl: "",
  level: 5,
  vipStatus: 0,
  vipType: 0,
  vipLabel: "",
  isSeniorMember: 0,
};

const folder = {
  id: 101,
  title: "我的收藏",
  coverUrl: "",
  sourceCoverUrl: "",
  mediaCount: 2,
  playCount: 10,
};

function favoritePage() {
  return {
    folderId: folder.id,
    folderTitle: folder.title,
    mediaCount: folder.mediaCount,
    playCount: folder.playCount,
    page: 1,
    pageSize: 20,
    hasMore: false,
    items: [
      {
        aid: 1011,
        bvid: "BV1011",
        title: "第一首收藏视频",
        artist: "测试 UP 主",
        coverUrl: "",
        sourceCoverUrl: "",
        durationSeconds: 180,
        partCount: 1,
        firstCid: 101100,
        description: "",
      },
      {
        aid: 1012,
        bvid: "BV1012",
        title: "第二首收藏视频",
        artist: "测试 UP 主",
        coverUrl: "",
        sourceCoverUrl: "",
        durationSeconds: 200,
        partCount: 1,
        firstCid: 101200,
        description: "",
      },
    ],
  };
}

function renderView(notify = vi.fn()) {
  render(
    <FavoritesView account={account} onOpenAccount={() => {}} onNotify={notify} />,
  );
  return notify;
}

async function openFolder() {
  const notify = renderView();
  fireEvent.click(await screen.findByRole("button", { name: /我的收藏/ }));
  await screen.findByText("第一首收藏视频");
  return notify;
}

async function expectDialogGone(name: string) {
  await waitFor(() => expect(screen.queryByRole("dialog", { name })).toBeNull());
}

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  mocks.startTrackDownload.mockResolvedValue(undefined);
  mocks.invoke.mockImplementation((command: string) => {
    if (command === "get_cached_bilibili_favorite_folders") {
      return Promise.resolve({ folders: [folder], cachedAt: Date.now() });
    }
    if (command === "get_bilibili_favorite_folders") return Promise.resolve([folder]);
    if (command === "get_cached_bilibili_favorite_items") {
      return Promise.resolve({ page: favoritePage(), cachedAt: Date.now() });
    }
    if (command === "get_bilibili_favorite_items") return Promise.resolve(favoritePage());
    return Promise.resolve(null);
  });
});

afterEach(() => {
  cleanup();
});

describe("收藏夹批量下载确认", () => {
  it("全部下载先弹确认，取消不入队，确认后才入队", async () => {
    await openFolder();

    fireEvent.click(screen.getByRole("button", { name: "全部下载" }));
    const dialog = await screen.findByRole("dialog", { name: "下载收藏夹全部视频？" });
    expect(
      within(dialog).getByText(/将把收藏夹「我的收藏」中的 2 个视频加入下载队列/),
    ).toBeTruthy();
    expect(mocks.startTrackDownload).not.toHaveBeenCalled();

    fireEvent.click(within(dialog).getByRole("button", { name: "取消" }));
    await expectDialogGone("下载收藏夹全部视频？");
    expect(mocks.startTrackDownload).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "全部下载" }));
    const reopened = await screen.findByRole("dialog", { name: "下载收藏夹全部视频？" });
    fireEvent.click(within(reopened).getByRole("button", { name: "开始下载" }));

    await waitFor(() => expect(mocks.startTrackDownload).toHaveBeenCalledTimes(2));
    expect(mocks.startTrackDownload.mock.calls[0][0].title).toBe("第一首收藏视频");
    expect(mocks.startTrackDownload.mock.calls[1][0].title).toBe("第二首收藏视频");
  });

  it("下载所选也要先确认，取消后保留勾选且不入队", async () => {
    await openFolder();

    fireEvent.click(screen.getByRole("button", { name: "歌曲管理" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "选择 第一首收藏视频" }));

    fireEvent.click(screen.getByRole("button", { name: "下载所选" }));
    const dialog = await screen.findByRole("dialog", { name: "下载选中的视频？" });
    expect(
      within(dialog).getByText(/「我的收藏」中选中的 1 个视频加入下载队列/),
    ).toBeTruthy();
    expect(mocks.startTrackDownload).not.toHaveBeenCalled();

    fireEvent.click(within(dialog).getByRole("button", { name: "取消" }));
    await expectDialogGone("下载选中的视频？");
    expect(mocks.startTrackDownload).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "下载所选" }));
    const reopened = await screen.findByRole("dialog", { name: "下载选中的视频？" });
    fireEvent.click(within(reopened).getByRole("button", { name: "开始下载" }));

    await waitFor(() => expect(mocks.startTrackDownload).toHaveBeenCalledTimes(1));
    expect(mocks.startTrackDownload.mock.calls[0][0].title).toBe("第一首收藏视频");
  });
});
