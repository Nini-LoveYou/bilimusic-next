import { invoke } from "@tauri-apps/api/core";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
} from "react";
import { useDownloadStore } from "../downloadStore";
import { usePlayerStore, type PlayerTrack } from "../playerStore";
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
  const currentTrackId = usePlayerStore(
    (state) => state.queue[state.currentIndex]?.id ?? null,
  );
  const isPlaying = usePlayerStore((state) => state.isPlaying);
  const [tracks, setTracks] = useState<DownloadedTrack[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const completionRevision = useDownloadStore((state) => state.completionRevision);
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

  useEffect(() => {
    void loadTracks();
  }, [loadTracks]);

  useEffect(() => {
    if (completionRevision === seenCompletionRevision.current) return;
    seenCompletionRevision.current = completionRevision;
    void loadTracks();
  }, [completionRevision, loadTracks]);

  const totalSize = useMemo(
    () => tracks.reduce((sum, track) => sum + track.sizeBytes, 0),
    [tracks],
  );
  const headerCover = tracks.find((track) => Boolean(track.coverUrl)) ?? tracks[0] ?? null;

  const playAt = async (index: number) => {
    if (tracks.length === 0) return;
    await playQueue(tracks.map(downloadTrackToPlayerTrack), index);
    onNotify(`正在播放《${tracks[index]?.title ?? "下载音乐"}》`);
  };

  const openFolder = async () => {
    try {
      await invoke("open_download_folder");
    } catch (folderError) {
      onNotify(errorMessage(folderError, "无法打开下载文件夹。"));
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
          <p>B站歌曲下载后会保存在系统下载目录，FLAC 保留无损，AAC 转为 MP3 320K。</p>
          <small>
            {tracks.length > 0
              ? `${tracks.length} 首音乐 · 共 ${formatBytes(totalSize)}`
              : "下载完成的音乐会出现在这里"}
          </small>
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
          <button className="collection-secondary" type="button" onClick={() => void openFolder()}>
            <Icon name="folder" />
            打开文件夹
          </button>
          {tracks.length > 0 ? (
            <button
              className="collection-primary"
              type="button"
              onClick={() => void playAt(0)}
            >
              <Icon name="play" />
              播放全部
            </button>
          ) : null}
        </div>
      </header>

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
      ) : tracks.length === 0 ? (
        <div className="collection-empty-detail">
          <span>
            <Icon name="download" />
          </span>
          <h2>还没有下载内容</h2>
          <p>在 B站歌曲或本地歌曲的右键菜单里选择「下载歌曲」，完成后会按歌曲名称整理到这里。</p>
          <button className="collection-secondary" type="button" onClick={() => void openFolder()}>
            <Icon name="folder" />
            打开下载文件夹
          </button>
        </div>
      ) : (
        <div className="playlist-track-list download-track-list">
          {tracks.map((track, index) => {
            const isCurrent = track.id === currentTrackId;
            return (
              <button
                className={`playlist-track-main download-track-main${
                  isCurrent ? " is-current" : ""
                }`}
                type="button"
                key={track.id}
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
                    {track.album ? ` · ${track.album}` : ""} · {fileExtension(track.fileName)}
                  </span>
                </span>
                <span className="download-track-size">{formatBytes(track.sizeBytes)}</span>
                <span className="playlist-track-duration">
                  {formatDuration(track.durationSeconds)}
                </span>
                <span className="playlist-track-play" aria-hidden="true">
                  <Icon name={isCurrent && isPlaying ? "volume" : "play"} />
                </span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
