// @vitest-environment jsdom
// v1.2 ｜ 2026-12-19 ｜ 新版本入口：位于设置页头状态胶囊后，后台自动检查，仅有新版时显示

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";

const coreMocks = vi.hoisted(() => ({ invoke: vi.fn() }));
const eventMocks = vi.hoisted(() => ({
  handler: null as null | ((event: { payload: unknown }) => void),
  listen: vi.fn(),
  unlisten: vi.fn(),
}));
const reportingMocks = vi.hoisted(() => ({
  reportError: vi.fn(),
  reportErrorOnce: vi.fn(),
}));

vi.mock("@tauri-apps/api/core", () => ({ invoke: coreMocks.invoke }));
vi.mock("@tauri-apps/api/event", () => ({ listen: eventMocks.listen }));
vi.mock("../errorReporting", () => ({
  reportError: reportingMocks.reportError,
  reportErrorOnce: reportingMocks.reportErrorOnce,
}));

import { UpdateEntry } from "./UpdateEntry";

const available = {
  version: "0.3.0",
  currentVersion: "0.2.0",
  notes: "新增应用内自动更新\n修复若干播放问题",
};

function emitProgress(payload: unknown) {
  act(() => {
    if (!eventMocks.handler) throw new Error("没有收到进度事件订阅");
    eventMocks.handler({ payload });
  });
}

function countCommand(command: string) {
  return coreMocks.invoke.mock.calls.filter(
    (call: unknown[]) => call[0] === command,
  ).length;
}

beforeEach(() => {
  vi.clearAllMocks();
  eventMocks.handler = null;
  eventMocks.unlisten.mockReset();
  eventMocks.listen.mockImplementation(
    async (_eventName: string, handler: (event: { payload: unknown }) => void) => {
      eventMocks.handler = handler;
      return eventMocks.unlisten;
    },
  );
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("UpdateEntry", () => {
  it("自动检查没有新版时不显示入口，也不弹任何提示", async () => {
    coreMocks.invoke.mockResolvedValue(null);
    render(<UpdateEntry />);

    await waitFor(() =>
      expect(coreMocks.invoke).toHaveBeenCalledWith("check_for_update"),
    );
    await act(async () => {});

    expect(screen.queryByRole("button", { name: /新版本/ })).toBeNull();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(reportingMocks.reportErrorOnce).not.toHaveBeenCalled();
    expect(countCommand("install_update")).toBe(0);
  });

  it("自动检查失败时静默记录一次，不显示更新入口", async () => {
    coreMocks.invoke.mockRejectedValue(
      "当前构建未配置更新源，请安装由 GitHub Releases 发布的正式版本。",
    );
    render(<UpdateEntry />);

    await waitFor(() =>
      expect(reportingMocks.reportErrorOnce).toHaveBeenCalledWith(
        "settings-auto-update-check",
        "settings-check-update",
        "当前构建未配置更新源，请安装由 GitHub Releases 发布的正式版本。",
      ),
    );
    expect(screen.queryByRole("button", { name: /新版本/ })).toBeNull();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(reportingMocks.reportError).not.toHaveBeenCalled();
  });

  it("发现新版只在页头状态胶囊后出现「新版本✨」，点击才打开确认弹窗且不重复检查", async () => {
    coreMocks.invoke.mockResolvedValue(available);
    render(
      <>
        <span className="source-status is-blue" data-testid="current-version">
          <span className="dot" aria-hidden="true" />
          本地客户端 v0.2.0
        </span>
        <UpdateEntry />
      </>,
    );

    const entry = await screen.findByRole("button", { name: "新版本✨" });
    expect(entry.getAttribute("title")).toBe("发现新版本 v0.3.0");
    expect(entry.previousElementSibling).toBe(screen.getByTestId("current-version"));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(countCommand("check_for_update")).toBe(1);

    fireEvent.click(entry);
    let dialog = await screen.findByRole("dialog", {
      name: "发现新版本 v0.3.0",
    });
    expect(within(dialog).queryByText("软件更新")).toBeNull();
    expect(within(dialog).queryByRole("button", { name: "关闭" })).toBeNull();
    expect(within(dialog).getByText(/当前版本为/).textContent).toContain("v0.2.0");
    expect(within(dialog).getByText(/账号、歌单、下载与设置数据都会保留/)).toBeTruthy();
    expect(within(dialog).getByText(/新增应用内自动更新/).textContent).toBe(
      "新增应用内自动更新\n修复若干播放问题",
    );
    expect(within(dialog).getByRole("button", { name: "确认更新" })).toBeTruthy();

    fireEvent.click(within(dialog).getByRole("button", { name: "稍后再说" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(screen.getByRole("button", { name: "新版本✨" })).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "新版本✨" }));
    dialog = await screen.findByRole("dialog", { name: "发现新版本 v0.3.0" });
    expect(within(dialog).getByRole("button", { name: "确认更新" })).toBeTruthy();
    expect(countCommand("check_for_update")).toBe(1);
  });

  it("确认更新后先订阅进度再调用安装命令，并展示下载与安装阶段", async () => {
    let finishInstall: (() => void) | undefined;
    coreMocks.invoke.mockImplementation((command: string) => {
      if (command === "check_for_update") return Promise.resolve(available);
      if (command === "install_update") {
        return new Promise<void>((resolve) => {
          finishInstall = () => resolve();
        });
      }
      return Promise.reject(new Error(`unexpected ${command}`));
    });
    render(<UpdateEntry />);

    fireEvent.click(await screen.findByRole("button", { name: "新版本✨" }));
    let dialog = await screen.findByRole("dialog", {
      name: "发现新版本 v0.3.0",
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "确认更新" }));

    await waitFor(() =>
      expect(coreMocks.invoke).toHaveBeenCalledWith("install_update", {
        expectedVersion: "0.3.0",
      }),
    );
    expect(eventMocks.listen).toHaveBeenCalledWith(
      "update-progress",
      expect.any(Function),
    );
    expect(eventMocks.listen.mock.invocationCallOrder[0]).toBeLessThan(
      coreMocks.invoke.mock.invocationCallOrder[1],
    );

    dialog = await screen.findByRole("dialog", {
      name: "正在更新到 v0.3.0",
    });
    expect(within(dialog).getByText(/正在下载 v0.3.0 安装包/)).toBeTruthy();
    let progressBar = within(dialog).getByRole("progressbar", {
      name: "更新安装进度",
    });
    expect(progressBar.getAttribute("aria-valuenow")).toBeNull();
    expect(progressBar.getAttribute("aria-valuetext")).toBe("正在准备下载…");
    expect(within(dialog).queryByRole("button")).toBeNull();
    expect(
      (screen.getByRole("button", { name: "新版本✨", hidden: true }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);

    emitProgress({
      stage: "downloading",
      downloadedBytes: 524_288,
      totalBytes: 1_048_576,
    });
    progressBar = within(dialog).getByRole("progressbar", {
      name: "更新安装进度",
    });
    expect(progressBar.getAttribute("aria-valuenow")).toBe("50");
    expect(
      within(dialog).getByText("已下载 50%（512 KB / 1.0 MB）"),
    ).toBeTruthy();

    emitProgress({
      stage: "downloading",
      downloadedBytes: 614_400,
      totalBytes: null,
    });
    progressBar = within(dialog).getByRole("progressbar", {
      name: "更新安装进度",
    });
    expect(progressBar.getAttribute("aria-valuenow")).toBeNull();
    expect(within(dialog).getByText("已下载 600 KB")).toBeTruthy();

    emitProgress({
      stage: "installing",
      downloadedBytes: 1_048_576,
      totalBytes: null,
    });
    progressBar = within(dialog).getByRole("progressbar", {
      name: "更新安装进度",
    });
    expect(progressBar.getAttribute("aria-valuenow")).toBe("100");
    expect(within(dialog).getByText("下载完成，正在校验签名并安装…")).toBeTruthy();
    expect(within(dialog).getByText(/正在校验签名并启动安装程序/)).toBeTruthy();
    expect(dialog.getAttribute("aria-busy")).toBe("true");
    expect(screen.queryByRole("button", { name: /关闭|确认更新|稍后再说/ })).toBeNull();

    await act(async () => {
      finishInstall?.();
    });
    expect(eventMocks.unlisten).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("dialog", { name: "正在更新到 v0.3.0" })).toBeTruthy();
    expect(reportingMocks.reportError).not.toHaveBeenCalled();
  });

  it("安装失败时展示错误并可重试", async () => {
    let finishRetry: (() => void) | undefined;
    coreMocks.invoke.mockImplementation((command: string) => {
      if (command === "check_for_update") return Promise.resolve(available);
      if (command === "install_update") {
        if (countCommand("install_update") === 1) {
          return Promise.reject(new Error("下载更新包失败，请检查网络后重试。"));
        }
        return new Promise<void>((resolve) => {
          finishRetry = () => resolve();
        });
      }
      return Promise.reject(new Error(`unexpected ${command}`));
    });
    render(<UpdateEntry />);

    fireEvent.click(await screen.findByRole("button", { name: "新版本✨" }));
    const confirmDialog = await screen.findByRole("dialog", {
      name: "发现新版本 v0.3.0",
    });
    fireEvent.click(within(confirmDialog).getByRole("button", { name: "确认更新" }));

    const failedDialog = await screen.findByRole("dialog", {
      name: "更新未完成",
    });
    expect(within(failedDialog).queryByText("软件更新")).toBeNull();
    expect(
      within(failedDialog).getAllByRole("button", { name: "关闭" }),
    ).toHaveLength(1);
    expect(within(failedDialog).getByRole("alert").textContent).toBe(
      "下载更新包失败，请检查网络后重试。",
    );
    expect(within(failedDialog).getByText(/当前仍在运行/).textContent).toContain(
      "v0.2.0",
    );
    expect(eventMocks.unlisten).toHaveBeenCalledTimes(1);
    expect(reportingMocks.reportError).toHaveBeenCalledWith(
      "settings-install-update",
      expect.any(Error),
    );

    fireEvent.click(within(failedDialog).getByRole("button", { name: "重试更新" }));
    await waitFor(() => expect(countCommand("install_update")).toBe(2));
    expect(
      await screen.findByRole("dialog", { name: "正在更新到 v0.3.0" }),
    ).toBeTruthy();
    expect(eventMocks.listen).toHaveBeenCalledTimes(2);
    expect(reportingMocks.reportError).toHaveBeenCalledTimes(1);

    await act(async () => {
      finishRetry?.();
    });
  });

  it("关闭失败弹窗后入口仍是「新版本✨」，重新打开保留错误并可重试", async () => {
    coreMocks.invoke.mockImplementation((command: string) =>
      command === "check_for_update"
        ? Promise.resolve(available)
        : Promise.reject(new Error("请稍后重试。")),
    );
    render(<UpdateEntry />);

    fireEvent.click(await screen.findByRole("button", { name: "新版本✨" }));
    const confirmDialog = await screen.findByRole("dialog", {
      name: "发现新版本 v0.3.0",
    });
    fireEvent.click(within(confirmDialog).getByRole("button", { name: "确认更新" }));
    const failedDialog = await screen.findByRole("dialog", {
      name: "更新未完成",
    });
    fireEvent.click(within(failedDialog).getByRole("button", { name: "关闭" }));

    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    const entry = screen.getByRole("button", { name: "新版本✨" });
    expect((entry as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(entry);
    const reopened = await screen.findByRole("dialog", {
      name: "更新未完成",
    });
    expect(within(reopened).getByRole("alert").textContent).toBe("请稍后重试。");
    expect(within(reopened).getByRole("button", { name: "重试更新" })).toBeTruthy();
    expect(countCommand("check_for_update")).toBe(1);
    expect(countCommand("install_update")).toBe(1);
  });

  it("窗口重新聚焦时隔一分钟才静默复查，发现新版只显示入口不自动重开弹窗", async () => {
    let now = 1_000_000;
    vi.spyOn(Date, "now").mockImplementation(() => now);
    coreMocks.invoke.mockResolvedValue(available);
    render(<UpdateEntry />);

    fireEvent.click(await screen.findByRole("button", { name: "新版本✨" }));
    const dialog = await screen.findByRole("dialog", {
      name: "发现新版本 v0.3.0",
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "稍后再说" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(countCommand("check_for_update")).toBe(1);

    fireEvent(window, new Event("focus"));
    await act(async () => {});
    expect(countCommand("check_for_update")).toBe(1);

    now += 60_001;
    fireEvent(window, new Event("focus"));
    await waitFor(() => expect(countCommand("check_for_update")).toBe(2));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByRole("button", { name: "新版本✨" })).toBeTruthy();
  });

  it("静默复查在途时点击确认更新仍能立即开始安装，旧复查结果不会覆盖安装进度", async () => {
    let now = 2_000_000;
    vi.spyOn(Date, "now").mockImplementation(() => now);
    let finishRecheck: ((value: typeof available | null) => void) | undefined;
    coreMocks.invoke.mockImplementation((command: string) => {
      if (command === "check_for_update") {
        if (countCommand("check_for_update") === 1) return Promise.resolve(available);
        return new Promise<typeof available | null>((resolve) => {
          finishRecheck = resolve;
        });
      }
      if (command === "install_update") return new Promise<void>(() => {});
      return Promise.reject(new Error(`unexpected ${command}`));
    });
    render(<UpdateEntry />);

    const entry = await screen.findByRole("button", { name: "新版本✨" });
    now += 60_001;
    fireEvent(window, new Event("focus"));
    await waitFor(() => expect(countCommand("check_for_update")).toBe(2));

    fireEvent.click(entry);
    const dialog = await screen.findByRole("dialog", {
      name: "发现新版本 v0.3.0",
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "确认更新" }));
    await waitFor(() => expect(countCommand("install_update")).toBe(1));
    expect(
      await screen.findByRole("dialog", { name: "正在更新到 v0.3.0" }),
    ).toBeTruthy();

    await act(async () => {
      finishRecheck?.(null);
    });
    expect(screen.getByRole("dialog", { name: "正在更新到 v0.3.0" })).toBeTruthy();
    expect(countCommand("install_update")).toBe(1);
  });
});
