import { open as openDialog } from "@tauri-apps/plugin-dialog";
import { useEffect, useState } from "react";
import {
  getDownloadSettings,
  setDownloadDirectory,
  type DownloadSettings,
} from "../downloadSettings";
import { Icon } from "./Icon";
import { ModalOverlay } from "./ModalOverlay";

interface DownloadDirectoryDialogProps {
  open: boolean;
  title?: string;
  eyebrow?: string;
  description?: string;
  confirmLabel?: string;
  onClose: () => void;
  onConfirm: (settings: DownloadSettings) => void | Promise<void>;
}

export function DownloadDirectoryDialog({
  open,
  title = "选择下载目录",
  eyebrow = "下载设置",
  description = "下载任务会保存到这个文件夹。你可以沿用当前目录，也可以选择其他位置；之后可在「下载内容」中修改。",
  confirmLabel = "开始下载",
  onClose,
  onConfirm,
}: DownloadDirectoryDialogProps) {
  const [settings, setSettings] = useState<DownloadSettings | null>(null);
  const [selectedDirectory, setSelectedDirectory] = useState("");
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!open) return;
    let disposed = false;
    setSettings(null);
    setSelectedDirectory("");
    setLoading(true);
    setSaving(false);
    setError("");
    void getDownloadSettings()
      .then((nextSettings) => {
        if (disposed) return;
        setSettings(nextSettings);
        setSelectedDirectory(nextSettings.directory);
      })
      .catch((loadError) => {
        if (!disposed) {
          setError(
            typeof loadError === "string"
              ? loadError
              : "无法读取下载目录设置，请稍后重试。",
          );
        }
      })
      .finally(() => {
        if (!disposed) setLoading(false);
      });
    return () => {
      disposed = true;
    };
  }, [open]);

  if (!open) return null;

  const busy = loading || saving;
  const isDefault =
    Boolean(settings) &&
    selectedDirectory.localeCompare(settings?.defaultDirectory ?? "", undefined, {
      sensitivity: "accent",
    }) === 0;

  const chooseDirectory = async () => {
    if (busy) return;
    setError("");
    try {
      const value = await openDialog({
        directory: true,
        multiple: false,
        defaultPath: selectedDirectory || settings?.directory || undefined,
      });
      const nextDirectory = Array.isArray(value) ? value[0] : value;
      if (nextDirectory) setSelectedDirectory(nextDirectory);
    } catch (chooseError) {
      setError(
        typeof chooseError === "string"
          ? chooseError
          : "无法打开文件夹选择窗口，请稍后重试。",
      );
    }
  };

  const confirmDirectory = async () => {
    if (busy || !selectedDirectory) return;
    setSaving(true);
    setError("");
    try {
      const nextSettings = await setDownloadDirectory(selectedDirectory);
      setSettings(nextSettings);
      setSelectedDirectory(nextSettings.directory);
      await onConfirm(nextSettings);
    } catch (saveError) {
      setError(
        typeof saveError === "string"
          ? saveError
          : "无法保存下载目录，请稍后重试。",
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <ModalOverlay
      className="playlist-modal-backdrop"
      onClose={busy ? () => undefined : onClose}
    >
      <section
        className="playlist-modal download-directory-modal"
        role="dialog"
        aria-modal="true"
        aria-label={title}
      >
        <header className="playlist-modal-head">
          <div className="playlist-modal-title-wrap">
            <span>{eyebrow}</span>
            <h2 className="playlist-modal-title">{title}</h2>
          </div>
          <button
            className="playlist-modal-close"
            type="button"
            aria-label="关闭"
            disabled={saving}
            onClick={onClose}
          >
            <Icon name="close" />
          </button>
        </header>

        <p className="download-directory-description">{description}</p>

        <div className={`download-directory-choice${error ? " has-error" : ""}`}>
          <span className="download-directory-icon">
            <Icon name="folder" />
          </span>
          <span className="download-directory-choice-copy">
            <small>保存位置</small>
            <strong title={selectedDirectory}>
              {loading
                ? "正在读取当前下载目录..."
                : selectedDirectory || "尚未选择下载目录"}
            </strong>
          </span>
          {!loading && selectedDirectory ? (
            <span className="download-directory-kind">
              {isDefault ? "默认" : "自定义"}
            </span>
          ) : null}
        </div>

        {settings?.isCustom && !isDefault ? (
          <p className="download-directory-default" title={settings.defaultDirectory}>
            默认目录：{settings.defaultDirectory}
          </p>
        ) : null}

        {error ? <p className="download-directory-error">{error}</p> : null}

        <div className="playlist-create-actions download-directory-actions">
          <button type="button" disabled={saving} onClick={onClose}>
            取消
          </button>
          <button type="button" disabled={busy} onClick={() => void chooseDirectory()}>
            <Icon name="folder" />
            选择其他文件夹
          </button>
          <button
            className="is-primary"
            type="button"
            autoFocus
            disabled={busy || !selectedDirectory}
            onClick={() => void confirmDirectory()}
          >
            {saving ? "正在保存..." : confirmLabel}
          </button>
        </div>
      </section>
    </ModalOverlay>
  );
}
