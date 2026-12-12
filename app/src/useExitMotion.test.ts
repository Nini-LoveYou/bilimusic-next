// @vitest-environment jsdom
// v1.0 ｜ 2026-12-12 ｜ 退场动画钩子：关闭先淡出再卸载、换内容先淡出再切换

import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useExitPresence, useHeldValue, useHoldForExit } from "./useExitMotion";

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("useExitPresence", () => {
  it("打开时立即挂载，关闭后先保留挂载并标记退场", () => {
    const { result, rerender } = renderHook(
      ({ open }: { open: boolean }) => useExitPresence(open, 200),
      { initialProps: { open: false } },
    );
    expect(result.current).toEqual({ mounted: false, exiting: false });

    rerender({ open: true });
    expect(result.current).toEqual({ mounted: true, exiting: false });

    rerender({ open: false });
    expect(result.current).toEqual({ mounted: true, exiting: true });

    act(() => {
      vi.advanceTimersByTime(200);
    });
    expect(result.current).toEqual({ mounted: false, exiting: false });
  });

  it("退场途中重新打开会取消卸载", () => {
    const { result, rerender } = renderHook(
      ({ open }: { open: boolean }) => useExitPresence(open, 200),
      { initialProps: { open: true } },
    );

    rerender({ open: false });
    expect(result.current.exiting).toBe(true);

    act(() => {
      vi.advanceTimersByTime(100);
    });
    rerender({ open: true });
    expect(result.current).toEqual({ mounted: true, exiting: false });

    act(() => {
      vi.advanceTimersByTime(300);
    });
    expect(result.current).toEqual({ mounted: true, exiting: false });
  });
});

describe("useHoldForExit", () => {
  it("值变化时先保持旧值并标记退场，之后才跟上新值", () => {
    const { result, rerender } = renderHook(
      ({ value }: { value: string }) => useHoldForExit(value, 120),
      { initialProps: { value: "list" } },
    );
    expect(result.current).toEqual({ held: "list", exiting: false });

    rerender({ value: "detail" });
    expect(result.current).toEqual({ held: "list", exiting: true });

    act(() => {
      vi.advanceTimersByTime(120);
    });
    expect(result.current).toEqual({ held: "detail", exiting: false });
  });

  it("退场期间回到原值时不再切换", () => {
    const { result, rerender } = renderHook(
      ({ value }: { value: string }) => useHoldForExit(value, 120),
      { initialProps: { value: "list" } },
    );

    rerender({ value: "detail" });
    act(() => {
      vi.advanceTimersByTime(60);
    });
    rerender({ value: "list" });
    expect(result.current).toEqual({ held: "list", exiting: false });

    act(() => {
      vi.advanceTimersByTime(200);
    });
    expect(result.current).toEqual({ held: "list", exiting: false });
  });
});

describe("useHeldValue", () => {
  it("清空后仍然返回最后一个非空值", () => {
    const { result, rerender } = renderHook(
      ({ value }: { value: string | null }) => useHeldValue(value),
      { initialProps: { value: "歌单 A" as string | null } },
    );
    expect(result.current).toBe("歌单 A");

    rerender({ value: null });
    expect(result.current).toBe("歌单 A");

    rerender({ value: "歌单 B" });
    expect(result.current).toBe("歌单 B");
  });
});
