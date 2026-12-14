import { useMemo, useState, type MouseEvent as ReactMouseEvent } from "react";
import {
  historyTrackToPlayerTrack,
  selectUniqueHistory,
  useHistoryStore,
  type UniqueHistoryEntry,
} from "../historyStore";
import {
  formatHistoryClock,
  formatHistoryDay,
  formatRecentPlayedAt,
  historyDayKey,
} from "../historyTime";
import { usePlayerStore } from "../playerStore";
import { ConfirmDialog } from "./ConfirmDialog";
import { Icon } from "./Icon";
import { RemoteArtwork } from "./RemoteArtwork";
import { useSongContextMenu } from "./SongContextMenu";

interface HistoryViewProps {
  onNotify: (message: string) => void;
}

interface HistoryGroup {
  key: string;
  label: string;
  items: Array<{
    entry: UniqueHistoryEntry;
    index: number;
  }>;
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

function trackArtwork(entry: UniqueHistoryEntry) {
  return entry.track.sourceCoverUrl || entry.track.coverUrl;
}

export function HistoryView({ onNotify }: HistoryViewProps) {
  const { openSongMenu } = useSongContextMenu();
  const entries = useHistoryStore((state) => state.entries);
  const removeTrack = useHistoryStore((state) => state.removeTrack);
  const clearHistory = useHistoryStore((state) => state.clearHistory);
  const playQueue = usePlayerStore((state) => state.playQueue);
  const isPlaying = usePlayerStore((state) => state.isPlaying);
  const currentTrackId = usePlayerStore(
    (state) => state.queue[state.currentIndex]?.id ?? null,
  );
  const [clearOpen, setClearOpen] = useState(false);

  const uniqueEntries = useMemo(() => selectUniqueHistory(entries), [entries]);
  const latest = uniqueEntries[0] ?? null;
  const headerCover =
    uniqueEntries.find((entry) => Boolean(trackArtwork(entry))) ?? latest;

  const groups = useMemo(() => {
    const grouped = new Map<string, HistoryGroup>();
    uniqueEntries.forEach((entry, index) => {
      const key = historyDayKey(entry.playedAt);
      let group = grouped.get(key);
      if (!group) {
        group = {
          key,
          label: formatHistoryDay(entry.playedAt),
          items: [],
        };
        grouped.set(key, group);
      }
      group.items.push({ entry, index });
    });
    return Array.from(grouped.values());
  }, [uniqueEntries]);

  const playHistoryAt = async (index: number) => {
    const target = uniqueEntries[index];
    if (!target) return;
    await playQueue(uniqueEntries.map((entry) => historyTrackToPlayerTrack(entry.track)), index);
    onNotify(`正在播放《${target.track.title}》`);
  };

  const openHistoryTrackMenu = (
    event: ReactMouseEvent<HTMLElement>,
    entry: UniqueHistoryEntry,
    index: number,
  ) => {
    openSongMenu(event, {
      track: historyTrackToPlayerTrack(entry.track),
      onPlay: () => playHistoryAt(index),
      move: {
        label: "加入歌单",
      },
      delete: {
        label: "从播放历史移除",
        successMessage: `已从播放历史移除《${entry.track.title}》`,
        run: () => removeTrack(entry.track.id),
      },
    });
  };

  return (
    <div className="view source-page collection-page history-page is-active" data-panel="history">
      <header className="collection-detail-head">
        <RemoteArtwork
          className="collection-detail-cover"
          src={headerCover ? trackArtwork(headerCover) : null}
          fallbackIcon="clock"
          variant="card"
        />
        <div className="collection-detail-copy">
          <h1>播放历史</h1>
          <p>
            {uniqueEntries.length > 0
              ? "按最近播放排序，同一首歌只保留最新一次。"
              : "播放过的音乐会按时间出现在这里。"}
          </p>
          <small>
            {uniqueEntries.length > 0 && latest
              ? `${uniqueEntries.length} 首音乐 · 最近播放 ${formatRecentPlayedAt(latest.playedAt)}`
              : "还没有播放记录"}
          </small>
        </div>
        {uniqueEntries.length > 0 ? (
          <div className="collection-detail-actions">
            <button
              className="collection-danger"
              type="button"
              onClick={() => setClearOpen(true)}
            >
              清空历史
            </button>
            <button
              className="collection-primary"
              type="button"
              onClick={() => void playHistoryAt(0)}
            >
              <Icon name="play" />
              播放全部
            </button>
          </div>
        ) : null}
      </header>

      {uniqueEntries.length === 0 ? (
        <div className="collection-empty-detail">
          <span>
            <Icon name="clock" />
          </span>
          <h2>还没有播放记录</h2>
          <p>从首页、B站搜索或本地导入开始播放，之后就能在这里快速找回听过的音乐。</p>
        </div>
      ) : (
        <div className="history-day-list">
          {groups.map((group) => (
            <section className="history-day" key={group.key} aria-label={group.label}>
              <div className="history-day-head">
                <span>{group.label}</span>
                <i aria-hidden="true" />
                <small>{group.items.length} 首</small>
              </div>
              <div className="playlist-track-list">
                {group.items.map(({ entry, index }) => {
                  const isCurrent = entry.track.id === currentTrackId;
                  return (
                    <article
                      className={`playlist-track-row${isCurrent ? " is-current" : ""}`}
                      key={entry.track.id}
                      onContextMenu={(event) =>
                        openHistoryTrackMenu(event, entry, index)
                      }
                    >
                      <button
                        className="playlist-track-main history-track-main"
                        type="button"
                        onClick={() => void playHistoryAt(index)}
                      >
                        <span className="playlist-track-index">
                          {isCurrent && isPlaying ? (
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
                          src={trackArtwork(entry)}
                          fallbackIcon={entry.track.source === "local" ? "import" : "search-play"}
                          variant="thumb"
                        />
                        <span className="playlist-track-copy">
                          <strong>{entry.track.title}</strong>
                          <span>
                            {entry.track.artist || "未知艺人"}
                            {entry.track.album ? ` · ${entry.track.album}` : ""}
                            {entry.playCount > 1 ? ` · 播放 ${entry.playCount} 次` : ""}
                            <span className="history-track-duration">
                              {` · ${formatDuration(entry.track.durationSeconds)}`}
                            </span>
                          </span>
                        </span>
                        <span className="history-track-clock">
                          {formatHistoryClock(entry.playedAt)}
                        </span>
                      </button>
                      <button
                        className="playlist-track-menu"
                        type="button"
                        aria-label={`${entry.track.title} 的更多操作`}
                        title="更多操作"
                        onClick={(event) =>
                          openHistoryTrackMenu(event, entry, index)
                        }
                      >
                        <Icon name="more-vertical" />
                      </button>
                    </article>
                  );
                })}
              </div>
            </section>
          ))}
        </div>
      )}

      <ConfirmDialog
        open={clearOpen}
        eyebrow="危险操作"
        title="清空播放历史？"
        confirmLabel="清空历史"
        onClose={() => setClearOpen(false)}
        onConfirm={() => {
          clearHistory();
          setClearOpen(false);
          onNotify("播放历史已清空");
        }}
      >
        <p>
          将删除 {uniqueEntries.length} 首音乐的播放记录，此操作无法撤销。
        </p>
      </ConfirmDialog>
    </div>
  );
}
