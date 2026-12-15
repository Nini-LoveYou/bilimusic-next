// v1.2 ｜ 2026-12-12 ｜ 关闭时先播放退场动画再卸载

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { startTrackDownload } from "../downloadActions";
import type { DownloadSettings } from "../downloadSettings";
import { usePlayerStore, type PlayerTrack } from "../playerStore";
import type { TrackTransferMode } from "../playlistStore";
import type { BiliAccount } from "../types";
import { useExitPresence, useHeldValue } from "../useExitMotion";
import { DownloadDirectoryDialog } from "./DownloadDirectoryDialog";
import { Icon } from "./Icon";
import { PlaylistPickerDialog } from "./PlaylistPickerDialog";
import { TrackEditDialog } from "./TrackEditDialog";

interface SongMoveOptions {
  label?: string;
  sourcePlaylistId?: string | null;
  initialTransferMode?: TrackTransferMode;
  pickerNote?: string;
  onTracksAdded?: (playlistId: string, addedCount: number) => void;
  /** 传了 B站视频信息时，歌单选择弹窗同时提供「B站收藏夹」页签，与行内按钮一致。 */
  bilibiliVideo?: { bvid: string; title: string } | null;
}

interface SongDeleteOptions {
  label?: string;
  /** 传 null 表示由调用方自己提示结果，菜单不再自动弹提示。 */
  successMessage?: string | null;
  run: () => void | Promise<void>;
}

interface SongFolderOptions {
  label?: string;
  run: () => void | Promise<void>;
}

export interface SongMenuTarget {
  track: PlayerTrack;
  onPlay: () => void | Promise<void>;
  resolveTrack?: () => Promise<PlayerTrack>;
  move?: SongMoveOptions | null;
  openFolder?: SongFolderOptions;
  library?: SongFolderOptions;
  delete?: SongDeleteOptions;
  allowDownload?: boolean;
}

export interface PlaylistMenuTarget {
  title: string;
  meta: string;
  system?: boolean;
  /** 当前是否已隐藏；只有系统歌单会传，用来切换隐藏/显示。 */
  hidden?: boolean;
  onOpen: () => void;
  onEdit?: () => void;
  onDelete?: () => void;
  onToggleHidden?: () => void;
}

interface SongContextValue {
  openSongMenu: (event: ReactMouseEvent<HTMLElement>, target: SongMenuTarget) => void;
  openPlaylistMenu: (
    event: ReactMouseEvent<HTMLElement>,
    target: PlaylistMenuTarget,
  ) => void;
}

type ContextMenuTarget =
  | { kind: "song"; target: SongMenuTarget }
  | { kind: "playlist"; target: PlaylistMenuTarget };

interface MenuState {
  target: ContextMenuTarget;
  x: number;
  y: number;
}

interface PickerState {
  track: PlayerTrack;
  sourcePlaylistId: string | null;
  initialTransferMode: TrackTransferMode;
  label?: string;
  note?: string;
  onTracksAdded?: (playlistId: string, addedCount: number) => void;
  bilibiliVideo: { bvid: string; title: string } | null;
}

interface PendingDownload {
  track: PlayerTrack;
}

const SongContext = createContext<SongContextValue | null>(null);
const MENU_WIDTH = 238;
const MENU_ESTIMATED_HEIGHT = 350;
let downloadDirectoryConfirmedThisSession = false;

function errorMessage(error: unknown, fallback: string) {
  return typeof error === "string" ? error : error instanceof Error ? error.message : fallback;
}

export function SongContextMenuProvider({
  children,
  onNotify,
  account = null,
  onOpenAccount,
}: {
  children: ReactNode;
  onNotify: (message: string) => void;
  account?: BiliAccount | null;
  onOpenAccount?: () => void;
}) {
  const [menu, setMenu] = useState<MenuState | null>(null);
  const [picker, setPicker] = useState<PickerState | null>(null);
  const shownPicker = useHeldValue(picker);
  const [editingTrack, setEditingTrack] = useState<PlayerTrack | null>(null);
  const shownEditingTrack = useHeldValue(editingTrack);
  const [pendingDownload, setPendingDownload] = useState<PendingDownload | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  const closeMenu = useCallback(() => setMenu(null), []);

  const openContextMenu = useCallback(
    (
      event: ReactMouseEvent<HTMLElement>,
      target: ContextMenuTarget,
      estimatedHeight: number,
    ) => {
      event.preventDefault();
      event.stopPropagation();
      const viewportWidth = window.innerWidth;
      const viewportHeight = window.innerHeight;
      setMenu({
        target,
        x: Math.max(
          8,
          Math.min(event.clientX + 2, viewportWidth - MENU_WIDTH - 8),
        ),
        y: Math.max(
          8,
          Math.min(event.clientY + 2, viewportHeight - estimatedHeight),
        ),
      });
    },
    [],
  );

  const openSongMenu = useCallback(
    (event: ReactMouseEvent<HTMLElement>, target: SongMenuTarget) => {
      openContextMenu(event, { kind: "song", target }, MENU_ESTIMATED_HEIGHT);
    },
    [openContextMenu],
  );

  const openPlaylistMenu = useCallback(
    (event: ReactMouseEvent<HTMLElement>, target: PlaylistMenuTarget) => {
      openContextMenu(event, { kind: "playlist", target }, 250);
    },
    [openContextMenu],
  );

  useEffect(() => {
    const suppressNativeMenu = (event: MouseEvent) => event.preventDefault();
    document.addEventListener("contextmenu", suppressNativeMenu);
    return () => document.removeEventListener("contextmenu", suppressNativeMenu);
  }, []);

  useEffect(() => {
    if (!menu) return;
    const focusFrame = window.requestAnimationFrame(() => {
      menuRef.current
        ?.querySelector<HTMLButtonElement>('[role="menuitem"]:not(:disabled)')
        ?.focus();
    });
    const close = () => closeMenu();
    const handleScroll = (event: Event) => {
      if (
        event.target instanceof Node &&
        menuRef.current &&
        menuRef.current.contains(event.target)
      ) {
        return;
      }
      closeMenu();
    };
    const handleKeydown = (event: KeyboardEvent) => {
      if (event.key === "Escape") closeMenu();
    };
    window.addEventListener("blur", close);
    window.addEventListener("resize", close);
    window.addEventListener("scroll", handleScroll, true);
    window.addEventListener("keydown", handleKeydown);
    return () => {
      window.cancelAnimationFrame(focusFrame);
      window.removeEventListener("blur", close);
      window.removeEventListener("resize", close);
      window.removeEventListener("scroll", handleScroll, true);
      window.removeEventListener("keydown", handleKeydown);
    };
  }, [menu, closeMenu]);

  useLayoutEffect(() => {
    if (!menu || !menuRef.current) return;
    const bounds = menuRef.current.getBoundingClientRect();
    const x = Math.max(8, Math.min(menu.x, window.innerWidth - bounds.width - 8));
    const y = Math.max(8, Math.min(menu.y, window.innerHeight - bounds.height - 8));
    if (Math.abs(x - menu.x) > 0.5 || Math.abs(y - menu.y) > 0.5) {
      setMenu((current) => (current ? { ...current, x, y } : current));
    }
  }, [menu]);

  const handleMenuKeys = (event: React.KeyboardEvent<HTMLDivElement>) => {
    const items = Array.from(
      menuRef.current?.querySelectorAll<HTMLButtonElement>(
        '[role="menuitem"]:not(:disabled)',
      ) ?? [],
    );
    if (items.length === 0) return;
    const currentIndex = items.indexOf(document.activeElement as HTMLButtonElement);
    let nextIndex = currentIndex;
    if (event.key === "ArrowDown") nextIndex = (currentIndex + 1) % items.length;
    else if (event.key === "ArrowUp") {
      nextIndex = (currentIndex - 1 + items.length) % items.length;
    } else if (event.key === "Home") nextIndex = 0;
    else if (event.key === "End") nextIndex = items.length - 1;
    else if (event.key === "Escape") {
      event.preventDefault();
      closeMenu();
      return;
    } else if (event.key === "Tab") {
      closeMenu();
      return;
    } else {
      return;
    }
    event.preventDefault();
    items[nextIndex]?.focus();
  };

  const runAction = async (action: () => void | Promise<void>, fallback: string) => {
    closeMenu();
    try {
      await action();
    } catch (error) {
      onNotify(errorMessage(error, fallback));
    }
  };

  const resolveTargetTrack = async (target: SongMenuTarget) =>
    target.resolveTrack ? target.resolveTrack() : target.track;

  const playNext = (target: SongMenuTarget) => {
    void runAction(async () => {
      const track = await resolveTargetTrack(target);
      const started = await usePlayerStore.getState().enqueueNext(track);
      onNotify(
        started
          ? `队列为空，已开始播放《${track.title}》`
          : `已把《${track.title}》设为下一首播放`,
      );
    }, "无法加入下一首播放。");
  };

  const openMovePicker = (target: SongMenuTarget) => {
    const move = target.move;
    if (move === null) return;
    closeMenu();
    void (async () => {
      try {
        const track = await resolveTargetTrack(target);
        setPicker({
          track,
          sourcePlaylistId: move?.sourcePlaylistId ?? null,
          initialTransferMode:
            move?.initialTransferMode ??
            (move?.sourcePlaylistId ? "move" : "copy"),
          // 有 B站目标且未显式指定标题时沿用弹窗自己的「保存音乐」，与行内按钮一致。
          label:
            move?.label ??
            (move?.bilibiliVideo
              ? undefined
              : move?.sourcePlaylistId
                ? "移动到其他歌单"
                : "加入歌单"),
          note: move?.pickerNote,
          onTracksAdded: move?.onTracksAdded,
          bilibiliVideo: move?.bilibiliVideo ?? null,
        });
      } catch (error) {
        onNotify(errorMessage(error, "读取歌曲信息失败。"));
      }
    })();
  };

  const openDownloadFolder = (target: SongMenuTarget) => {
    if (!target.openFolder) return;
    void runAction(
      target.openFolder.run,
      "无法在文件夹中显示这首下载歌曲。",
    );
  };

  const openLibrary = (target: SongMenuTarget) => {
    if (!target.library) return;
    void runAction(target.library.run, "无法将歌曲加入本地曲库。");
  };

  const startDownload = async (track: PlayerTrack) => {
    try {
      await startTrackDownload(track);
    } catch (error) {
      onNotify(errorMessage(error, "下载歌曲失败。"));
    }
  };

  const downloadTrack = (target: SongMenuTarget) => {
    closeMenu();
    void (async () => {
      try {
        const track = await resolveTargetTrack(target);
        if (!downloadDirectoryConfirmedThisSession) {
          setPendingDownload({ track });
          return;
        }
        await startDownload(track);
      } catch (error) {
        onNotify(errorMessage(error, "下载歌曲失败。"));
      }
    })();
  };

  const confirmDownloadDirectory = async (_settings: DownloadSettings) => {
    const track = pendingDownload?.track;
    downloadDirectoryConfirmedThisSession = true;
    setPendingDownload(null);
    if (track) await startDownload(track);
  };

  const cancelDownloadDirectory = () => {
    if (pendingDownload) setPendingDownload(null);
  };

  const editTrack = (target: SongMenuTarget) => {
    closeMenu();
    void (async () => {
      try {
        setEditingTrack(await resolveTargetTrack(target));
      } catch (error) {
        onNotify(errorMessage(error, "读取歌曲信息失败。"));
      }
    })();
  };

  const deleteTrack = (target: SongMenuTarget) => {
    if (!target.delete) return;
    const { successMessage } = target.delete;
    void runAction(async () => {
      await target.delete?.run();
      if (successMessage !== null) onNotify(successMessage ?? "已删除");
    }, "删除歌曲失败。");
  };

  const openPlaylist = (target: PlaylistMenuTarget) => {
    closeMenu();
    target.onOpen();
  };

  const editPlaylist = (target: PlaylistMenuTarget) => {
    closeMenu();
    target.onEdit?.();
  };

  const deletePlaylist = (target: PlaylistMenuTarget) => {
    closeMenu();
    target.onDelete?.();
  };

  const togglePlaylistHidden = (target: PlaylistMenuTarget) => {
    closeMenu();
    target.onToggleHidden?.();
  };

  const contextValue = useMemo(
    () => ({ openSongMenu, openPlaylistMenu }),
    [openSongMenu, openPlaylistMenu],
  );
  const { mounted, exiting } = useExitPresence(menu !== null, 160);
  const shownMenu = useHeldValue(menu);
  const songTarget = shownMenu?.target.kind === "song" ? shownMenu.target.target : null;
  const playlistTarget =
    shownMenu?.target.kind === "playlist" ? shownMenu.target.target : null;
  const hasMove = songTarget ? songTarget.move !== null : false;
  const hasFolder = Boolean(songTarget?.openFolder);
  const hasLibrary = Boolean(songTarget?.library);
  const hasDelete = Boolean(songTarget?.delete);

  return (
    <SongContext.Provider value={contextValue}>
      {children}

      {mounted && shownMenu
        ? createPortal(
            <div
              className="song-context-backdrop"
              onMouseDown={exiting ? undefined : closeMenu}
              onContextMenu={(event) => {
                event.preventDefault();
                if (!exiting) closeMenu();
              }}
            >
              <div
                ref={menuRef}
                className={exiting ? "song-context-menu is-exiting" : "song-context-menu"}
                role="menu"
                aria-label={
                  songTarget
                    ? `${songTarget.track.title}的操作`
                    : `${playlistTarget?.title ?? "歌单"}的操作`
                }
                style={{ left: shownMenu.x, top: shownMenu.y }}
                onMouseDown={(event) => event.stopPropagation()}
                onContextMenu={(event) => event.preventDefault()}
                onKeyDown={handleMenuKeys}
              >
                {songTarget ? (
                  <>
                    <header className="song-context-head">
                      <span className="song-context-source-icon" aria-hidden="true">
                        <Icon
                          name={
                            songTarget.track.source === "local"
                              ? "import"
                              : "search-play"
                          }
                        />
                      </span>
                      <span className="song-context-title">
                        <strong>{songTarget.track.title}</strong>
                        <span>
                          {songTarget.track.artist || "未知艺人"} ·{" "}
                          {songTarget.track.source === "local"
                            ? "本地音乐"
                            : "B站音乐"}
                        </span>
                      </span>
                    </header>

                    <div className="song-context-group">
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => playNext(songTarget)}
                      >
                        <Icon name="next" />
                        <span>下一首播放</span>
                      </button>
                    </div>

                    <div className="song-context-separator" />

                    <div className="song-context-group">
                      {hasMove ? (
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => openMovePicker(songTarget)}
                        >
                          <Icon name="playlist-plus" />
                          <span>
                            {songTarget.move?.label ??
                              (songTarget.move?.sourcePlaylistId
                                ? "移动到其他歌单"
                                : "加入歌单")}
                          </span>
                        </button>
                      ) : null}
                      {songTarget.allowDownload !== false ? (
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => downloadTrack(songTarget)}
                        >
                          <Icon name="download" />
                          <span>下载歌曲</span>
                        </button>
                      ) : null}
                      {hasFolder ? (
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => openDownloadFolder(songTarget)}
                        >
                          <Icon name="folder" />
                          <span>{songTarget.openFolder?.label ?? "打开文件夹"}</span>
                        </button>
                      ) : null}
                      {hasLibrary ? (
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => openLibrary(songTarget)}
                        >
                          <Icon name="import" />
                          <span>{songTarget.library?.label ?? "在本地曲库显示"}</span>
                        </button>
                      ) : null}
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => editTrack(songTarget)}
                      >
                        <Icon name="edit" />
                        <span>编辑歌曲信息</span>
                      </button>
                    </div>

                    {hasDelete ? (
                      <>
                        <div className="song-context-separator" />
                        <div className="song-context-group">
                          <button
                            className="is-danger"
                            type="button"
                            role="menuitem"
                            onClick={() => deleteTrack(songTarget)}
                          >
                            <Icon name="trash" />
                            <span>{songTarget.delete?.label ?? "删除"}</span>
                          </button>
                        </div>
                      </>
                    ) : null}
                  </>
                ) : playlistTarget ? (
                  <>
                    <header className="song-context-head">
                      <span className="song-context-source-icon" aria-hidden="true">
                        <Icon name={playlistTarget.system ? "heart" : "playlist"} />
                      </span>
                      <span className="song-context-title">
                        <strong>{playlistTarget.title}</strong>
                        <span>{playlistTarget.meta}</span>
                      </span>
                    </header>

                    <div className="song-context-group">
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => openPlaylist(playlistTarget)}
                      >
                        <Icon name="playlist" />
                        <span>打开歌单</span>
                      </button>
                      {playlistTarget.onEdit ? (
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => editPlaylist(playlistTarget)}
                        >
                          <Icon name="edit" />
                          <span>编辑信息</span>
                        </button>
                      ) : null}
                      {playlistTarget.onToggleHidden ? (
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => togglePlaylistHidden(playlistTarget)}
                        >
                          <Icon name={playlistTarget.hidden ? "eye" : "eye-off"} />
                          <span>
                            {playlistTarget.hidden ? "显示歌单" : "隐藏歌单"}
                          </span>
                        </button>
                      ) : null}
                    </div>

                    {playlistTarget.onDelete ? (
                      <>
                        <div className="song-context-separator" />
                        <div className="song-context-group">
                          <button
                            className="is-danger"
                            type="button"
                            role="menuitem"
                            onClick={() => deletePlaylist(playlistTarget)}
                          >
                            <Icon name="trash" />
                            <span>删除歌单</span>
                          </button>
                        </div>
                      </>
                    ) : null}
                  </>
                ) : null}
              </div>
            </div>,
            document.body,
          )
        : null}

      <DownloadDirectoryDialog
        open={Boolean(pendingDownload)}
        title="选择下载目录"
        eyebrow="首次下载"
        confirmLabel="开始下载"
        onClose={cancelDownloadDirectory}
        onConfirm={confirmDownloadDirectory}
      />

      {shownPicker ? (
        <PlaylistPickerDialog
          open={picker !== null}
          tracks={[shownPicker.track]}
          bilibiliVideo={shownPicker.bilibiliVideo}
          account={account}
          onOpenAccount={onOpenAccount}
          excludedPlaylistId={shownPicker.sourcePlaylistId}
          sourcePlaylistId={shownPicker.sourcePlaylistId}
          initialTransferMode={shownPicker.initialTransferMode}
          dialogLabelOverride={shownPicker.label}
          pickerNote={shownPicker.note}
          onTracksAdded={shownPicker.onTracksAdded}
          onClose={() => setPicker(null)}
          onNotify={onNotify}
        />
      ) : null}

      {shownEditingTrack ? (
        <TrackEditDialog
          track={shownEditingTrack}
          open={editingTrack !== null}
          onClose={() => setEditingTrack(null)}
          onNotify={onNotify}
        />
      ) : null}
    </SongContext.Provider>
  );
}

export function useSongContextMenu() {
  const context = useContext(SongContext);
  if (!context) {
    throw new Error("useSongContextMenu 必须在 SongContextMenuProvider 内使用。");
  }
  return context;
}

export function usePlaylistContextMenu() {
  const context = useContext(SongContext);
  if (!context) {
    throw new Error("usePlaylistContextMenu 必须在 SongContextMenuProvider 内使用。");
  }
  return { openPlaylistMenu: context.openPlaylistMenu };
}
