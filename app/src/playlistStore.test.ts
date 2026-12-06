import { beforeEach, describe, expect, it } from "vitest";
import type { PlayerTrack } from "./playerStore";
import {
  LIKED_PLAYLIST_ID,
  usePlaylistStore,
  type MusicPlaylist,
} from "./playlistStore";

function track(id: string): PlayerTrack {
  return {
    id,
    title: `歌曲 ${id}`,
    artist: "测试艺人",
    album: null,
    coverUrl: null,
    streamUrl: "",
    durationSeconds: 180,
    source: "local",
    localPath: `/music/${id}.mp3`,
  };
}

function resetStore(playlists: MusicPlaylist[] = []) {
  usePlaylistStore.setState({ playlists });
}

describe("playlistStore", () => {
  beforeEach(() => resetStore());

  it("创建歌单时处理重名并去重添加歌曲", () => {
    const first = usePlaylistStore.getState().createPlaylist({ title: "夜间循环" });
    const second = usePlaylistStore.getState().createPlaylist({ title: "夜间循环" });
    expect(second.title).toBe("夜间循环 2");

    const added = usePlaylistStore
      .getState()
      .addTracks(first.id, [track("a"), track("b"), track("a")]);
    expect(added).toBe(2);

    const playlist = usePlaylistStore
      .getState()
      .playlists.find((item) => item.id === first.id);
    expect(playlist?.tracks.map((item) => item.id)).toEqual(["a", "b"]);
  });

  it("爱心写入和移除系统歌单", () => {
    expect(usePlaylistStore.getState().toggleTrackLike(track("liked"))).toBe(true);

    const liked = usePlaylistStore
      .getState()
      .playlists.find((item) => item.id === LIKED_PLAYLIST_ID);
    expect(liked?.tracks.map((item) => item.id)).toEqual(["liked"]);

    expect(usePlaylistStore.getState().toggleTrackLike(track("liked"))).toBe(false);
    const after = usePlaylistStore
      .getState()
      .playlists.find((item) => item.id === LIKED_PLAYLIST_ID);
    expect(after?.tracks).toEqual([]);
  });

  it("拖动排序会移动目标歌曲", () => {
    const playlist = usePlaylistStore.getState().createPlaylist({ title: "排序" });
    usePlaylistStore
      .getState()
      .addTracks(playlist.id, [track("a"), track("b"), track("c")]);

    usePlaylistStore.getState().reorderTracks(playlist.id, "a", "c");

    const updated = usePlaylistStore
      .getState()
      .playlists.find((item) => item.id === playlist.id);
    expect(updated?.tracks.map((item) => item.id)).toEqual(["b", "c", "a"]);
  });
});