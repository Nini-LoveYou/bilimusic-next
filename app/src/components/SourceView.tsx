import { useEffect, useState } from "react";
import { getDownloadSettings, type DownloadSettings } from "../downloadSettings";
import { pickLocalTracks } from "../localLibrary";
import { usePlayerStore } from "../playerStore";
import type { SourceKey } from "../types";
import { Icon } from "./Icon";

interface SourceViewProps {
  source: Exclude<SourceKey, "home" | "bilibili">;
  onNotify: (message: string) => void;
}

const sourceMeta = {
  flac: {
    title: "FLAC 下载",
    description: "从音乐来源下载无损音频，保存到本地曲库。",
    status: "下载目录未设置",
    stageTitle: "无损音乐下载区",
    stageCopy: "下一版会支持来源解析、音质检测、下载队列和文件名整理。当前页面只用于确认布局。",
    action: "选择下载目录",
    icon: "folder" as const,
    actionMessage: "下载目录选择将在下一阶段接入",
  },
  local: {
    title: "本地导入",
    description: "导入电脑里的 FLAC、MP3、M4A 和整个音乐文件夹。",
    status: "等待选择文件",
    stageTitle: "把本地音乐带进来",
    stageCopy: "选择一首或多首音频文件，导入后会读取标题、艺人和专辑信息，并直接开始播放。",
    action: "选择音乐文件",
    icon: "import" as const,
    actionMessage: "文件导入暂不可用",
  },
};

export function SourceView({ source, onNotify }: SourceViewProps) {
  const meta = sourceMeta[source];
  const [isImporting, setIsImporting] = useState(false);
  const [importedCount, setImportedCount] = useState(0);
  const [downloadSettings, setDownloadSettings] = useState<DownloadSettings | null>(null);
  const playQueue = usePlayerStore((state) => state.playQueue);

  useEffect(() => {
    if (source !== "flac") {
      setDownloadSettings(null);
      return;
    }

    let cancelled = false;
    getDownloadSettings()
      .then((settings) => {
        if (!cancelled) setDownloadSettings(settings);
      })
      .catch(() => {
        if (!cancelled) setDownloadSettings(null);
      });

    return () => {
      cancelled = true;
    };
  }, [source]);

  const hasDownloadDirectory = Boolean(downloadSettings?.directory.trim());
  const statusTone =
    source === "flac"
      ? hasDownloadDirectory
        ? "is-green"
        : "is-orange"
      : "is-blue";
  const statusText =
    source === "flac"
      ? hasDownloadDirectory
        ? "下载目录已设置"
        : "下载目录未设置"
      : source === "local" && importedCount > 0
        ? `已接入本地曲库 · ${importedCount} 首`
        : meta.status;

  const handleAction = async () => {
    if (source !== "local") {
      onNotify(meta.actionMessage);
      return;
    }

    setIsImporting(true);
    try {
      const tracks = await pickLocalTracks();
      if (tracks.length === 0) return;
      await playQueue(tracks, 0);
      setImportedCount(tracks.length);
      onNotify(`已导入 ${tracks.length} 首本地音乐，开始播放`);
    } catch (error) {
      onNotify(error instanceof Error ? error.message : "导入本地音乐失败。");
    } finally {
      setIsImporting(false);
    }
  };

  return (
    <div className="view source-page is-active" data-panel={source}>
      <header className="view-head">
        <div>
          <h1>{meta.title}</h1>
          <p>{meta.description}</p>
        </div>
        <div className={`source-status ${statusTone}`}>
          <span className="dot" aria-hidden="true" />
          {statusText}
        </div>
      </header>
      <div className="source-stage">
        <div className="source-symbol">
          <Icon name={source === "flac" ? "download" : "import"} />
        </div>
        <h2>{meta.stageTitle}</h2>
        <p>{meta.stageCopy}</p>
        <button
          className="stage-action"
          type="button"
          disabled={isImporting}
          onClick={() => void handleAction()}
        >
          <Icon name={meta.icon} />
          {isImporting ? "正在读取音频..." : meta.action}
        </button>
      </div>
    </div>
  );
}
