import { useState } from "react";
import type { PlayerTrack } from "../playerStore";
import { LIKED_PLAYLIST_ID, usePlaylistStore } from "../playlistStore";
import type { BiliAccount } from "../types";
import { Icon } from "./Icon";
import { LikeHeart } from "./LikeHeart";
import { PlaylistPickerDialog } from "./PlaylistPickerDialog";

interface TrackActionsProps {
  track?: PlayerTrack | null;
  resolveTrack?: () => Promise<PlayerTrack>;
  onNotify: (message: string) => void;
  className?: string;
  bilibiliVideo?: { bvid: string; title: string } | null;
  account?: BiliAccount | null;
  onOpenAccount?: () => void;
  sourcePlaylistId?: string | null;
  showLike?: boolean;
}

function errorMessage(error: unknown, fallback: string) {
  return typeof error === "string" ? error : error instanceof Error ? error.message : fallback;
}

export function TrackActions({
  track = null,
  resolveTrack,
  onNotify,
  className = "",
  bilibiliVideo = null,
  account = null,
  onOpenAccount,
  sourcePlaylistId = null,
  showLike = true,
}: TrackActionsProps) {
  const [resolvedTrack, setResolvedTrack] = useState<PlayerTrack | null>(null);
  const [resolving, setResolving] = useState(false);
  const [pickerTrack, setPickerTrack] = useState<PlayerTrack | null>(null);
  // 曲目可能先异步解析、再切换喜欢状态，不在同一次渲染里；成功后直接发一次弹跳脉冲。
  const [likePulse, setLikePulse] = useState(0);
  const effectiveTrack = track ?? resolvedTrack;
  const liked = usePlaylistStore((state) =>
    Boolean(
      effectiveTrack &&
        state.playlists
          .find((playlist) => playlist.id === LIKED_PLAYLIST_ID)
          ?.tracks.some((item) => item.id === effectiveTrack.id),
    ),
  );
  const toggleTrackLike = usePlaylistStore((state) => state.toggleTrackLike);

  const resolve = async () => {
    if (track) return track;
    if (resolvedTrack) return resolvedTrack;
    if (!resolveTrack) {
      onNotify("暂时无法读取这首音乐的信息。");
      return null;
    }

    setResolving(true);
    try {
      const nextTrack = await resolveTrack();
      setResolvedTrack(nextTrack);
      return nextTrack;
    } catch (error) {
      onNotify(errorMessage(error, "读取歌曲信息失败。"));
      return null;
    } finally {
      setResolving(false);
    }
  };

  const toggleLike = async () => {
    const target = await resolve();
    if (!target) return;
    const likedPlaylist = usePlaylistStore
      .getState()
      .playlists.find((playlist) => playlist.id === LIKED_PLAYLIST_ID);
    const nowLiked = toggleTrackLike(target);
    setLikePulse((value) => value + 1);
    if (nowLiked) {
      onNotify(
        likedPlaylist?.hidden
          ? "已加入我喜欢的音乐（当前已隐藏）"
          : "已加入我喜欢的音乐",
      );
      return;
    }
    onNotify("已从我喜欢的音乐移除");
  };

  const openPicker = async () => {
    const target = await resolve();
    if (target) setPickerTrack(target);
  };

  return (
    <>
      <div
        className={`track-actions-inline${className ? ` ${className}` : ""}`}
        role="group"
        aria-label={effectiveTrack ? `${effectiveTrack.title}的操作` : "歌曲操作"}
      >
        <button
          className="track-action-button"
          type="button"
          title={sourcePlaylistId ? "加入其他歌单" : "加入歌单"}
          aria-label={
            effectiveTrack
              ? `将 ${effectiveTrack.title} 加入${sourcePlaylistId ? "其他" : ""}歌单`
              : sourcePlaylistId
                ? "加入其他歌单"
                : "加入歌单"
          }
          disabled={resolving}
          onClick={(event) => {
            event.stopPropagation();
            void openPicker();
          }}
        >
          {resolving ? <span className="bili-spinner" /> : <Icon name="playlist-plus" />}
        </button>
        {showLike ? (
          <button
            className={`track-action-button is-like like-button${liked ? " is-liked" : ""}`}
            type="button"
            title={liked ? "取消喜欢" : "加入我喜欢的音乐"}
            aria-label={
              effectiveTrack
                ? `${liked ? "取消喜欢" : "喜欢"}${effectiveTrack.title}`
                : "喜欢这首歌曲"
            }
            aria-pressed={liked}
            disabled={resolving}
            onClick={(event) => {
              event.stopPropagation();
              void toggleLike();
            }}
          >
            <LikeHeart liked={liked} pulse={likePulse} />
          </button>
        ) : null}
      </div>

      {pickerTrack ? (
        <PlaylistPickerDialog
          open
          tracks={[pickerTrack]}
          bilibiliVideo={bilibiliVideo}
          account={account}
          onOpenAccount={onOpenAccount}
          excludedPlaylistId={sourcePlaylistId}
          sourcePlaylistId={sourcePlaylistId}
          onClose={() => setPickerTrack(null)}
          onNotify={onNotify}
        />
      ) : null}
    </>
  );
}
