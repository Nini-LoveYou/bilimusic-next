// @vitest-environment jsdom
// v1.0 ｜ 2026-12-12 ｜ 搜索会话缓存：顶栏请求只消费一次，其余切页沿用快照

import { beforeEach, describe, expect, it } from "vitest";
import {
  clearBiliSearchSession,
  consumeSearchRequest,
  readBiliSearchSession,
  writeBiliSearchSession,
  type BiliSearchSession,
} from "./bilibiliSearchSession";

function makeSession(patch: Partial<BiliSearchSession> = {}): BiliSearchSession {
  return {
    keyword: "周杰伦",
    results: [],
    total: 0,
    hasSearched: false,
    searchMode: "music",
    searchError: "",
    page: 1,
    hasMore: false,
    selectedBvid: "",
    selectedVideo: null,
    selectMode: false,
    selectedBvids: [],
    lastPlayed: null,
    ...patch,
  };
}

beforeEach(() => {
  clearBiliSearchSession();
});

describe("会话快照", () => {
  it("写入后能原样读回", () => {
    const session = makeSession({
      hasSearched: true,
      total: 37,
      page: 3,
      selectedBvids: ["BV1", "BV2"],
    });

    writeBiliSearchSession(session);

    expect(readBiliSearchSession()).toEqual(session);
  });

  it("清理后没有残留，可以重新写入", () => {
    writeBiliSearchSession(makeSession({ keyword: "林俊杰" }));
    clearBiliSearchSession();

    expect(readBiliSearchSession()).toBeNull();

    writeBiliSearchSession(makeSession({ keyword: "李荣浩" }));
    expect(readBiliSearchSession()?.keyword).toBe("李荣浩");
  });
});

describe("consumeSearchRequest", () => {
  it("初始 requestId 为 0 时不触发搜索", () => {
    expect(consumeSearchRequest(0)).toBe(false);
  });

  it("同一个 requestId 只消费一次，重复挂载不会重搜", () => {
    expect(consumeSearchRequest(2)).toBe(true);
    expect(consumeSearchRequest(2)).toBe(false);
    expect(consumeSearchRequest(2)).toBe(false);
  });

  it("顶栏再次搜索时 requestId 递增，重新消费", () => {
    expect(consumeSearchRequest(1)).toBe(true);
    expect(consumeSearchRequest(2)).toBe(true);
    expect(consumeSearchRequest(2)).toBe(false);
  });

  it("清空会话后 requestId 回到未消费状态", () => {
    expect(consumeSearchRequest(4)).toBe(true);
    clearBiliSearchSession();
    expect(consumeSearchRequest(4)).toBe(true);
  });
});
