// @vitest-environment jsdom
// v1.0 ｜ 2026-12-06 ｜ 错误边界兜底界面、错误上报与诊断复制

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

const mocks = vi.hoisted(() => ({
  reportError: vi.fn(),
  buildDiagnosticReport: vi.fn(() => "diagnostic-report"),
}));

vi.mock("../errorReporting", () => ({
  reportError: mocks.reportError,
  buildDiagnosticReport: mocks.buildDiagnosticReport,
}));

import { AppErrorBoundary } from "./AppErrorBoundary";

function Bomb(): never {
  throw new Error("渲染阶段失败");
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("AppErrorBoundary", () => {
  it("正常渲染子节点", () => {
    render(
      <AppErrorBoundary>
        <p>正常内容</p>
      </AppErrorBoundary>,
    );

    expect(screen.getByText("正常内容")).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("捕获渲染错误并上报 react-render", () => {
    render(
      <AppErrorBoundary>
        <Bomb />
      </AppErrorBoundary>,
    );

    expect(screen.getByRole("alert")).toBeTruthy();
    expect(screen.getByText("应用遇到了一个错误")).toBeTruthy();
    expect(screen.getByText("渲染阶段失败")).toBeTruthy();
    const call = mocks.reportError.mock.calls[0];
    expect(call?.[0]).toBe("react-render");
    expect(call?.[1]).toBeInstanceOf(Error);
  });

  it("复制诊断信息后更新按钮文案", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText },
    });
    render(
      <AppErrorBoundary>
        <Bomb />
      </AppErrorBoundary>,
    );

    fireEvent.click(screen.getByRole("button", { name: "复制诊断信息" }));

    await waitFor(() => {
      expect(writeText).toHaveBeenCalledWith("diagnostic-report");
      expect(screen.getByText("已复制诊断信息")).toBeTruthy();
    });
  });
});