import { useEffect, useState, type FormEvent } from "react";
import { usePlayerStore } from "../playerStore";
import {
  playlistTrackToPlayerTrack,
  usePlaylistStore,
  type MusicPlaylist,
} from "../playlistStore";
import { ConfirmDialog } from "./ConfirmDialog";
import { Icon } from "./Icon";
import { ModalOverlay } from "./ModalOverlay";
import { PlaylistCoverEditor } from "./PlaylistCoverEditor";
import { RemoteArtwork } from "./RemoteArtwork";

interface PlaylistsViewProps {
  onNotify: (message: string) => void;
}

function formatDuration(seconds: number) {
  const safe = Math.max(0, Math.floor(seconds));
  const hours = Math.floor(safe / 3600);
  const minutes = Math.floor((safe % 3600) / 60);
  const rest = safe % 60;
  if (hours > 0) {
    return `${hours}:${String(minutes).padStart(2, "0")}:${String(rest).padStart(2, "0")}`;
  }
  return `${minutes}:${String(rest).padStart(2, "0")}`;
}

function playlistCover(playlist: MusicPlaylist) {
  if (playlist.coverUrl) return playlist.coverUrl;
  const track = playlist.tracks.find((item) => item.sourceCoverUrl || item.coverUrl);
  return track?.sourceCoverUrl || track?.coverUrl || null;
}

export function PlaylistsView({ onNotify }: PlaylistsViewProps) {
  const playlists = usePlaylistStore((state) => state.playlists);
  const createPlaylist = usePlaylistStore((state) => state.createPlaylist);
  const updatePlaylist = usePlaylistStore((state) => state.updatePlaylist);
  const deletePlaylist = usePlaylistStore((state) => state.deletePlaylist);
  const removeTrack = usePlaylistStore((state) => state.removeTrack);
  const recordPlay = usePlaylistStore((state) => state.recordPlay);
  const playQueue = usePlayerStore((state) => state.playQueue);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [newTitle, setNewTitle] = useState("");
  const [newDescription, setNewDescription] = useState("");
  const [renameOpen, setRenameOpen] = useState(false);
  const [renameTitle, setRenameTitle] = useState("");
  const [renameDescription, setRenameDescription] = useState("");
  const [renameCover, setRenameCover] = useState<string | null>(null);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const selected = playlists.find((playlist) => playlist.id === selectedId) ?? null;

  useEffect(() => {
    if (selectedId && !playlists.some((playlist) => playlist.id === selectedId)) {
      setSelectedId(null);
    }
  }, [playlists, selectedId]);

  const openCreate = () => {
    setNewTitle("");
    setNewDescription("");
    setCreateOpen(true);
  };

  const submitCreate = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!newTitle.trim()) return;
    const playlist = createPlaylist({
      title: newTitle,
      description: newDescription,
    });
    setCreateOpen(false);
    setSelectedId(playlist.id);
    onNotify(`已新建歌单「${playlist.title}」`);
  };

  const openRename = () => {
    if (!selected) return;
    setRenameTitle(selected.title);
    setRenameDescription(selected.description);
    setRenameCover(selected.coverUrl);
    setRenameOpen(true);
  };

  const submitRename = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!selected || !renameTitle.trim()) return;
    updatePlaylist(selected.id, {
      title: renameTitle,
      description: renameDescription,
      coverUrl: renameCover,
    });
    setRenameOpen(false);
    onNotify("歌单信息已更新");
  };

  const confirmDelete = () => {
    if (!selected) return;
    deletePlaylist(selected.id);
    setSelectedId(null);
    setDeleteOpen(false);
    onNotify("歌单已删除");
  };

  const playPlaylist = async (playlist: MusicPlaylist, startIndex = 0) => {
    if (playlist.tracks.length === 0) {
      onNotify("这个歌单还是空的");
      return;
    }
    recordPlay(playlist.id);
    await playQueue(playlist.tracks.map(playlistTrackToPlayerTrack), startIndex);
    const track = playlist.tracks[startIndex];
    onNotify(track ? `正在播放《${track.title}》` : "开始播放歌单");
  };

  if (selected) {
    return (
      <div className="view source-page collection-page is-active" data-panel="playlists">
        <header className="collection-detail-head">
          <button
            className="collection-back"
            type="button"
            aria-label="返回歌单列表"
            onClick={() => {
              setSelectedId(null);
              setDeleteOpen(false);
            }}
          >
            <Icon name="arrow" />
          </button>
          <RemoteArtwork
            className="collection-detail-cover"
            src={playlistCover(selected)}
            fallbackIcon="playlist"
            variant="card"
          />
          <div className="collection-detail-copy">
            <span>我的歌单</span>
            <h1>{selected.title}</h1>
            <p>{selected.description || "还没有描述，给这个歌单写一句话吧。"}</p>
            <small>
              {selected.tracks.length} 首音乐 · {selected.playCount} 次播放
            </small>
          </div>
          <div className="collection-detail-actions">
            <button
              className="collection-secondary"
              type="button"
              onClick={openRename}
            >
              编辑信息
            </button>
            <button
              className="collection-danger"
              type="button"
              onClick={() => setDeleteOpen(true)}
            >
              删除歌单
            </button>
            <button
              className="collection-primary"
              type="button"
              disabled={selected.tracks.length === 0}
              onClick={() => void playPlaylist(selected, 0)}
            >
              <Icon name="play" />
              播放全部
            </button>
          </div>
        </header>

        {selected.tracks.length === 0 ? (
          <div className="collection-empty-detail">
            <span>
              <Icon name="playlist" />
            </span>
            <h2>这个歌单还是空的</h2>
            <p>去 B站收藏夹点开一个收藏夹，把喜欢的视频逐首加入这个歌单。</p>
          </div>
        ) : (
          <div className="playlist-track-list">
            {selected.tracks.map((track, index) => (
              <article className="playlist-track-row" key={track.id}>
                <button
                  className="playlist-track-main"
                  type="button"
                  onClick={() => void playPlaylist(selected, index)}
                >
                  <span className="playlist-track-index">
                    {String(index + 1).padStart(2, "0")}
                  </span>
                  <RemoteArtwork
                    className="playlist-track-cover"
                    src={track.sourceCoverUrl || track.coverUrl}
                    fallbackIcon={track.source === "local" ? "import" : "search-play"}
                    variant="thumb"
                  />
                  <span className="playlist-track-copy">
                    <strong>{track.title}</strong>
                    <span>
                      {track.artist}
                      {track.album ? ` · ${track.album}` : ""}
                    </span>
                  </span>
                  <span className="playlist-track-duration">
                    {formatDuration(track.durationSeconds)}
                  </span>
                  <span className="playlist-track-play" aria-hidden="true">
                    <Icon name="play" />
                  </span>
                </button>
                <button
                  className="playlist-track-remove"
                  type="button"
                  aria-label={`从歌单移除 ${track.title}`}
                  onClick={() => removeTrack(selected.id, track.id)}
                >
                  ×
                </button>
              </article>
            ))}
          </div>
        )}

        {renameOpen ? (
          <ModalOverlay
            className="playlist-modal-backdrop"
            onClose={() => setRenameOpen(false)}
          >
            <form className="playlist-modal playlist-info-form" onSubmit={submitRename}>
              <header className="playlist-modal-head">
                <div className="playlist-modal-title-wrap">
                  <span>歌单信息</span>
                  <h2 className="playlist-modal-title">编辑歌单</h2>
                </div>
                <button
                  className="playlist-modal-close"
                  type="button"
                  aria-label="关闭"
                  onClick={() => setRenameOpen(false)}
                >
                  <Icon name="close" />
                </button>
              </header>
              <label>
                <span>歌单名称</span>
                <input
                  value={renameTitle}
                  maxLength={60}
                  autoFocus
                  onChange={(event) => setRenameTitle(event.target.value)}
                />
              </label>
              <label>
                <span>描述</span>
                <input
                  value={renameDescription}
                  maxLength={120}
                  onChange={(event) => setRenameDescription(event.target.value)}
                />
              </label>
              <PlaylistCoverEditor
                coverUrl={renameCover}
                tracks={selected.tracks}
                onChange={setRenameCover}
                onNotify={onNotify}
              />
              <div className="playlist-create-actions">
                <button type="button" onClick={() => setRenameOpen(false)}>
                  取消
                </button>
                <button className="is-primary" type="submit" disabled={!renameTitle.trim()}>
                  保存
                </button>
              </div>
            </form>
          </ModalOverlay>
        ) : null}

        <ConfirmDialog
          open={deleteOpen}
          eyebrow="危险操作"
          title="删除这个歌单？"
          confirmLabel="确认删除"
          onClose={() => setDeleteOpen(false)}
          onConfirm={confirmDelete}
        >
          <p>
            「{selected.title}」将从我的歌单中移除，歌单内的{" "}
            {selected.tracks.length} 首音乐不会被删除。此操作无法撤销。
          </p>
        </ConfirmDialog>
      </div>
    );
  }

  return (
    <div className="view source-page collection-page is-active" data-panel="playlists">
      <header className="view-head">
        <div>
          <h1>我的歌单</h1>
          <p>把 B 站收藏和本地音乐整理成自己的播放列表。</p>
        </div>
        <div className="collection-head-actions">
          <div className="source-status">
            <span className="dot" aria-hidden="true" />
            {playlists.length} 个歌单
          </div>
          <button className="collection-primary" type="button" onClick={openCreate}>
            <span>+</span>
            新建歌单
          </button>
        </div>
      </header>

      {playlists.length === 0 ? (
        <div className="collection-empty-detail">
          <span>
            <Icon name="playlist" />
          </span>
          <h2>从第一个歌单开始</h2>
          <p>新建一个歌单，然后去 B站收藏夹把喜欢的音乐逐首放进来。</p>
          <button className="collection-primary" type="button" onClick={openCreate}>
            新建歌单
          </button>
        </div>
      ) : (
        <div className="collection-grid">
          {playlists.map((playlist) => (
            <button
              className="collection-card"
              type="button"
              key={playlist.id}
              onClick={() => setSelectedId(playlist.id)}
            >
              <RemoteArtwork
                className="collection-card-cover"
                src={playlistCover(playlist)}
                fallbackIcon="playlist"
                variant="card"
              />
              <span className="collection-card-copy">
                <strong>{playlist.title}</strong>
                <span>
                  {playlist.tracks.length} 首音乐 · {playlist.playCount} 次播放
                </span>
              </span>
            </button>
          ))}
        </div>
      )}

      {createOpen ? (
        <ModalOverlay
          className="playlist-modal-backdrop"
          onClose={() => setCreateOpen(false)}
        >
          <form className="playlist-modal playlist-info-form" onSubmit={submitCreate}>
            <header className="playlist-modal-head">
              <div className="playlist-modal-title-wrap">
                <span>新建歌单</span>
                <h2 className="playlist-modal-title">给歌单起个名字</h2>
              </div>
              <button
                className="playlist-modal-close"
                type="button"
                aria-label="关闭"
                onClick={() => setCreateOpen(false)}
              >
                <Icon name="close" />
              </button>
            </header>
            <label>
              <span>歌单名称</span>
              <input
                value={newTitle}
                maxLength={60}
                autoFocus
                placeholder="例如：夜里循环的歌"
                onChange={(event) => setNewTitle(event.target.value)}
              />
            </label>
            <label>
              <span>描述（可选）</span>
              <input
                value={newDescription}
                maxLength={120}
                placeholder="给这个歌单留一句话"
                onChange={(event) => setNewDescription(event.target.value)}
              />
            </label>
            <div className="playlist-create-actions">
              <button type="button" onClick={() => setCreateOpen(false)}>
                取消
              </button>
              <button className="is-primary" type="submit" disabled={!newTitle.trim()}>
                创建歌单
              </button>
            </div>
          </form>
        </ModalOverlay>
      ) : null}
    </div>
  );
}
