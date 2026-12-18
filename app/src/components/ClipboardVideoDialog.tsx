// v1.0 ｜ 2026-12-12 ｜ 剪贴板识别到 B 站视频时的播放确认弹窗

import { invoke } from "@tauri-apps/api/core";
import { useEffect, useState } from "react";
import {
  trackFromVideoPart,
  type BiliVideoDetail,
  type BiliVideoPart,
} from "../bilibiliTrack";
import { readPreferredQualityId } from "../playbackPreferences";
import { usePlayerStore, type PlayerTrack } from "../playerStore";
import { CoverImage } from "./CoverImage";
import { Icon } from "./Icon";
import { ModalOverlay } from "./ModalOverlay";

interface PlaybackInfo {
  streamUrl: string;
  qualityLabel: string;
  fallback: boolean;
  fallbackMessage: string;
}

interface ClipboardVideoDialogProps {
  open: boolean;
  loading: boolean;
  error: string;
  video: BiliVideoDetail | null;
  defaultPage: number;
  onClose: () => void;
  onRetry: () => void;
  onAddToPlaylist: (
    track: PlayerTrack,
    videoSource: { bvid: string; title: string },
  ) => void;
  onNotify: (message: string) => void;
}

function formatCount(value: number) {
  if (value >= 100_000_000) return `${(value / 100_000_000).toFixed(1)} 亿`;
  if (value >= 10_000) return `${(value / 10_000).toFixed(1)} 万`;
  return value.toLocaleString("zh-CN");
}

function formatDuration(seconds: number) {
  const safe = Math.max(0, Math.round(seconds));
  const hours = Math.floor(safe / 3600);
  const minutes = Math.floor((safe % 3600) / 60);
  const rest = safe % 60;
  if (hours > 0) {
    return `${hours}:${String(minutes).padStart(2, "0")}:${String(rest).padStart(2, "0")}`;
  }
  return `${minutes}:${String(rest).padStart(2, "0")}`;
}

export function ClipboardVideoDialog({
  open,
  loading,
  error,
  video,
  defaultPage,
  onClose,
  onRetry,
  onAddToPlaylist,
  onNotify,
}: ClipboardVideoDialogProps) {
  const playQueue = usePlayerStore((state) => state.playQueue);
  const [page, setPage] = useState(defaultPage);
  const [busyCid, setBusyCid] = useState<number | null>(null);

  useEffect(() => {
    setPage(defaultPage);
  }, [defaultPage, video?.bvid]);

  const activePart = video?.parts.find((part) => part.page === page) ?? video?.parts[0] ?? null;

  async function play(part: BiliVideoPart) {
    if (!video) return;
    setBusyCid(part.cid);
    try {
      const playback = await invoke<PlaybackInfo>("get_bilibili_playback", {
        bvid: video.bvid,
        cid: part.cid,
        qualityId: readPreferredQualityId(),
      });
      const track = trackFromVideoPart(
        video,
        part,
        playback.streamUrl,
        playback.qualityLabel,
      );
      await playQueue([track], 0);
      const fallbackNote = playback.fallback ? ` · ${playback.fallbackMessage}` : "";
      onNotify(`正在播放《${track.title}》 · ${playback.qualityLabel}${fallbackNote}`);
      onClose();
    } catch (playError) {
      onNotify(typeof playError === "string" ? playError : "无法播放这个视频。");
    } finally {
      setBusyCid(null);
    }
  }

  return (
    <ModalOverlay open={open} className="clipboard-video-backdrop" onClose={onClose}>
      <section
        className="clipboard-video-dialog"
        role="dialog"
        aria-modal="true"
        aria-label="剪贴板里的 B 站视频"
      >
        <header className="clipboard-video-head">
          <div className="clipboard-video-heading">
            <span>剪贴板 · B站视频</span>
            <h2>{video?.title ?? (loading ? "正在读取视频信息" : "没有读取到这个视频")}</h2>
          </div>
          <button
            className="playlist-modal-close"
            type="button"
            aria-label="关闭"
            onClick={onClose}
          >
            <Icon name="close" />
          </button>
        </header>

        {loading ? (
          <div className="clipboard-video-state">
            <span className="bili-spinner" aria-hidden="true" />
            <p>正在向 B 站读取这个视频的分 P 与音轨。</p>
          </div>
        ) : error ? (
          <div className="clipboard-video-state">
            <p>{error}</p>
            <button className="collection-secondary" type="button" onClick={onRetry}>
              重试
            </button>
          </div>
        ) : video ? (
          <>
            <div className="clipboard-video-summary">
              <div className="clipboard-video-cover">
                <CoverImage
                  src={video.coverUrl}
                  alt={video.title}
                  variant="card"
                  fallback={<span className="clipboard-video-cover-empty" aria-hidden="true" />}
                />
              </div>
              <div className="clipboard-video-facts">
                <span>{video.artist}</span>
                <span>
                  {formatCount(video.playCount)} 次播放
                  {video.parts.length > 1 ? ` · ${video.parts.length} 个分P` : ""}
                </span>
                <small>{video.bvid}</small>
              </div>
            </div>

            {video.description ? (
              <p className="clipboard-video-desc">{video.description}</p>
            ) : null}

            {video.parts.length > 1 ? (
              <ol className="clipboard-video-parts" aria-label="选择分 P">
                {video.parts.map((part) => (
                  <li key={part.cid}>
                    <button
                      type="button"
                      className={part.cid === activePart?.cid ? "is-active" : undefined}
                      disabled={busyCid !== null}
                      onClick={() => setPage(part.page)}
                    >
                      <span>P{part.page}</span>
                      <strong>{part.title}</strong>
                      <small>{formatDuration(part.durationSeconds)}</small>
                    </button>
                  </li>
                ))}
              </ol>
            ) : null}

            <div className="clipboard-video-actions">
              <button
                className="collection-secondary"
                type="button"
                disabled={!activePart}
                onClick={() => {
                  if (!activePart || !video) return;
                  onAddToPlaylist(trackFromVideoPart(video, activePart), {
                    bvid: video.bvid,
                    title: video.title,
                  });
                }}
              >
                <Icon name="playlist-plus" />
                保存到歌单
              </button>
              <button
                className="collection-primary"
                type="button"
                disabled={!activePart || busyCid !== null}
                onClick={() => activePart && void play(activePart)}
              >
                <Icon name="play" />
                {busyCid !== null
                  ? "正在准备音轨…"
                  : activePart && video.parts.length > 1
                    ? `播放 P${activePart.page}`
                    : "直接播放"}
              </button>
            </div>
          </>
        ) : null}
      </section>
    </ModalOverlay>
  );
}
