// @vitest-environment jsdom
// v1.3 ｜ 2026-12-18 ｜ 设置页：精简冗余说明与下载信息，移除运行信息/最近错误分区

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";

const mocks = vi.hoisted(() => ({
  invoke: vi.fn(),
  exportDiagnosticReport: vi.fn(),
  reportError: vi.fn(),
  reportErrorOnce: vi.fn(),
}));

const backupMocks = vi.hoisted(() => ({
  exportUserDataBackupToFile: vi.fn(),
  readUserDataBackupFromFile: vi.fn(),
  applyUserDataBackup: vi.fn(),
  summarizeUserDataBackup: vi.fn(),
}));

vi.mock("@tauri-apps/api/core", () => ({ invoke: mocks.invoke }));
vi.mock("../errorReporting", () => ({
  exportDiagnosticReport: mocks.exportDiagnosticReport,
  reportError: mocks.reportError,
  reportErrorOnce: mocks.reportErrorOnce,
}));
vi.mock("../userDataBackup", () => ({
  exportUserDataBackupToFile: backupMocks.exportUserDataBackupToFile,
  readUserDataBackupFromFile: backupMocks.readUserDataBackupFromFile,
  applyUserDataBackup: backupMocks.applyUserDataBackup,
  summarizeUserDataBackup: backupMocks.summarizeUserDataBackup,
}));

import { SettingsView } from "./SettingsView";
import { DEFAULT_SHORTCUT_BINDINGS } from "../shortcuts";

const notify = vi.fn();
let updateCheckResult: { version: string; currentVersion: string; notes: string | null } | null = null;

const downloadSettings = {
  directory: "D:\\Music\\BiliMusic Next",
  defaultDirectory: "C:\\Users\\Example\\Downloads\\BiliMusic Next",
  isCustom: true,
  fileNameRule: "artist-title",
  deleteLocalFileOnRemove: false,
};

const sampleBackup = {
  app: "BiliMusic Next",
  kind: "user-data",
  schemaVersion: 1,
  exportedAt: "2026-12-18T08:00:00.000Z",
  playlists: [],
  history: [],
  settings: {},
};

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  delete document.documentElement.dataset.theme;
  delete document.documentElement.dataset.font;
  delete document.documentElement.dataset.fontScale;
  document.documentElement.style.removeProperty("--accent-hue");
  document.documentElement.style.removeProperty("--accent-light");
  updateCheckResult = null;
  mocks.invoke.mockImplementation(
    (command: string, args?: Record<string, unknown>) => {
    if (command === "app_meta") {
      return Promise.resolve({ name: "BiliMusic Next", version: "0.1.0" });
    }
    if (command === "get_download_settings") {
      return Promise.resolve(downloadSettings);
    }
    if (command === "set_download_file_name_rule") {
      return Promise.resolve(downloadSettings);
    }
    if (command === "set_download_delete_local_file") {
      return Promise.resolve({
        ...downloadSettings,
        deleteLocalFileOnRemove: Boolean(args?.enabled),
      });
    }
    if (command === "set_download_directory") {
      return Promise.resolve(downloadSettings);
    }
    if (command === "get_cover_cache_info") {
      return Promise.resolve({
        bytes: 2_097_152,
        files: 12,
        directory: "C:\\cache\\covers",
      });
    }
    if (command === "check_for_update") {
      return Promise.resolve(updateCheckResult);
    }
    return Promise.resolve(null);
    },
  );
  mocks.exportDiagnosticReport.mockResolvedValue("C:\\logs\\diagnostics.json");
  backupMocks.exportUserDataBackupToFile.mockResolvedValue(
    "D:\\Backup\\bilimusic-backup.json",
  );
  backupMocks.readUserDataBackupFromFile.mockResolvedValue(sampleBackup);
  backupMocks.summarizeUserDataBackup.mockReturnValue({
    playlists: 2,
    tracks: 4,
    historyEntries: 3,
    settings: 8,
    exportedAt: "2026-12-18T08:00:00.000Z",
  });
  backupMocks.applyUserDataBackup.mockResolvedValue({
    playlists: 2,
    tracks: 4,
    historyEntries: 3,
    skippedLocalTracks: 1,
    settingsApplied: 8,
    settingsFailed: 0,
    autoBackupPath: "C:\\data\\backups\\auto.json",
  });
});

afterEach(() => {
  cleanup();
});

describe("SettingsView", () => {
  it("保留版本信息，不再显示运行信息与最近错误分区", async () => {
    render(<SettingsView onNotify={notify} />);

    expect((await screen.findAllByText("BiliMusic Next v0.1.0")).length).toBeGreaterThan(0);
    const runtimeLabel = await screen.findByText("本地客户端 v0.1.0");
    expect(runtimeLabel.closest(".settings-head")).not.toBeNull();
    expect(await screen.findByText(downloadSettings.directory)).toBeTruthy();
    expect(screen.queryByRole("region", { name: "运行信息" })).toBeNull();
    expect(screen.queryByRole("region", { name: "最近错误" })).toBeNull();
    expect(screen.queryByText("运行信息")).toBeNull();
    expect(screen.queryByText("最近错误")).toBeNull();
    expect(screen.queryByRole("button", { name: "打开日志目录" })).toBeNull();
    expect(screen.queryByRole("button", { name: "复制诊断信息" })).toBeNull();
    expect(screen.getByRole("button", { name: "导出诊断" })).toBeTruthy();
    expect(notify).not.toHaveBeenCalled();
  });

  it("只有发现新版本时才在设置页头状态胶囊后显示「新版本✨」，关于行不再放入口", async () => {
    updateCheckResult = {
      version: "0.3.0",
      currentVersion: "0.1.0",
      notes: "更新说明",
    };
    render(<SettingsView onNotify={notify} />);

    const entry = await screen.findByRole("button", { name: "新版本✨" });
    const runtimeLabel = await screen.findByText("本地客户端 v0.1.0");
    const statusPill = runtimeLabel.closest(".source-status");
    expect(statusPill?.closest(".settings-head")).not.toBeNull();
    expect(entry.previousElementSibling).toBe(statusPill);
    expect(entry.parentElement?.classList.contains("collection-detail-actions")).toBe(true);
    expect(entry.getAttribute("title")).toBe("发现新版本 v0.3.0");
    expect(screen.queryByRole("dialog")).toBeNull();

    const aboutVersion = await screen.findByText("BiliMusic Next v0.1.0");
    const about = aboutVersion.closest("#settings-about");
    expect(about).not.toBeNull();
    expect(about?.querySelector(".version-update-entry")).toBeNull();
    expect(notify).not.toHaveBeenCalled();
  });

  it("主题、字号、主题色与默认音质不再挂说明副标题", async () => {
    render(<SettingsView onNotify={notify} />);
    await screen.findByText(downloadSettings.directory);

    for (const hint of [
      "切换后立即应用，并在下次启动时保留。",
      "只缩放文字，窗口、封面与播放器尺寸保持不变；以 100% 为基准，可在 90%–120% 之间调整，立即生效。",
      "只调整强调色的色相，黑白层级、中性灰与状态色保持不变；立即生效并保留到下次启动。",
      "B站搜索与播放使用；B站页内的音质选择会同步。",
    ]) {
      expect(screen.queryByText(hint)).toBeNull();
    }
    expect(screen.getByText("主题")).toBeTruthy();
    expect(screen.getByText("界面字号")).toBeTruthy();
    expect(screen.getByText("主题色")).toBeTruthy();
    expect(screen.getByText("默认音质")).toBeTruthy();
    expect(screen.getByText("剪贴板分享识别")).toBeTruthy();
  });

  it("导出诊断后提示保存路径并刷新", async () => {
    render(<SettingsView onNotify={notify} />);
    await screen.findByText(downloadSettings.directory);

    fireEvent.click(screen.getByRole("button", { name: "导出诊断" }));

    await waitFor(() => {
      expect(mocks.exportDiagnosticReport).toHaveBeenCalledTimes(1);
      expect(notify).toHaveBeenCalledWith("诊断报告已导出：C:\\logs\\diagnostics.json");
    });
    expect(mocks.reportError).not.toHaveBeenCalled();
  });

  it("切换主题会立即应用到文档并提示", () => {
    render(<SettingsView onNotify={notify} />);

    fireEvent.click(screen.getByRole("button", { name: "黑色" }));

    expect(document.documentElement.dataset.theme).toBe("dark");
    expect(localStorage.getItem("bilimusic-theme")).toBe("dark");
    expect(notify).toHaveBeenCalledWith("已切换到黑色主题");
  });

  it("调整界面字号会立即应用并提示", () => {
    render(<SettingsView onNotify={notify} />);

    fireEvent.click(screen.getByRole("button", { name: "大" }));

    expect(document.documentElement.dataset.fontScale).toBe("large");
    expect(localStorage.getItem("bilimusic-font-scale")).toBe("large");
    expect(notify).toHaveBeenCalledWith("界面字号已调整为「大」");
  });

  it("切换主题色预设会立即应用并提示", () => {
    render(<SettingsView onNotify={notify} />);

    fireEvent.click(screen.getByRole("button", { name: /^主题色：/ }));
    fireEvent.click(screen.getByRole("button", { name: "紫罗兰" }));

    expect(localStorage.getItem("bilimusic-accent-hue")).toBe("282");
    expect(document.documentElement.style.getPropertyValue("--accent-hue")).toBe(
      "282",
    );
    expect(notify).toHaveBeenCalledWith("主题色已调整为「紫罗兰」");
  });

  it("拖动色相滑块会写入自定义色相", () => {
    render(<SettingsView onNotify={notify} />);

    fireEvent.click(screen.getByRole("button", { name: /^主题色：/ }));
    fireEvent.change(screen.getByLabelText("主题色色相"), {
      target: { value: "313" },
    });

    expect(localStorage.getItem("bilimusic-accent-hue")).toBe("313");
    expect(screen.getByRole("button", { name: "经典蓝" })).toBeTruthy();
    expect(notify).toHaveBeenCalledWith("主题色已调整为「自定义」");
  });

  it("拖动滑杆经过预设色相时不会跳成预设名", () => {
    render(<SettingsView onNotify={notify} />);

    fireEvent.click(screen.getByRole("button", { name: /^主题色：/ }));
    // 282 正好是「紫罗兰」的预设色相，滑杆路径仍应显示自定义
    fireEvent.change(screen.getByLabelText("主题色色相"), {
      target: { value: "282" },
    });

    expect(notify).toHaveBeenLastCalledWith("主题色已调整为「自定义」");
    expect(screen.getByRole("button", { name: "主题色：自定义" })).toBeTruthy();
  });

  it("主题色收在浮层里，点开才出现色相滑块，Esc 收起", () => {
    render(<SettingsView onNotify={notify} />);

    expect(screen.queryByLabelText("主题色色相")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: /^主题色：/ }));
    expect(screen.getByLabelText("主题色色相")).toBeTruthy();

    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByLabelText("主题色色相")).toBeNull();
  });

  it("修改默认音质会写入偏好并提示", () => {
    render(<SettingsView onNotify={notify} />);

    fireEvent.click(screen.getByRole("button", { name: /^默认音质：/ }));
    fireEvent.click(screen.getByRole("option", { name: /高品质/ }));

    expect(localStorage.getItem("music-quality")).toBe("30280");
    expect(notify).toHaveBeenCalledWith("默认音质已设置为「192K」");
  });

  it("切换剪贴板分享识别会写入偏好并提示", () => {
    render(<SettingsView onNotify={notify} />);

    fireEvent.click(screen.getByRole("button", { name: /^剪贴板分享识别：/ }));
    fireEvent.click(screen.getByRole("option", { name: "关闭" }));

    expect(localStorage.getItem("bilimusic-clipboard-watch")).toBe("off");
    expect(notify).toHaveBeenCalledWith("已关闭剪贴板分享识别");
  });

  it("灵动岛位置默认右侧，并保留切换到左侧的选项", async () => {
    render(<SettingsView onNotify={notify} />);

    expect(
      await screen.findByRole("button", { name: "灵动岛位置：右侧" }),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "灵动岛位置：右侧" }));
    expect(screen.getByRole("option", { name: "右侧" })).toBeTruthy();
    expect(screen.getByRole("option", { name: "左侧" })).toBeTruthy();

    fireEvent.click(screen.getByRole("option", { name: "左侧" }));

    expect(localStorage.getItem("bilimusic-island-side")).toBe("left");
    await waitFor(() =>
      expect(mocks.invoke).toHaveBeenCalledWith("island_set_side", { right: false }),
    );
    expect(notify).toHaveBeenCalledWith("灵动岛已贴到任务栏左侧");
    expect(screen.getByRole("button", { name: "灵动岛位置：左侧" })).toBeTruthy();
  });

  it("下拉浮层 Esc 收起且不写入偏好", () => {
    render(<SettingsView onNotify={notify} />);

    fireEvent.click(screen.getByRole("button", { name: /^默认音质：/ }));
    const panel = screen.getByRole("listbox", { name: "选择默认音质" });
    fireEvent.keyDown(panel, { key: "Escape" });

    expect(localStorage.getItem("music-quality")).toBeNull();
    expect(notify).not.toHaveBeenCalled();
  });

  it("显示下载目录、文件名规则与封面缓存", async () => {
    render(<SettingsView onNotify={notify} />);

    expect(await screen.findByText(downloadSettings.directory)).toBeTruthy();
    expect(screen.getByText("2.0 MB · 12 个文件")).toBeTruthy();
    expect(screen.queryByText("目录类型")).toBeNull();
    expect(screen.queryByText("自定义")).toBeNull();
    expect(screen.queryByText("示例：周杰伦-夜曲")).toBeNull();
    expect(screen.getByText("文件名规则")).toBeTruthy();
  });

  it("修改文件名规则会调用后端保存", async () => {
    render(<SettingsView onNotify={notify} />);
    await screen.findByText(downloadSettings.directory);

    fireEvent.click(screen.getByRole("button", { name: /^下载文件名规则：/ }));
    fireEvent.click(screen.getByRole("option", { name: /仅歌曲名/ }));

    await waitFor(() => {
      expect(mocks.invoke).toHaveBeenCalledWith("set_download_file_name_rule", {
        rule: "title",
      });
      expect(notify).toHaveBeenCalledWith("下载文件名规则已更新");
    });
  });

  it("同时删除本地文件默认不勾选，勾选后保存到后端", async () => {
    render(<SettingsView onNotify={notify} />);
    await screen.findByText(downloadSettings.directory);

    const toggle = screen.getByLabelText("删除时同时删除本地文件");
    expect((toggle as HTMLInputElement).checked).toBe(false);

    fireEvent.click(toggle);

    await waitFor(() => {
      expect(mocks.invoke).toHaveBeenCalledWith(
        "set_download_delete_local_file",
        { enabled: true },
      );
      expect(
        (screen.getByLabelText("删除时同时删除本地文件") as HTMLInputElement)
          .checked,
      ).toBe(true);
      expect(notify).toHaveBeenCalledWith(
        "删除下载内容时会同时删除本地文件，且不再弹出确认",
      );
    });
  });

  it("设置页快捷键可重新绑定并拒绝重复按键", () => {
    render(<SettingsView onNotify={notify} />);

    fireEvent.click(
      screen.getByRole("button", { name: /静音 \/ 取消静音快捷键，当前 M/ }),
    );
    fireEvent.keyDown(window, { key: "l", code: "KeyL" });

    expect(notify).toHaveBeenCalledWith("按键 L 已被「喜欢 / 取消喜欢」占用。");
    expect(localStorage.getItem("bilimusic-shortcut-bindings")).toBeNull();

    fireEvent.keyDown(window, { key: "j", code: "KeyJ" });

    expect(
      JSON.parse(localStorage.getItem("bilimusic-shortcut-bindings") ?? "{}"),
    ).toMatchObject({ "toggle-mute": "KeyJ" });
    expect(notify).toHaveBeenLastCalledWith("「静音 / 取消静音」快捷键已改为 J");
    expect(
      screen.getByRole("button", { name: /静音 \/ 取消静音快捷键，当前 J/ }),
    ).toBeTruthy();
  });

  it("快捷键支持功能键和修饰键组合", () => {
    render(<SettingsView onNotify={notify} />);

    fireEvent.click(
      screen.getByRole("button", { name: /下一首快捷键，当前 N/ }),
    );
    fireEvent.keyDown(window, { key: "F5", code: "F5" });
    expect(notify).toHaveBeenLastCalledWith("「下一首」快捷键已改为 F5");
    expect(
      screen.getByRole("button", { name: /下一首快捷键，当前 F5/ }),
    ).toBeTruthy();

    fireEvent.click(
      screen.getByRole("button", { name: /上一首快捷键，当前 P/ }),
    );
    fireEvent.keyDown(window, {
      key: "M",
      code: "KeyM",
      ctrlKey: true,
      shiftKey: true,
    });
    expect(notify).toHaveBeenLastCalledWith(
      "「上一首」快捷键已改为 Ctrl + Shift + M",
    );
    expect(
      screen.getByRole("button", {
        name: /上一首快捷键，当前 Ctrl \+ Shift \+ M/,
      }),
    ).toBeTruthy();

    const saved = JSON.parse(
      localStorage.getItem("bilimusic-shortcut-bindings") ?? "{}",
    );
    expect(saved.next).toBe("F5");
    expect(saved.previous).toBe("ctrl+shift+KeyM");
  });

  it("快捷键支持单项与全部恢复默认", () => {
    localStorage.setItem(
      "bilimusic-shortcut-bindings",
      JSON.stringify({
        ...DEFAULT_SHORTCUT_BINDINGS,
        "toggle-mute": "KeyJ",
        next: "KeyX",
      }),
    );
    render(<SettingsView onNotify={notify} />);

    fireEvent.click(
      screen.getByRole("button", { name: "恢复「静音 / 取消静音」默认按键" }),
    );
    expect(
      JSON.parse(localStorage.getItem("bilimusic-shortcut-bindings") ?? "{}"),
    ).toMatchObject({ "toggle-mute": "KeyM", next: "KeyX" });

    fireEvent.click(screen.getByRole("button", { name: "全部恢复默认" }));
    expect(
      JSON.parse(localStorage.getItem("bilimusic-shortcut-bindings") ?? "{}"),
    ).toEqual(DEFAULT_SHORTCUT_BINDINGS);
    expect(notify).toHaveBeenLastCalledWith("快捷键已全部恢复默认");
  });

  it("导出数据备份成功后提示保存路径", async () => {
    render(<SettingsView onNotify={notify} />);

    fireEvent.click(screen.getByRole("button", { name: "导出数据" }));

    await waitFor(() => {
      expect(backupMocks.exportUserDataBackupToFile).toHaveBeenCalledTimes(1);
      expect(notify).toHaveBeenCalledWith(
        "数据备份已导出：D:\\Backup\\bilimusic-backup.json",
      );
    });
    expect(mocks.reportError).not.toHaveBeenCalled();
  });

  it("取消导出或导出失败时不提示成功路径", async () => {
    backupMocks.exportUserDataBackupToFile.mockResolvedValueOnce(null);
    render(<SettingsView onNotify={notify} />);
    fireEvent.click(screen.getByRole("button", { name: "导出数据" }));
    await waitFor(() => expect(backupMocks.exportUserDataBackupToFile).toHaveBeenCalledTimes(1));
    expect(notify).not.toHaveBeenCalled();

    backupMocks.exportUserDataBackupToFile.mockRejectedValueOnce(
      new Error("无法写入备份文件：拒绝访问"),
    );
    fireEvent.click(screen.getByRole("button", { name: "导出数据" }));
    await waitFor(() =>
      expect(notify).toHaveBeenCalledWith("无法写入备份文件：拒绝访问"),
    );
    expect(mocks.reportError).toHaveBeenCalledWith(
      "settings-export-user-data",
      expect.any(Error),
    );
  });

  it("导入先显示摘要，取消不应用，确认后覆盖并提示自动备份位置", async () => {
    render(<SettingsView onNotify={notify} />);
    await screen.findByText(downloadSettings.directory);

    fireEvent.click(screen.getByRole("button", { name: "导入数据" }));
    let dialog = await screen.findByRole("dialog", { name: "导入并覆盖当前数据？" });
    expect(within(dialog).getByText(/2 个歌单/)).toBeTruthy();
    expect(within(dialog).getByText(/4 首曲目/)).toBeTruthy();
    expect(within(dialog).getByText(/3 条播放历史和 8 项设置/)).toBeTruthy();
    expect(backupMocks.applyUserDataBackup).not.toHaveBeenCalled();

    fireEvent.click(within(dialog).getByRole("button", { name: "取消" }));
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "导入并覆盖当前数据？" })).toBeNull(),
    );
    expect(backupMocks.applyUserDataBackup).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "导入数据" }));
    dialog = await screen.findByRole("dialog", { name: "导入并覆盖当前数据？" });
    fireEvent.click(within(dialog).getByRole("button", { name: "覆盖导入" }));

    await waitFor(() => {
      expect(backupMocks.applyUserDataBackup).toHaveBeenCalledWith(sampleBackup);
      expect(notify).toHaveBeenCalledWith(
        expect.stringContaining(
          "已导入 2 个歌单（4 首曲目）、3 条播放历史，并恢复 8 项设置。跳过 1 首当前本地曲库中找不到的曲目。",
        ),
      );
      expect(notify).toHaveBeenCalledWith(
        expect.stringContaining("C:\\data\\backups\\auto.json"),
      );
      expect(screen.queryByRole("dialog", { name: "导入并覆盖当前数据？" })).toBeNull();
    });
    expect(mocks.reportError).not.toHaveBeenCalled();
  });

  it("备份读取失败时提示原因且不弹确认框", async () => {
    backupMocks.readUserDataBackupFromFile.mockRejectedValueOnce(
      new Error("备份文件来自更新版本的应用，请先更新后再导入。"),
    );
    render(<SettingsView onNotify={notify} />);

    fireEvent.click(screen.getByRole("button", { name: "导入数据" }));

    await waitFor(() =>
      expect(notify).toHaveBeenCalledWith(
        "备份文件来自更新版本的应用，请先更新后再导入。",
      ),
    );
    expect(mocks.reportError).toHaveBeenCalledWith(
      "settings-import-user-data",
      expect.any(Error),
    );
    expect(screen.queryByRole("dialog", { name: "导入并覆盖当前数据？" })).toBeNull();
  });

  it("确认导入后应用失败会提示当前数据未修改并保留弹窗", async () => {
    backupMocks.applyUserDataBackup.mockRejectedValueOnce(
      new Error("磁盘已满，无法写入自动备份。"),
    );
    render(<SettingsView onNotify={notify} />);
    fireEvent.click(screen.getByRole("button", { name: "导入数据" }));
    const dialog = await screen.findByRole("dialog", { name: "导入并覆盖当前数据？" });

    fireEvent.click(within(dialog).getByRole("button", { name: "覆盖导入" }));

    await waitFor(() => {
      expect(notify).toHaveBeenCalledWith("磁盘已满，无法写入自动备份。");
      expect(mocks.reportError).toHaveBeenCalledWith(
        "settings-import-apply",
        expect.any(Error),
      );
    });
    expect(screen.getByRole("dialog", { name: "导入并覆盖当前数据？" })).toBeTruthy();
    expect(
      (within(dialog).getByRole("button", { name: "覆盖导入" }) as HTMLButtonElement)
        .disabled,
    ).toBe(false);
  });
});
