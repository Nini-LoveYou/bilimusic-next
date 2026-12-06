// v1.0 ｜ 2026-12-06 ｜ 设置页诊断区：版本信息、错误日志与诊断导出

import { useCallback, useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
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
import { Icon } from "./Icon";

interface SettingsViewProps {
  onNotify: (message: string) => void;
}

interface AppMeta {
  name: string;
  version: string;
}

const MAX_VISIBLE_ERRORS = 30;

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

export function SettingsView({ onNotify }: SettingsViewProps) {
  const [meta, setMeta] = useState<AppMeta | null>(null);
  const [entries, setEntries] = useState<ErrorLogEntry[]>(() =>
    mergeErrorLogs(getErrorLog()),
  );
  const [logDirectory, setLogDirectory] = useState("");
  const [loading, setLoading] = useState(true);
  const [exporting, setExporting] = useState(false);

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      const [persisted, directory] = await Promise.all([
        getPersistedErrorLog(),
        getLogDirectory(),
      ]);
      setEntries(mergeErrorLogs(getErrorLog(), persisted));
      setLogDirectory(directory);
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

  return (
    <div
      className="view source-page collection-page settings-page is-active"
      data-panel="settings"
    >
      <header className="collection-detail-head">
        <span className="settings-emblem" aria-hidden="true">
          <Icon name="settings" />
        </span>
        <div className="collection-detail-copy">
          <span>应用设置</span>
          <h1>诊断与日志</h1>
          <p>
            前端错误会同时写入本机日志文件；需要排查时，可在这里导出诊断报告或打开日志目录。
          </p>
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
            className="collection-primary"
            type="button"
            onClick={() => void handleExport()}
            disabled={exporting}
          >
            {exporting ? "正在导出…" : "导出诊断"}
          </button>
        </div>
      </header>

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
    </div>
  );
}