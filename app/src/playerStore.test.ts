// v1.0 ｜ 2026-12-06 ｜ playerStore 队列、播放模式、持久化与恢复测试

import { beforeEach, describe, expect, it, vi } from "vitest";

const invokeMock = vi.hoisted(() => vi.fn());

vi.mock("@tauri-apps/api/core", () => ({
  invoke: invokeMock,
  isTauri: () => false,
}));

import { useHistoryStore } from "./historyStore";
import { usePlayerStore, type PlayerTrack } from "./playerStore";

function makeTrack(id: string, overrides: Partial<PlayerTrack> = {}): PlayerTrack {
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
    ...overrides,
  };
}

function resetStore() {
  usePlayerStore.setState({
    queue: [],
    currentIndex: 0,
    isPlaying: false,
    isLoading: false,
    currentTime: 0,
    duration: 0,
    volume: 0.72,
    playMode: "repeat",
    error: null,
  });
}

beforeEach(() => {
  localStorage.clear();
  invokeMock.mockReset();
  useHistoryStore.setState({ entries: [] });
  resetStore();
});

describe("playerStore 队列操作", () => {
  it("追加歌曲时更新空队列时长并持久化会话", () => {
    const first = makeTrack("a", { durationSeconds: 120 });
    const second = makeTrack("b", { durationSeconds: 240 });

    usePlayerStore.getState().enqueueTracks([first, second]);

    const state = usePlayerStore.getState();
    expect(state.queue.map((track) => track.id)).toEqual(["a", "b"]);
    expect(state.duration).toBe(120);

    const persisted = JSON.parse(
      localStorage.getItem("bilimusic-player-session") ?? "null",
    );
    expect(persisted.queue).toHaveLength(2);
    expect(persisted.queue[0].streamUrl).toBe("");
  });

  it("插入下一首时保持当前歌曲位置", () => {
    usePlayerStore.setState({
      queue: [makeTrack("a"), makeTrack("b")],
      currentIndex: 0,
    });
    const inserted = makeTrack("next");

    return usePlayerStore.getState().enqueueNext(inserted).then((started) => {
      expect(started).toBe(false);
      expect(usePlayerStore.getState().queue.map((track) => track.id)).toEqual([
        "a",
        "next",
        "b",
      ]);
      expect(usePlayerStore.getState().currentIndex).toBe(0);
    });
  });

  it("移除当前歌曲前的歌曲时同步前移索引", () => {
    return usePlayerStore
      .getState()
      .removeTrackAt(0)
      .then(() => {
        expect(usePlayerStore.getState().queue).toHaveLength(0);
      })
      .then(() => {
        usePlayerStore.setState({
          queue: [makeTrack("a"), makeTrack("b")],
          currentIndex: 1,
        });
        return usePlayerStore.getState().removeTrackAt(0);
      })
      .then(() => {
        const state = usePlayerStore.getState();
        expect(state.queue.map((track) => track.id)).toEqual(["b"]);
        expect(state.currentIndex).toBe(0);
      });
  });

  it("移除正在播放的歌曲后停在下一首", async () => {
    usePlayerStore.setState({
      queue: [makeTrack("a"), makeTrack("b")],
      currentIndex: 0,
      isPlaying: true,
    });

    await usePlayerStore.getState().removeTrackAt(0);

    const state = usePlayerStore.getState();
    expect(state.queue.map((track) => track.id)).toEqual(["b"]);
    expect(state.currentIndex).toBe(0);
    expect(state.isPlaying).toBe(false);
  });

  it("编辑歌曲信息会更新队列并持久化", () => {
    usePlayerStore.setState({ queue: [makeTrack("a")] });

    usePlayerStore.getState().updateTrackMetadata("a", {
      title: "新标题",
      artist: "新歌手",
      album: "新专辑",
    });

    expect(usePlayerStore.getState().queue[0]).toMatchObject({
      title: "新标题",
      artist: "新歌手",
      album: "新专辑",
    });
  });
});

describe("playerStore 播放控制", () => {
  it("音量限制在 0 到 1 之间", () => {
    usePlayerStore.getState().setVolume(1.8);
    expect(usePlayerStore.getState().volume).toBe(1);

    usePlayerStore.getState().setVolume(-0.2);
    expect(usePlayerStore.getState().volume).toBe(0);
  });

  it("播放模式在顺序和随机之间切换", () => {
    expect(usePlayerStore.getState().playMode).toBe("repeat");
    usePlayerStore.getState().cyclePlayMode();
    expect(usePlayerStore.getState().playMode).toBe("shuffle");
    usePlayerStore.getState().cyclePlayMode();
    expect(usePlayerStore.getState().playMode).toBe("repeat");
  });

  it("拖动进度会限制在总时长内", () => {
    usePlayerStore.setState({ duration: 100 });

    usePlayerStore.getState().seek(140);
    expect(usePlayerStore.getState().currentTime).toBe(100);

    usePlayerStore.getState().seek(-10);
    expect(usePlayerStore.getState().currentTime).toBe(0);
  });

  it("播放本地歌曲时解析流地址并记录历史", async () => {
    invokeMock.mockResolvedValue([
      {
        album: "专辑",
        coverUrl: null,
        durationSeconds: 200,
        streamUrl: "http://127.0.0.1:9/media/a",
      },
    ]);

    await usePlayerStore.getState().playQueue([makeTrack("a")]);

    const state = usePlayerStore.getState();
    expect(state.queue[0].streamUrl).toBe("http://127.0.0.1:9/media/a");
    expect(state.queue[0].durationSeconds).toBe(200);
    expect(state.isPlaying).toBe(true);
    expect(state.currentIndex).toBe(0);
    expect(useHistoryStore.getState().entries[0]?.track.id).toBe("a");
    expect(invokeMock).toHaveBeenCalledWith("register_local_tracks", {
      paths: ["/music/a.mp3"],
    });
  });

  it("随机播放不会立即重复当前歌曲", async () => {
    usePlayerStore.setState({
      queue: [
        makeTrack("a", { streamUrl: "http://127.0.0.1:9/a" }),
        makeTrack("b", { streamUrl: "http://127.0.0.1:9/b" }),
      ],
      currentIndex: 0,
      playMode: "shuffle",
    });
    const random = vi
      .spyOn(Math, "random")
      .mockReturnValueOnce(0.1)
      .mockReturnValueOnce(0.9);

    await usePlayerStore.getState().next();

    expect(usePlayerStore.getState().currentIndex).toBe(1);
    random.mockRestore();
  });
});

describe("playerStore 会话恢复", () => {
  it("过滤无效条目、丢弃临时封面并恢复进度", async () => {
    localStorage.setItem(
      "bilimusic-player-session",
      JSON.stringify({
        version: 1,
        queue: [
          {
            ...makeTrack("a"),
            coverUrl: "http://127.0.0.1:1234/covers/a",
          },
          { ...makeTrack("b"), streamUrl: "" },
          { id: "broken", title: "坏条目", source: "local" },
        ],
        currentIndex: 1,
        volume: 1.5,
        playMode: "shuffle",
        savedAt: 1,
      }),
    );
    localStorage.setItem(
      "bilimusic-player-progress",
      JSON.stringify({
        version: 1,
        trackId: "b",
        currentTime: 30,
        duration: 100,
        savedAt: 1,
      }),
    );

    vi.resetModules();
    const restored = await import("./playerStore");
    const state = restored.usePlayerStore.getState();

    expect(state.queue.map((track) => track.id)).toEqual(["a", "b"]);
    expect(state.queue[0].coverUrl).toBeNull();
    expect(state.currentIndex).toBe(1);
    expect(state.currentTime).toBe(30);
    expect(state.duration).toBe(100);
    expect(state.volume).toBe(1);
    expect(state.playMode).toBe("shuffle");
  });
});