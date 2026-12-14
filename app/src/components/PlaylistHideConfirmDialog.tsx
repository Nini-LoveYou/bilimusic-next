import { ConfirmDialog } from "./ConfirmDialog";

/**
 * 隐藏歌单前的二次确认。隐藏只是从首页和歌单列表里收起来，歌单本身和
 * 里面的音乐都还在，所以走普通确认而不是危险操作。
 */
export function PlaylistHideConfirmDialog({
  open,
  playlistTitle,
  onConfirm,
  onClose,
}: {
  open: boolean;
  /** 退场动画期间弹窗还会渲染一帧，歌单已从状态里拿不到时用空串兜底。 */
  playlistTitle: string;
  onConfirm: () => void;
  onClose: () => void;
}) {
  return (
    <ConfirmDialog
      open={open}
      eyebrow="隐藏歌单"
      title="隐藏这个歌单？"
      confirmLabel="隐藏歌单"
      showClose={false}
      onConfirm={onConfirm}
      onClose={onClose}
    >
      <p>
        「{playlistTitle}」会从首页和歌单列表里收起来，歌单内容和里面的音乐都会保留。
        之后可以在「我的歌单」右上角的「管理歌单」里重新显示它。
      </p>
    </ConfirmDialog>
  );
}
