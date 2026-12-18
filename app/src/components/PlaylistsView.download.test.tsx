// @vitest-environment jsdom
// v1.0 ｜ 2026-12-18 ｜ 歌单批量下载先弹确认弹窗：取消不入队，确认后才加入下载队列

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";

const mocks = vi.hoisted(() => ({
  invoke: vi.fn(),
  openSongMenu: vi.fn(),
  openPlaylistMenu: vi.fn(),
  startTrackDownload: vi.fn(),
}));

vi.mock("@tauri-apps/api/core", () => ({ invoke: mocks.invoke }));
vi.mock("./SongContextMenu", () => ({
  useSongContextMenu: () => ({ openSongMenu: mocks.openSongMenu }),
  usePlaylistContextMenu: () => ({ openPlaylistMenu: mocks.openPlaylistMenu }),
}));
vi.mock("../downloadActions", () => ({
  startTrackDownload: mocks.startTrackDownload,
}));
vi.mock("../playerStore", () => ({
  usePlayerStore: (selector: (state: Record<string, unknown>) => unknown) =>
    selector({ playQueue: vi.fn(), isPlaying: false, queue: [], currentIndex: -1 }),
}));

import { usePlaylistStore, type MusicPlaylist, type PlaylistTrack } from "../playlistStore";
import { PlaylistsView } from "./PlaylistsView";

const tracks: PlaylistTrack[] = [
  {
    id: "local:one",
    title: "第一首歌",
    artist: "测试歌手",
    album: null,
    coverUrl: null,
    sourceCoverUrl: null,
    durationSeconds: 180,
    source: "local",
    localPath: "D:\\Music\\one.flac",
    bilibili: null,
  },
  {
    id: "local:two",
    title: "第二首歌",
    artist: "测试歌手",
    album: null,
    coverUrl: null,
    sourceCoverUrl: null,
    durationSeconds: 200,
    source: "local",
    localPath: "D:\\Music\\two.flac",
    bilibili: null,
  },
];

const playlist: MusicPlaylist = {
  id: "playlist:download-confirm",
  title: "夜跑歌单",
  description: "",
  coverUrl: null,
  tracks,
  playCount: 0,
  createdAt: 0,
  updatedAt: 0,
};

function renderDetail(notify = vi.fn()) {
  render(
    <PlaylistsView
      onNotify={notify}
      onImportFromFavorites={() => {}}
      initialPlaylistId={playlist.id}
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
  usePlaylistStore.setState({ playlists: [playlist] });
  mocks.startTrackDownload.mockResolvedValue(undefined);
});

afterEach(() => {
  cleanup();
});

describe("歌单批量下载确认", () => {
  it("全部下载先弹确认，取消不入队，确认后才入队", async () => {
    renderDetail();

    fireEvent.click(screen.getByRole("button", { name: "全部下载" }));
    const dialog = await screen.findByRole("dialog", { name: "下载歌单全部歌曲？" });
    expect(
      within(dialog).getByText(/将把「夜跑歌单」中的 2 首音乐全部加入下载队列/),
    ).toBeTruthy();
    expect(mocks.startTrackDownload).not.toHaveBeenCalled();

    fireEvent.click(within(dialog).getByRole("button", { name: "取消" }));
    await expectDialogGone("下载歌单全部歌曲？");
    expect(mocks.startTrackDownload).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "全部下载" }));
    const reopened = await screen.findByRole("dialog", { name: "下载歌单全部歌曲？" });
    fireEvent.click(within(reopened).getByRole("button", { name: "开始下载" }));

    await waitFor(() => expect(mocks.startTrackDownload).toHaveBeenCalledTimes(2));
    expect(mocks.startTrackDownload.mock.calls[0][0].title).toBe("第一首歌");
    expect(mocks.startTrackDownload.mock.calls[1][0].title).toBe("第二首歌");
  });

  it("下载选中也要先确认，取消后保留勾选且不入队", async () => {
    renderDetail();

    fireEvent.click(screen.getByRole("button", { name: "歌曲管理" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "选择 第一首歌" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "选择 第二首歌" }));

    fireEvent.click(screen.getByRole("button", { name: "下载选中 (2)" }));
    const dialog = await screen.findByRole("dialog", { name: "下载选中的歌曲？" });
    expect(
      within(dialog).getByText(/将从「夜跑歌单」中把选中的 2 首音乐加入下载队列/),
    ).toBeTruthy();
    expect(mocks.startTrackDownload).not.toHaveBeenCalled();

    fireEvent.click(within(dialog).getByRole("button", { name: "取消" }));
    await expectDialogGone("下载选中的歌曲？");
    expect(mocks.startTrackDownload).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "下载选中 (2)" })).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "下载选中 (2)" }));
    const reopened = await screen.findByRole("dialog", { name: "下载选中的歌曲？" });
    fireEvent.click(within(reopened).getByRole("button", { name: "开始下载" }));

    await waitFor(() => expect(mocks.startTrackDownload).toHaveBeenCalledTimes(2));
  });
});
