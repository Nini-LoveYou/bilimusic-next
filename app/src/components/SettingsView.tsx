// v1.8 ｜ 2026-12-18 ｜ 设置页：新增数据备份卡片，支持歌单/历史/设置 JSON 导出与确认后导入

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import { createPortal } from "react-dom";
import { invoke } from "@tauri-apps/api/core";
import {
  ACCENT_MAX_HUE,
  ACCENT_MIN_HUE,
  accentHueGradient,
  accentPresets,
  accentSwatchColor,
  accentToneLabel,
  applyAccentHue,
  readStoredAccentHue,
  subscribeAccentChange,
} from "../accentTheme";
import {
  readClipboardWatchEnabled,
  subscribeClipboardWatchChange,
  writeClipboardWatchEnabled,
} from "../clipboardPreferences";
import {
  DOWNLOAD_FILE_NAME_RULE_OPTIONS,
  getDownloadSettings,
  setDownloadDeleteLocalFile,
  setDownloadFileNameRule,
  type DownloadFileNameRule,
  type DownloadSettings,
} from "../downloadSettings";
import {
  buildDiagnosticReport,
  exportDiagnosticReport,
  getErrorLog,
  getLogDirectory,
  getPersistedErrorLog,
  openLogDirectory,
  reportError,
  reportErrorOnce,
  type ErrorLogEntry,
} from "../errorReporting";
import {
  qualityChoices,
  readPreferredQualityId,
  subscribeQualityChange,
  writePreferredQualityId,
} from "../playbackPreferences";
import { applyTheme, readStoredTheme, subscribeThemeChange } from "../theme";
import {
  readIslandSide,
  subscribeIslandSideChange,
  writeIslandSide,
  type IslandSide,
} from "../islandPreferences";
import {
  applyFontScale,
  fontScaleChoices,
  readStoredFontScale,
  subscribeFontScaleChange,
  type FontScaleId,
} from "../typography";
import type { Theme } from "../types";
import { ConfirmDialog } from "./ConfirmDialog";
import { DownloadDirectoryDialog } from "./DownloadDirectoryDialog";
import { Icon } from "./Icon";
import { qualityFaces } from "./QualityPicker";
import { SettingsSelect, type SettingsSelectOption } from "./SettingsSelect";
import { ShortcutSettings } from "./ShortcutSettings";
import {
  applyUserDataBackup,
  exportUserDataBackupToFile,
  readUserDataBackupFromFile,
  summarizeUserDataBackup,
  type UserDataBackup,
  type UserDataBackupSummary,
} from "../userDataBackup";

interface SettingsViewProps {
  onNotify: (message: string) => void;
}

interface AppMeta {
  name: string;
  version: string;
}

interface CoverCacheInfo {
  bytes: number;
  files: number;
  directory: string;
}

const MAX_VISIBLE_ERRORS = 30;

// 默认音质下拉复用播放音质浮层的展示数据：徽标标类型、右端标档位。
const QUALITY_OPTIONS: SettingsSelectOption[] = qualityChoices.map((choice) => {
  const face = qualityFaces[choice.id];
  return {
    value: String(choice.id),
    label: face?.name ?? choice.shortLabel,
    triggerLabel: choice.label,
    chip: face?.chip,
    chipLossless: face?.kind === "lossless",
    spec: face?.level ?? choice.label,
    badge: face?.badge,
  };
});

const ISLAND_SIDE_OPTIONS: SettingsSelectOption[] = [
  { value: "left", label: "左侧" },
  { value: "right", label: "右侧" },
];

const CLIPBOARD_OPTIONS: SettingsSelectOption[] = [
  { value: "on", label: "开启" },
  { value: "off", label: "关闭" },
];

// 文件名规则没有格式徽标，走纯文本选项；右端规格位放各自的示例文件名。
const FILE_NAME_OPTIONS: SettingsSelectOption[] = DOWNLOAD_FILE_NAME_RULE_OPTIONS.map(
  (option) => ({ value: option.value, label: option.label, spec: option.example }),
);

function mergeErrorLogs(...logs: ErrorLogEntry[][]) {
  const merged = new Map<string, ErrorLogEntry>();
  for (const entry of logs.flat()) {
    const key = `${entry.at}:${entry.kind}:${entry.message}:${entry.detail ?? ""}`;
    merged.set(key, entry);
  }
  return Array.from(merged.values())
    .sort((left, right) => right.at - left.at)
    .slice(0, MAX_VISIBLE_ERRORS);
}

function formatErrorTime(at: number) {
  return new Date(at).toLocaleString("zh-CN", { hour12: false });
}

function formatBytes(bytes: number) {
  if (!Number.isFinite(bytes) || bytes < 0) return "未知大小";
  if (bytes < 1024) return `${bytes} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let value = bytes / 1024;
  let unitIndex = 0;
  while (value >= 1024 && unitIndex < units.length - 1) {
    value /= 1024;
    unitIndex += 1;
  }
  return `${value.toFixed(value >= 10 ? 0 : 1)} ${units[unitIndex]}`;
}

function errorMessage(error: unknown, fallback: string) {
  return error instanceof Error
    ? error.message
    : typeof error === "string"
      ? error
      : fallback;
}

function formatBackupTime(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? "这份备份"
    : `${date.toLocaleString("zh-CN", { hour12: false })} 的备份`;
}

export function SettingsView({ onNotify }: SettingsViewProps) {
  const [meta, setMeta] = useState<AppMeta | null>(null);
  const [entries, setEntries] = useState<ErrorLogEntry[]>(() =>
    mergeErrorLogs(getErrorLog()),
  );
  const [logDirectory, setLogDirectory] = useState("");
  const [loading, setLoading] = useState(true);
  const [exporting, setExporting] = useState(false);
  const [theme, setTheme] = useState<Theme>(readStoredTheme);
  const [fontScale, setFontScale] =
    useState<FontScaleId>(readStoredFontScale);
  const [accentHue, setAccentHue] = useState(readStoredAccentHue);
  // 标签由交互来源决定：点预设显示预设名，拖滑杆固定显示「自定义」。
  // 只用色相反查预设名的话，拖动经过某个预设的色相时文字会突然跳成「琥珀」「松石」。
  const [accentLabel, setAccentLabel] = useState<string | null>(null);
  const [qualityId, setQualityId] = useState(readPreferredQualityId);
  const [clipboardWatch, setClipboardWatch] = useState(readClipboardWatchEnabled);
  const [islandSide, setIslandSide] = useState<IslandSide>(readIslandSide);
  const [downloadSettings, setDownloadSettings] = useState<DownloadSettings | null>(null);
  const [cacheInfo, setCacheInfo] = useState<CoverCacheInfo | null>(null);
  const [directoryDialogOpen, setDirectoryDialogOpen] = useState(false);
  const [confirmClearCache, setConfirmClearCache] = useState(false);
  const [savingRule, setSavingRule] = useState(false);
  const [savingDeleteLocalFile, setSavingDeleteLocalFile] = useState(false);
  const [clearingCache, setClearingCache] = useState(false);
  const [exportingData, setExportingData] = useState(false);
  const [importingData, setImportingData] = useState(false);
  const [pendingImport, setPendingImport] = useState<{
    backup: UserDataBackup;
    summary: UserDataBackupSummary;
  } | null>(null);
  const [applyingImport, setApplyingImport] = useState(false);

  const accentTrack = useMemo(() => accentHueGradient(theme), [theme]);
  const [accentPickerOpen, setAccentPickerOpen] = useState(false);
  const [accentPickerPosition, setAccentPickerPosition] = useState({
    left: 0,
    top: 0,
  });
  const accentTriggerRef = useRef<HTMLButtonElement>(null);
  const accentPopoverRef = useRef<HTMLDivElement>(null);

  // 浮层锚定在入口按钮上：默认贴右侧向下展开，空间不够时向上翻，左右贴边时夹回窗口内。
  const placeAccentPicker = useCallback(() => {
    const trigger = accentTriggerRef.current;
    if (!trigger) return;
    const rect = trigger.getBoundingClientRect();
    const popover = accentPopoverRef.current;
    const width = popover?.offsetWidth ?? 356;
    const height = popover?.offsetHeight ?? 330;
    const margin = 12;
    const left = Math.min(
      Math.max(margin, rect.right - width),
      Math.max(margin, window.innerWidth - width - margin),
    );
    const below = rect.bottom + 8;
    const above = rect.top - height - 8;
    const top =
      below + height > window.innerHeight - margin && above >= margin
        ? above
        : below;
    setAccentPickerPosition((current) =>
      Math.abs(current.left - left) < 0.5 && Math.abs(current.top - top) < 0.5
        ? current
        : { left, top },
    );
  }, []);

  const closeAccentPicker = useCallback((restoreFocus = false) => {
    setAccentPickerOpen(false);
    if (restoreFocus) {
      window.requestAnimationFrame(() => accentTriggerRef.current?.focus());
    }
  }, []);

  // 浮层是固定定位，滚动/改窗口尺寸时跟随入口重新定位，而不是像右键菜单那样直接关闭。
  useLayoutEffect(() => {
    if (!accentPickerOpen) return;
    placeAccentPicker();
    const handleReposition = () => placeAccentPicker();
    window.addEventListener("scroll", handleReposition, true);
    window.addEventListener("resize", handleReposition);
    return () => {
      window.removeEventListener("scroll", handleReposition, true);
      window.removeEventListener("resize", handleReposition);
    };
  }, [accentPickerOpen, placeAccentPicker]);

  useEffect(() => {
    if (!accentPickerOpen) return;
    const handlePointerDown = (event: MouseEvent) => {
      const target = event.target;
      if (!(target instanceof Node)) return;
      if (accentPopoverRef.current?.contains(target)) return;
      if (accentTriggerRef.current?.contains(target)) return;
      closeAccentPicker();
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.stopPropagation();
      closeAccentPicker(true);
    };
    document.addEventListener("mousedown", handlePointerDown, true);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handlePointerDown, true);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [accentPickerOpen, closeAccentPicker]);

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      const [persisted, directory, settings, cache] = await Promise.allSettled([
        getPersistedErrorLog(),
        getLogDirectory(),
        getDownloadSettings(),
        invoke<CoverCacheInfo>("get_cover_cache_info"),
      ]);
      setEntries(
        mergeErrorLogs(
          getErrorLog(),
          persisted.status === "fulfilled" ? persisted.value : [],
        ),
      );
      if (directory.status === "fulfilled") setLogDirectory(directory.value);
      if (settings.status === "fulfilled") setDownloadSettings(settings.value);
      if (cache.status === "fulfilled") setCacheInfo(cache.value);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    void invoke<AppMeta>("app_meta")
      .then((nextMeta) => {
        if (!cancelled) setMeta(nextMeta);
      })
      .catch((error: unknown) => {
        reportErrorOnce("settings-app-meta", "settings-meta", error);
      });
    void refresh();
    return () => {
      cancelled = true;
    };
  }, [refresh]);

  useEffect(() => subscribeThemeChange(setTheme), []);
  useEffect(() => subscribeFontScaleChange(setFontScale), []);
  useEffect(() => subscribeAccentChange(setAccentHue), []);
  useEffect(() => subscribeQualityChange(setQualityId), []);
  useEffect(() => subscribeClipboardWatchChange(setClipboardWatch), []);
  useEffect(() => subscribeIslandSideChange(setIslandSide), []);

  const handleExport = async () => {
    setExporting(true);
    try {
      const path = await exportDiagnosticReport();
      onNotify(`诊断报告已导出：${path}`);
      await refresh();
    } catch (error) {
      reportError("settings-export-diagnostics", error);
      onNotify(error instanceof Error ? error.message : "诊断导出失败。");
    } finally {
      setExporting(false);
    }
  };

  const handleOpenLogs = async () => {
    try {
      await openLogDirectory();
    } catch (error) {
      reportError("settings-open-logs", error);
      onNotify(error instanceof Error ? error.message : "无法打开日志目录。");
    }
  };

  const handleOpenData = async () => {
    try {
      await invoke("open_data_folder");
    } catch (error) {
      reportError("settings-open-data", error);
      onNotify(
        typeof error === "string" ? error : "无法打开应用数据目录。",
      );
    }
  };

  const handleExportData = async () => {
    if (exportingData) return;
    setExportingData(true);
    try {
      const path = await exportUserDataBackupToFile();
      if (path) onNotify(`数据备份已导出：${path}`);
    } catch (error) {
      reportError("settings-export-user-data", error);
      onNotify(errorMessage(error, "导出数据备份失败。"));
    } finally {
      setExportingData(false);
    }
  };

  const handleImportData = async () => {
    if (importingData) return;
    setImportingData(true);
    try {
      const backup = await readUserDataBackupFromFile();
      if (!backup) return;
      setPendingImport({ backup, summary: summarizeUserDataBackup(backup) });
    } catch (error) {
      reportError("settings-import-user-data", error);
      onNotify(errorMessage(error, "读取备份文件失败。"));
    } finally {
      setImportingData(false);
    }
  };

  const confirmImportData = async () => {
    if (!pendingImport || applyingImport) return;
    setApplyingImport(true);
    try {
      const result = await applyUserDataBackup(pendingImport.backup);
      setPendingImport(null);
      let message = `已导入 ${result.playlists} 个歌单（${result.tracks} 首曲目）、${result.historyEntries} 条播放历史`;
      if (result.settingsApplied > 0) {
        message += `，并恢复 ${result.settingsApplied} 项设置`;
      }
      message += "。";
      if (result.skippedLocalTracks > 0) {
        message += `跳过 ${result.skippedLocalTracks} 首当前本地曲库中找不到的曲目。`;
      }
      if (result.settingsFailed > 0) {
        message += `${result.settingsFailed} 项设置写入失败。`;
      }
      message += `导入前数据已自动备份到 ${result.autoBackupPath}`;
      onNotify(message);
      await refresh();
    } catch (error) {
      reportError("settings-import-apply", error);
      onNotify(errorMessage(error, "导入失败，当前数据未修改。"));
    } finally {
      setApplyingImport(false);
    }
  };

  const handleCopy = async () => {
    const report = buildDiagnosticReport(null, entries);
    try {
      await navigator.clipboard.writeText(report);
      onNotify("诊断信息已复制");
    } catch (error) {
      reportError("settings-copy-diagnostics", error);
      onNotify("复制失败，请改用「导出诊断」。");
    }
  };

  const changeTheme = (nextTheme: Theme) => {
    if (nextTheme === theme) return;
    applyTheme(nextTheme);
    onNotify(nextTheme === "dark" ? "已切换到黑色主题" : "已切换到白色主题");
  };

  const changeFontScale = (nextScale: FontScaleId) => {
    if (nextScale === fontScale) return;
    const choice = fontScaleChoices.find((item) => item.id === nextScale);
    if (!applyFontScale(nextScale)) {
      onNotify("字号偏好保存失败，本次启动内仍会生效。");
      return;
    }
    onNotify(`界面字号已调整为「${choice?.label ?? "标准"}」`);
  };

  const changeAccentHue = (nextHue: number, label: string) => {
    if (nextHue === accentHue) {
      setAccentLabel(label);
      return;
    }
    if (!applyAccentHue(nextHue)) {
      onNotify("主题色保存失败，本次启动内仍会生效。");
      return;
    }
    setAccentLabel(label);
    onNotify(`主题色已调整为「${label}」`);
  };

  const changeQuality = (nextQualityId: number) => {
    if (!writePreferredQualityId(nextQualityId)) {
      reportError(
        "settings-quality-preference",
        new Error("音质偏好写入本地存储失败"),
      );
      onNotify("音质偏好保存失败，请稍后重试。");
      return;
    }
    setQualityId(nextQualityId);
    const choice = qualityChoices.find((item) => item.id === nextQualityId);
    onNotify(`默认音质已设置为「${choice?.shortLabel ?? "自动"}」`);
  };

  const changeClipboardWatch = (enabled: boolean) => {
    if (!writeClipboardWatchEnabled(enabled)) {
      reportError(
        "settings-clipboard-watch",
        new Error("剪贴板识别开关写入本地存储失败"),
      );
      onNotify("设置保存失败，请稍后重试。");
      return;
    }
    setClipboardWatch(enabled);
    onNotify(enabled ? "已开启剪贴板分享识别" : "已关闭剪贴板分享识别");
  };

  const changeIslandSide = (side: IslandSide) => {
    if (!writeIslandSide(side)) {
      onNotify("设置保存失败，请稍后重试。");
      return;
    }
    setIslandSide(side);
    void invoke("island_set_side", { right: side === "right" }).catch(() => {});
    onNotify(side === "right" ? "灵动岛已贴到任务栏右侧" : "灵动岛已贴到任务栏左侧");
  };

  const changeFileNameRule = async (rule: DownloadFileNameRule) => {
    setSavingRule(true);
    try {
      const nextSettings = await setDownloadFileNameRule(rule);
      setDownloadSettings(nextSettings);
      onNotify("下载文件名规则已更新");
    } catch (error) {
      reportError("settings-download-rule", error);
      onNotify(
        typeof error === "string" ? error : "保存下载文件名规则失败。",
      );
    } finally {
      setSavingRule(false);
    }
  };

  const changeDeleteLocalFile = async (enabled: boolean) => {
    setSavingDeleteLocalFile(true);
    try {
      const nextSettings = await setDownloadDeleteLocalFile(enabled);
      setDownloadSettings(nextSettings);
      onNotify(
        enabled
          ? "删除下载内容时会同时删除本地文件，且不再弹出确认"
          : "删除下载内容时仅清除记录，本地文件保留",
      );
    } catch (error) {
      reportError("settings-download-delete-local-file", error);
      onNotify(typeof error === "string" ? error : "保存删除设置失败。");
    } finally {
      setSavingDeleteLocalFile(false);
    }
  };

  const handleClearCache = async () => {
    setClearingCache(true);
    try {
      const bytes = await invoke<number>("clear_cover_cache");
      setConfirmClearCache(false);
      onNotify(
        bytes > 0 ? `已清理封面缓存，释放 ${formatBytes(bytes)}` : "封面缓存已清空",
      );
      await refresh();
    } catch (error) {
      reportError("settings-clear-cover-cache", error);
      onNotify(typeof error === "string" ? error : "清理封面缓存失败。");
    } finally {
      setClearingCache(false);
    }
  };

  const ruleOption = DOWNLOAD_FILE_NAME_RULE_OPTIONS.find(
    (option) => option.value === (downloadSettings?.fileNameRule ?? "artist-title"),
  );

  return (
    <div
      className="view source-page collection-page settings-page is-active"
      data-panel="settings"
    >
      <header className="collection-detail-head">
        <span className="page-emblem" aria-hidden="true">
          <Icon name="settings" />
        </span>
        <div className="collection-detail-copy">
          <h1>偏好与设置</h1>
          <small>
            {meta ? `${meta.name} v${meta.version}` : "正在读取版本信息"}
          </small>
        </div>
        <div className="collection-detail-actions">
          <button
            className="collection-secondary"
            type="button"
            onClick={() => void refresh()}
            disabled={loading}
          >
            {loading ? "读取中…" : "刷新"}
          </button>
          <button
            className="collection-secondary"
            type="button"
            onClick={() => void handleExport()}
            disabled={exporting}
          >
            {exporting ? "正在导出…" : "导出诊断"}
          </button>
        </div>
      </header>

      <section className="settings-card" aria-label="外观">
        <div className="settings-card-head">
          <h2>外观</h2>
        </div>
        <div className="settings-field">
          <span>
            <strong>主题</strong>
            <small>切换后立即应用，并在下次启动时保留。</small>
          </span>
          <div className="settings-segmented" role="group" aria-label="主题">
            <button
              className={theme === "light" ? "is-active" : undefined}
              type="button"
              aria-pressed={theme === "light"}
              onClick={() => changeTheme("light")}
            >
              <Icon name="sun" />
              白色
            </button>
            <button
              className={theme === "dark" ? "is-active" : undefined}
              type="button"
              aria-pressed={theme === "dark"}
              onClick={() => changeTheme("dark")}
            >
              <Icon name="moon" />
              黑色
            </button>
          </div>
        </div>
        <div className="settings-field">
          <span>
            <strong>界面字号</strong>
            <small>
              只缩放文字，窗口、封面与播放器尺寸保持不变；以 100% 为基准，可在 90%–120% 之间调整，立即生效。
            </small>
          </span>
          <div className="settings-segmented" role="group" aria-label="界面字号">
            {fontScaleChoices.map((choice) => (
              <button
                key={choice.id}
                className={fontScale === choice.id ? "is-active" : undefined}
                type="button"
                aria-pressed={fontScale === choice.id}
                onClick={() => changeFontScale(choice.id)}
              >
                {choice.label}
              </button>
            ))}
          </div>
        </div>
        <div className="settings-field">
          <span>
            <strong>主题色</strong>
            <small>
              只调整强调色的色相，黑白层级、中性灰与状态色保持不变；立即生效并保留到下次启动。
            </small>
          </span>
          <button
            ref={accentTriggerRef}
            className={
              accentPickerOpen
                ? "settings-accent-trigger is-open"
                : "settings-accent-trigger"
            }
            type="button"
            aria-haspopup="dialog"
            aria-expanded={accentPickerOpen}
            aria-label={`主题色：${accentLabel ?? accentToneLabel(accentHue)}`}
            onClick={() =>
              accentPickerOpen ? closeAccentPicker() : setAccentPickerOpen(true)
            }
          >
            <i
              aria-hidden="true"
              style={{ background: accentSwatchColor(accentHue, theme) }}
            />
            <span>{accentLabel ?? accentToneLabel(accentHue)}</span>
            <Icon name="arrow" />
          </button>
        </div>
      </section>

      <section className="settings-card" aria-label="播放">
        <div className="settings-card-head">
          <h2>播放</h2>
        </div>
        <div className="settings-field">
          <span>
            <strong>默认音质</strong>
            <small>B站搜索与播放使用；B站页内的音质选择会同步。</small>
          </span>
          <SettingsSelect
            value={String(qualityId)}
            options={QUALITY_OPTIONS}
            ariaLabel="默认音质"
            panelTitle="默认音质"
            panelHint="数字为码率"
            foot="Hi-Res 需要大会员；不可用时自动回退到账号可用的最高 AAC。"
            onChange={(next) => changeQuality(Number(next))}
          />
        </div>
        <div className="settings-field">
          <span>
            <strong>剪贴板分享识别</strong>
            <small>复制 B站链接或 BV 号后切回窗口，会弹出对应视频并可直接播放。</small>
          </span>
          <SettingsSelect
            value={clipboardWatch ? "on" : "off"}
            options={CLIPBOARD_OPTIONS}
            ariaLabel="剪贴板分享识别"
            panelTitle="剪贴板分享识别"
            onChange={(next) => changeClipboardWatch(next === "on")}
          />
        </div>
        <div className="settings-field">
          <span>
            <strong>灵动岛位置</strong>
            <small>最小化胶囊贴任务栏哪侧；右侧锚托盘图标簇左缘，图标增减自动让位。</small>
          </span>
          <SettingsSelect
            value={islandSide}
            options={ISLAND_SIDE_OPTIONS}
            ariaLabel="灵动岛位置"
            panelTitle="灵动岛位置"
            onChange={(next) => changeIslandSide(next === "right" ? "right" : "left")}
          />
        </div>
      </section>

      <ShortcutSettings onNotify={onNotify} />

      <section className="settings-card" aria-label="下载">
        <div className="settings-card-head">
          <h2>下载</h2>
          <button
            className="settings-link"
            type="button"
            onClick={() => setDirectoryDialogOpen(true)}
          >
            更改目录
          </button>
        </div>
        <dl className="settings-facts">
          <div>
            <dt>下载目录</dt>
            <dd title={downloadSettings?.directory}>
              {downloadSettings?.directory || "读取中…"}
            </dd>
          </div>
          <div>
            <dt>目录类型</dt>
            <dd>{downloadSettings?.isCustom ? "自定义" : "默认"}</dd>
          </div>
        </dl>
        <div className="settings-field">
          <span>
            <strong>文件名规则</strong>
            <small>仅影响之后的新下载，已有文件不会改名。</small>
          </span>
          <SettingsSelect
            value={downloadSettings?.fileNameRule ?? "artist-title"}
            options={FILE_NAME_OPTIONS}
            ariaLabel="下载文件名规则"
            panelTitle="文件名规则"
            panelHint="右侧为示例"
            disabled={!downloadSettings || savingRule}
            onChange={(next) =>
              void changeFileNameRule(next as DownloadFileNameRule)
            }
          />
        </div>
        <p className="settings-card-note">
          示例：{ruleOption?.example ?? "周杰伦-夜曲"}
        </p>
        <label className="settings-field settings-field-toggle">
          <span>
            <strong>同时删除本地文件</strong>
            <small>
              勾选后，删除下载内容会直接删除本地音频，且不再弹出确认窗口；默认不勾选，只清除下载记录。
            </small>
          </span>
          <input
            type="checkbox"
            aria-label="删除时同时删除本地文件"
            checked={downloadSettings?.deleteLocalFileOnRemove ?? false}
            disabled={!downloadSettings || savingDeleteLocalFile}
            onChange={(event) => void changeDeleteLocalFile(event.target.checked)}
          />
        </label>
      </section>

      <section className="settings-card" aria-label="数据备份">
        <div className="settings-card-head">
          <h2>数据备份</h2>
        </div>
        <p className="settings-card-note settings-card-lead">
          把歌单、播放历史和常用设置导出为一个 JSON 文件，换电脑或重装后可导入恢复。登录状态、本地音乐文件路径、下载目录、歌词与封面缓存不在备份内。
        </p>
        <div className="settings-actions">
          <button
            className="settings-link"
            type="button"
            disabled={exportingData}
            onClick={() => void handleExportData()}
          >
            {exportingData ? "正在导出…" : "导出数据"}
          </button>
          <button
            className="settings-link"
            type="button"
            disabled={importingData}
            onClick={() => void handleImportData()}
          >
            {importingData ? "正在读取…" : "导入数据"}
          </button>
        </div>
        <p className="settings-card-note">
          导入会用备份覆盖当前的歌单、播放历史和备份中携带的设置，导入前自动把当前数据备份到数据目录。本地曲目不含文件路径，只有在当前本地曲库中找到对应文件时才会恢复，否则会被跳过。
        </p>
      </section>

      <section className="settings-card" aria-label="缓存与数据">
        <div className="settings-card-head">
          <h2>缓存与数据</h2>
          <div className="settings-card-actions">
            <button
              className="settings-link"
              type="button"
              onClick={() => void handleOpenData()}
            >
              打开数据目录
            </button>
          </div>
        </div>
        <dl className="settings-facts">
          <div>
            <dt>封面缓存</dt>
            <dd>
              {cacheInfo
                ? `${formatBytes(cacheInfo.bytes)} · ${cacheInfo.files} 个文件`
                : "读取中…"}
            </dd>
          </div>
          <div>
            <dt>缓存位置</dt>
            <dd title={cacheInfo?.directory}>
              {cacheInfo?.directory || "仅在桌面客户端中可用"}
            </dd>
          </div>
        </dl>
        <div className="settings-actions">
          <button
            className="settings-link is-danger"
            type="button"
            disabled={!cacheInfo || cacheInfo.files === 0 || clearingCache}
            onClick={() => setConfirmClearCache(true)}
          >
            {clearingCache ? "正在清理…" : "清理封面缓存"}
          </button>
        </div>
        <p className="settings-card-note">
          清理后，正在显示的远程封面会在下次进入页面时重新缓存；本机音乐文件不受影响。
        </p>
      </section>

      <section className="settings-card" aria-label="版本与更新">
        <div className="settings-card-head">
          <h2>版本与更新</h2>
        </div>
        <dl className="settings-facts">
          <div>
            <dt>当前版本</dt>
            <dd>{meta ? `${meta.name} v${meta.version}` : "读取中…"}</dd>
          </div>
          <div>
            <dt>更新方式</dt>
            <dd>下载新版本安装包后覆盖安装</dd>
          </div>
        </dl>
        <p className="settings-card-note">
          当前版本未配置自动更新源；覆盖安装会保留账号、歌单、下载与设置数据。
        </p>
      </section>

      <section className="settings-card" aria-label="运行信息">
        <div className="settings-card-head">
          <h2>运行信息</h2>
          <button
            className="settings-link"
            type="button"
            onClick={() => void handleOpenLogs()}
          >
            打开日志目录
          </button>
        </div>
        <dl className="settings-facts">
          <div>
            <dt>应用版本</dt>
            <dd>{meta ? `${meta.name} v${meta.version}` : "桌面客户端启动后可见"}</dd>
          </div>
          <div>
            <dt>日志位置</dt>
            <dd title={logDirectory}>
              {logDirectory || "仅在桌面客户端中可用"}
            </dd>
          </div>
          <div>
            <dt>最近错误</dt>
            <dd>{entries.length > 0 ? `${entries.length} 条` : "没有记录"}</dd>
          </div>
        </dl>
        <p className="settings-card-note">
          诊断报告包含应用版本、WebView 标识、浏览器地址和最近错误，不包含 Cookie、登录令牌或音频文件内容。
        </p>
      </section>

      <section className="settings-card" aria-label="最近错误">
        <div className="settings-card-head">
          <h2>最近错误</h2>
          {entries.length > 0 ? (
            <button
              className="settings-link"
              type="button"
              onClick={() => void handleCopy()}
            >
              复制诊断信息
            </button>
          ) : null}
        </div>
        {entries.length === 0 ? (
          <div className="settings-empty">
            <Icon name="clock" />
            <div>
              <strong>最近没有记录到前端错误</strong>
              <p>应用出现异常时，错误会自动写入日志，并在这里显示最近 30 条。</p>
            </div>
          </div>
        ) : (
          <ol className="settings-error-list">
            {entries.map((entry, index) => (
              <li key={`${entry.at}:${entry.kind}:${entry.message}:${index}`}>
                <div className="settings-error-meta">
                  <span>{entry.kind}</span>
                  <time dateTime={new Date(entry.at).toISOString()}>
                    {formatErrorTime(entry.at)}
                  </time>
                </div>
                <p>{entry.message}</p>
                {entry.detail ? (
                  <details>
                    <summary>查看详情</summary>
                    <pre>{entry.detail}</pre>
                  </details>
                ) : null}
              </li>
            ))}
          </ol>
        )}
      </section>

      <DownloadDirectoryDialog
        open={directoryDialogOpen}
        title="下载目录设置"
        eyebrow="下载设置"
        description="下载任务会保存到这个文件夹。更改后只影响新下载，已有文件不会移动。"
        confirmLabel="保存目录"
        onClose={() => setDirectoryDialogOpen(false)}
        onConfirm={(settings) => {
          setDownloadSettings(settings);
          setDirectoryDialogOpen(false);
          onNotify("下载目录已更新");
        }}
      />

      <ConfirmDialog
        open={confirmClearCache}
        eyebrow="缓存与数据"
        title="清理封面缓存"
        confirmLabel="清理"
        confirmDisabled={clearingCache}
        onConfirm={() => void handleClearCache()}
        onClose={() => setConfirmClearCache(false)}
      >
        <p>
          将删除 {cacheInfo ? `${cacheInfo.files} 个封面缓存文件（${formatBytes(cacheInfo.bytes)}）` : "全部封面缓存"}。
          本机音乐文件、歌单和下载内容不受影响。
        </p>
      </ConfirmDialog>

      <ConfirmDialog
        open={pendingImport !== null}
        eyebrow="数据备份"
        title="导入并覆盖当前数据？"
        confirmLabel={applyingImport ? "正在导入…" : "覆盖导入"}
        confirmDisabled={applyingImport}
        onConfirm={() => void confirmImportData()}
        onClose={() => {
          if (!applyingImport) setPendingImport(null);
        }}
      >
        {pendingImport ? (
          <p>
            {formatBackupTime(pendingImport.summary.exportedAt)}包含{" "}
            {pendingImport.summary.playlists} 个歌单（
            {pendingImport.summary.tracks} 首曲目）、
            {pendingImport.summary.historyEntries} 条播放历史和{" "}
            {pendingImport.summary.settings} 项设置。导入后当前歌单、播放历史和这些设置会被覆盖，其他数据不受影响；导入前会自动把当前数据备份到数据目录。
          </p>
        ) : null}
      </ConfirmDialog>

      {accentPickerOpen
        ? createPortal(
            <div
              ref={accentPopoverRef}
              className="settings-accent-popover"
              role="dialog"
              aria-label="主题色"
              style={{
                left: accentPickerPosition.left,
                top: accentPickerPosition.top,
              }}
            >
              <header className="settings-accent-popover-head">
                <span>
                  <strong>主题色</strong>
                  <small>只调强调色色相，中性灰与状态色不变</small>
                </span>
                <button
                  className="settings-accent-popover-close"
                  type="button"
                  aria-label="关闭主题色选择"
                  onClick={() => closeAccentPicker(true)}
                >
                  <Icon name="close" />
                </button>
              </header>
              <div
                className="settings-accent-presets"
                role="group"
                aria-label="主题色预设"
              >
                {accentPresets.map((preset) => (
                  <button
                    key={preset.id}
                    className={
                      preset.hue === accentHue
                        ? "settings-accent-preset is-active"
                        : "settings-accent-preset"
                    }
                    type="button"
                    aria-pressed={preset.hue === accentHue}
                    title={preset.note}
                    style={
                      {
                        "--accent-swatch": accentSwatchColor(preset.hue, theme),
                      } as CSSProperties
                    }
                    onClick={() => changeAccentHue(preset.hue, preset.label)}
                  >
                    <i aria-hidden="true" />
                    <span>{preset.label}</span>
                  </button>
                ))}
              </div>
              <label className="settings-accent-slider">
                <span>色相</span>
                <input
                  type="range"
                  min={ACCENT_MIN_HUE}
                  max={ACCENT_MAX_HUE}
                  step={1}
                  value={accentHue}
                  aria-label="主题色色相"
                  style={
                    {
                      "--accent-track": accentTrack,
                      "--accent-swatch": accentSwatchColor(accentHue, theme),
                    } as CSSProperties
                  }
                  onChange={(event) =>
                    changeAccentHue(Number(event.target.value), "自定义")
                  }
                />
                <output>{accentHue}°</output>
              </label>
            </div>,
            document.body,
          )
        : null}
    </div>
  );
}
