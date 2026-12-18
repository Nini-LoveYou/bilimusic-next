// v1.2 ｜ 2026-12-18 ｜ 歌词工具菜单：单字「词」触发，收纳来源、语言、偏移与挑选

import { useEffect, useRef, useState } from "react";
import type { SubtitleChoice } from "../lyricsOnline";
import type { LyricsKind } from "../useTrackLyrics";

interface LyricsToolsMenuProps {
  kind: LyricsKind;
  notice?: string;
  subtitleChoices: SubtitleChoice[];
  subtitleLanguage: string;
  onSelectLanguage: (language: string) => void;
  onOpenChooser: () => void;
  hasSaved: boolean;
  onClearSaved: () => void;
  biasMs: number;
  onAdjustBias: (deltaMs: number) => void;
  onResetBias: () => void;
  /** 触发钮的样式类：抽屉复用 window-control，氛围页用 now-playing-icon。 */
  triggerClassName?: string;
}

const KIND_LABELS: Record<Exclude<LyricsKind, null>, string> = {
  local: "本地歌词",
  subtitle: "B站字幕",
  match: "在线匹配",
  manual: "手动挑选",
};

export function LyricsToolsMenu({
  kind,
  notice,
  subtitleChoices,
  subtitleLanguage,
  onSelectLanguage,
  onOpenChooser,
  hasSaved,
  onClearSaved,
  biasMs,
  onAdjustBias,
  onResetBias,
  triggerClassName = "window-control",
}: LyricsToolsMenuProps) {
  const [open, setOpen] = useState(false);
  const zoneRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (event: MouseEvent) => {
      if (!zoneRef.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [open]);

  // 数值恒为数字、固定宽度：状态变化只改字不改几何，鼠标不用重新找按钮。
  const biasSeconds = biasMs / 1000;
  const biasLabel = `${biasSeconds > 0 ? "+" : ""}${biasSeconds.toFixed(1)}s`;

  return (
    <div
      className="lyrics-tools"
      ref={zoneRef}
      onKeyDown={(event) => {
        if (event.key === "Escape" && open) {
          event.stopPropagation();
          setOpen(false);
        }
      }}
    >
      <button
        className={`${triggerClassName} lyrics-tools-trigger`}
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label="歌词工具"
        title="歌词工具"
        onClick={() => setOpen((value) => !value)}
      >
        词
      </button>
      {open && (
        <div className="lyrics-tools-menu" role="menu" aria-label="歌词工具">
          <div className="lyrics-tools-info">
            <span className="lyrics-source-label">
              {kind ? KIND_LABELS[kind] : "暂无歌词"}
            </span>
            {notice ? <span className="lyrics-source-notice">{notice}</span> : null}
          </div>
          {subtitleChoices.length > 1 && (
            <label className="lyrics-tools-row">
              <span>字幕语言</span>
              <select
                className="lyrics-source-select"
                value={subtitleLanguage || "off"}
                aria-label="字幕语言"
                onChange={(event) => onSelectLanguage(event.target.value)}
              >
                <option value="off">关闭字幕</option>
                {subtitleChoices.map((choice) => (
                  <option key={choice.language} value={choice.language}>
                    {choice.label}
                    {choice.ai ? "（AI）" : ""}
                  </option>
                ))}
              </select>
            </label>
          )}
          <div className="lyrics-tools-row">
            <span>歌词偏移</span>
            <span className="lyrics-tools-bias">
              <button
                type="button"
                title="歌词提前 0.5 秒"
                onClick={() => onAdjustBias(-500)}
              >
                快些
              </button>
              <span className="lyrics-tools-bias-value" aria-live="polite">
                {biasLabel}
              </span>
              <button
                type="button"
                title="歌词延后 0.5 秒"
                onClick={() => onAdjustBias(500)}
              >
                慢些
              </button>
              <button
                type="button"
                onClick={onResetBias}
                disabled={biasMs === 0}
                title="重置偏移"
              >
                重置
              </button>
            </span>
          </div>
          <button
            className="lyrics-tools-item"
            type="button"
            role="menuitem"
            onClick={() => {
              setOpen(false);
              onOpenChooser();
            }}
          >
            挑选歌词
          </button>
          {hasSaved && (
            <button
              className="lyrics-tools-item"
              type="button"
              role="menuitem"
              onClick={() => {
                setOpen(false);
                onClearSaved();
              }}
            >
              恢复自动
            </button>
          )}
        </div>
      )}
    </div>
  );
}
