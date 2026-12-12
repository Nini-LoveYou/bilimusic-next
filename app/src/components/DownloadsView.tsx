// v1.2 ｜ 2026-12-12 ｜ 页面顶部显示进行中的下载任务与进度

import { invoke } from "@tauri-apps/api/core";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
} from "react";
import {
  isActiveDownload,
  isInterruptedDownload,
  isPendingDownload,
  useDownloadStore,
} from "../downloadStore";
import {
  getDownloadSettings,
  setDownloadDirectory,
  type DownloadSettings,
} from "../downloadSettings";
import {
  DOWNLOADED_LIBRARY_FOLDER_ID,
  useLocalMusicStore,
} from "../localLibraryStore";
import { usePlayerStore, type PlayerTrack } from "../playerStore";
import { ConfirmDialog } from "./ConfirmDialog";
import { DownloadDirectoryDialog } from "./DownloadDirectoryDialog";
import { DownloadTaskRow } from "./DownloadTaskRow";
import { Icon } from "./Icon";
import { RemoteArtwork } from "./RemoteArtwork";
import { useSongContextMenu } from "./SongContextMenu";

interface DownloadsViewProps {
  onNotify: (message: string) => void;
}

interface DownloadedTrack {
  id: string;
  title: string;
  artist: string;
  album: string | null;
  coverUrl: string | null;
  durationSeconds: number;
  streamUrl: string;
  path: string;
  source: "local";
  fileName: string;
  sizeBytes: number;
  modifiedAt: number;
}

type RemovalTarget =
  | { kind: "single"; track: DownloadedTrack }
  | { kind: "all" };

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

function formatBytes(bytes: number) {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 MB";
  if (bytes >= 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024 * 1024)).toFixed(1)} GB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function fileExtension(fileName: string) {
  const index = fileName.lastIndexOf(".");
  return index >= 0 ? fileName.slice(index + 1).toUpperCase() : "AUDIO";
}

function downloadTrackToPlayerTrack(track: DownloadedTrack): PlayerTrack {
  return {
    id: track.id,
    title: track.title,
    artist: track.artist,
    album: track.album,
    coverUrl: track.coverUrl,
    streamUrl: track.streamUrl,
    durationSeconds: track.durationSeconds,
    source: "local",
    localPath: track.path,
  };
}

function errorMessage(error: unknown, fallback: string) {
  return typeof error === "string" ? error : error instanceof Error ? error.message : fallback;
}

export function DownloadsView({ onNotify }: DownloadsViewProps) {
  const { openSongMenu } = useSongContextMenu();
  const playQueue = usePlayerStore((state) => state.playQueue);
  const addTracksToLibrary = useLocalMusicStore((state) => state.addTracksToLibrary);
  const currentTrackId = usePlayerStore(
    (state) => state.queue[state.currentIndex]?.id ?? null,
  );
  const [tracks, setTracks] = useState<DownloadedTrack[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [settings, setSettings] = useState<DownloadSettings | null>(null);
  const [directoryLoading, setDirectoryLoading] = useState(true);
  const [directoryError, setDirectoryError] = useState("");
  const [directoryDialogOpen, setDirectoryDialogOpen] = useState(false);
  const [removal, setRemoval] = useState<RemovalTarget | null>(null);
  const [deleteLocalFile, setDeleteLocalFile] = useState(false);
  const [removing, setRemoving] = useState(false);
  const completionRevision = useDownloadStore((state) => state.completionRevision);
  const completionBadge = useDownloadStore((state) => state.completionBadge);
  const clearCompletionBadge = useDownloadStore((state) => state.clearCompletionBadge);
  const downloadTasks = useDownloadStore((state) => state.tasks);
  const seenCompletionRevision = useRef(completionRevision);

  const loadTracks = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      setTracks(await invoke<DownloadedTrack[]>("list_downloaded_tracks"));
    } catch (loadError) {
      setError(errorMessage(loadError, "读取下载内容失败。"));
    } finally {
      setLoading(false);
    }
  }, []);

  const loadDirectory = useCallback(async () => {
    setDirectoryLoading(true);
    setDirectoryError("");
    try {
      setSettings(await getDownloadSettings());
    } catch (loadError) {
      setDirectoryError(errorMessage(loadError, "读取下载目录失败。"));
    } finally {
      setDirectoryLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadTracks();
    void loadDirectory();
  }, [loadTracks, loadDirectory]);

  useEffect(() => {
    if (completionRevision === seenCompletionRevision.current) return;
    seenCompletionRevision.current = completionRevision;
    void loadTracks();
  }, [completionRevision, loadTracks]);

  useEffect(() => {
    if (completionBadge) clearCompletionBadge();
  }, [completionBadge, clearCompletionBadge]);

  const totalSize = useMemo(
    () => tracks.reduce((sum, track) => sum + track.sizeBytes, 0),
    [tracks],
  );
  const headerCover = tracks.find((track) => Boolean(track.coverUrl)) ?? tracks[0] ?? null;

  const pendingTasks = useMemo(
    () => downloadTasks.filter((task) => isPendingDownload(task.stage)),
    [downloadTasks],
  );
  const activeDownloadCount = pendingTasks.filter((task) =>
    isActiveDownload(task.stage),
  ).length;
  const interruptedDownloadCount = pendingTasks.filter((task) =>
    isInterruptedDownload(task.stage),
  ).length;
  const failedDownloadCount = pendingTasks.filter(
    (task) => task.stage === "failed",
  ).length;
  const pendingMeta = [
    activeDownloadCount > 0 ? `${activeDownloadCount} 个进行中` : null,
    interruptedDownloadCount > 0 ? `${interruptedDownloadCount} 个已中断` : null,
    failedDownloadCount > 0 ? `${failedDownloadCount} 个失败` : null,
  ]
    .filter(Boolean)
    .join(" · ");
  const headerSummary =
    [
      pendingTasks.length > 0
        ? activeDownloadCount > 0
          ? `${activeDownloadCount} 个正在下载`
          : interruptedDownloadCount > 0
            ? `${interruptedDownloadCount} 个下载已中断`
            : `${failedDownloadCount} 个下载失败`
        : null,
      tracks.length > 0 ? `${tracks.length} 首音乐 · 共 ${formatBytes(totalSize)}` : null,
    ]
      .filter(Boolean)
      .join(" · ") || "下载完成的音乐会出现在这里";

  const playAt = async (index: number) => {
    if (tracks.length === 0) return;
    await playQueue(tracks.map(downloadTrackToPlayerTrack), index);
    onNotify(`正在播放《${tracks[index]?.title ?? "下载音乐"}》`);
  };

  const openDownloadFolder = async () => {
    try {
      await invoke("open_download_folder");
    } catch (folderError) {
      onNotify(errorMessage(folderError, "无法打开下载文件夹。"));
    }
  };

  const revealTrack = async (track: DownloadedTrack) => {
    try {
      await invoke("reveal_downloaded_track", { path: track.path });
    } catch (revealError) {
      onNotify(errorMessage(revealError, "无法在文件夹中显示这首歌曲。"));
    }
  };

  const performRemoval = async (
    target: RemovalTarget,
    deleteLocalFile: boolean,
  ) => {
    if (removing) return;
    setRemoving(true);
    try {
      if (target.kind === "single") {
        await invoke("remove_downloaded_track", {
          path: target.track.path,
          deleteFile: deleteLocalFile,
        });
      } else {
        await invoke("clear_downloaded_tracks", {
          paths: tracks.map((track) => track.path),
          deleteFile: deleteLocalFile,
        });
      }
      setRemoval(null);
    } catch (removeError) {
      onNotify(errorMessage(removeError, "清理下载内容失败。"));
    } finally {
      setRemoving(false);
      await loadTracks();
    }
  };

  const openRemoval = (target: RemovalTarget): void | Promise<void> => {
    // 设置里勾选「同时删除本地文件」后，删除下载内容直接删文件，不再弹出确认。
    if (settings?.deleteLocalFileOnRemove) {
      return performRemoval(target, true);
    }
    setDeleteLocalFile(false);
    setRemoval(target);
  };

  const confirmRemoval = () => {
    if (!removal) return;
    void performRemoval(removal, deleteLocalFile);
  };

  const addToLocalLibrary = (track: DownloadedTrack) => {
    const added = addTracksToLibrary(
      DOWNLOADED_LIBRARY_FOLDER_ID,
      "下载内容",
      [downloadTrackToPlayerTrack(track)],
    );
    onNotify(
      added > 0
        ? `已将《${track.title}》加入本地曲库`
        : `《${track.title}》已在本地曲库中`,
    );
  };

  const addAllToLocalLibrary = () => {
    const added = addTracksToLibrary(
      DOWNLOADED_LIBRARY_FOLDER_ID,
      "下载内容",
      tracks.map(downloadTrackToPlayerTrack),
    );
    onNotify(
      added > 0
        ? `已将 ${added} 首下载歌曲加入本地曲库「下载内容」`
        : "下载内容都已在本曲库中",
    );
  };

  const restoreDefaultDirectory = async () => {
    if (!settings?.isCustom) return;
    try {
      const nextSettings = await setDownloadDirectory(settings.defaultDirectory);
      setSettings(nextSettings);
      await loadTracks();
    } catch (restoreError) {
      onNotify(errorMessage(restoreError, "无法恢复默认下载目录。"));
    }
  };

  const openTrackMenu = (
    event: ReactMouseEvent<HTMLElement>,
    track: DownloadedTrack,
    index: number,
  ) => {
    openSongMenu(event, {
      track: downloadTrackToPlayerTrack(track),
      onPlay: () => playAt(index),
      move: { label: "加入歌单" },
      allowDownload: false,
      openFolder: {
        run: () => revealTrack(track),
      },
      library: {
        label: "在本地曲库显示",
        run: () => addToLocalLibrary(track),
      },
      delete: {
        label: "删除下载歌曲",
        // 删除走页面自己的确认弹窗或设置里的直删规则，提示也由页面处理。
        successMessage: null,
        run: () => openRemoval({ kind: "single", track }),
      },
    });
  };

  return (
    <div
      className="view source-page collection-page downloads-page is-active"
      data-panel="downloads"
    >
      <header className="collection-detail-head">
        <RemoteArtwork
          className="collection-detail-cover"
          src={headerCover?.coverUrl ?? null}
          fallbackIcon="download"
          variant="card"
        />
        <div className="collection-detail-copy">
          <span>离线音乐</span>
          <h1>下载内容</h1>
          <p>下载歌曲会保存到下方目录，FLAC 保留无损，AAC 转为 MP3 320K。</p>
          <small>{headerSummary}</small>
        </div>
        <div className="collection-detail-actions">
          <button
            className="collection-secondary"
            type="button"
            disabled={loading}
            onClick={() => void loadTracks()}
          >
            刷新
          </button>
          <button
            className="collection-secondary"
            type="button"
            onClick={() => void openDownloadFolder()}
          >
            <Icon name="folder" />
            打开文件夹
          </button>
          {tracks.length > 0 ? (
            <button
              className="collection-secondary"
              type="button"
              onClick={addAllToLocalLibrary}
            >
              <Icon name="import" />
              在本地曲库显示
            </button>
          ) : null}
          {tracks.length > 0 ? (
            <button
              className="collection-danger"
              type="button"
              onClick={() => openRemoval({ kind: "all" })}
            >
              <Icon name="trash" />
              清除全部
            </button>
          ) : null}
        </div>
      </header>

      <section className="download-directory-bar" aria-label="下载目录设置">
        <span className="download-directory-bar-icon" aria-hidden="true">
          <Icon name="folder" />
        </span>
        <div className="download-directory-bar-copy">
          <span>
            下载目录
            {settings ? (
              <small className={settings.isCustom ? "is-custom" : ""}>
                {settings.isCustom ? "自定义" : "默认"}
              </small>
            ) : null}
          </span>
          <strong title={settings?.directory}>
            {directoryLoading
              ? "正在读取下载目录..."
              : settings?.directory || "暂未读取到下载目录"}
          </strong>
          {settings?.isCustom ? (
            <small title={settings.defaultDirectory}>
              默认目录：{settings.defaultDirectory}
            </small>
          ) : directoryError ? (
            <small className="is-error">{directoryError}</small>
          ) : null}
        </div>
        <div className="download-directory-bar-actions">
          {settings?.isCustom ? (
            <button
              type="button"
              onClick={() => void restoreDefaultDirectory()}
            >
              恢复默认
            </button>
          ) : null}
          <button
            className="is-primary"
            type="button"
            disabled={directoryLoading}
            onClick={() => setDirectoryDialogOpen(true)}
          >
            修改
          </button>
        </div>
      </section>

      {pendingTasks.length > 0 ? (
        <section className="download-ongoing" aria-label="进行中的下载">
          <div className="download-ongoing-head">
            <span>
              <Icon name="download" />
              进行中
            </span>
            <small>{pendingMeta}</small>
          </div>
          <div className="download-ongoing-list">
            {pendingTasks.map((task) => (
              <DownloadTaskRow key={task.id} task={task} />
            ))}
          </div>
        </section>
      ) : null}

      {loading && tracks.length === 0 ? (
        <div className="collection-loading">正在读取下载内容...</div>
      ) : error ? (
        <div className="collection-empty-detail">
          <span>
            <Icon name="download" />
          </span>
          <h2>读取下载内容失败</h2>
          <p>{error}</p>
          <button className="collection-secondary" type="button" onClick={() => void loadTracks()}>
            重试
          </button>
        </div>
      ) : tracks.length === 0 && pendingTasks.length > 0 ? (
        <p className="download-ongoing-hint">
          下载完成后会自动出现在这里，上方可以看到实时进度。
        </p>
      ) : tracks.length === 0 ? (
        <div className="collection-empty-detail">
          <span>
            <Icon name="download" />
          </span>
          <h2>还没有下载内容</h2>
          <p>在 B站歌曲或本地歌曲的右键菜单里选择「下载歌曲」，完成后会按歌曲名称整理到这里。</p>
          <button
            className="collection-secondary"
            type="button"
            onClick={() => void openDownloadFolder()}
          >
            <Icon name="folder" />
            打开下载文件夹
          </button>
        </div>
      ) : (
        <div className="playlist-track-list download-track-list">
          {tracks.map((track, index) => {
            const isCurrent = track.id === currentTrackId;
            return (
              <div className="playlist-track-row download-track-row" key={track.id}>
                <button
                  className={`playlist-track-main download-track-main${
                    isCurrent ? " is-current" : ""
                  }`}
                  type="button"
                  onClick={() => void playAt(index)}
                  onContextMenu={(event) => openTrackMenu(event, track, index)}
                >
                  <span className="playlist-track-index">
                    {isCurrent ? (
                      <span className="equalizer history-equalizer" aria-hidden="true">
                        <i />
                        <i />
                        <i />
                        <i />
                      </span>
                    ) : (
                      String(index + 1).padStart(2, "0")
                    )}
                  </span>
                  <RemoteArtwork
                    className="playlist-track-cover"
                    src={track.coverUrl}
                    fallbackIcon="download"
                    variant="thumb"
                  />
                  <span className="playlist-track-copy">
                    <strong>{track.title}</strong>
                    <span>
                      {track.artist || "未知艺人"}
                      {track.album ? ` · ${track.album}` : ""} ·{" "}
                      {fileExtension(track.fileName)}
                    </span>
                  </span>
                  <span className="download-track-size">{formatBytes(track.sizeBytes)}</span>
                  <span className="playlist-track-duration">
                    {formatDuration(track.durationSeconds)}
                  </span>
                </button>
                <button
                  className="playlist-track-remove download-track-delete"
                  type="button"
                  title={`删除《${track.title}》`}
                  aria-label={`删除《${track.title}》`}
                  onClick={() => openRemoval({ kind: "single", track })}
                >
                  <Icon name="trash" />
                </button>
              </div>
            );
          })}
        </div>
      )}

      <DownloadDirectoryDialog
        open={directoryDialogOpen}
        title="修改下载目录"
        eyebrow="下载内容"
        description="修改后，新下载的任务会保存到新的文件夹。已有下载文件仍保留在原目录。"
        confirmLabel="保存目录"
        onClose={() => setDirectoryDialogOpen(false)}
        onConfirm={(nextSettings) => {
          setSettings(nextSettings);
          setDirectoryDialogOpen(false);
          void loadTracks();
        }}
      />

      <ConfirmDialog
        open={Boolean(removal)}
        eyebrow={removal?.kind === "all" ? "清除下载" : "删除下载"}
        title={
          removal?.kind === "all"
            ? "清除全部下载内容？"
            : `删除《${
                removal?.kind === "single" ? removal.track.title : "下载歌曲"
              }》？`
        }
        confirmLabel={removing ? "正在处理..." : removal?.kind === "all" ? "清除" : "删除"}
        confirmDisabled={removing}
        onClose={() => {
          if (!removing) setRemoval(null);
        }}
        onConfirm={confirmRemoval}
      >
        <p>
          {removal?.kind === "all"
            ? `将从下载内容中移除全部 ${tracks.length} 首歌曲。`
            : "这首歌曲会从下载内容中移除。"}
        </p>
        <label className="download-remove-option">
          <input
            type="checkbox"
            checked={deleteLocalFile}
            disabled={removing}
            onChange={(event) => setDeleteLocalFile(event.target.checked)}
          />
          <span>
            <strong>同时删除本地文件</strong>
            <small>不勾选时只清除下载记录，本地音频仍保留在下载目录。</small>
          </span>
        </label>
      </ConfirmDialog>
    </div>
  );
}
