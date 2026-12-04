import { useEffect, useRef } from "react";
import { usePlayerStore } from "../playerStore";
import { Icon } from "./Icon";
import { RemoteArtwork } from "./RemoteArtwork";
import { useSongContextMenu } from "./SongContextMenu";

interface QueueDrawerProps {
  open: boolean;
  onClose: () => void;
}

function formatTime(seconds: number) {
  const safe = Math.max(0, Math.floor(seconds));
  return `${Math.floor(safe / 60)}:${String(safe % 60).padStart(2, "0")}`;
}

export function QueueDrawer({ open, onClose }: QueueDrawerProps) {
  const { openSongMenu } = useSongContextMenu();
  const queue = usePlayerStore((state) => state.queue);
  const currentIndex = usePlayerStore((state) => state.currentIndex);
  const isPlaying = usePlayerStore((state) => state.isPlaying);
  const playTrackAt = usePlayerStore((state) => state.playTrackAt);
  const removeTrackAt = usePlayerStore((state) => state.removeTrackAt);
  const toggle = usePlayerStore((state) => state.toggle);
  const closeRef = useRef<HTMLButtonElement>(null);
  const currentRowRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    closeRef.current?.focus();
    const handleKeydown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", handleKeydown);
    return () => window.removeEventListener("keydown", handleKeydown);
  }, [open, onClose]);

  useEffect(() => {
    if (!open) return;
    const frame = window.requestAnimationFrame(() => {
      currentRowRef.current?.scrollIntoView({ block: "center" });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [open, currentIndex]);

  if (!open) return null;

  const activateTrack = (index: number) => {
    if (index === currentIndex) {
      if (!isPlaying) void toggle();
      return;
    }
    void playTrackAt(index);
  };

  return (
    <div
      className="queue-drawer-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <aside
        className="queue-drawer"
        role="dialog"
        aria-modal="true"
        aria-labelledby="queue-drawer-title"
      >
        <header className="queue-drawer-head">
          <div>
            <span>当前播放队列</span>
            <h2 id="queue-drawer-title">播放队列</h2>
            <p>
              {queue.length > 0
                ? `${queue.length} 首音乐 · 当前第 ${currentIndex + 1} 首`
                : "队列还是空的"}
            </p>
          </div>
          <button
            className="queue-drawer-close"
            type="button"
            aria-label="关闭播放队列"
            ref={closeRef}
            onClick={onClose}
          >
            <Icon name="close" />
          </button>
        </header>

        {queue.length === 0 ? (
          <div className="queue-drawer-empty">
            <span>
              <Icon name="queue" />
            </span>
            <strong>还没有可播放的音乐</strong>
            <p>从 B站搜索或本地导入添加歌曲后，播放队列会出现在这里。</p>
          </div>
        ) : (
          <ol className="queue-drawer-list">
            {queue.map((track, index) => {
              const isCurrent = index === currentIndex;
              return (
                <li key={`${track.id}:${index}`}>
                  <button
                    className={`queue-drawer-row${isCurrent ? " is-current" : ""}`}
                    type="button"
                    aria-label={
                      isCurrent
                        ? isPlaying
                          ? `正在播放 ${track.title}`
                          : `继续播放 ${track.title}`
                        : `播放 ${track.title}`
                    }
                    ref={isCurrent ? currentRowRef : undefined}
                    onClick={() => activateTrack(index)}
                    onContextMenu={(event) =>
                      openSongMenu(event, {
                        track,
                        onPlay: () => activateTrack(index),
                        move: {
                          label: "加入歌单",
                        },
                        delete: {
                          label: "从播放队列移除",
                          successMessage: `已从播放队列移除《${track.title}》`,
                          run: () => removeTrackAt(index),
                        },
                      })
                    }
                  >
                    <span className="queue-drawer-position">
                      {isCurrent ? (
                        <span className="equalizer queue-drawer-equalizer" aria-hidden="true">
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
                      className="queue-drawer-cover"
                      src={track.sourceCoverUrl || track.coverUrl}
                      fallbackIcon={track.source === "local" ? "import" : "search-play"}
                      variant="thumb"
                    />
                    <span className="queue-drawer-copy">
                      <strong>{track.title}</strong>
                      <span>
                        {track.artist || "未知艺人"}
                        {track.album ? ` · ${track.album}` : ""}
                      </span>
                    </span>
                    <span className="queue-drawer-duration">
                      {formatTime(track.durationSeconds)}
                    </span>
                    <span className="queue-drawer-row-icon" aria-hidden="true">
                      <Icon name={isCurrent && isPlaying ? "volume" : "play"} />
                    </span>
                  </button>
                </li>
              );
            })}
          </ol>
        )}

        <footer className="queue-drawer-foot">
          <span>{queue.length > 0 ? "点击歌曲切换播放" : "添加音乐后会显示在这里"}</span>
          <button type="button" onClick={onClose}>
            收起队列
          </button>
        </footer>
      </aside>
    </div>
  );
}
