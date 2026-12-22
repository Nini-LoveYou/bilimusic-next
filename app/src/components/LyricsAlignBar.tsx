interface LyricsAlignBarProps {
  onCancel: () => void;
}

export function LyricsAlignBar({ onCancel }: LyricsAlignBarProps) {
  return (
    <div className="lyrics-align-bar" role="status">
      <span>校准歌词：听到哪句开始唱，就点一下那句</span>
      <button type="button" onClick={onCancel}>
        取消
      </button>
    </div>
  );
}
