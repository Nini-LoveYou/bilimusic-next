import { useState } from "react";
import type { PlayerTrack } from "../playerStore";
import { LIKED_PLAYLIST_ID, usePlaylistStore } from "../playlistStore";
import type { BiliAccount } from "../types";
import { Icon } from "./Icon";
import { PlaylistPickerDialog } from "./PlaylistPickerDialog";

interface TrackActionsProps {
  track?: PlayerTrack | null;
  resolveTrack?: () => Promise<PlayerTrack>;
  onPlay: () => void;
  onNotify: (message: string) => void;
  playTitle?: string;
  playDisabled?: boolean;
  playBusy?: boolean;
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
  onPlay,
  onNotify,
  playTitle = "播放",
  playDisabled = false,
  playBusy = false,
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
            className={`track-action-button is-like${liked ? " is-liked" : ""}`}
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
            <Icon name="heart" />
          </button>
        ) : null}
        <button
          className="track-action-button is-play"
          type="button"
          title={playTitle}
          aria-label={playTitle}
          disabled={playDisabled || playBusy}
          onClick={(event) => {
            event.stopPropagation();
            onPlay();
          }}
        >
          {playBusy ? <span className="bili-spinner" /> : <Icon name="play" />}
        </button>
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
