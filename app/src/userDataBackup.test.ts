// @vitest-environment jsdom
// v1.0 ｜ 2026-12-18 ｜ 用户数据 JSON 备份：导出脱敏、导入校验、本地曲目回绑与设置应用

import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  invoke: vi.fn(),
  save: vi.fn(),
  open: vi.fn(),
  downloadSettings: {
    fileNameRule: "artist-title",
    deleteLocalFileOnRemove: false,
  },
}));

vi.mock("@tauri-apps/api/core", () => ({ invoke: mocks.invoke }));
vi.mock("@tauri-apps/plugin-dialog", () => ({
  save: mocks.save,
  open: mocks.open,
}));

import {
  applyUserDataBackup,
  buildUserDataBackup,
  defaultUserDataBackupFileName,
  exportUserDataBackupToFile,
  MAX_USER_DATA_BYTES,
  parseUserDataBackup,
  readUserDataBackupFromFile,
  serializeUserDataBackup,
  summarizeUserDataBackup,
  type UserDataBackup,
} from "./userDataBackup";
import { useHistoryStore } from "./historyStore";
import { useLocalMusicStore, type LocalMusicFolder } from "./localLibraryStore";
import {
  LIKED_PLAYLIST_ID,
  usePlaylistStore,
  type MusicPlaylist,
  type PlaylistTrack,
} from "./playlistStore";
import { readShortcutBindings, writeShortcutBindings } from "./shortcuts";

function localTrack(overrides: Partial<PlaylistTrack> = {}): PlaylistTrack {
  return {
    id: "local:aaa",
    title: "夜曲",
    artist: "周杰伦",
    album: "十一月的萧邦",
    coverUrl: "http://127.0.0.1:4321/covers/a/card",
    sourceCoverUrl: "http://localhost:4321/covers/a/card",
    durationSeconds: 227,
    source: "local",
    localPath: "C:\\Users\\nini\\Music\\夜曲.flac",
    bilibili: null,
    ...overrides,
  };
}

function biliTrack(overrides: Partial<PlaylistTrack> = {}): PlaylistTrack {
  return {
    id: "bilibili:BV1xx411c7mD:123",
    title: "晴天",
    artist: "周杰伦",
    album: "叶惠美",
    coverUrl: "http://127.0.0.1:4321/covers/b/card",
    sourceCoverUrl: "https://i0.hdslb.com/bfs/archive/a.jpg",
    durationSeconds: 269,
    source: "bilibili",
    localPath: null,
    bilibili: { bvid: "BV1xx411c7mD", cid: 123 },
    ...overrides,
  };
}

function playlist(overrides: Partial<MusicPlaylist> = {}): MusicPlaylist {
  const now = 1_700_000_000_000;
  return {
    id: "playlist:one",
    title: "通勤",
    description: "路上的歌",
    coverUrl: null,
    tracks: [],
    playCount: 0,
    createdAt: now,
    updatedAt: now,
    hidden: false,
    ...overrides,
  };
}

function backupSkeleton(overrides: Partial<UserDataBackup> = {}): UserDataBackup {
  return {
    app: "BiliMusic Next",
    kind: "user-data",
    schemaVersion: 1,
    exportedAt: "2026-12-18T08:00:00.000Z",
    playlists: [],
    history: [],
    settings: {},
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  document.documentElement.dataset.theme = "";
  delete document.documentElement.dataset.fontScale;
  document.documentElement.style.removeProperty("--accent-hue");
  document.documentElement.style.removeProperty("--accent-light");
  usePlaylistStore.setState({ playlists: [] });
  useHistoryStore.setState({ entries: [] });
  useLocalMusicStore.setState({ folders: [] });
  localStorage.clear();

  mocks.downloadSettings = {
    fileNameRule: "artist-title",
    deleteLocalFileOnRemove: false,
  };
  mocks.save.mockResolvedValue("D:\\Backup\\bilimusic");
  mocks.open.mockResolvedValue("D:\\Backup\\bilimusic-backup.json");
  mocks.invoke.mockImplementation(
    (command: string, args?: Record<string, unknown>) => {
      if (command === "get_download_settings") {
        return Promise.resolve({ ...mocks.downloadSettings });
      }
      if (command === "write_user_data_file") {
        return Promise.resolve(args?.path);
      }
      if (command === "write_user_data_auto_backup") {
        return Promise.resolve("C:\\data\\backups\\auto.json");
      }
      if (command === "read_user_data_file") {
        return Promise.resolve(typeof args?.contents === "string" ? args.contents : "{}");
      }
      return Promise.resolve(null);
    },
  );
});

describe("userDataBackup 导出", () => {
  it("导出歌单、历史和设置时剥离本机路径与 loopback 封面，并保留可用字段", async () => {
    localStorage.setItem("bilimusic-theme", "dark");
    localStorage.setItem("bilimusic-font-scale", "large");
    localStorage.setItem("bilimusic-accent-hue", "282");
    localStorage.setItem("music-quality", "30280");
    localStorage.setItem("bilimusic-clipboard-watch", "off");
    localStorage.setItem("bilimusic-island-side", "right");
    writeShortcutBindings({ ...readShortcutBindings(), next: "KeyJ" });
    mocks.downloadSettings = {
      fileNameRule: "title-artist",
      deleteLocalFileOnRemove: true,
    };

    const liked = playlist({
      id: LIKED_PLAYLIST_ID,
      title: "我喜欢的音乐",
      tracks: [biliTrack()],
    });
    const custom = playlist({
      id: "playlist:custom",
      coverUrl: "data:image/jpeg;base64,AAAA",
      tracks: [localTrack(), biliTrack({ id: "bilibili:BV2xx411c7mD:9", title: "稻香" })],
    });
    usePlaylistStore.setState({ playlists: [liked, custom] });
    useHistoryStore.setState({
      entries: [
        { id: "history:1", playedAt: 1_700_000_000_000, track: localTrack() },
        { id: "history:2", playedAt: 1_700_000_000_100, track: biliTrack() },
      ],
    });

    const backup = await buildUserDataBackup();
    const text = serializeUserDataBackup(backup);

    expect(backup.app).toBe("BiliMusic Next");
    expect(backup.kind).toBe("user-data");
    expect(backup.schemaVersion).toBe(1);
    expect(Number.isNaN(Date.parse(backup.exportedAt))).toBe(false);
    expect(text).not.toContain("Users\\\\nini");
    expect(text).not.toContain("夜曲.flac");
    expect(text).not.toContain("127.0.0.1");
    expect(text).not.toContain("localhost");

    const exportedLocal = backup.playlists[1].tracks[0];
    expect(exportedLocal.localPath).toBeNull();
    expect(exportedLocal.coverUrl).toBeNull();
    expect(exportedLocal.sourceCoverUrl).toBeNull();
    expect(exportedLocal.id).toBe("local:aaa");

    const exportedBili = backup.playlists[0].tracks[0];
    expect(exportedBili.coverUrl).toBeNull();
    expect(exportedBili.sourceCoverUrl).toBe(
      "https://i0.hdslb.com/bfs/archive/a.jpg",
    );
    expect(exportedBili.bilibili).toEqual({ bvid: "BV1xx411c7mD", cid: 123 });
    expect(backup.playlists[1].coverUrl).toBe("data:image/jpeg;base64,AAAA");
    expect(backup.history[0].track.localPath).toBeNull();

    expect(backup.settings).toMatchObject({
      theme: "dark",
      fontScale: "large",
      accentHue: 282,
      qualityId: 30280,
      clipboardWatch: false,
      islandSide: "right",
      downloadFileNameRule: "title-artist",
      downloadDeleteLocalFileOnRemove: true,
    });
    expect(backup.settings.shortcuts?.next).toBe("KeyJ");
    expect(summarizeUserDataBackup(backup)).toMatchObject({
      playlists: 2,
      tracks: 3,
      historyEntries: 2,
      settings: 9,
    });
  });

  it("导出的备份可以原样解析往返", async () => {
    localStorage.setItem("bilimusic-theme", "dark");
    usePlaylistStore.setState({
      playlists: [playlist({ tracks: [biliTrack(), localTrack()] })],
    });
    useHistoryStore.setState({
      entries: [{ id: "history:1", playedAt: 1_700_000_000_000, track: biliTrack() }],
    });

    const backup = await buildUserDataBackup();
    const parsed = parseUserDataBackup(serializeUserDataBackup(backup));

    expect(parsed).toEqual(backup);
  });

  it("通过保存对话框写出文件时自动补 .json 后缀，取消则不写文件", async () => {
    expect(defaultUserDataBackupFileName(new Date(2026, 11, 18, 9, 5, 7))).toBe(
      "bilimusic-backup-20261218-090507.json",
    );
    usePlaylistStore.setState({ playlists: [playlist({ tracks: [biliTrack()] })] });

    const written = await exportUserDataBackupToFile();
    expect(written).toBe("D:\\Backup\\bilimusic.json");
    expect(mocks.save).toHaveBeenCalledWith(
      expect.objectContaining({
        title: "导出数据备份",
        defaultPath: expect.stringMatching(/^bilimusic-backup-\d{8}-\d{6}\.json$/),
        filters: [{ name: "BiliMusic 数据备份", extensions: ["json"] }],
      }),
    );
    const writeCall = mocks.invoke.mock.calls.find(
      ([command]) => command === "write_user_data_file",
    );
    expect(writeCall?.[1]).toMatchObject({ path: "D:\\Backup\\bilimusic.json" });
    const contents = JSON.parse(String(writeCall?.[1]?.contents)) as UserDataBackup;
    expect(contents.playlists[0].tracks[0].id).toBe("bilibili:BV1xx411c7mD:123");
    expect(contents.playlists[0].tracks[0].localPath).toBeNull();

    mocks.save.mockResolvedValueOnce(null);
    expect(await exportUserDataBackupToFile()).toBeNull();
    expect(
      mocks.invoke.mock.calls.filter(([command]) => command === "write_user_data_file"),
    ).toHaveLength(1);

    mocks.save.mockResolvedValueOnce("D:\\Backup\\already.JSON");
    expect(await exportUserDataBackupToFile()).toBe("D:\\Backup\\already.JSON");
  });
});

describe("userDataBackup 解析与校验", () => {
  it("读取备份文件走打开对话框，取消返回 null，成功则返回解析结果", async () => {
    const valid = backupSkeleton({
      // 解析时会把 loopback 封面地址清掉，用已清洗的值作为期望。
      playlists: [playlist({ tracks: [biliTrack({ coverUrl: null })] })],
    });
    mocks.invoke.mockImplementation((command: string) => {
      if (command === "read_user_data_file") {
        return Promise.resolve(JSON.stringify(valid));
      }
      return Promise.resolve(null);
    });

    const parsed = await readUserDataBackupFromFile();
    expect(parsed).toEqual(valid);
    expect(mocks.open).toHaveBeenCalledWith(
      expect.objectContaining({ multiple: false, directory: false }),
    );
    expect(mocks.invoke).toHaveBeenCalledWith("read_user_data_file", {
      path: "D:\\Backup\\bilimusic-backup.json",
    });

    mocks.open.mockResolvedValueOnce(null);
    expect(await readUserDataBackupFromFile()).toBeNull();
  });

  it("拒绝非 JSON、非本应用、未知版本和缺失容器的备份", () => {
    expect(() => parseUserDataBackup("{")).toThrow("不是有效的 JSON");
    expect(() => parseUserDataBackup(JSON.stringify(backupSkeleton({ app: "Other" as never })))).toThrow(
      "不是 BiliMusic Next 的数据备份文件",
    );
    expect(() =>
      parseUserDataBackup(JSON.stringify({ ...backupSkeleton(), schemaVersion: 2 })),
    ).toThrow("更新版本");
    expect(() =>
      parseUserDataBackup(JSON.stringify({ ...backupSkeleton(), schemaVersion: 0 })),
    ).toThrow("版本无效");
    expect(() =>
      parseUserDataBackup(JSON.stringify({ ...backupSkeleton(), playlists: undefined })),
    ).toThrow("缺少歌单数据");
    expect(() =>
      parseUserDataBackup(JSON.stringify({ ...backupSkeleton(), history: {} })),
    ).toThrow("缺少播放历史数据");
    expect(() =>
      parseUserDataBackup(JSON.stringify({ ...backupSkeleton(), settings: [] })),
    ).toThrow("缺少设置数据");
    expect(() =>
      parseUserDataBackup(
        JSON.stringify(backupSkeleton({ playlists: [{ id: "p1", title: "通勤" } as never] })),
      ),
    ).toThrow("第 1 个歌单缺少曲目列表");
  });

  it("整包拒绝格式损坏或标识重复的歌单与历史条目", () => {
    const badSource = backupSkeleton({
      playlists: [
        playlist({
          tracks: [
            { ...localTrack(), source: "network" as never },
          ],
        }),
      ],
    });
    expect(() => parseUserDataBackup(JSON.stringify(badSource))).toThrow(
      "第 1 个歌单的第 1 首曲目的来源无法识别",
    );

    const noBiliInfo = backupSkeleton({
      playlists: [
        playlist({
          tracks: [
            { ...biliTrack(), id: "bilibili:broken", bilibili: null },
          ],
        }),
      ],
    });
    expect(() => parseUserDataBackup(JSON.stringify(noBiliInfo))).toThrow(
      "缺少 B站曲目信息",
    );

    const duplicate = backupSkeleton({
      playlists: [playlist({ id: "same" }), playlist({ id: "same" })],
    });
    expect(() => parseUserDataBackup(JSON.stringify(duplicate))).toThrow(
      "重复的歌单标识",
    );

    const badHistory = backupSkeleton({
      history: [{ id: "history:1", playedAt: "yesterday" as never, track: biliTrack() }],
    });
    expect(() => parseUserDataBackup(JSON.stringify(badHistory))).toThrow(
      "第 1 条播放历史缺少标识或播放时间",
    );
  });

  it("备份里夹带的本机路径一律忽略，非法或未知设置项被跳过", () => {
    const injected = backupSkeleton({
      playlists: [
        playlist({
          tracks: [
            localTrack({
              localPath: "C:\\Users\\nini\\secret.flac",
              coverUrl: "http://127.0.0.1:9000/covers/a/card",
            }),
          ],
        }),
      ],
      settings: {
        theme: "neon" as never,
        fontScale: "huge" as never,
        accentHue: 999,
        qualityId: 123,
        clipboardWatch: "yes" as never,
        islandSide: "top" as never,
        shortcuts: "bad" as never,
        downloadFileNameRule: "weird" as never,
        downloadDeleteLocalFileOnRemove: "yes" as never,
        unknownField: true,
      } as never,
    });

    const parsed = parseUserDataBackup(JSON.stringify(injected));
    const track = parsed.playlists[0].tracks[0];
    expect(track.localPath).toBeNull();
    expect(track.coverUrl).toBeNull();
    expect(track.sourceCoverUrl).toBeNull();
    expect(parsed.settings).toEqual({ accentHue: 359 });
  });
});

describe("userDataBackup 导入", () => {
  it("确认导入后回绑本地曲目、覆盖歌单历史与设置，并先自动备份当前数据", async () => {
    // 第一段：在一台设备上生成含本地曲目（带本机路径）的备份。
    writeShortcutBindings({ ...readShortcutBindings(), next: "KeyJ" });
    mocks.downloadSettings = {
      fileNameRule: "title",
      deleteLocalFileOnRemove: true,
    };
    localStorage.setItem("bilimusic-theme", "dark");
    localStorage.setItem("bilimusic-font-scale", "large");
    localStorage.setItem("bilimusic-accent-hue", "178");
    localStorage.setItem("music-quality", "30251");
    localStorage.setItem("bilimusic-clipboard-watch", "off");
    localStorage.setItem("bilimusic-island-side", "right");
    usePlaylistStore.setState({
      playlists: [
        playlist({
          id: "playlist:run",
          title: "晨跑",
          coverUrl: "data:image/png;base64,AAAA",
          tracks: [
            biliTrack(),
            localTrack(),
            localTrack({
              id: "local:meta",
              title: "稻香",
              album: "魔杰座",
              durationSeconds: 223,
              localPath: "D:\\Old\\稻香.flac",
            }),
            localTrack({
              id: "local:gone",
              title: "找不到",
              album: null,
              durationSeconds: 100,
              localPath: "D:\\Old\\gone.flac",
            }),
          ],
        }),
      ],
    });
    useHistoryStore.setState({
      entries: [
        { id: "history:1", playedAt: 1_700_000_000_000, track: localTrack() },
        {
          id: "history:2",
          playedAt: 1_700_000_000_100,
          track: localTrack({
            id: "local:gone",
            title: "找不到",
            album: null,
            durationSeconds: 100,
            localPath: "D:\\Old\\gone.flac",
          }),
        },
        { id: "history:3", playedAt: 1_700_000_000_200, track: biliTrack() },
      ],
    });
    const backup = await buildUserDataBackup();
    expect(backup.playlists[0].tracks).toHaveLength(4);
    expect(backup.playlists[0].tracks[1].localPath).toBeNull();

    // 第二段：换到另一台状态（偏好不同、本地曲库路径不同）再导入。
    localStorage.clear();
    mocks.downloadSettings = {
      fileNameRule: "artist-title",
      deleteLocalFileOnRemove: false,
    };
    localStorage.setItem("bilimusic-theme", "light");
    document.documentElement.dataset.theme = "light";
    usePlaylistStore.setState({
      playlists: [
        playlist({
          id: "playlist:old",
          title: "旧歌单",
          tracks: [biliTrack({ id: "bilibili:BVold:1", title: "旧歌" })],
        }),
      ],
    });
    useHistoryStore.setState({ entries: [] });
    const localFolder: LocalMusicFolder = {
      id: "local-folder:1",
      title: "本机音乐",
      tracks: [
        localTrack({
          id: "local:aaa",
          localPath: "E:\\NewMusic\\夜曲.flac",
          coverUrl: "http://127.0.0.1:9999/covers/new/card",
          sourceCoverUrl: "http://127.0.0.1:9999/covers/new/card",
        }),
        localTrack({
          id: "local:new-id",
          title: "稻香",
          album: "魔杰座",
          durationSeconds: 223,
          localPath: "E:\\NewMusic\\稻香.flac",
        }),
      ],
      playCount: 0,
      createdAt: 1,
      updatedAt: 1,
    };
    useLocalMusicStore.setState({ folders: [localFolder] });
    mocks.invoke.mockClear();
    const autoBackupContents: string[] = [];
    mocks.invoke.mockImplementation(
      (command: string, args?: Record<string, unknown>) => {
        if (command === "get_download_settings") {
          return Promise.resolve({ ...mocks.downloadSettings });
        }
        if (command === "write_user_data_auto_backup") {
          autoBackupContents.push(String(args?.contents));
          return Promise.resolve("C:\\data\\backups\\auto.json");
        }
        return Promise.resolve(null);
      },
    );

    const result = await applyUserDataBackup(backup);

    expect(result).toMatchObject({
      playlists: 1,
      tracks: 3,
      historyEntries: 2,
      skippedLocalTracks: 2,
      settingsApplied: 9,
      settingsFailed: 0,
      autoBackupPath: "C:\\data\\backups\\auto.json",
    });

    // 自动备份写入的是导入前的状态，且发生在任何设置写入之前。
    expect(autoBackupContents).toHaveLength(1);
    const autoBackup = JSON.parse(autoBackupContents[0]) as UserDataBackup;
    expect(autoBackup.settings.theme).toBe("light");
    expect(autoBackup.playlists.map((item) => item.title)).toEqual(["旧歌单"]);
    const commands = mocks.invoke.mock.calls.map(([command]) => command);
    expect(commands.indexOf("write_user_data_auto_backup")).toBeGreaterThan(-1);
    expect(commands.indexOf("set_download_file_name_rule")).toBeGreaterThan(
      commands.indexOf("write_user_data_auto_backup"),
    );

    const storedPlaylists = usePlaylistStore.getState().playlists;
    expect(storedPlaylists.map((item) => item.id)).toEqual([
      LIKED_PLAYLIST_ID,
      "playlist:run",
    ]);
    const restored = storedPlaylists.find((item) => item.id === "playlist:run");
    expect(restored?.tracks.map((track) => track.id)).toEqual([
      "bilibili:BV1xx411c7mD:123",
      "local:aaa",
      "local:meta",
    ]);
    expect(restored?.tracks[1].localPath).toBe("E:\\NewMusic\\夜曲.flac");
    expect(restored?.tracks[1].coverUrl).toBeNull();
    expect(restored?.tracks[1].sourceCoverUrl).toBeNull();
    expect(restored?.tracks[2].localPath).toBe("E:\\NewMusic\\稻香.flac");
    expect(restored?.tracks[2].localPath).not.toBe(backup.playlists[0].tracks[2].localPath);

    const storedHistory = useHistoryStore.getState().entries;
    expect(storedHistory.map((entry) => entry.id)).toEqual([
      "history:1",
      "history:3",
    ]);
    expect(storedHistory[0].track.localPath).toBe("E:\\NewMusic\\夜曲.flac");

    // 设置即时生效并写入存储，下载规则走 Rust 命令。
    expect(document.documentElement.dataset.theme).toBe("dark");
    expect(document.documentElement.dataset.fontScale).toBe("large");
    expect(document.documentElement.style.getPropertyValue("--accent-hue")).toBe("178");
    expect(localStorage.getItem("bilimusic-theme")).toBe("dark");
    expect(localStorage.getItem("bilimusic-font-scale")).toBe("large");
    expect(localStorage.getItem("bilimusic-accent-hue")).toBe("178");
    expect(localStorage.getItem("music-quality")).toBe("30251");
    expect(localStorage.getItem("bilimusic-clipboard-watch")).toBe("off");
    expect(localStorage.getItem("bilimusic-island-side")).toBe("right");
    expect(readShortcutBindings().next).toBe("KeyJ");
    expect(mocks.invoke).toHaveBeenCalledWith("set_download_file_name_rule", {
      rule: "title",
    });
    expect(mocks.invoke).toHaveBeenCalledWith("set_download_delete_local_file", {
      enabled: true,
    });

    // 持久化键沿用原结构，打包后的数据随 store 一并更新。
    const persisted = JSON.parse(
      localStorage.getItem("bilimusic-playlists") ?? "{}",
    ) as { state: { playlists: MusicPlaylist[] } };
    expect(persisted.state.playlists.find((item) => item.id === "playlist:run")?.tracks[1].localPath).toBe(
      "E:\\NewMusic\\夜曲.flac",
    );
    // 本地曲库本身不被导入覆盖。
    expect(useLocalMusicStore.getState().folders).toHaveLength(1);
  });

  it("自动备份失败时不改动现有歌单、历史与设置", async () => {
    usePlaylistStore.setState({
      playlists: [playlist({ id: "playlist:old", title: "旧歌单" })],
    });
    localStorage.setItem("bilimusic-theme", "light");
    mocks.invoke.mockImplementation((command: string) => {
      if (command === "get_download_settings") {
        return Promise.resolve({
          fileNameRule: "artist-title",
          deleteLocalFileOnRemove: false,
        });
      }
      if (command === "write_user_data_auto_backup") {
        return Promise.reject("磁盘已满，无法写入备份。");
      }
      return Promise.resolve(null);
    });

    const backup = backupSkeleton({
      playlists: [playlist({ id: "playlist:new", title: "新歌单" })],
      history: [{ id: "history:new", playedAt: 1, track: biliTrack() }],
      settings: { theme: "dark" },
    });

    await expect(applyUserDataBackup(backup)).rejects.toBe(
      "磁盘已满，无法写入备份。",
    );
    expect(usePlaylistStore.getState().playlists.map((item) => item.id)).toEqual([
      "playlist:old",
    ]);
    expect(useHistoryStore.getState().entries).toEqual([]);
    expect(localStorage.getItem("bilimusic-theme")).toBe("light");
    expect(mocks.invoke).not.toHaveBeenCalledWith("set_download_file_name_rule", {
      rule: expect.anything(),
    });
  });

  it("单个设置写入失败会计入失败数而不阻断其余数据恢复", async () => {
    mocks.invoke.mockImplementation((command: string) => {
      if (command === "get_download_settings") {
        return Promise.resolve({
          fileNameRule: "artist-title",
          deleteLocalFileOnRemove: false,
        });
      }
      if (command === "write_user_data_auto_backup") {
        return Promise.resolve("C:\\data\\backups\\auto.json");
      }
      if (command === "set_download_file_name_rule") {
        return Promise.reject("写入失败");
      }
      return Promise.resolve(null);
    });
    const backup = backupSkeleton({
      playlists: [playlist({ id: "playlist:new", title: "新歌单" })],
      settings: {
        theme: "dark",
        downloadFileNameRule: "title",
        downloadDeleteLocalFileOnRemove: true,
      },
    });

    const result = await applyUserDataBackup(backup);
    expect(result.settingsApplied).toBe(2);
    expect(result.settingsFailed).toBe(1);
    expect(usePlaylistStore.getState().playlists.some((item) => item.id === "playlist:new")).toBe(true);
    expect(localStorage.getItem("bilimusic-theme")).toBe("dark");
  });

  it("拒绝超过体积上限的备份文本", () => {
    const oversized = " ".repeat(MAX_USER_DATA_BYTES + 1);
    expect(() => parseUserDataBackup(oversized)).toThrow("超过 16 MB");
  });
});
