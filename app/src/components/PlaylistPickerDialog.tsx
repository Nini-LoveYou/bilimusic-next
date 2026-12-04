import { useEffect, useState, type FormEvent } from "react";
import type { PlayerTrack } from "../playerStore";
import { usePlaylistStore } from "../playlistStore";
import { Icon } from "./Icon";
import { RemoteArtwork } from "./RemoteArtwork";

interface PlaylistPickerDialogProps {
  open: boolean;
  tracks: PlayerTrack[];
  onClose: () => void;
  onNotify: (message: string) => void;
}

export function PlaylistPickerDialog({
  open,
  tracks,
  onClose,
  onNotify,
}: PlaylistPickerDialogProps) {
  const playlists = usePlaylistStore((state) => state.playlists);
  const createPlaylist = usePlaylistStore((state) => state.createPlaylist);
  const addTracks = usePlaylistStore((state) => state.addTracks);
  const [isCreating, setIsCreating] = useState(false);
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");

  useEffect(() => {
    if (!open) return;
    setIsCreating(playlists.length === 0);
    setTitle("");
    setDescription("");
  }, [open, playlists.length]);

  useEffect(() => {
    if (!open) return;
    const handleKeydown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", handleKeydown);
    return () => window.removeEventListener("keydown", handleKeydown);
  }, [open, onClose]);

  if (!open) return null;

  const addToPlaylist = (playlistId: string) => {
    const added = addTracks(playlistId, tracks);
    if (added === 0) {
      onNotify("这些歌曲已经在歌单里了");
      return;
    }
    onNotify(`已加入 ${added} 首音乐`);
    onClose();
  };

  const createAndAdd = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!title.trim()) return;
    const playlist = createPlaylist({
      title,
      description,
      coverUrl: tracks[0]?.sourceCoverUrl ?? tracks[0]?.coverUrl ?? null,
    });
    addTracks(playlist.id, tracks);
    onNotify(`已新建歌单「${playlist.title}」并加入 ${tracks.length} 首音乐`);
    onClose();
  };

  return (
    <div
      className="playlist-modal-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <section className="playlist-modal" role="dialog" aria-modal="true" aria-label="加入歌单">
        <header className="playlist-modal-head">
          <div>
            <span>收藏到歌单</span>
            <h2>{tracks.length === 1 ? tracks[0]?.title : `${tracks.length} 首音乐`}</h2>
          </div>
          <button type="button" aria-label="关闭" onClick={onClose}>
            <Icon name="close" />
          </button>
        </header>

        {!isCreating ? (
          <>
            <div className="playlist-picker-list">
              {playlists.map((playlist) => (
                <button
                  type="button"
                  className="playlist-picker-item"
                  key={playlist.id}
                  onClick={() => addToPlaylist(playlist.id)}
                >
                  <RemoteArtwork
                    src={playlist.coverUrl}
                    fallbackIcon="playlist"
                    variant="thumb"
                  />
                  <span>
                    <strong>{playlist.title}</strong>
                    <small>{playlist.tracks.length} 首音乐</small>
                  </span>
                  <Icon name="arrow" />
                </button>
              ))}
            </div>
            <button
              className="playlist-picker-new"
              type="button"
              onClick={() => setIsCreating(true)}
            >
              <span>+</span>
              新建歌单
            </button>
          </>
        ) : (
          <form className="playlist-create-form" onSubmit={createAndAdd}>
            <label>
              <span>歌单名称</span>
              <input
                value={title}
                maxLength={60}
                autoFocus
                placeholder="例如：夜里循环的歌"
                onChange={(event) => setTitle(event.target.value)}
              />
            </label>
            <label>
              <span>描述（可选）</span>
              <input
                value={description}
                maxLength={120}
                placeholder="给这个歌单留一句话"
                onChange={(event) => setDescription(event.target.value)}
              />
            </label>
            <div className="playlist-create-actions">
              {playlists.length > 0 ? (
                <button type="button" onClick={() => setIsCreating(false)}>
                  返回
                </button>
              ) : null}
              <button className="is-primary" type="submit" disabled={!title.trim()}>
                新建并加入
              </button>
            </div>
          </form>
        )}
      </section>
    </div>
  );
}
