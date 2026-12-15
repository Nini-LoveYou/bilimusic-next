// v1.0 ｜ 2026-12-15 ｜ 歌词来源控制条：来源标签 + 字幕语言 + 挑选/恢复自动入口

import type { LyricsKind } from "../useTrackLyrics";
import type { SubtitleChoice } from "../lyricsOnline";

interface LyricsSourceBarProps {
  kind: LyricsKind;
  notice?: string;
  subtitleChoices: SubtitleChoice[];
  subtitleLanguage: string;
  onSelectLanguage: (language: string) => void;
  onOpenChooser: () => void;
  hasSaved: boolean;
  onClearSaved: () => void;
}

const KIND_LABELS: Record<Exclude<LyricsKind, null>, string> = {
  local: "本地歌词",
  subtitle: "B站字幕",
  match: "在线匹配",
  manual: "手动挑选",
};

export function LyricsSourceBar({
  kind,
  notice,
  subtitleChoices,
  subtitleLanguage,
  onSelectLanguage,
  onOpenChooser,
  hasSaved,
  onClearSaved,
}: LyricsSourceBarProps) {
  return (
    <div className="lyrics-source-bar">
      <span className="lyrics-source-label">
        {kind ? KIND_LABELS[kind] : "暂无歌词"}
      </span>
      {notice ? <span className="lyrics-source-notice">{notice}</span> : null}
      {subtitleChoices.length > 1 && (
        <select
          className="lyrics-source-select"
          value={subtitleLanguage}
          aria-label="字幕语言"
          onChange={(event) => onSelectLanguage(event.target.value)}
        >
          {subtitleChoices.map((choice) => (
            <option key={choice.language} value={choice.language}>
              {choice.label}
              {choice.ai ? "（AI）" : ""}
            </option>
          ))}
        </select>
      )}
      <button className="lyrics-source-action" type="button" onClick={onOpenChooser}>
        挑选歌词
      </button>
      {hasSaved && (
        <button className="lyrics-source-action" type="button" onClick={onClearSaved}>
          恢复自动
        </button>
      )}
    </div>
  );
}
