import { useEffect, useState, type FormEvent } from "react";
import type { PlayerTrack } from "../playerStore";
import { saveTrackMetadata } from "../trackMetadata";
import { Icon } from "./Icon";
import { ModalOverlay } from "./ModalOverlay";

interface TrackEditDialogProps {
  track: PlayerTrack;
  open: boolean;
  onClose: () => void;
  onNotify: (message: string) => void;
}

function errorMessage(error: unknown, fallback: string) {
  return typeof error === "string" ? error : error instanceof Error ? error.message : fallback;
}

export function TrackEditDialog({ track, open, onClose, onNotify }: TrackEditDialogProps) {
  const [title, setTitle] = useState(track.title);
  const [artist, setArtist] = useState(track.artist);
  const [album, setAlbum] = useState(track.album ?? "");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setTitle(track.title);
    setArtist(track.artist);
    setAlbum(track.album ?? "");
    setBusy(false);
  }, [track]);

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!title.trim() || busy) return;
    setBusy(true);
    try {
      await saveTrackMetadata(track, {
        title: title.trim(),
        artist: artist.trim(),
        album: album.trim() || null,
      });
      onNotify(
        track.source === "local"
          ? "歌曲信息已写入音频文件并同步更新"
          : "歌曲显示信息已更新",
      );
      onClose();
    } catch (error) {
      onNotify(errorMessage(error, "保存歌曲信息失败。"));
    } finally {
      setBusy(false);
    }
  };

  return (
    <ModalOverlay
      open={open}
      className="playlist-modal-backdrop"
      onClose={busy ? () => {} : onClose}
    >
      <form className="playlist-modal playlist-info-form track-edit-form" onSubmit={submit}>
        <header className="playlist-modal-head">
          <div className="playlist-modal-title-wrap">
            <span>歌曲信息</span>
            <h2 className="playlist-modal-title">编辑歌曲</h2>
          </div>
          <button
            className="playlist-modal-close"
            type="button"
            aria-label="关闭"
            disabled={busy}
            onClick={onClose}
          >
            <Icon name="close" />
          </button>
        </header>

        <p className="track-edit-note">
          {track.source === "local"
            ? "保存后会写入本地音频文件标签，并同步更新歌单、队列和播放历史。"
            : "B站歌曲只能修改本应用内的显示信息，不会改动 B站视频资料。"}
        </p>

        <label>
          <span>歌曲标题</span>
          <input
            value={title}
            maxLength={200}
            autoFocus
            onChange={(event) => setTitle(event.target.value)}
          />
        </label>
        <label>
          <span>艺人</span>
          <input
            value={artist}
            maxLength={200}
            placeholder="未知艺人"
            onChange={(event) => setArtist(event.target.value)}
          />
        </label>
        <label>
          <span>专辑</span>
          <input
            value={album}
            maxLength={200}
            placeholder="可不填"
            onChange={(event) => setAlbum(event.target.value)}
          />
        </label>

        <div className="playlist-create-actions">
          <button type="button" disabled={busy} onClick={onClose}>
            取消
          </button>
          <button className="is-primary" type="submit" disabled={!title.trim() || busy}>
            {busy ? "正在保存..." : "保存"}
          </button>
        </div>
      </form>
    </ModalOverlay>
  );
}
