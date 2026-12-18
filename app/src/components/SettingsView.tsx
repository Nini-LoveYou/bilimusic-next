// v2.0 ｜ 2026-12-18 ｜ 设置页整体重排：左侧分类索引 + 右侧单列分区，统一控件尺寸，去掉重复信息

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
  exportDiagnosticReport,
  reportError,
  reportErrorOnce,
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

// 左侧分类索引。分区不套卡片，靠标题和行分隔线组织；顺序即页面自上而下的阅读顺序。
const SETTINGS_SECTIONS = [
  { id: "appearance", label: "外观" },
  { id: "playback", label: "播放" },
  { id: "shortcuts", label: "快捷键" },
  { id: "downloads", label: "下载" },
  { id: "data", label: "数据管理" },
  { id: "about", label: "关于" },
] as const;

type SettingsSectionId = (typeof SETTINGS_SECTIONS)[number]["id"];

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

  const viewRef = useRef<HTMLDivElement>(null);
  const [activeSection, setActiveSection] =
    useState<SettingsSectionId>("appearance");
  // 点击索引后平滑滚动期间锁定高亮，避免滚动经过的中间分区把选中项抢走。
  const spyLockRef = useRef<SettingsSectionId | null>(null);
  const spyLockTimerRef = useRef<number | null>(null);

  useEffect(() => {
    const root = viewRef.current;
    if (!root) return;
    const updateActiveSection = () => {
      if (spyLockRef.current) return;
      if (root.scrollHeight <= root.clientHeight) return;
      const marker = root.getBoundingClientRect().top + 140;
      let current: SettingsSectionId = SETTINGS_SECTIONS[0].id;
      for (const section of SETTINGS_SECTIONS) {
        const element = root.querySelector<HTMLElement>(
          `[data-settings-section="${section.id}"]`,
        );
        if (element && element.getBoundingClientRect().top <= marker) {
          current = section.id;
        }
      }
      // 滚到最底时最后的「关于」可能永远到不了标记线，直接归到末项。
      if (root.scrollTop + root.clientHeight >= root.scrollHeight - 4) {
        current = SETTINGS_SECTIONS[SETTINGS_SECTIONS.length - 1].id;
      }
      setActiveSection(current);
    };
    root.addEventListener("scroll", updateActiveSection, { passive: true });
    window.addEventListener("resize", updateActiveSection);
    return () => {
      root.removeEventListener("scroll", updateActiveSection);
      window.removeEventListener("resize", updateActiveSection);
      if (spyLockTimerRef.current !== null) {
        window.clearTimeout(spyLockTimerRef.current);
      }
    };
  }, []);

  const jumpToSection = (id: SettingsSectionId) => {
    setActiveSection(id);
    spyLockRef.current = id;
    if (spyLockTimerRef.current !== null) {
      window.clearTimeout(spyLockTimerRef.current);
    }
    spyLockTimerRef.current = window.setTimeout(() => {
      spyLockRef.current = null;
      spyLockTimerRef.current = null;
    }, 650);
    const target = viewRef.current?.querySelector<HTMLElement>(
      `[data-settings-section="${id}"]`,
    );
    if (!target || typeof target.scrollIntoView !== "function") return;
    const reduceMotion =
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    target.scrollIntoView({
      behavior: reduceMotion ? "auto" : "smooth",
      block: "start",
    });
  };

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
    const [settings, cache] = await Promise.allSettled([
      getDownloadSettings(),
      invoke<CoverCacheInfo>("get_cover_cache_info"),
    ]);
    if (settings.status === "fulfilled") setDownloadSettings(settings.value);
    if (cache.status === "fulfilled") setCacheInfo(cache.value);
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

  return (
    <div
      ref={viewRef}
      className="view source-page collection-page settings-page is-active"
      data-panel="settings"
    >
      <header className="collection-detail-head settings-head">
        <span className="page-emblem" aria-hidden="true">
          <Icon name="settings" />
        </span>
        <div className="collection-detail-copy">
          <h1>偏好与设置</h1>
        </div>
        <div className="collection-detail-actions">
          <span className="source-status is-blue">
            <span className="dot" aria-hidden="true" />
            {meta ? `本地客户端 v${meta.version}` : "正在启动本地服务"}
          </span>
        </div>
      </header>

      <div className="settings-layout">
        <nav className="settings-nav" aria-label="设置分类">
          {SETTINGS_SECTIONS.map((section) => {
            const active = activeSection === section.id;
            return (
              <button
                key={section.id}
                className={active ? "is-active" : undefined}
                type="button"
                aria-current={active ? "true" : undefined}
                onClick={() => jumpToSection(section.id)}
              >
                {section.label}
              </button>
            );
          })}
        </nav>

        <div className="settings-content">
          <section
            className="settings-section"
            id="settings-appearance"
            data-settings-section="appearance"
            aria-labelledby="settings-appearance-title"
          >
            <div className="settings-section-head">
              <h2 id="settings-appearance-title">外观</h2>
            </div>
            <div className="settings-rows">
              <div className="settings-row">
                <div className="settings-row-copy">
                  <strong>主题</strong>
                </div>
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

              <div className="settings-row">
                <div className="settings-row-copy">
                  <strong>界面字号</strong>
                </div>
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

              <div className="settings-row">
                <div className="settings-row-copy">
                  <strong>主题色</strong>
                </div>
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
                    accentPickerOpen
                      ? closeAccentPicker()
                      : setAccentPickerOpen(true)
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
            </div>
          </section>

          <section
            className="settings-section"
            id="settings-playback"
            data-settings-section="playback"
            aria-labelledby="settings-playback-title"
          >
            <div className="settings-section-head">
              <h2 id="settings-playback-title">播放</h2>
            </div>
            <div className="settings-rows">
              <div className="settings-row">
                <div className="settings-row-copy">
                  <strong>默认音质</strong>
                </div>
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
              <div className="settings-row">
                <div className="settings-row-copy">
                  <strong>剪贴板分享识别</strong>
                  <small>
                    复制 B站链接或 BV 号后切回窗口，会弹出对应视频并可直接播放。
                  </small>
                </div>
                <SettingsSelect
                  value={clipboardWatch ? "on" : "off"}
                  options={CLIPBOARD_OPTIONS}
                  ariaLabel="剪贴板分享识别"
                  panelTitle="剪贴板分享识别"
                  onChange={(next) => changeClipboardWatch(next === "on")}
                />
              </div>
              <div className="settings-row">
                <div className="settings-row-copy">
                  <strong>灵动岛位置</strong>
                  <small>
                    最小化胶囊贴任务栏哪侧；右侧锚托盘图标簇左缘，图标增减自动让位。
                  </small>
                </div>
                <SettingsSelect
                  value={islandSide}
                  options={ISLAND_SIDE_OPTIONS}
                  ariaLabel="灵动岛位置"
                  panelTitle="灵动岛位置"
                  onChange={(next) =>
                    changeIslandSide(next === "right" ? "right" : "left")
                  }
                />
              </div>
            </div>
          </section>

          <ShortcutSettings onNotify={onNotify} />

          <section
            className="settings-section"
            id="settings-downloads"
            data-settings-section="downloads"
            aria-labelledby="settings-downloads-title"
          >
            <div className="settings-section-head">
              <h2 id="settings-downloads-title">下载</h2>
            </div>
            <div className="settings-rows">
              <div className="settings-row">
                <div className="settings-row-copy">
                  <strong>下载目录</strong>
                  <small
                    className="settings-path"
                    title={downloadSettings?.directory}
                  >
                    {downloadSettings?.directory || "正在读取下载目录…"}
                  </small>
                </div>
                <button
                  className="settings-button"
                  type="button"
                  onClick={() => setDirectoryDialogOpen(true)}
                >
                  更改目录
                </button>
              </div>
              <div className="settings-row">
                <div className="settings-row-copy">
                  <strong>文件名规则</strong>
                  <small>只影响之后的新下载，已有文件不会改名。</small>
                </div>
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
              <label className="settings-row settings-row-toggle">
                <span className="settings-row-copy">
                  <strong>同时删除本地文件</strong>
                  <small>
                    开启后，删除下载内容会直接删除本地音频并跳过确认；关闭时每次都会先询问。
                  </small>
                </span>
                <input
                  className="settings-switch"
                  type="checkbox"
                  role="switch"
                  aria-label="删除时同时删除本地文件"
                  checked={downloadSettings?.deleteLocalFileOnRemove ?? false}
                  disabled={!downloadSettings || savingDeleteLocalFile}
                  onChange={(event) =>
                    void changeDeleteLocalFile(event.target.checked)
                  }
                />
              </label>
            </div>
          </section>

          <section
            className="settings-section"
            id="settings-data"
            data-settings-section="data"
            aria-labelledby="settings-data-title"
          >
            <div className="settings-section-head">
              <h2 id="settings-data-title">数据管理</h2>
            </div>
            <div className="settings-rows">
              <div className="settings-row">
                <div className="settings-row-copy">
                  <strong>数据备份</strong>
                  <small>
                    歌单、播放历史与设置可导出为 JSON 文件；不含登录状态、媒体文件、下载目录和缓存。导入会覆盖当前数据，操作前自动备份。
                  </small>
                </div>
                <div className="settings-row-actions">
                  <button
                    className="settings-button"
                    type="button"
                    disabled={exportingData}
                    onClick={() => void handleExportData()}
                  >
                    {exportingData ? "正在导出…" : "导出数据"}
                  </button>
                  <button
                    className="settings-button"
                    type="button"
                    disabled={importingData}
                    onClick={() => void handleImportData()}
                  >
                    {importingData ? "正在读取…" : "导入数据"}
                  </button>
                </div>
              </div>
              <div className="settings-row">
                <div className="settings-row-copy">
                  <strong>封面缓存</strong>
                  <small className="settings-row-meta" title={cacheInfo?.directory}>
                    <span>
                      {cacheInfo
                        ? `${formatBytes(cacheInfo.bytes)} · ${cacheInfo.files} 个文件`
                        : "读取中…"}
                    </span>
                    <span>清理后会在下次显示时重新缓存，不影响本机音乐文件。</span>
                  </small>
                </div>
                <button
                  className="settings-button is-danger"
                  type="button"
                  disabled={!cacheInfo || cacheInfo.files === 0 || clearingCache}
                  onClick={() => setConfirmClearCache(true)}
                >
                  {clearingCache ? "正在清理…" : "清理封面缓存"}
                </button>
              </div>
              <div className="settings-row">
                <div className="settings-row-copy">
                  <strong>应用数据目录</strong>
                  <small>歌单、播放历史、下载记录与设置保存在本机这个目录。</small>
                </div>
                <button
                  className="settings-button"
                  type="button"
                  onClick={() => void handleOpenData()}
                >
                  打开数据目录
                </button>
              </div>
              <div className="settings-row">
                <div className="settings-row-copy">
                  <strong>诊断报告</strong>
                  <small>
                    导出最近错误、页面地址与系统环境信息，方便排查问题。
                  </small>
                </div>
                <button
                  className="settings-button"
                  type="button"
                  onClick={() => void handleExport()}
                  disabled={exporting}
                >
                  {exporting ? "正在导出…" : "导出诊断"}
                </button>
              </div>
            </div>
          </section>

          <section
            className="settings-section"
            id="settings-about"
            data-settings-section="about"
            aria-labelledby="settings-about-title"
          >
            <div className="settings-section-head">
              <h2 id="settings-about-title">关于</h2>
            </div>
            <div className="settings-rows">
              <div className="settings-row">
                <div className="settings-row-copy">
                  <strong>版本</strong>
                </div>
                <span className="settings-value">
                  {meta
                    ? `${meta.name} v${meta.version}`
                    : "正在读取版本信息"}
                </span>
              </div>
              <div className="settings-row">
                <div className="settings-row-copy">
                  <strong>更新方式</strong>
                  <small>
                    下载新版本安装包后覆盖安装。当前未配置自动更新源；账号、歌单、下载与设置数据都会保留。
                  </small>
                </div>
                <span className="settings-value">手动覆盖安装</span>
              </div>
            </div>
          </section>
        </div>
      </div>

      <DownloadDirectoryDialog
        open={directoryDialogOpen}
        title="修改下载目录"
        description="只影响之后的下载，已有文件不会移动。"
        confirmLabel="保存"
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
            本地曲目只有在当前曲库中找到对应文件时才会恢复。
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
