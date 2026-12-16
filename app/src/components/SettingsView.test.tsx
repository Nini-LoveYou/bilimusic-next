// @vitest-environment jsdom
// v1.2 ｜ 2026-12-15 ｜ 设置页：外观、音质、下载、缓存与诊断；下拉改为浮层选项

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

const mocks = vi.hoisted(() => ({
  invoke: vi.fn(),
  getErrorLog: vi.fn(),
  getPersistedErrorLog: vi.fn(),
  getLogDirectory: vi.fn(),
  exportDiagnosticReport: vi.fn(),
  openLogDirectory: vi.fn(),
  buildDiagnosticReport: vi.fn(),
  reportError: vi.fn(),
  reportErrorOnce: vi.fn(),
}));

vi.mock("@tauri-apps/api/core", () => ({ invoke: mocks.invoke }));
vi.mock("../errorReporting", () => ({
  getErrorLog: mocks.getErrorLog,
  getPersistedErrorLog: mocks.getPersistedErrorLog,
  getLogDirectory: mocks.getLogDirectory,
  exportDiagnosticReport: mocks.exportDiagnosticReport,
  openLogDirectory: mocks.openLogDirectory,
  buildDiagnosticReport: mocks.buildDiagnosticReport,
  reportError: mocks.reportError,
  reportErrorOnce: mocks.reportErrorOnce,
}));

import { SettingsView } from "./SettingsView";
import { DEFAULT_SHORTCUT_BINDINGS } from "../shortcuts";

const notify = vi.fn();

const downloadSettings = {
  directory: "D:\\Music\\BiliMusic Next",
  defaultDirectory: "C:\\Users\\Example\\Downloads\\BiliMusic Next",
  isCustom: true,
  fileNameRule: "artist-title",
  deleteLocalFileOnRemove: false,
};

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  delete document.documentElement.dataset.theme;
  delete document.documentElement.dataset.font;
  delete document.documentElement.dataset.fontScale;
  document.documentElement.style.removeProperty("--accent-hue");
  document.documentElement.style.removeProperty("--accent-light");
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
    return Promise.resolve(null);
    },
  );
  mocks.getErrorLog.mockReturnValue([
    { at: 1_000, kind: "local-storage", message: "本地缓存写入失败" },
  ]);
  mocks.getPersistedErrorLog.mockResolvedValue([
    { at: 2_000, kind: "network", message: "落盘错误", detail: "请求堆栈" },
  ]);
  mocks.getLogDirectory.mockResolvedValue("C:\\logs");
  mocks.exportDiagnosticReport.mockResolvedValue("C:\\logs\\diagnostics.json");
  mocks.openLogDirectory.mockResolvedValue(undefined);
  mocks.buildDiagnosticReport.mockReturnValue("{\"report\":true}");
});

afterEach(() => {
  cleanup();
});

describe("SettingsView", () => {
  it("显示版本、日志位置与合并后的最近错误", async () => {
    render(<SettingsView onNotify={notify} />);

    expect((await screen.findAllByText("BiliMusic Next v0.1.0")).length).toBeGreaterThan(0);
    expect(await screen.findByText("C:\\logs")).toBeTruthy();
    expect(screen.getByText("2 条")).toBeTruthy();
    expect(screen.getByText("本地缓存写入失败")).toBeTruthy();
    expect(screen.getByText("落盘错误")).toBeTruthy();
    expect(screen.getByText("请求堆栈")).toBeTruthy();
    expect(notify).not.toHaveBeenCalled();
  });

  it("没有错误时显示空状态且不显示复制按钮", async () => {
    mocks.getErrorLog.mockReturnValue([]);
    mocks.getPersistedErrorLog.mockResolvedValue([]);

    render(<SettingsView onNotify={notify} />);

    expect(await screen.findByText("没有记录")).toBeTruthy();
    expect(screen.getByText("最近没有记录到前端错误")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "复制诊断信息" })).toBeNull();
  });

  it("导出诊断后提示保存路径并刷新", async () => {
    render(<SettingsView onNotify={notify} />);
    await screen.findByText("2 条");

    fireEvent.click(screen.getByRole("button", { name: "导出诊断" }));

    await waitFor(() => {
      expect(mocks.exportDiagnosticReport).toHaveBeenCalledTimes(1);
      expect(notify).toHaveBeenCalledWith("诊断报告已导出：C:\\logs\\diagnostics.json");
    });
    expect(mocks.reportError).not.toHaveBeenCalled();
  });

  it("打开日志目录会调用后端命令", async () => {
    render(<SettingsView onNotify={notify} />);

    fireEvent.click(screen.getByRole("button", { name: "打开日志目录" }));

    await waitFor(() => expect(mocks.openLogDirectory).toHaveBeenCalledTimes(1));
  });

  it("复制诊断信息写入剪贴板并提示", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText },
    });
    render(<SettingsView onNotify={notify} />);
    await screen.findByText("2 条");

    fireEvent.click(screen.getByRole("button", { name: "复制诊断信息" }));

    await waitFor(() => {
      expect(writeText).toHaveBeenCalledWith("{\"report\":true}");
      expect(notify).toHaveBeenCalledWith("诊断信息已复制");
    });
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
    expect(screen.getByText("示例：周杰伦-夜曲")).toBeTruthy();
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
});
