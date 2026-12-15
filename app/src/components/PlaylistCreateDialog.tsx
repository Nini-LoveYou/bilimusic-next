// v1.0 ｜ 2026-12-15 ｜ 首页与歌单页共用的新建歌单弹窗

import { useLayoutEffect, useState, type FormEvent } from "react";
import { usePlaylistStore, type MusicPlaylist } from "../playlistStore";
import { Icon } from "./Icon";
import { ModalOverlay } from "./ModalOverlay";

interface PlaylistCreateDialogProps {
  open: boolean;
  onClose: () => void;
  onCreated: (playlist: MusicPlaylist) => void;
}

export function PlaylistCreateDialog({
  open,
  onClose,
  onCreated,
}: PlaylistCreateDialogProps) {
  const createPlaylist = usePlaylistStore((state) => state.createPlaylist);
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");

  // 退场期间要留住表单内容，只在每次重新打开时清空上一次没提交的输入。
  useLayoutEffect(() => {
    if (!open) return;
    setTitle("");
    setDescription("");
  }, [open]);

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!title.trim()) return;
    const playlist = createPlaylist({ title, description });
    onCreated(playlist);
  };

  return (
    <ModalOverlay
      open={open}
      className="playlist-modal-backdrop"
      onClose={onClose}
    >
      <form className="playlist-modal playlist-info-form" onSubmit={submit}>
        <header className="playlist-modal-head">
          <div className="playlist-modal-title-wrap">
            <span>新建歌单</span>
            <h2 className="playlist-modal-title">给歌单起个名字</h2>
          </div>
          <button
            className="playlist-modal-close"
            type="button"
            aria-label="关闭"
            onClick={onClose}
          >
            <Icon name="close" />
          </button>
        </header>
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
          <button type="button" onClick={onClose}>
            取消
          </button>
          <button className="is-primary" type="submit" disabled={!title.trim()}>
            创建歌单
          </button>
        </div>
      </form>
    </ModalOverlay>
  );
}
