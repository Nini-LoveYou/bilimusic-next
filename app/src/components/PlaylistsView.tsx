// v1.2 ｜ 2026-12-12 ｜ 歌单列表与详情切换补退场淡出

import { invoke } from "@tauri-apps/api/core";
import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  type FormEvent,
  type MouseEvent as ReactMouseEvent,
} from "react";
import {
  closestCenter,
  DndContext,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
  type DragEndEvent,
} from "@dnd-kit/core";
import {
  rectSortingStrategy,
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { restrictToParentElement } from "@dnd-kit/modifiers";
import { CSS } from "@dnd-kit/utilities";
import { startTrackDownload } from "../downloadActions";
import { usePlayerStore, type PlayerTrack } from "../playerStore";
import {
  isLikedPlaylist,
  playlistTrackToPlayerTrack,
  usePlaylistStore,
  type MusicPlaylist,
  type PlaylistTrack,
  type PlaylistTrackPlacement,
} from "../playlistStore";
import { useHeldValue, useHoldForExit } from "../useExitMotion";
import { ConfirmDialog } from "./ConfirmDialog";
import { Icon } from "./Icon";
import { ModalOverlay } from "./ModalOverlay";
import { PlaylistArtwork } from "./PlaylistArtwork";
import { PlaylistHideConfirmDialog } from "./PlaylistHideConfirmDialog";
import { PlaylistCoverEditor } from "./PlaylistCoverEditor";
import { RemoteArtwork } from "./RemoteArtwork";
import { usePlaylistContextMenu, useSongContextMenu } from "./SongContextMenu";

interface PlaylistsViewProps {
  onNotify: (message: string) => void;
  /** 从首页歌单卡点进来时，直接展开这个歌单的详情。 */
  initialPlaylistId?: string | null;
  /** 从首页进来的详情，返回键要回首页而不是歌单列表。 */
  onBackToHome?: () => void;
}

const dragModifiers = [restrictToParentElement];
const downloadResolveConcurrency = 3;

interface BilibiliVideoParts {
  parts: Array<{ cid: number }>;
}

interface PlaylistRemovalUndo {
  playlistId: string;
  placements: PlaylistTrackPlacement[];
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

function pendingBvid(trackId: string) {
  return trackId.match(/^bilibili:(BV[0-9A-Za-z]+):/)?.[1] ?? "";
}

function SortablePlaylistCard({
  playlist,
  onToggleHidden,
  onContextMenu,
}: {
  playlist: MusicPlaylist;
  onToggleHidden: (playlist: MusicPlaylist) => void;
  onContextMenu: (event: ReactMouseEvent<HTMLElement>) => void;
}) {
  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: playlist.id });
  const hidden = Boolean(playlist.hidden);

  return (
    <article
      ref={setNodeRef}
      style={{
        transform: CSS.Transform.toString(transform),
        transition,
      }}
      className={`collection-card manage-card${hidden ? " is-hidden" : ""}${
        isDragging ? " is-dragging" : ""
      }`}
      onContextMenu={onContextMenu}
    >
      {isLikedPlaylist(playlist) ? (
        <button
          className="collection-card-visibility"
          type="button"
          aria-label={`${hidden ? "显示" : "隐藏"}「${playlist.title}」`}
          aria-pressed={!hidden}
          title={hidden ? "在歌单页显示" : "在歌单页隐藏"}
          onClick={() => onToggleHidden(playlist)}
        >
          <Icon name={hidden ? "eye-off" : "eye"} />
        </button>
      ) : null}
      <div className="collection-card-cover-frame">
        <PlaylistArtwork playlist={playlist} className="collection-card-cover" />
        <button
          className="collection-card-drag"
          type="button"
          aria-label={`拖动调整「${playlist.title}」的位置`}
          title="拖动调整位置"
          {...attributes}
          {...listeners}
        >
          <Icon name="move" />
        </button>
      </div>
      <span className="collection-card-copy">
        <strong>{playlist.title}</strong>
        <span>
          {playlist.tracks.length} 首音乐 · {playlist.playCount} 次播放
        </span>
        {hidden ? <span className="collection-card-state">已隐藏</span> : null}
      </span>
    </article>
  );
}

function SortablePlaylistTrackRow({
  track,
  selected,
  selectedCount,
  onToggleSelected,
  onRemove,
  onContextMenu,
}: {
  track: PlaylistTrack;
  selected: boolean;
  selectedCount: number;
  onToggleSelected: (trackId: string) => void;
  onRemove: (track: PlaylistTrack) => void;
  onContextMenu: (event: ReactMouseEvent<HTMLElement>) => void;
}) {
  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: track.id });

  return (
    <article
      ref={setNodeRef}
      style={{
        transform: CSS.Transform.toString(transform),
        transition,
      }}
      className={`playlist-track-manage-row${selected ? " is-selected" : ""}${
        isDragging ? " is-dragging" : ""
      }`}
      onContextMenu={onContextMenu}
    >
      <label className="playlist-track-select" title={selected ? "取消选择" : "选择歌曲"}>
        <input
          type="checkbox"
          checked={selected}
          aria-label={`${selected ? "取消选择" : "选择"} ${track.title}`}
          onChange={() => onToggleSelected(track.id)}
        />
      </label>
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
      <button
        className="playlist-track-remove"
        type="button"
        aria-label={`从歌单移除 ${track.title}`}
        title="从歌单移除"
        onClick={() => onRemove(track)}
      >
        <Icon name="trash" />
      </button>
      <button
        className="playlist-track-manage-drag"
        type="button"
        aria-label={
          selected && selectedCount > 1
            ? `拖动调整选中的 ${selectedCount} 首歌曲的顺序`
            : `拖动调整「${track.title}」的位置`
        }
        title={
          selected && selectedCount > 1
            ? `拖动调整选中的 ${selectedCount} 首歌曲`
            : "拖动调整顺序"
        }
        {...attributes}
        {...listeners}
      >
        <Icon name="menu" />
      </button>
    </article>
  );
}

export function PlaylistsView({
  onNotify,
  initialPlaylistId = null,
  onBackToHome,
}: PlaylistsViewProps) {
  const { openSongMenu } = useSongContextMenu();
  const { openPlaylistMenu } = usePlaylistContextMenu();
  const playlists = usePlaylistStore((state) => state.playlists);
  const createPlaylist = usePlaylistStore((state) => state.createPlaylist);
  const updatePlaylist = usePlaylistStore((state) => state.updatePlaylist);
  const deletePlaylist = usePlaylistStore((state) => state.deletePlaylist);
  const removeTracks = usePlaylistStore((state) => state.removeTracks);
  const restoreTracks = usePlaylistStore((state) => state.restoreTracks);
  const recordPlay = usePlaylistStore((state) => state.recordPlay);
  const setPlaylistHidden = usePlaylistStore((state) => state.setPlaylistHidden);
  const reorderPlaylists = usePlaylistStore((state) => state.reorderPlaylists);
  const reorderTracks = usePlaylistStore((state) => state.reorderTracks);
  const playQueue = usePlayerStore((state) => state.playQueue);
  const isPlaying = usePlayerStore((state) => state.isPlaying);
  const currentTrackId = usePlayerStore(
    (state) => state.queue[state.currentIndex]?.id ?? null,
  );
  const [selectedId, setSelectedId] = useState<string | null>(initialPlaylistId);
  // 从首页卡片直接进来的那一次：返回键要回首页。在歌单页内部自己换歌单后不再算「从首页进来」。
  const [enteredFromHome, setEnteredFromHome] = useState(initialPlaylistId !== null);
  const [managing, setManaging] = useState(false);
  const [managingTracks, setManagingTracks] = useState(false);
  const [selectedTrackIds, setSelectedTrackIds] = useState<Set<string>>(new Set());
  const [removeSelectedOpen, setRemoveSelectedOpen] = useState(false);
  const [downloadAction, setDownloadAction] = useState<"all" | "selected" | null>(null);
  const [downloadProgress, setDownloadProgress] = useState("");
  const [undoRemoval, setUndoRemoval] = useState<PlaylistRemovalUndo | null>(null);
  const [hideTarget, setHideTarget] = useState<MusicPlaylist | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [newTitle, setNewTitle] = useState("");
  const [newDescription, setNewDescription] = useState("");
  const [renameTarget, setRenameTarget] = useState<MusicPlaylist | null>(null);
  const [renameTitle, setRenameTitle] = useState("");
  const [renameDescription, setRenameDescription] = useState("");
  const [renameCover, setRenameCover] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<MusicPlaylist | null>(null);
  // 详情页统一的「返回」：按入口决定回首页还是回歌单列表，按钮和 Esc 共用。
  const leaveDetail = useCallback(() => {
    setManagingTracks(false);
    setDeleteTarget(null);
    setSelectedTrackIds(new Set());
    setRemoveSelectedOpen(false);
    if (enteredFromHome && onBackToHome) {
      setEnteredFromHome(false);
      onBackToHome();
      return;
    }
    setSelectedId(null);
  }, [enteredFromHome, onBackToHome]);
  // 列表与详情互相切换时，先让旧页面淡出再换内容，避免瞬间跳变。
  const { held: viewSelectedId, exiting: viewExiting } = useHoldForExit(selectedId);
  const selected = playlists.find((playlist) => playlist.id === viewSelectedId) ?? null;
  const undoRemovalForSelected =
    selected && undoRemoval?.playlistId === selected.id ? undoRemoval : null;
  const selectedTracksForRemoval = selected
    ? selected.tracks.filter((track) => selectedTrackIds.has(track.id))
    : [];
  const allTracksSelected =
    selected !== null &&
    selected.tracks.length > 0 &&
    selectedTrackIds.size === selected.tracks.length;
  const visiblePlaylists = useMemo(
    () => playlists.filter((playlist) => !playlist.hidden),
    [playlists],
  );
  const hiddenCount = playlists.length - visiblePlaylists.length;
  const sortableIds = useMemo(
    () => playlists.map((playlist) => playlist.id),
    [playlists],
  );
  const sensors = useSensors(
    useSensor(PointerSensor, {
      activationConstraint: { distance: 6 },
    }),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
    }),
  );

  useEffect(() => {
    if (selectedId && !playlists.some((playlist) => playlist.id === selectedId)) {
      setSelectedId(null);
    }
  }, [playlists, selectedId]);

  useEffect(() => {
    if (!selectedId) setManagingTracks(false);
  }, [selectedId]);

  useEffect(() => {
    setSelectedTrackIds(new Set());
    setRemoveSelectedOpen(false);
  }, [selectedId, managingTracks]);

  useEffect(() => {
    const available = new Set(selected?.tracks.map((track) => track.id) ?? []);
    setSelectedTrackIds((current) => {
      const next = new Set(
        [...current].filter((trackId) => available.has(trackId)),
      );
      return next.size === current.size ? current : next;
    });
  }, [selected]);

  useEffect(() => {
    const handleKeydown = (event: KeyboardEvent) => {
      if (!selectedId) return;
      if (
        document.querySelector(
          "[aria-modal='true'], .song-context-backdrop",
        )
      ) {
        return;
      }
      const target = event.target;
      if (
        target instanceof HTMLElement &&
        target.closest(
          "textarea, select, input:not([type='checkbox']):not([type='radio']), [contenteditable='true']",
        )
      ) {
        return;
      }

      if (event.key === "Escape") {
        event.preventDefault();
        leaveDetail();
        return;
      }

      if (
        (event.ctrlKey || event.metaKey) &&
        !event.shiftKey &&
        event.key.toLocaleLowerCase() === "z" &&
        selected &&
        undoRemovalForSelected
      ) {
        event.preventDefault();
        restoreTracks(selected.id, undoRemovalForSelected.placements);
        setUndoRemoval(null);
        onNotify(
          `已撤销删除，恢复 ${undoRemovalForSelected.placements.length} 首音乐`,
        );
      }
    };

    window.addEventListener("keydown", handleKeydown);
    return () => window.removeEventListener("keydown", handleKeydown);
  }, [
    selectedId,
    selected,
    undoRemovalForSelected,
    restoreTracks,
    onNotify,
    leaveDetail,
  ]);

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

  const openPlaylistView = (playlist: MusicPlaylist) => {
    setManagingTracks(false);
    setSelectedId(playlist.id);
  };

  const openRename = (playlist: MusicPlaylist) => {
    if (isLikedPlaylist(playlist)) return;
    setRenameTitle(playlist.title);
    setRenameDescription(playlist.description);
    setRenameCover(playlist.coverUrl);
    setRenameTarget(playlist);
  };

  const submitRename = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!renameTarget || isLikedPlaylist(renameTarget) || !renameTitle.trim()) return;
    updatePlaylist(renameTarget.id, {
      title: renameTitle,
      description: renameDescription,
      coverUrl: renameCover,
    });
    setRenameTarget(null);
    onNotify("歌单信息已更新");
  };

  const requestDelete = (playlist: MusicPlaylist) => {
    if (isLikedPlaylist(playlist)) return;
    setDeleteTarget(playlist);
  };

  const confirmDelete = () => {
    if (!deleteTarget || isLikedPlaylist(deleteTarget)) return;
    const title = deleteTarget.title;
    if (selectedId === deleteTarget.id) setSelectedId(null);
    deletePlaylist(deleteTarget.id);
    setDeleteTarget(null);
    onNotify(`已删除歌单「${title}」`);
  };

  const openPlaylistCardMenu = (
    event: ReactMouseEvent<HTMLElement>,
    playlist: MusicPlaylist,
  ) => {
    const liked = isLikedPlaylist(playlist);
    openPlaylistMenu(event, {
      title: playlist.title,
      meta: `${playlist.tracks.length} 首音乐 · ${liked ? "系统歌单" : "我的歌单"}`,
      system: liked,
      hidden: Boolean(playlist.hidden),
      onOpen: () => openPlaylistView(playlist),
      onEdit: liked ? undefined : () => openRename(playlist),
      onDelete: liked ? undefined : () => requestDelete(playlist),
      onToggleHidden: liked ? () => toggleHidden(playlist) : undefined,
    });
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

  const toggleHidden = (playlist: MusicPlaylist) => {
    // 显示不用确认；隐藏先弹二次确认，避免误点把卡片收走。
    if (!playlist.hidden) {
      setHideTarget(playlist);
      return;
    }
    setPlaylistHidden(playlist.id, false);
    onNotify(`已显示「${playlist.title}」`);
  };

  const confirmHidePlaylist = () => {
    if (!hideTarget) return;
    setPlaylistHidden(hideTarget.id, true);
    onNotify(`已隐藏「${hideTarget.title}」`);
    setHideTarget(null);
  };

  const removeTracksFromPlaylist = (
    playlist: MusicPlaylist,
    tracksToRemove: PlaylistTrack[],
    notify = true,
  ) => {
    const targetIds = new Set(tracksToRemove.map((track) => track.id));
    const placements = playlist.tracks.flatMap((track, index) =>
      targetIds.has(track.id) ? [{ track, index }] : [],
    );
    if (placements.length === 0) return 0;

    removeTracks(playlist.id, [...targetIds]);
    setUndoRemoval({ playlistId: playlist.id, placements });
    setSelectedTrackIds((current) => {
      const next = new Set(current);
      targetIds.forEach((trackId) => next.delete(trackId));
      return next;
    });
    if (notify) {
      onNotify(
        placements.length === 1
          ? `已从歌单移除《${placements[0].track.title}》`
          : `已从歌单移除 ${placements.length} 首音乐`,
      );
    }
    return placements.length;
  };

  const toggleTrackSelected = (trackId: string) => {
    setSelectedTrackIds((current) => {
      const next = new Set(current);
      if (next.has(trackId)) {
        next.delete(trackId);
      } else {
        next.add(trackId);
      }
      return next;
    });
  };

  const toggleAllTracksSelected = () => {
    if (!selected) return;
    setSelectedTrackIds(
      allTracksSelected
        ? new Set()
        : new Set(selected.tracks.map((track) => track.id)),
    );
  };

  const resolveDownloadTrack = async (track: PlaylistTrack): Promise<PlayerTrack> => {
    const playerTrack = playlistTrackToPlayerTrack(track);
    if (playerTrack.source !== "bilibili" || playerTrack.bilibili) return playerTrack;
    const bvid = pendingBvid(track.id);
    if (!bvid) throw new Error("找不到这首 B站歌曲的来源。");
    const video = await invoke<BilibiliVideoParts>("get_bilibili_parts", { bvid });
    const part = video.parts[0];
    if (!part) throw new Error("这个视频没有可以下载的分 P。");
    return {
      ...playerTrack,
      id: `bilibili:${bvid}:${part.cid}`,
      bilibili: { bvid, cid: part.cid },
    };
  };

  const downloadPlaylistTracks = async (
    tracks: PlaylistTrack[],
    action: "all" | "selected",
  ) => {
    if (tracks.length === 0 || downloadAction) return;
    setDownloadAction(action);
    setDownloadProgress(`0/${tracks.length}`);
    try {
      const resolved: Array<PlayerTrack | null> = tracks.map(() => null);
      let cursor = 0;
      let finished = 0;
      const workers = Array.from(
        { length: Math.min(downloadResolveConcurrency, tracks.length) },
        async () => {
          while (cursor < tracks.length) {
            const index = cursor;
            cursor += 1;
            try {
              resolved[index] = await resolveDownloadTrack(tracks[index]);
            } catch {
              resolved[index] = null;
            }
            finished += 1;
            setDownloadProgress(`${finished}/${tracks.length}`);
          }
        },
      );
      await Promise.all(workers);

      let queued = 0;
      for (const track of resolved) {
        if (!track) continue;
        try {
          await startTrackDownload(track);
          queued += 1;
        } catch {
          // 单曲入队失败不阻塞其余歌曲。
        }
      }
      if (queued === 0) {
        onNotify("没有可以下载的歌曲。");
        return;
      }
      if (action === "selected") setSelectedTrackIds(new Set());
      const skipped = tracks.length - queued;
      onNotify(
        skipped === 0
          ? `已加入下载队列 ${queued} 首，可在下载中心查看进度`
          : `已加入下载队列 ${queued} 首，${skipped} 首读取失败，可在下载中心查看进度`,
      );
    } finally {
      setDownloadAction(null);
      setDownloadProgress("");
    }
  };

  const undoRemoveTracks = () => {
    if (!selected || !undoRemovalForSelected) return;
    restoreTracks(selected.id, undoRemovalForSelected.placements);
    setUndoRemoval(null);
    onNotify(
      `已撤销删除，恢复 ${undoRemovalForSelected.placements.length} 首音乐`,
    );
  };

  const confirmRemoveSelected = () => {
    if (!selected || selectedTracksForRemoval.length === 0) {
      setRemoveSelectedOpen(false);
      return;
    }
    removeTracksFromPlaylist(selected, selectedTracksForRemoval);
    setRemoveSelectedOpen(false);
  };

  const openPlaylistTrackMenu = (
    event: ReactMouseEvent<HTMLElement>,
    playlist: MusicPlaylist,
    track: PlaylistTrack,
    index: number,
  ) => {
    openSongMenu(event, {
      track: playlistTrackToPlayerTrack(track),
      onPlay: () => playPlaylist(playlist, index),
      move: {
        label: "移动到其他歌单",
        sourcePlaylistId: playlist.id,
        initialTransferMode: "move",
      },
      delete: {
        label: "从歌单移除",
        successMessage: `已从歌单移除《${track.title}》`,
        run: () => {
          removeTracksFromPlaylist(playlist, [track], false);
        },
      },
    });
  };

  const handleDragEnd = ({ active, over }: DragEndEvent) => {
    if (!over || active.id === over.id) return;
    reorderPlaylists(String(active.id), String(over.id));
  };

  const handleTrackDragEnd = (playlist: MusicPlaylist, { active, over }: DragEndEvent) => {
    if (!over || active.id === over.id) return;
    reorderTracks(
      playlist.id,
      String(active.id),
      String(over.id),
      selectedTrackIds,
    );
  };

  // 弹窗关闭时状态会立刻清空，退场期间要靠这里留住最后一首歌单。
  const renameOpen = renameTarget !== null && !isLikedPlaylist(renameTarget);
  const shownRenameTarget = useHeldValue(renameTarget);
  // 同上：隐藏确认弹窗退场时也要留住标题。
  const shownHideTarget = useHeldValue(hideTarget);

  const playlistDialogs = (
    <>
      {shownHideTarget ? (
        <PlaylistHideConfirmDialog
          open={hideTarget !== null}
          playlistTitle={shownHideTarget.title}
          onConfirm={confirmHidePlaylist}
          onClose={() => setHideTarget(null)}
        />
      ) : null}

      {shownRenameTarget ? (
        <ModalOverlay
          open={renameOpen}
          className="playlist-modal-backdrop"
          onClose={() => setRenameTarget(null)}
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
                onClick={() => setRenameTarget(null)}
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
              tracks={shownRenameTarget.tracks}
              onChange={setRenameCover}
              onNotify={onNotify}
            />
            <div className="playlist-create-actions">
              <button type="button" onClick={() => setRenameTarget(null)}>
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
        open={deleteTarget !== null && !isLikedPlaylist(deleteTarget)}
        eyebrow="危险操作"
        title="删除这个歌单？"
        confirmLabel="删除歌单"
        onClose={() => setDeleteTarget(null)}
        onConfirm={confirmDelete}
      >
        <p>
          「{deleteTarget?.title}」将从我的歌单中移除，歌单内的{" "}
          {deleteTarget?.tracks.length ?? 0} 首音乐不会被删除。此操作无法撤销。
        </p>
      </ConfirmDialog>

      <ConfirmDialog
        open={removeSelectedOpen && selected !== null}
        eyebrow="危险操作"
        title="删除选中的歌曲？"
        confirmLabel="删除选中"
        confirmDisabled={selectedTracksForRemoval.length === 0}
        onClose={() => setRemoveSelectedOpen(false)}
        onConfirm={confirmRemoveSelected}
      >
        <p>
          将从「{selected?.title}」中移除已选中的{" "}
          {selectedTracksForRemoval.length} 首音乐，不会删除本地文件或 B站原内容。
          删除后可使用「撤销删除」或按 Ctrl+Z 恢复。
        </p>
      </ConfirmDialog>
    </>
  );

  const backToHome = enteredFromHome && onBackToHome !== undefined;

  if (selected) {
    const liked = isLikedPlaylist(selected);
    return (
      <div
        className={`view source-page collection-page has-crumb is-active${
          viewExiting ? " is-exiting" : ""
        }`}
        data-panel="playlists"
      >
        <nav
          className="collection-crumb"
          aria-label={backToHome ? "返回首页" : "返回歌单列表"}
        >
          <button
            className="collection-crumb-back"
            type="button"
            aria-label={backToHome ? "返回首页" : "返回歌单列表"}
            onClick={leaveDetail}
          >
            <Icon name="arrow" />
          </button>
          <span>{backToHome ? "首页" : "我的歌单"}</span>
        </nav>
        <header className="collection-detail-head">
          <PlaylistArtwork playlist={selected} className="collection-detail-cover" />
          <div className="collection-detail-copy playlist-detail-copy">
            <h1>{selected.title}</h1>
            <p>
              {managingTracks
                ? "勾选歌曲可批量删除；拖动右侧手柄调整顺序，其他歌曲会自动补位。删除后可按 Ctrl+Z 撤销。"
                : selected.description || "还没有描述，给这个歌单写一句话吧。"}
            </p>
            <small>
              {selected.tracks.length} 首音乐 · {selected.playCount} 次播放
            </small>
            {managingTracks ? null : (
              <div className="collection-detail-inline-actions">
                <button
                  className="collection-primary collection-play-all"
                  type="button"
                  disabled={selected.tracks.length === 0}
                  onClick={() => void playPlaylist(selected, 0)}
                >
                  <Icon name="play" />
                  播放全部
                </button>
                {liked ? (
                  <button
                    className="collection-secondary"
                    type="button"
                    onClick={() => toggleHidden(selected)}
                  >
                    <Icon name={selected.hidden ? "eye" : "eye-off"} />
                    {selected.hidden ? "在歌单页显示" : "在歌单页隐藏"}
                  </button>
                ) : (
                  <button
                    className="collection-secondary"
                    type="button"
                    onClick={() => openRename(selected)}
                  >
                    编辑信息
                  </button>
                )}
              </div>
            )}
          </div>
          {managingTracks ? (
            <div className="collection-detail-action-stack">
              <div className="collection-detail-actions">
                {!liked ? (
                  <button
                    className="collection-danger"
                    type="button"
                    onClick={() => requestDelete(selected)}
                  >
                    删除歌单
                  </button>
                ) : null}
                <button
                  className="collection-primary"
                  type="button"
                  onClick={() => setManagingTracks(false)}
                >
                  完成
                </button>
              </div>
              <div className="collection-play-actions">
                {undoRemovalForSelected ? (
                  <button
                    className="collection-secondary"
                    type="button"
                    title="撤销删除（Ctrl+Z）"
                    onClick={undoRemoveTracks}
                  >
                    撤销删除
                  </button>
                ) : null}
                <button
                  className="collection-secondary"
                  type="button"
                  disabled={selected.tracks.length === 0 || downloadAction !== null}
                  onClick={toggleAllTracksSelected}
                >
                  {allTracksSelected ? "取消全选" : "全选"}
                </button>
                {selectedTracksForRemoval.length > 0 ? (
                  <>
                    <button
                      className="collection-secondary"
                      type="button"
                      disabled={downloadAction !== null}
                      onClick={() =>
                        void downloadPlaylistTracks(selectedTracksForRemoval, "selected")
                      }
                    >
                      {downloadAction === "selected"
                        ? `准备中 ${downloadProgress}`
                        : `下载选中 (${selectedTracksForRemoval.length})`}
                    </button>
                    <button
                      className="collection-danger"
                      type="button"
                      onClick={() => setRemoveSelectedOpen(true)}
                    >
                      删除选中 ({selectedTracksForRemoval.length})
                    </button>
                  </>
                ) : null}
                <button
                  className="collection-primary collection-play-all"
                  type="button"
                  disabled={selected.tracks.length === 0}
                  onClick={() => void playPlaylist(selected, 0)}
                >
                  <Icon name="play" />
                  播放全部
                </button>
              </div>
            </div>
          ) : (
            <div className="collection-detail-side-actions">
              <button
                className="collection-secondary"
                type="button"
                onClick={() => setManagingTracks(true)}
              >
                <Icon name="grip" />
                歌曲管理
              </button>
              <button
                className="collection-secondary"
                type="button"
                disabled={selected.tracks.length === 0 || downloadAction !== null}
                onClick={() => void downloadPlaylistTracks(selected.tracks, "all")}
              >
                {downloadAction === "all"
                  ? `准备中 ${downloadProgress}`
                  : "全部下载"}
              </button>
            </div>
          )}
        </header>

        {selected.tracks.length === 0 ? (
          <div className="collection-empty-detail">
            <span>
              <Icon name={liked ? "heart" : "playlist"} />
            </span>
            <h2>{liked ? "还没有喜欢的歌" : "这个歌单还是空的"}</h2>
            <p>
              {liked
                ? "播放时点一下爱心，歌曲就会出现在这里。"
                : "去 B站收藏夹点开一个收藏夹，把喜欢的视频逐首加入这个歌单。"}
            </p>
          </div>
        ) : managingTracks ? (
          <DndContext
            sensors={sensors}
            collisionDetection={closestCenter}
            modifiers={dragModifiers}
            onDragEnd={(event) => handleTrackDragEnd(selected, event)}
          >
            <SortableContext
              items={selected.tracks.map((track) => track.id)}
              strategy={verticalListSortingStrategy}
            >
              <div className="playlist-track-list is-managing">
                {selected.tracks.map((track, index) => (
                  <SortablePlaylistTrackRow
                    key={track.id}
                    track={track}
                    selected={selectedTrackIds.has(track.id)}
                    selectedCount={selectedTrackIds.size}
                    onToggleSelected={toggleTrackSelected}
                    onRemove={(target) => removeTracksFromPlaylist(selected, [target])}
                    onContextMenu={(event) =>
                      openPlaylistTrackMenu(event, selected, track, index)
                    }
                  />
                ))}
              </div>
            </SortableContext>
          </DndContext>
        ) : (
          <div className="playlist-track-list">
            {selected.tracks.map((track, index) => {
              const isCurrent = track.id === currentTrackId;
              return (
                <article
                  className={`playlist-track-row${isCurrent ? " is-current" : ""}`}
                  key={track.id}
                  onContextMenu={(event) =>
                    openPlaylistTrackMenu(event, selected, track, index)
                  }
                >
                  <button
                    className="playlist-track-main"
                    type="button"
                    onClick={() => void playPlaylist(selected, index)}
                  >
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
                      {isCurrent && isPlaying ? (
                        <span className="equalizer history-equalizer" aria-hidden="true">
                          <i />
                          <i />
                          <i />
                          <i />
                        </span>
                      ) : null}
                      {formatDuration(track.durationSeconds)}
                    </span>
                  </button>
                  {/* 行尾只留一个「更多」：整行点击已经能播放，
                      「加入歌单」在右键菜单里也有，两个按钮常驻只是噪音。 */}
                  <button
                    className="playlist-track-menu"
                    type="button"
                    aria-label={`${track.title} 的更多操作`}
                    title="更多操作"
                    onClick={(event) =>
                      openPlaylistTrackMenu(event, selected, track, index)
                    }
                  >
                    <Icon name="more-vertical" />
                  </button>
                </article>
              );
            })}
          </div>
        )}

        {playlistDialogs}
      </div>
    );
  }

  return (
    <div
      className={`view source-page collection-page is-active${
        viewExiting ? " is-exiting" : ""
      }`}
      data-panel="playlists"
    >
      <header className="view-head">
        <div>
          <h1>{managing ? "管理歌单" : "我的歌单"}</h1>
          <p>
            {managing
              ? "拖动卡片调整顺序；隐藏的歌单会变暗，但会保留原来的位置。"
              : "把 B站收藏和本地音乐整理成自己的播放列表。"}
          </p>
        </div>
        <div className="collection-head-actions">
          <span className="collection-count">
            <span className="dot" aria-hidden="true" />
            {managing
              ? `${playlists.length} 个歌单${hiddenCount ? ` · ${hiddenCount} 个已隐藏` : ""}`
              : `${visiblePlaylists.length} 个歌单`}
          </span>
          {managing ? (
            <button
              className="collection-primary"
              type="button"
              onClick={() => setManaging(false)}
            >
              完成
            </button>
          ) : (
            <button
              className="collection-manage-link"
              type="button"
              onClick={() => setManaging(true)}
            >
              <Icon name="edit" />
              管理歌单
            </button>
          )}
        </div>
      </header>

      {managing ? (
        <DndContext
          sensors={sensors}
          collisionDetection={closestCenter}
          modifiers={dragModifiers}
          onDragEnd={handleDragEnd}
        >
          <SortableContext items={sortableIds} strategy={rectSortingStrategy}>
            <div className="collection-grid is-managing">
              {playlists.map((playlist) => (
                <SortablePlaylistCard
                  key={playlist.id}
                  playlist={playlist}
                  onToggleHidden={toggleHidden}
                  onContextMenu={(event) => openPlaylistCardMenu(event, playlist)}
                />
              ))}
            </div>
          </SortableContext>
        </DndContext>
      ) : visiblePlaylists.length === 0 ? (
        <div className="collection-empty-detail">
          <span>
            <Icon name={playlists.length > 0 ? "eye-off" : "playlist"} />
          </span>
          <h2>{playlists.length > 0 ? "没有显示的歌单" : "从第一个歌单开始"}</h2>
          <p>
            {playlists.length > 0
              ? "「我喜欢的音乐」已隐藏，可以在管理歌单里重新显示它。"
              : "新建一个歌单，然后去 B站收藏夹把喜欢的音乐逐首放进来。"}
          </p>
          <button
            className="collection-primary"
            type="button"
            onClick={() => (playlists.length > 0 ? setManaging(true) : openCreate())}
          >
            {playlists.length > 0 ? "管理歌单" : "新建歌单"}
          </button>
        </div>
      ) : (
        <div className="collection-grid">
          {visiblePlaylists.map((playlist) => (
            <button
              className="collection-card"
              type="button"
              key={playlist.id}
              onClick={() => openPlaylistView(playlist)}
              onContextMenu={(event) => openPlaylistCardMenu(event, playlist)}
            >
              <PlaylistArtwork playlist={playlist} className="collection-card-cover" />
              <span className="collection-card-copy">
                <strong>{playlist.title}</strong>
                <span>
                  {playlist.tracks.length} 首音乐 · {playlist.playCount} 次播放
                </span>
              </span>
            </button>
          ))}
          <button
            className="collection-card collection-create-card"
            type="button"
            onClick={openCreate}
          >
            <span className="collection-card-cover collection-create-cover">
              <Icon name="playlist-plus" />
            </span>
            <span className="collection-card-copy">
              <strong>新建歌单</strong>
              <span>从空白开始整理</span>
            </span>
          </button>
        </div>
      )}

        <ModalOverlay
          open={createOpen}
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

      {playlistDialogs}
    </div>
  );
}
