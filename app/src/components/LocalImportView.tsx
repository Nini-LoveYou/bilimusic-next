import {
  useEffect,
  useState,
  type FormEvent,
  type MouseEvent as ReactMouseEvent,
} from "react";
import {
  parentFolderNameFromPath,
  pickLocalFolder,
  pickLocalTracks,
  refreshSessionTrackCovers,
} from "../localLibrary";
import { useLocalImportStore } from "../localImportStore";
import {
  useLocalMusicStore,
  type LocalMusicFolder,
} from "../localLibraryStore";
import { usePlayerStore, type PlayerTrack } from "../playerStore";
import { playlistTrackToPlayerTrack } from "../playlistStore";
import { useHeldValue, useHoldForExit } from "../useExitMotion";
import { ConfirmDialog } from "./ConfirmDialog";
import { Icon } from "./Icon";
import { ModalOverlay } from "./ModalOverlay";
import { RemoteArtwork } from "./RemoteArtwork";
import { useSongContextMenu } from "./SongContextMenu";
import { TrackActions } from "./TrackActions";

interface LocalImportViewProps {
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

function formatCount(value: number) {
  if (value >= 100_000_000) return `${(value / 100_000_000).toFixed(1)} 亿`;
  if (value >= 10_000) return `${(value / 10_000).toFixed(1)} 万`;
  return value.toLocaleString("zh-CN");
}

function folderCover(folder: LocalMusicFolder) {
  return folder.tracks[0]?.sourceCoverUrl || folder.tracks[0]?.coverUrl || null;
}

function errorMessage(error: unknown, fallback: string) {
  return typeof error === "string" ? error : error instanceof Error ? error.message : fallback;
}

export function LocalImportView({ onNotify }: LocalImportViewProps) {
  const { openSongMenu } = useSongContextMenu();
  const folders = useLocalMusicStore((state) => state.folders);
  const createFolder = useLocalMusicStore((state) => state.createFolder);
  const renameFolder = useLocalMusicStore((state) => state.renameFolder);
  const deleteFolder = useLocalMusicStore((state) => state.deleteFolder);
  const removeTrack = useLocalMusicStore((state) => state.removeTrack);
  const recordPlay = useLocalMusicStore((state) => state.recordPlay);
  const refreshTrackCovers = useLocalMusicStore((state) => state.refreshTrackCovers);
  const playQueue = usePlayerStore((state) => state.playQueue);
  const pendingImport = useLocalImportStore((state) => state.pending);
  const queueImport = useLocalImportStore((state) => state.queueImport);
  const clearImport = useLocalImportStore((state) => state.clearImport);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [isPicking, setIsPicking] = useState<"files" | "folder" | null>(null);
  const [importTitle, setImportTitle] = useState("");
  const [renameOpen, setRenameOpen] = useState(false);
  const [renameTitle, setRenameTitle] = useState("");
  const [deleteOpen, setDeleteOpen] = useState(false);
  // 文件夹与详情切换时先让旧页面淡出，再换内容。
  const { held: viewSelectedId, exiting: viewExiting } = useHoldForExit(selectedId);
  const selected = folders.find((folder) => folder.id === viewSelectedId) ?? null;
  // 导入弹窗关闭时 pendingImport 会清空，退场期间用它留住内容。
  const shownPendingImport = useHeldValue(pendingImport);

  useEffect(() => {
    if (pendingImport) setImportTitle(pendingImport.defaultTitle);
  }, [pendingImport]);

  useEffect(() => {
    if (selectedId && !folders.some((folder) => folder.id === selectedId)) {
      setSelectedId(null);
      setDeleteOpen(false);
    }
  }, [folders, selectedId]);

  useEffect(() => {
    const paths = useLocalMusicStore
      .getState()
      .folders.flatMap((folder) =>
        folder.tracks
          .map((track) => track.localPath)
          .filter((path): path is string => Boolean(path)),
      );
    if (paths.length === 0) return;

    let cancelled = false;
    void refreshSessionTrackCovers(paths)
      .then((covers) => {
        if (!cancelled) refreshTrackCovers(covers);
      })
      .catch(() => {
        // Old local artwork URLs can fail after restart; playback still resolves on demand.
      });
    return () => {
      cancelled = true;
    };
  }, [refreshTrackCovers]);

  const chooseFiles = async () => {
    setIsPicking("files");
    try {
      const tracks = await pickLocalTracks();
      if (tracks.length === 0) return;
      const defaultTitle = parentFolderNameFromPath(tracks[0]?.localPath);
      queueImport({ kind: "files", defaultTitle, tracks });
    } catch (error) {
      onNotify(errorMessage(error, "导入本地音乐失败。"));
    } finally {
      setIsPicking(null);
    }
  };

  const chooseFolder = async () => {
    setIsPicking("folder");
    try {
      const result = await pickLocalFolder();
      if (result.tracks.length === 0) return;
      const defaultTitle = result.name || "本地音乐";
      queueImport({ kind: "folder", defaultTitle, tracks: result.tracks });
    } catch (error) {
      onNotify(errorMessage(error, "导入音乐文件夹失败。"));
    } finally {
      setIsPicking(null);
    }
  };

  const closeImportDialog = () => {
    clearImport();
    setImportTitle("");
  };

  const submitImport = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!pendingImport || !importTitle.trim()) return;
    const folder = createFolder(importTitle, pendingImport.tracks);
    setSelectedId(folder.id);
    setDeleteOpen(false);
    closeImportDialog();
    onNotify(`已新建本地文件夹「${folder.title}」，导入 ${folder.tracks.length} 首音乐`);
  };

  const openRename = () => {
    if (!selected) return;
    setRenameTitle(selected.title);
    setRenameOpen(true);
  };

  const submitRename = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!selected || !renameTitle.trim()) return;
    renameFolder(selected.id, renameTitle);
    setRenameOpen(false);
    onNotify("本地文件夹名称已更新");
  };

  const playFolder = async (folder: LocalMusicFolder, startIndex = 0) => {
    if (folder.tracks.length === 0) {
      onNotify("这个本地文件夹还是空的");
      return;
    }
    recordPlay(folder.id);
    await playQueue(folder.tracks.map(playlistTrackToPlayerTrack), startIndex);
    const track = folder.tracks[startIndex];
    onNotify(track ? `正在播放《${track.title}》` : "开始播放本地音乐");
  };

  const openLocalTrackMenu = (
    event: ReactMouseEvent<HTMLElement>,
    folder: LocalMusicFolder,
    track: PlayerTrack,
    index: number,
  ) => {
    openSongMenu(event, {
      track,
      onPlay: () => playFolder(folder, index),
      move: {
        label: "移动到其他歌单",
        pickerNote: "加入成功后会从当前本地文件夹移除，电脑里的音频文件不会被移动或删除。",
        onTracksAdded: (_playlistId, addedCount) => {
          if (addedCount > 0) removeTrack(folder.id, track.id);
        },
      },
      delete: {
        label: "从本地文件夹移除",
        successMessage: `已从本地文件夹移除《${track.title}》`,
        run: () => removeTrack(folder.id, track.id),
      },
    });
  };

  if (selected) {
    return (
      <div
        className={`view source-page collection-page is-active${
          viewExiting ? " is-exiting" : ""
        }`}
        data-panel="local"
      >
        <header className="collection-detail-head">
          <button
            className="collection-back"
            type="button"
            aria-label="返回本地文件夹列表"
            onClick={() => {
              setSelectedId(null);
              setDeleteOpen(false);
            }}
          >
            <Icon name="arrow" />
          </button>
          <RemoteArtwork
            className="collection-detail-cover"
            src={folderCover(selected)}
            fallbackIcon="import"
            variant="card"
          />
          <div className="collection-detail-copy">
            <span>本地文件夹</span>
            <h1>{selected.title}</h1>
            <p>音乐文件保留在电脑原位置；移动或删除文件后，对应的歌曲将无法继续播放。</p>
            <small>
              {formatCount(selected.tracks.length)} 首音乐 ·{" "}
              {formatCount(selected.playCount)} 次播放
            </small>
          </div>
          <div className="collection-detail-actions">
            <button className="collection-secondary" type="button" onClick={openRename}>
              重命名
            </button>
            <button
              className="collection-danger"
              type="button"
              onClick={() => setDeleteOpen(true)}
            >
              删除文件夹
            </button>
            <button
              className="collection-primary"
              type="button"
              disabled={selected.tracks.length === 0}
              onClick={() => void playFolder(selected, 0)}
            >
              <Icon name="play" />
              播放全部
            </button>
          </div>
        </header>

        {selected.tracks.length === 0 ? (
          <div className="collection-empty-detail">
            <span>
              <Icon name="import" />
            </span>
            <h2>这个本地文件夹还是空的</h2>
            <p>返回列表，再选择音乐文件或整个文件夹导入。</p>
          </div>
        ) : (
          <div className="playlist-track-list">
            {selected.tracks.map((track, index) => (
              <article
                className="playlist-track-row"
                key={track.id}
                onContextMenu={(event) =>
                  openLocalTrackMenu(
                    event,
                    selected,
                    playlistTrackToPlayerTrack(track),
                    index,
                  )
                }
              >
                <button
                  className="playlist-track-main"
                  type="button"
                  onClick={() => void playFolder(selected, index)}
                >
                  <span className="playlist-track-index">
                    {String(index + 1).padStart(2, "0")}
                  </span>
                  <RemoteArtwork
                    className="playlist-track-cover"
                    src={track.sourceCoverUrl || track.coverUrl}
                    fallbackIcon="import"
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
                </button>
                <div className="playlist-track-actions">
                  <TrackActions
                    track={playlistTrackToPlayerTrack(track)}
                    onNotify={onNotify}
                  />
                  <button
                    className="playlist-track-remove"
                    type="button"
                    aria-label={`从本地文件夹移除 ${track.title}`}
                    title="从本地文件夹移除"
                    onClick={() => removeTrack(selected.id, track.id)}
                  >
                    <Icon name="trash" />
                  </button>
                </div>
              </article>
            ))}
          </div>
        )}

          <ModalOverlay
            open={renameOpen}
            className="playlist-modal-backdrop"
            onClose={() => setRenameOpen(false)}
          >
            <form className="playlist-modal playlist-info-form" onSubmit={submitRename}>
              <header className="playlist-modal-head">
                <div className="playlist-modal-title-wrap">
                  <span>本地文件夹</span>
                  <h2 className="playlist-modal-title">重命名</h2>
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
                <span>文件夹名称</span>
                <input
                  value={renameTitle}
                  maxLength={60}
                  autoFocus
                  onChange={(event) => setRenameTitle(event.target.value)}
                />
              </label>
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

        <ConfirmDialog
          open={deleteOpen}
          eyebrow="危险操作"
          title="删除这个本地文件夹？"
          confirmLabel="删除文件夹"
          onClose={() => setDeleteOpen(false)}
          onConfirm={() => {
            deleteFolder(selected.id);
            setSelectedId(null);
            setDeleteOpen(false);
            onNotify("本地文件夹已删除，电脑里的音乐文件不会被删除");
          }}
        >
          <p>
            「{selected.title}」将从本地音乐中移除，电脑里的{" "}
            {selected.tracks.length} 个音乐文件不会被删除。此操作无法撤销。
          </p>
        </ConfirmDialog>
      </div>
    );
  }

  return (
    <div
      className={`view source-page collection-page is-active${
        viewExiting ? " is-exiting" : ""
      }`}
      data-panel="local"
    >
      <header className="view-head">
        <div>
          <h1>本地导入</h1>
        </div>
        <div className="collection-head-actions">
          <div className="source-status is-blue">
            <span className="dot" aria-hidden="true" />
            {folders.length} 个本地文件夹
          </div>
          {folders.length > 0 ? (
            <>
              <button
                className="collection-secondary"
                type="button"
                disabled={isPicking !== null}
                onClick={() => void chooseFolder()}
              >
                <Icon name="folder" />
                {isPicking === "folder" ? "正在读取..." : "选择文件夹"}
              </button>
              <button
                className="collection-primary"
                type="button"
                disabled={isPicking !== null}
                onClick={() => void chooseFiles()}
              >
                <Icon name="music" />
                {isPicking === "files" ? "正在读取..." : "选择音乐文件"}
              </button>
            </>
          ) : null}
        </div>
      </header>

      {folders.length === 0 ? (
        <div className="collection-empty-detail">
          <span>
            <Icon name="import" />
          </span>
          <h2>还没有导入本地音乐</h2>
          <p>FLAC、MP3、M4A、WAV 都能导入。选文件夹时，里面的子文件夹也会一起导入。</p>
          <button
            className="collection-primary"
            type="button"
            disabled={isPicking !== null}
            onClick={() => void chooseFiles()}
          >
            <Icon name="music" />
            {isPicking === "files" ? "正在读取..." : "选择音乐文件"}
          </button>
          <button
            className="collection-secondary"
            type="button"
            disabled={isPicking !== null}
            onClick={() => void chooseFolder()}
          >
            <Icon name="folder" />
            {isPicking === "folder" ? "正在读取..." : "选择文件夹"}
          </button>
        </div>
      ) : (
        <div className="collection-grid">
          {folders.map((folder) => (
            <button
              className="collection-card"
              type="button"
              key={folder.id}
              onClick={() => {
                setSelectedId(folder.id);
                setDeleteOpen(false);
              }}
            >
              <RemoteArtwork
                className="collection-card-cover"
                src={folderCover(folder)}
                fallbackIcon="import"
                variant="card"
              />
              <span className="collection-card-copy">
                <strong>{folder.title}</strong>
                <span>
                  {formatCount(folder.tracks.length)} 首音乐 ·{" "}
                  {formatCount(folder.playCount)} 次播放
                </span>
              </span>
            </button>
          ))}
        </div>
      )}

        <ModalOverlay
          open={pendingImport !== null}
          className="playlist-modal-backdrop"
          onClose={closeImportDialog}
        >
          <form className="playlist-modal playlist-info-form" onSubmit={submitImport}>
            <header className="playlist-modal-head">
              <div className="playlist-modal-title-wrap">
                <span>导入本地音乐</span>
                <h2 className="playlist-modal-title">给这个文件夹命名</h2>
              </div>
              <button
                className="playlist-modal-close"
                type="button"
                aria-label="关闭"
                onClick={closeImportDialog}
              >
                <Icon name="close" />
              </button>
            </header>
            <label>
              <span>
                文件夹名称（将导入 {shownPendingImport?.tracks.length ?? 0} 首音乐）
              </span>
              <input
                value={importTitle}
                maxLength={60}
                autoFocus
                placeholder="例如：夜间循环的本地音乐"
                onChange={(event) => setImportTitle(event.target.value)}
              />
            </label>
            <div className="playlist-create-actions">
              <button type="button" onClick={closeImportDialog}>
                取消
              </button>
              <button className="is-primary" type="submit" disabled={!importTitle.trim()}>
                创建文件夹
              </button>
            </div>
          </form>
      </ModalOverlay>
    </div>
  );
}
