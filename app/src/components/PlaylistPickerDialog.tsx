import { invoke } from "@tauri-apps/api/core";
import { useEffect, useLayoutEffect, useRef, useState, type FormEvent } from "react";
import { createPortal } from "react-dom";
import type { PlayerTrack } from "../playerStore";
import { usePlaylistStore } from "../playlistStore";
import type { BiliAccount, BiliFavoriteFolder } from "../types";
import { Icon } from "./Icon";
import { RemoteArtwork } from "./RemoteArtwork";

interface PlaylistPickerDialogProps {
  open: boolean;
  tracks: PlayerTrack[];
  bilibiliVideo?: { bvid: string; title: string } | null;
  account?: BiliAccount | null;
  onOpenAccount?: () => void;
  onClose: () => void;
  onNotify: (message: string) => void;
}

type SaveTab = "playlist" | "bilibili";

function errorMessage(error: unknown, fallback: string) {
  return typeof error === "string" ? error : error instanceof Error ? error.message : fallback;
}

export function PlaylistPickerDialog({
  open,
  tracks,
  bilibiliVideo = null,
  account = null,
  onOpenAccount,
  onClose,
  onNotify,
}: PlaylistPickerDialogProps) {
  const playlists = usePlaylistStore((state) => state.playlists);
  const createPlaylist = usePlaylistStore((state) => state.createPlaylist);
  const addTracks = usePlaylistStore((state) => state.addTracks);
  const [isCreating, setIsCreating] = useState(false);
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [tab, setTab] = useState<SaveTab>("playlist");
  const [folders, setFolders] = useState<BiliFavoriteFolder[]>([]);
  const [isLoadingFolders, setIsLoadingFolders] = useState(false);
  const [favoritesError, setFavoritesError] = useState("");
  const [addingFolderId, setAddingFolderId] = useState<number | null>(null);
  const [folderGeneration, setFolderGeneration] = useState(0);
  const [titleOverflowing, setTitleOverflowing] = useState(false);
  const titleViewportRef = useRef<HTMLHeadingElement>(null);
  const titleTrackRef = useRef<HTMLSpanElement>(null);
  const hasBilibiliTarget = Boolean(bilibiliVideo);
  const bilibiliBvid = bilibiliVideo?.bvid ?? "";
  const isLoggedIn = Boolean(account?.isLoggedIn);
  const dialogTitle =
    tracks.length === 1 ? tracks[0]?.title ?? "" : `${tracks.length} 首音乐`;

  useEffect(() => {
    if (!open) return;
    setIsCreating(playlists.length === 0);
    setTitle("");
    setDescription("");
    setTab("playlist");
    setFolders([]);
    setFavoritesError("");
    setAddingFolderId(null);
  }, [open, playlists.length]);

  useEffect(() => {
    if (!open) return;
    const handleKeydown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", handleKeydown);
    return () => window.removeEventListener("keydown", handleKeydown);
  }, [open, onClose]);

  useEffect(() => {
    if (!open) return;
    const mainPanel = document.querySelector<HTMLElement>(".main-panel");
    const bodyOverflow = document.body.style.overflow;
    const mainOverflowY = mainPanel?.style.overflowY ?? "";
    if (mainPanel) mainPanel.style.overflowY = "hidden";
    document.body.style.overflow = "hidden";
    return () => {
      if (mainPanel) mainPanel.style.overflowY = mainOverflowY;
      document.body.style.overflow = bodyOverflow;
    };
  }, [open]);

  useLayoutEffect(() => {
    if (!open) {
      setTitleOverflowing(false);
      return;
    }
    const viewport = titleViewportRef.current;
    const firstCopy = titleTrackRef.current?.firstElementChild as HTMLElement | null;
    if (!viewport || !firstCopy) return;

    const measure = () => {
      setTitleOverflowing(firstCopy.scrollWidth > viewport.clientWidth + 1);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(viewport);
    window.addEventListener("resize", measure);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, [open, dialogTitle]);

  useEffect(() => {
    if (!open || tab !== "bilibili" || !bilibiliBvid) return;
    if (!isLoggedIn) {
      setFolders([]);
      setIsLoadingFolders(false);
      setFavoritesError("");
      return;
    }

    let cancelled = false;
    setIsLoadingFolders(true);
    setFavoritesError("");
    void invoke<BiliFavoriteFolder[]>("get_bilibili_favorite_folders")
      .then((nextFolders) => {
        if (cancelled) return;
        setFolders(nextFolders);
      })
      .catch((error) => {
        if (cancelled) return;
        const message = errorMessage(error, "读取 B站收藏夹失败。");
        setFavoritesError(message);
        onNotify(message);
      })
      .finally(() => {
        if (!cancelled) setIsLoadingFolders(false);
      });

    return () => {
      cancelled = true;
    };
  }, [open, tab, bilibiliBvid, isLoggedIn, folderGeneration, onNotify]);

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

  const addToBilibili = async (folder: BiliFavoriteFolder) => {
    if (!bilibiliVideo) return;
    setAddingFolderId(folder.id);
    try {
      await invoke("add_bilibili_favorite", {
        bvid: bilibiliVideo.bvid,
        mediaId: folder.id,
      });
      onNotify(`已收藏到 B站收藏夹「${folder.title}」`);
      onClose();
    } catch (error) {
      const message = errorMessage(error, "加入 B站收藏夹失败。");
      onNotify(message);
    } finally {
      setAddingFolderId(null);
    }
  };

  const loginForBilibili = () => {
    onClose();
    onOpenAccount?.();
  };

  return createPortal(
    <div
      className="playlist-modal-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <section
        className="playlist-modal"
        role="dialog"
        aria-modal="true"
        aria-label={hasBilibiliTarget ? "保存音乐" : "加入歌单"}
      >
        <header className="playlist-modal-head">
          <div className="playlist-modal-title-wrap">
            <span>{hasBilibiliTarget ? "保存音乐" : "收藏到歌单"}</span>
            <h2 ref={titleViewportRef} className="playlist-modal-title">
              <span
                ref={titleTrackRef}
                className={`playlist-modal-title-track${titleOverflowing ? " is-scrolling" : ""}`}
              >
                <span>{dialogTitle}</span>
                {titleOverflowing ? <span aria-hidden="true">{dialogTitle}</span> : null}
              </span>
            </h2>
          </div>
          <button className="playlist-modal-close" type="button" aria-label="关闭" onClick={onClose}>
            <Icon name="close" />
          </button>
        </header>

        {hasBilibiliTarget ? (
          <div className="save-picker-tabs" role="tablist" aria-label="保存位置">
            <button
              className={tab === "playlist" ? "is-active" : ""}
              type="button"
              role="tab"
              aria-selected={tab === "playlist"}
              onClick={() => setTab("playlist")}
            >
              本地歌单
            </button>
            <button
              className={tab === "bilibili" ? "is-active" : ""}
              type="button"
              role="tab"
              aria-selected={tab === "bilibili"}
              onClick={() => setTab("bilibili")}
            >
              B站收藏夹
            </button>
          </div>
        ) : null}

        {tab === "playlist" ? (
          !isCreating ? (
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
          )
        ) : (
          <>
            <p className="save-picker-note">B站收藏夹会收藏整个视频，不区分分P。</p>
            {!isLoggedIn ? (
              <div className="save-picker-state">
                <Icon name="heart" />
                <strong>登录后才能写入 B站收藏夹</strong>
                <span>登录 Cookie 仅保存在本机。</span>
                <button type="button" onClick={loginForBilibili}>
                  登录 B站账号
                </button>
              </div>
            ) : isLoadingFolders ? (
              <div className="save-picker-state">
                <span className="bili-spinner" aria-hidden="true" />
                <strong>正在读取收藏夹...</strong>
              </div>
            ) : favoritesError ? (
              <div className="save-picker-state">
                <Icon name="heart" />
                <strong>收藏夹读取失败</strong>
                <span>{favoritesError}</span>
                <button
                  type="button"
                  onClick={() => setFolderGeneration((current) => current + 1)}
                >
                  重试
                </button>
              </div>
            ) : folders.length === 0 ? (
              <div className="save-picker-state">
                <Icon name="heart" />
                <strong>还没有 B站收藏夹</strong>
                <span>先到 B站创建一个收藏夹，再回来保存。</span>
              </div>
            ) : (
              <div className="playlist-picker-list">
                {folders.map((folder) => (
                  <button
                    type="button"
                    className="playlist-picker-item"
                    key={folder.id}
                    disabled={addingFolderId !== null}
                    onClick={() => void addToBilibili(folder)}
                  >
                    <RemoteArtwork
                      src={folder.coverUrl}
                      fallbackIcon="heart"
                      variant="thumb"
                    />
                    <span>
                      <strong>{folder.title}</strong>
                      <small>{folder.mediaCount.toLocaleString("zh-CN")} 首音乐</small>
                    </span>
                    {addingFolderId === folder.id ? (
                      <span className="bili-spinner" aria-hidden="true" />
                    ) : (
                      <Icon name="arrow" />
                    )}
                  </button>
                ))}
              </div>
            )}
          </>
        )}
      </section>
    </div>,
    document.body,
  );
}
