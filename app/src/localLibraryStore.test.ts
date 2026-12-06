// @vitest-environment jsdom
// v1.0 ｜ 2026-12-06 ｜ 本地曲库追加下载歌曲的去重测试

import { beforeEach, describe, expect, it } from "vitest";
import {
  DOWNLOADED_LIBRARY_FOLDER_ID,
  useLocalMusicStore,
} from "./localLibraryStore";
import type { PlayerTrack } from "./playerStore";

function track(id: string, title: string): PlayerTrack {
  return {
    id,
    title,
    artist: "测试歌手",
    album: "下载内容",
    coverUrl: null,
    streamUrl: "http://127.0.0.1/media/test.mp3",
    durationSeconds: 180,
    source: "local",
    localPath: `C:\\Music\\${title}.mp3`,
  };
}

beforeEach(() => {
  localStorage.clear();
  useLocalMusicStore.setState({ folders: [] });
});

describe("localLibraryStore", () => {
  it("下载歌曲追加到同一本地文件夹并去重", () => {
    const store = useLocalMusicStore.getState();
    expect(
      store.addTracksToLibrary(DOWNLOADED_LIBRARY_FOLDER_ID, "下载内容", [
        track("download:1", "夜曲"),
      ]),
    ).toBe(1);
    expect(useLocalMusicStore.getState().folders[0]?.title).toBe("下载内容");

    expect(
      useLocalMusicStore.getState().addTracksToLibrary(
        DOWNLOADED_LIBRARY_FOLDER_ID,
        "下载内容",
        [track("download:1", "夜曲")],
      ),
    ).toBe(0);
    expect(useLocalMusicStore.getState().folders[0]?.tracks).toHaveLength(1);

    expect(
      useLocalMusicStore.getState().addTracksToLibrary(
        DOWNLOADED_LIBRARY_FOLDER_ID,
        "下载内容",
        [track("download:2", "晴天")],
      ),
    ).toBe(1);
    expect(useLocalMusicStore.getState().folders[0]?.tracks).toHaveLength(2);
    expect(useLocalMusicStore.getState().folders).toHaveLength(1);
  });
});
