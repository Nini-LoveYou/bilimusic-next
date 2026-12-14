// v1.3 ｜ 2026-12-12 ｜ 关闭时先播放退场动画再卸载
// v1.1 ｜ 2026-12-06 ｜ 队列拖动排序、清空队列与回到当前播放

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  type RefObject,
} from "react";
import {
  closestCenter,
  DndContext,
  PointerSensor,
  useSensor,
  useSensors,
  type DragEndEvent,
} from "@dnd-kit/core";
import { restrictToVerticalAxis } from "@dnd-kit/modifiers";
import {
  SortableContext,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { usePlayerStore, type PlayerTrack } from "../playerStore";
import { useExitPresence } from "../useExitMotion";
import { ConfirmDialog } from "./ConfirmDialog";
import { Icon } from "./Icon";
import { RemoteArtwork } from "./RemoteArtwork";
import { useSongContextMenu } from "./SongContextMenu";

interface QueueDrawerProps {
  open: boolean;
  onClose: () => void;
  onNotify: (message: string) => void;
}

function formatTime(seconds: number) {
  const safe = Math.max(0, Math.floor(seconds));
  return `${Math.floor(safe / 60)}:${String(safe % 60).padStart(2, "0")}`;
}

function SortableQueueRow({
  track,
  index,
  isCurrent,
  isPlaying,
  rowRef,
  onActivate,
}: {
  track: PlayerTrack;
  index: number;
  isCurrent: boolean;
  isPlaying: boolean;
  rowRef: RefObject<HTMLButtonElement | null>;
  onActivate: (index: number) => void;
}) {
  const { openSongMenu } = useSongContextMenu();
  const removeTrackAt = usePlayerStore((state) => state.removeTrackAt);
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } =
    useSortable({ id: index });

  return (
    <li
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      className={isDragging ? "is-dragging" : undefined}
    >
      <div className={`queue-drawer-row${isCurrent ? " is-current" : ""}`}>
        <button
          className="queue-drawer-row-main"
          type="button"
          aria-label={
            isCurrent
              ? isPlaying
                ? `正在播放 ${track.title}`
                : `继续播放 ${track.title}`
              : `播放 ${track.title}`
          }
          ref={isCurrent ? rowRef : undefined}
          onClick={() => onActivate(index)}
          onContextMenu={(event: ReactMouseEvent<HTMLElement>) =>
            openSongMenu(event, {
              track,
              onPlay: () => onActivate(index),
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
            {isCurrent && isPlaying ? (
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
        </button>
        <button
          className="queue-drawer-grip"
          type="button"
          aria-label={`拖动调整《${track.title}》在队列中的位置`}
          title="拖动调整顺序"
          {...attributes}
          {...listeners}
        >
          <Icon name="grip" />
        </button>
      </div>
    </li>
  );
}

export function QueueDrawer({ open, onClose, onNotify }: QueueDrawerProps) {
  const queue = usePlayerStore((state) => state.queue);
  const currentIndex = usePlayerStore((state) => state.currentIndex);
  const isPlaying = usePlayerStore((state) => state.isPlaying);
  const playTrackAt = usePlayerStore((state) => state.playTrackAt);
  const toggle = usePlayerStore((state) => state.toggle);
  const moveTrack = usePlayerStore((state) => state.moveTrack);
  const clearQueue = usePlayerStore((state) => state.clearQueue);
  const closeRef = useRef<HTMLButtonElement>(null);
  const listRef = useRef<HTMLOListElement>(null);
  const currentRowRef = useRef<HTMLButtonElement>(null);
  const [confirmClear, setConfirmClear] = useState(false);
  const [currentAway, setCurrentAway] = useState(false);
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
  );

  useEffect(() => {
    if (!open) return;
    closeRef.current?.focus();
    const handleKeydown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", handleKeydown);
    return () => window.removeEventListener("keydown", handleKeydown);
  }, [open, onClose]);

  const { mounted, exiting } = useExitPresence(open);

  // 当前曲目是否已滚出可视区；只有滚出去了才需要「回到当前播放」。
  const measureCurrentVisibility = useCallback(() => {
    const list = listRef.current;
    const row = currentRowRef.current;
    if (!list || !row) {
      setCurrentAway(false);
      return;
    }
    const listRect = list.getBoundingClientRect();
    const rowRect = row.getBoundingClientRect();
    setCurrentAway(
      rowRect.top < listRect.top - 2 || rowRect.bottom > listRect.bottom + 2,
    );
  }, []);

  // 用列表自己的 scrollTop 定位，不用 scrollIntoView：抽屉挂载那一帧还没有布局，
  // scrollIntoView 会滚成 0，表现就是「打开后停在队列开头」。
  const scrollToCurrent = useCallback((behavior: ScrollBehavior = "smooth") => {
    const list = listRef.current;
    const row = currentRowRef.current;
    if (!list || !row) return;
    const listRect = list.getBoundingClientRect();
    const rowRect = row.getBoundingClientRect();
    const top =
      list.scrollTop +
      (rowRect.top - listRect.top) -
      (list.clientHeight - rowRect.height) / 2;
    list.scrollTo({ top: Math.max(0, top), behavior });
  }, []);

  useLayoutEffect(() => {
    if (!mounted) return;
    scrollToCurrent("auto");
    measureCurrentVisibility();
  }, [mounted, currentIndex, scrollToCurrent, measureCurrentVisibility]);

  if (!mounted) return null;

  const activateTrack = (index: number) => {
    if (index === currentIndex) {
      if (!isPlaying) void toggle();
      return;
    }
    void playTrackAt(index);
  };

  const handleDragEnd = (event: DragEndEvent) => {
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    moveTrack(Number(active.id), Number(over.id));
  };

  const handleClear = () => {
    clearQueue();
    setConfirmClear(false);
    onNotify("已清空播放队列");
  };

  return (
    <>
      <div
        className={exiting ? "queue-drawer-backdrop is-exiting" : "queue-drawer-backdrop"}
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
              <h2 id="queue-drawer-title">当前播放队列</h2>
              <p>
                {queue.length > 0
                  ? `${queue.length} 首音乐 · 当前第 ${currentIndex + 1} 首`
                  : "队列还是空的"}
              </p>
            </div>
            <div className="queue-drawer-head-actions">
              <button
                className={
                  currentAway
                    ? "queue-drawer-tool queue-drawer-locate"
                    : "queue-drawer-tool queue-drawer-locate is-hidden"
                }
                type="button"
                aria-label="回到当前播放位置"
                title="回到当前播放位置"
                aria-hidden={!currentAway}
                tabIndex={currentAway ? 0 : -1}
                disabled={queue.length === 0}
                onClick={() => scrollToCurrent()}
              >
                <Icon name="disc" />
              </button>
              <button
                className="queue-drawer-tool"
                type="button"
                aria-label="清空播放队列"
                title="清空播放队列"
                disabled={queue.length === 0}
                onClick={() => setConfirmClear(true)}
              >
                <Icon name="trash" />
              </button>
              <button
                className="queue-drawer-close"
                type="button"
                aria-label="关闭播放队列"
                ref={closeRef}
                onClick={onClose}
              >
                <Icon name="close" />
              </button>
            </div>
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
            <DndContext
              sensors={sensors}
              collisionDetection={closestCenter}
              modifiers={[restrictToVerticalAxis]}
              onDragEnd={handleDragEnd}
            >
              <SortableContext
                items={queue.map((_, index) => index)}
                strategy={verticalListSortingStrategy}
              >
                <ol
                  className="queue-drawer-list"
                  ref={listRef}
                  onScroll={measureCurrentVisibility}
                >
                  {queue.map((track, index) => (
                    <SortableQueueRow
                      key={`${track.id}:${index}`}
                      track={track}
                      index={index}
                      isCurrent={index === currentIndex}
                      isPlaying={isPlaying}
                      rowRef={currentRowRef}
                      onActivate={activateTrack}
                    />
                  ))}
                </ol>
              </SortableContext>
            </DndContext>
          )}
        </aside>
      </div>

      <ConfirmDialog
        open={confirmClear}
        eyebrow="播放队列"
        title="清空播放队列"
        confirmLabel="清空"
        onConfirm={handleClear}
        onClose={() => setConfirmClear(false)}
      >
        <p>将移除队列中的全部 {queue.length} 首音乐，并停止当前播放。</p>
      </ConfirmDialog>
    </>
  );
}
