// @vitest-environment jsdom

import { beforeEach, describe, expect, it } from "vitest";
import { useLyricsStore } from "./lyricsStore";

beforeEach(() => {
  useLyricsStore.setState({ saved: {}, subtitleLang: {}, bias: {}, biasSource: {} });
});

describe("lyricsStore bias source", () => {
  it("clamps and marks automatic bias, then manual adjustment locks the source", () => {
    useLyricsStore.getState().setBias("track-a", 1200, "auto");
    expect(useLyricsStore.getState().bias["track-a"]).toBe(1200);
    expect(useLyricsStore.getState().biasSource["track-a"]).toBe("auto");

    useLyricsStore.getState().adjustBias("track-a", 100);
    expect(useLyricsStore.getState().bias["track-a"]).toBe(1300);
    expect(useLyricsStore.getState().biasSource["track-a"]).toBe("manual");

    useLyricsStore.getState().setBias("track-b", -999_999, "auto");
    expect(useLyricsStore.getState().bias["track-b"]).toBe(-60_000);
  });

  it("reset removes the offset but keeps the manual lock so auto alignment cannot overwrite it", () => {
    useLyricsStore.getState().setBias("track-a", -800, "auto");
    useLyricsStore.getState().resetBias("track-a");
    expect(useLyricsStore.getState().bias["track-a"]).toBeUndefined();
    expect(useLyricsStore.getState().biasSource["track-a"]).toBe("manual");
  });
});
