// @vitest-environment jsdom
// v1.0 ｜ 2026-12-18 ｜ 收藏夹列表与详情各有滚动位置：详情从顶部开始，返回恢复列表位置

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

const mocks = vi.hoisted(() => ({
  invoke: vi.fn(),
  openSongMenu: vi.fn(),
}));

vi.mock("@tauri-apps/api/core", () => ({ invoke: mocks.invoke }));
vi.mock("./SongContextMenu", () => ({
  useSongContextMenu: () => ({ openSongMenu: mocks.openSongMenu }),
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

const folders = [
  {
    id: 101,
    title: "顶上的收藏夹",
    coverUrl: "",
    sourceCoverUrl: "",
    mediaCount: 1,
    playCount: 10,
  },
  {
    id: 102,
    title: "底下的收藏夹",
    coverUrl: "",
    sourceCoverUrl: "",
    mediaCount: 1,
    playCount: 20,
  },
];

function pageFor(folderId: number) {
  const folder = folders.find((item) => item.id === folderId) ?? folders[0];
  return {
    folderId: folder.id,
    folderTitle: folder.title,
    mediaCount: 1,
    playCount: folder.playCount,
    page: 1,
    pageSize: 20,
    hasMore: false,
    items: [
      {
        aid: folderId * 10,
        bvid: `BV${folderId}`,
        title: `收藏夹 ${folderId} 的歌曲`,
        artist: "测试 UP 主",
        coverUrl: "",
        sourceCoverUrl: "",
        durationSeconds: 180,
        partCount: 1,
        firstCid: folderId * 100,
        description: "",
      },
    ],
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.invoke.mockImplementation((command: string, args?: Record<string, unknown>) => {
    if (command === "get_cached_bilibili_favorite_folders") {
      return Promise.resolve({ folders, cachedAt: Date.now() });
    }
    if (command === "get_bilibili_favorite_folders") return Promise.resolve(folders);
    if (command === "get_cached_bilibili_favorite_items") {
      return Promise.resolve({
        page: pageFor(Number(args?.mediaId)),
        cachedAt: Date.now(),
      });
    }
    if (command === "get_bilibili_favorite_items") {
      return Promise.resolve(pageFor(Number(args?.mediaId)));
    }
    return Promise.resolve(null);
  });
});

afterEach(() => {
  cleanup();
});

function currentView(container: HTMLElement) {
  const view = container.querySelector<HTMLElement>('.view[data-panel="favorites"]');
  if (!view) throw new Error("没有找到收藏夹视图");
  return view;
}

async function openBottomFolder() {
  const { container } = render(
    <FavoritesView account={account} onOpenAccount={() => {}} onNotify={() => {}} />,
  );
  const folderButton = await screen.findByRole("button", { name: /底下的收藏夹/ });
  const listView = currentView(container);
  return { container, folderButton, listView };
}

describe("B站收藏夹滚动位置", () => {
  it("列表滚到底部时进入收藏夹详情，详情从顶部开始", async () => {
    const { container, folderButton, listView } = await openBottomFolder();
    listView.scrollTop = 640;

    fireEvent.click(folderButton);
    await screen.findByText("收藏夹 102 的歌曲");

    const detailView = currentView(container);
    expect(screen.getByRole("button", { name: "返回收藏夹列表" })).toBeTruthy();
    expect(detailView).not.toBe(listView);
    expect(detailView.scrollTop).toBe(0);
  });

  it("详情停在顶部返回时，回到列表进入前的位置", async () => {
    const { container, folderButton, listView } = await openBottomFolder();
    listView.scrollTop = 512;

    fireEvent.click(folderButton);
    await screen.findByText("收藏夹 102 的歌曲");
    expect(currentView(container).scrollTop).toBe(0);

    fireEvent.click(screen.getByRole("button", { name: "返回收藏夹列表" }));
    await screen.findByRole("heading", { name: "B站收藏夹" });
    expect(currentView(container).scrollTop).toBe(512);
  });

  it("详情滚到最底下再返回，仍回到列表进入前的位置而不是底部", async () => {
    const { container, folderButton, listView } = await openBottomFolder();
    listView.scrollTop = 640;

    fireEvent.click(folderButton);
    await screen.findByText("收藏夹 102 的歌曲");
    const detailView = currentView(container);
    detailView.scrollTop = 999;

    fireEvent.click(screen.getByRole("button", { name: "返回收藏夹列表" }));
    await waitFor(() =>
      expect(screen.getByRole("heading", { name: "B站收藏夹" })).toBeTruthy(),
    );
    expect(currentView(container).scrollTop).toBe(640);
  });
});
