import { invoke } from "@tauri-apps/api/core";
import { useEffect, useLayoutEffect, useRef, useState, type FormEvent } from "react";
import type { PlayerTrack } from "../playerStore";
import {
  isLikedPlaylist,
  playlistCoverUrl,
  usePlaylistStore,
  type TrackTransferMode,
} from "../playlistStore";
import type { BiliAccount, BiliFavoriteFolder } from "../types";
import { Icon } from "./Icon";
import { ModalOverlay } from "./ModalOverlay";
import { RemoteArtwork } from "./RemoteArtwork";

interface PlaylistPickerDialogProps {
  open: boolean;
  tracks: PlayerTrack[];
  bilibiliVideo?: { bvid: string; title: string } | null;
  bilibiliVideos?: { bvid: string; title: string }[] | null;
  account?: BiliAccount | null;
  onOpenAccount?: () => void;
  excludedPlaylistId?: string | null;
  sourcePlaylistId?: string | null;
  initialTransferMode?: TrackTransferMode;
  dialogLabelOverride?: string;
  pickerNote?: string;
  onTracksAdded?: (playlistId: string, addedCount: number) => void;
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
  bilibiliVideos = null,
  account = null,
  onOpenAccount,
  excludedPlaylistId = null,
  sourcePlaylistId = null,
  initialTransferMode = "copy",
  dialogLabelOverride,
  pickerNote,
  onTracksAdded,
  onClose,
  onNotify,
}: PlaylistPickerDialogProps) {
  const playlists = usePlaylistStore((state) => state.playlists);
  const createPlaylist = usePlaylistStore((state) => state.createPlaylist);
  const addTracks = usePlaylistStore((state) => state.addTracks);
  const transferTracks = usePlaylistStore((state) => state.transferTracks);
  const [isCreating, setIsCreating] = useState(false);
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [tab, setTab] = useState<SaveTab>("playlist");
  const [transferMode, setTransferMode] = useState<TrackTransferMode>("copy");
  const [folders, setFolders] = useState<BiliFavoriteFolder[]>([]);
  const [isLoadingFolders, setIsLoadingFolders] = useState(false);
  const [favoritesError, setFavoritesError] = useState("");
  const [addingFolderId, setAddingFolderId] = useState<number | null>(null);
  const [folderGeneration, setFolderGeneration] = useState(0);
  const [titleOverflowing, setTitleOverflowing] = useState(false);
  const titleViewportRef = useRef<HTMLHeadingElement>(null);
  const titleTrackRef = useRef<HTMLSpanElement>(null);
  // 批量保存时每个所选条目各是一个视频；单首入口仍走 bilibiliVideo。
  const bilibiliTargets =
    bilibiliVideos && bilibiliVideos.length > 0
      ? bilibiliVideos
      : bilibiliVideo
        ? [bilibiliVideo]
        : [];
  const hasBilibiliTarget = bilibiliTargets.length > 0;
  const bilibiliTargetsKey = bilibiliTargets.map((video) => video.bvid).join(",");
  const isLoggedIn = Boolean(account?.isLoggedIn);
  const dialogTitle =
    tracks.length === 1 ? tracks[0]?.title ?? "" : `${tracks.length} 首音乐`;
  const availablePlaylists = excludedPlaylistId
    ? playlists.filter((playlist) => playlist.id !== excludedPlaylistId)
    : playlists;
  const isTransferring = Boolean(sourcePlaylistId);
  const dialogLabel =
    dialogLabelOverride ??
    (hasBilibiliTarget
      ? "保存音乐"
      : isTransferring
        ? "加入其他歌单"
        : "加入歌单");

  useEffect(() => {
    if (!open) return;
    setIsCreating(playlists.length === 0);
    setTitle("");
    setDescription("");
    setTab("playlist");
    setTransferMode(initialTransferMode);
    setFolders([]);
    setFavoritesError("");
    setAddingFolderId(null);
  }, [
    open,
    playlists.length,
    excludedPlaylistId,
    sourcePlaylistId,
    initialTransferMode,
  ]);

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
    if (!open || tab !== "bilibili" || !hasBilibiliTarget) return;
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
  }, [open, tab, hasBilibiliTarget, bilibiliTargetsKey, isLoggedIn, folderGeneration, onNotify]);

  const addToPlaylist = (playlistId: string) => {
    if (sourcePlaylistId) {
      const result = transferTracks(sourcePlaylistId, playlistId, tracks, transferMode);
      if (transferMode === "move") {
        if (result.moved === 0) {
          onNotify("没有可移动的歌曲");
          return;
        }
        onNotify(`已移动 ${result.moved} 首音乐`);
        onClose();
        return;
      }
      if (result.added === 0) {
        onNotify("这些歌曲已经在歌单里了");
        return;
      }
      onNotify(`已复制 ${result.added} 首音乐`);
      onClose();
      return;
    }

    const added = addTracks(playlistId, tracks);
    if (added === 0) {
      onNotify("这些歌曲已经在歌单里了");
      return;
    }
    onTracksAdded?.(playlistId, added);
    onNotify(`已加入 ${added} 首音乐`);
    onClose();
  };

  const createAndAdd = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!title.trim()) return;
    const firstCover = tracks.find((track) => track.sourceCoverUrl || track.coverUrl);
    const playlist = createPlaylist({
      title,
      description,
      coverUrl: firstCover?.sourceCoverUrl ?? firstCover?.coverUrl ?? null,
    });
    if (sourcePlaylistId) {
      const result = transferTracks(sourcePlaylistId, playlist.id, tracks, transferMode);
      onNotify(
        transferMode === "move"
          ? `已新建歌单「${playlist.title}」并移动 ${result.moved} 首音乐`
          : `已新建歌单「${playlist.title}」并复制 ${result.added} 首音乐`,
      );
    } else {
      addTracks(playlist.id, tracks);
      onTracksAdded?.(playlist.id, tracks.length);
      onNotify(`已新建歌单「${playlist.title}」并加入 ${tracks.length} 首音乐`);
    }
    onClose();
  };

  const addToBilibili = async (folder: BiliFavoriteFolder) => {
    if (bilibiliTargets.length === 0) return;
    setAddingFolderId(folder.id);
    let added = 0;
    let lastError = "";
    try {
      // 逐个收藏，单个失败不阻塞其余视频。
      for (const video of bilibiliTargets) {
        try {
          await invoke("add_bilibili_favorite", {
            bvid: video.bvid,
            mediaId: folder.id,
          });
          added += 1;
        } catch (error) {
          lastError = errorMessage(error, "加入 B站收藏夹失败。");
        }
      }
      if (added === 0) {
        onNotify(lastError || "加入 B站收藏夹失败。");
        return;
      }
      const failed = bilibiliTargets.length - added;
      onNotify(
        bilibiliTargets.length === 1
          ? `已收藏到 B站收藏夹「${folder.title}」`
          : failed > 0
            ? `已收藏 ${added} 个视频到 B站收藏夹「${folder.title}」，${failed} 个失败`
            : `已收藏 ${added} 个视频到 B站收藏夹「${folder.title}」`,
      );
      onClose();
    } finally {
      setAddingFolderId(null);
    }
  };

  const loginForBilibili = () => {
    onClose();
    onOpenAccount?.();
  };

  return (
    <ModalOverlay open={open} className="playlist-modal-backdrop" onClose={onClose}>
      <section
        className="playlist-modal"
        role="dialog"
        aria-modal="true"
        aria-label={dialogLabel}
      >
        <header className="playlist-modal-head">
          <div className="playlist-modal-title-wrap">
            <span>{dialogLabel}</span>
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

        {pickerNote ? <p className="save-picker-note">{pickerNote}</p> : null}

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

        {tab === "playlist" && isTransferring ? (
          <div className="playlist-transfer-panel">
            <div className="playlist-transfer-mode" role="group" aria-label="转移方式">
              <button
                className={transferMode === "copy" ? "is-active" : ""}
                type="button"
                aria-pressed={transferMode === "copy"}
                onClick={() => setTransferMode("copy")}
              >
                复制
              </button>
              <button
                className={transferMode === "move" ? "is-active" : ""}
                type="button"
                aria-pressed={transferMode === "move"}
                onClick={() => setTransferMode("move")}
              >
                移动
              </button>
            </div>
            <p>
              {transferMode === "move"
                ? "移动后会从当前歌单移除。"
                : "复制后会同时保留在当前歌单。"}
            </p>
          </div>
        ) : null}

        {tab === "playlist" ? (
          !isCreating ? (
            <>
              {availablePlaylists.length > 0 ? (
                <div className="playlist-picker-list">
                  {availablePlaylists.map((playlist) => (
                    <button
                      type="button"
                      className="playlist-picker-item"
                      key={playlist.id}
                      onClick={() => addToPlaylist(playlist.id)}
                    >
                      <RemoteArtwork
                        src={isLikedPlaylist(playlist) ? null : playlistCoverUrl(playlist)}
                        fallbackIcon={isLikedPlaylist(playlist) ? "heart" : "playlist"}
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
              ) : (
                <div className="playlist-picker-empty">
                  <Icon name="playlist" />
                  <strong>没有其他歌单</strong>
                  <span>先新建一个歌单，再把这首歌放进去。</span>
                </div>
              )}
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
                  {sourcePlaylistId
                    ? `新建并${transferMode === "move" ? "移动" : "复制"}`
                    : "新建并加入"}
                </button>
              </div>
            </form>
          )
        ) : (
          <>
            <p className="save-picker-note">B站收藏夹会收藏整个视频，不区分分P。</p>
            {!isLoggedIn ? (
              <div className="save-picker-state">
                <Icon name="bookmark" />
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
                <Icon name="bookmark" />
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
                <Icon name="bookmark" />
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
                      fallbackIcon="bookmark"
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
    </ModalOverlay>
  );
}
