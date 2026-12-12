import { useRef, useState, type ChangeEvent } from "react";
import type { PlaylistTrack } from "../playlistStore";
import { useHeldValue } from "../useExitMotion";
import { CoverCropDialog } from "./CoverCropDialog";
import { Icon } from "./Icon";
import { RemoteArtwork } from "./RemoteArtwork";

interface PlaylistCoverEditorProps {
  coverUrl: string | null;
  tracks: PlaylistTrack[];
  onChange: (coverUrl: string | null) => void;
  onNotify: (message: string) => void;
}

interface CoverOption {
  url: string;
  title: string;
}

function trackCover(track: PlaylistTrack) {
  return track.sourceCoverUrl || track.coverUrl;
}

function collectCoverOptions(tracks: PlaylistTrack[]) {
  const seen = new Set<string>();
  const options: CoverOption[] = [];
  for (const track of tracks) {
    const url = trackCover(track);
    if (!url || seen.has(url)) continue;
    seen.add(url);
    options.push({ url, title: track.title });
  }
  return options;
}

export function PlaylistCoverEditor({
  coverUrl,
  tracks,
  onChange,
  onNotify,
}: PlaylistCoverEditorProps) {
  const [pickerOpen, setPickerOpen] = useState(false);
  const [cropSource, setCropSource] = useState<string | null>(null);
  // 裁剪弹窗关闭时要先淡出，这里留住最后一张待裁剪图片。
  const shownCropSource = useHeldValue(cropSource);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const options = collectCoverOptions(tracks);
  const defaultCover = options[0]?.url ?? null;
  const preview = coverUrl || defaultCover;
  const activeCover = coverUrl ?? defaultCover;
  const isCustom = Boolean(coverUrl?.startsWith("data:image/"));
  const followsSongCover = !coverUrl || coverUrl === defaultCover;
  const coverLabel = isCustom
    ? "自定义封面"
    : followsSongCover
      ? preview
        ? "跟随歌曲封面"
        : "还没有封面"
      : "已选择歌曲封面";

  const handleFile = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    if (!file.type.startsWith("image/") && !/\.(png|jpe?g|webp|gif|bmp)$/i.test(file.name)) {
      onNotify("请选择图片文件。");
      return;
    }
    if (file.size > 12 * 1024 * 1024) {
      onNotify("封面图片不能超过 12 MB。");
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") {
        setPickerOpen(false);
        setCropSource(reader.result);
      }
    };
    reader.onerror = () => onNotify("读取封面图片失败。");
    reader.readAsDataURL(file);
  };

  return (
    <div className="playlist-cover-editor">
      <span className="playlist-cover-label">歌单封面</span>
      <div className="playlist-cover-row">
        <RemoteArtwork
          className="playlist-cover-preview"
          src={preview}
          fallbackIcon="playlist"
          variant="thumb"
        />
        <div className="playlist-cover-copy">
          <strong>{coverLabel}</strong>
          <span>从歌单歌曲中选择一张，或上传图片后裁剪成方形封面。</span>
          <div className="playlist-cover-actions">
            <button type="button" onClick={() => setPickerOpen((open) => !open)}>
              <Icon name="playlist" />
              从歌曲选择
            </button>
            <button type="button" onClick={() => fileInputRef.current?.click()}>
              <Icon name="import" />
              上传图片
            </button>
          </div>
        </div>
      </div>

      {pickerOpen ? (
        <div className="playlist-cover-picker">
          <div className="playlist-cover-picker-head">
            <span>选择歌曲封面</span>
            {coverUrl && coverUrl !== defaultCover ? (
              <button
                className="playlist-cover-reset"
                type="button"
                onClick={() => {
                  onChange(defaultCover);
                  setPickerOpen(false);
                }}
              >
                恢复默认
              </button>
            ) : null}
          </div>
          {options.length > 0 ? (
            <div className="playlist-cover-grid">
              {options.map((option) => (
                <button
                  className={`playlist-cover-option${
                    activeCover === option.url ? " is-active" : ""
                  }`}
                  type="button"
                  key={option.url}
                  title={option.title}
                  aria-label={`使用《${option.title}》的封面`}
                  onClick={() => {
                    onChange(option.url);
                    setPickerOpen(false);
                  }}
                >
                  <RemoteArtwork
                    src={option.url}
                    fallbackIcon="playlist"
                    variant="thumb"
                  />
                </button>
              ))}
            </div>
          ) : (
            <p className="playlist-cover-empty">歌单里还没有带封面的歌曲。</p>
          )}
        </div>
      ) : null}

      <input
        ref={fileInputRef}
        className="playlist-cover-file"
        type="file"
        accept="image/png,image/jpeg,image/webp,image/gif,image/bmp"
        onChange={handleFile}
      />

      {shownCropSource ? (
        <CoverCropDialog
          source={shownCropSource}
          open={cropSource !== null}
          onCancel={() => setCropSource(null)}
          onNotify={onNotify}
          onConfirm={(cropped) => {
            onChange(cropped);
            setCropSource(null);
            setPickerOpen(false);
          }}
        />
      ) : null}
    </div>
  );
}
