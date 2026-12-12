// v1.0 ｜ 2026-12-12 ｜ 窗口聚焦时识别剪贴板里的 B 站分享，准备弹窗数据

import { invoke } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  detectBilibiliShare,
  parseBilibiliVideoUrl,
  type BilibiliShareVideo,
} from "./bilibiliShare";
import type { BiliVideoDetail } from "./bilibiliTrack";
import { readClipboardWatchEnabled } from "./clipboardPreferences";

interface ClipboardSnapshot {
  text: string;
  sequence: number;
}

export interface ClipboardVideoState {
  open: boolean;
  loading: boolean;
  error: string;
  bvid: string;
  page: number;
  video: BiliVideoDetail | null;
}

const idleState: ClipboardVideoState = {
  open: false,
  loading: false,
  error: "",
  bvid: "",
  page: 1,
  video: null,
};

export function useClipboardVideoPrompt() {
  const [state, setState] = useState<ClipboardVideoState>(idleState);
  const lastSequence = useRef<number | null>(null);
  const requestId = useRef(0);
  const inspecting = useRef(false);

  const close = useCallback(() => {
    setState((current) => (current.open ? { ...current, open: false } : current));
  }, []);

  const load = useCallback(async (bvid: string, page: number) => {
    const sequence = ++requestId.current;
    setState({ open: true, loading: true, error: "", bvid, page, video: null });
    try {
      const video = await invoke<BiliVideoDetail>("get_bilibili_parts", { bvid });
      if (sequence !== requestId.current) return;
      setState({ open: true, loading: false, error: "", bvid, page, video });
    } catch (error) {
      if (sequence !== requestId.current) return;
      setState({
        open: true,
        loading: false,
        error: typeof error === "string" ? error : "无法读取这个 B 站视频。",
        bvid,
        page,
        video: null,
      });
    }
  }, []);

  const inspect = useCallback(async () => {
    if (inspecting.current || !readClipboardWatchEnabled()) return;
    inspecting.current = true;
    try {
      const snapshot = await invoke<ClipboardSnapshot | null>("read_clipboard_text").catch(
        () => null,
      );
      if (!snapshot || snapshot.sequence === lastSequence.current) return;
      lastSequence.current = snapshot.sequence;

      const target = detectBilibiliShare(snapshot.text);
      if (!target) return;

      let video: BilibiliShareVideo | null = null;
      if (target.kind === "video") {
        video = target;
      } else {
        const resolved = await invoke<string>("resolve_bilibili_share_url", {
          url: target.url,
        }).catch(() => "");
        video = resolved ? parseBilibiliVideoUrl(resolved) : null;
      }
      if (!video) return;
      await load(video.bvid, video.page);
    } finally {
      inspecting.current = false;
    }
  }, [load]);

  useEffect(() => {
    const initialTimer = window.setTimeout(() => void inspect(), 600);
    const handleFocus = () => void inspect();
    window.addEventListener("focus", handleFocus);
    let unlisten: (() => void) | null = null;
    try {
      void getCurrentWindow()
        .onFocusChanged(({ payload }) => {
          if (payload) void inspect();
        })
        .then((stop) => {
          unlisten = stop;
        })
        .catch(() => {});
    } catch {
      // 浏览器预览模式没有窗口 API。
    }
    return () => {
      window.clearTimeout(initialTimer);
      window.removeEventListener("focus", handleFocus);
      unlisten?.();
    };
  }, [inspect]);

  return {
    ...state,
    close,
    retry: () => {
      if (state.bvid) void load(state.bvid, state.page);
    },
  };
}
