// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LyricsToolsMenu } from "./LyricsToolsMenu";

const baseProps = () => ({
  kind: "match" as const,
  subtitleChoices: [],
  subtitleLanguage: "",
  onSelectLanguage: vi.fn(),
  onOpenChooser: vi.fn(),
  hasSaved: false,
  onClearSaved: vi.fn(),
  biasMs: 0,
  aligning: false,
  canAlign: true,
  onStartAlign: vi.fn(),
  onCancelAlign: vi.fn(),
  onAdjustBias: vi.fn(),
  onResetBias: vi.fn(),
});

afterEach(cleanup);

describe("LyricsToolsMenu", () => {
  it("coarse and fine bias buttons report the expected millisecond steps", () => {
    const props = baseProps();
    render(<LyricsToolsMenu {...props} />);
    fireEvent.click(screen.getByRole("button", { name: "歌词工具" }));
    fireEvent.click(screen.getByRole("button", { name: "−0.1s" }));
    fireEvent.click(screen.getByRole("button", { name: "+0.1s" }));
    expect(props.onAdjustBias.mock.calls).toEqual([[-100], [100]]);
    fireEvent.click(screen.getByRole("button", { name: "快些" }));
    fireEvent.click(screen.getByRole("button", { name: "慢些" }));
    expect(props.onAdjustBias.mock.calls.slice(2)).toEqual([[-500], [500]]);
  });

  it("starts sentence calibration from the menu and closes the menu", () => {
    const props = baseProps();
    render(<LyricsToolsMenu {...props} />);
    fireEvent.click(screen.getByRole("button", { name: "歌词工具" }));
    fireEvent.click(screen.getByRole("button", { name: "对齐当前句" }));
    expect(props.onStartAlign).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("disables sentence calibration without a synced lyric", () => {
    const props = { ...baseProps(), canAlign: false };
    render(<LyricsToolsMenu {...props} />);
    fireEvent.click(screen.getByRole("button", { name: "歌词工具" }));
    const align = screen.getByRole("button", { name: "对齐当前句" });
    expect((align as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(align);
    expect(props.onStartAlign).not.toHaveBeenCalled();
  });

  it("shows the subtitle language control even with a single AI subtitle track", () => {
    const props = {
      ...baseProps(),
      subtitleChoices: [{ language: "ai-zh", label: "中文", ai: true }],
      subtitleLanguage: "ai-zh",
    };
    render(<LyricsToolsMenu {...props} />);
    fireEvent.click(screen.getByRole("button", { name: "歌词工具" }));
    const select = screen.getByLabelText("字幕语言") as HTMLSelectElement;
    expect(select.value).toBe("ai-zh");
    fireEvent.change(select, { target: { value: "off" } });
    expect(props.onSelectLanguage).toHaveBeenCalledWith("off");
  });
});
