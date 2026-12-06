// v1.1 ｜ 2026-12-06 ｜ 错误日志同步落盘、持久日志读取与诊断导出

import { invoke, isTauri } from "@tauri-apps/api/core";

const ERROR_LOG_KEY = ["bilimusic", "error", "log"].join("-");
const MAX_ERROR_ENTRIES = 30;

export interface ErrorLogEntry {
  at: number;
  kind: string;
  message: string;
  detail?: string;
}

const reportedOnce = new Set<string>();

function readErrorLog(): ErrorLogEntry[] {
  try {
    const raw = localStorage.getItem(ERROR_LOG_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (entry): entry is ErrorLogEntry =>
        Boolean(entry) &&
        typeof entry === "object" &&
        typeof (entry as ErrorLogEntry).at === "number" &&
        typeof (entry as ErrorLogEntry).kind === "string" &&
        typeof (entry as ErrorLogEntry).message === "string",
    );
  } catch (error) {
    console.warn("[BiliMusic] 读取本地错误缓存失败", error);
    return [];
  }
}

function writeErrorLog(entries: ErrorLogEntry[]) {
  try {
    localStorage.setItem(ERROR_LOG_KEY, JSON.stringify(entries.slice(-MAX_ERROR_ENTRIES)));
  } catch (error) {
    console.warn("[BiliMusic] 写入本地错误缓存失败", error);
  }
}

function persistErrorLogEntry(entry: ErrorLogEntry) {
  if (!isTauri()) return;
  void invoke("log_frontend_error", { entry }).catch((error: unknown) => {
    console.warn("[BiliMusic] 错误日志落盘失败", error);
  });
}

function describeError(error: unknown) {
  if (error instanceof Error) {
    return {
      message: error.message || error.name || "未知错误",
      detail: error.stack,
    };
  }
  if (typeof error === "string") {
    return { message: error };
  }
  try {
    return { message: JSON.stringify(error) };
  } catch {
    return { message: String(error) };
  }
}

export function reportError(kind: string, error: unknown, detail?: string) {
  const described = describeError(error);
  const extra = [described.detail, detail].filter(Boolean).join("\n---\n");
  const entry: ErrorLogEntry = {
    at: Date.now(),
    kind,
    message: described.message,
    detail: extra || undefined,
  };
  console.error(`[BiliMusic] ${kind}`, error, detail ?? "");
  try {
    writeErrorLog([...readErrorLog(), entry]);
  } catch (writeError) {
    console.warn("[BiliMusic] 错误缓存更新失败", writeError);
  }
  persistErrorLogEntry(entry);
}

export function reportErrorOnce(
  key: string,
  kind: string,
  error: unknown,
  detail?: string,
) {
  if (reportedOnce.has(key)) return;
  reportedOnce.add(key);
  reportError(kind, error, detail);
}

export function installGlobalErrorHandlers() {
  window.addEventListener("error", (event) => {
    reportError(
      "window.error",
      event.error ?? event.message,
      event.filename ? `${event.filename}:${event.lineno}:${event.colno}` : undefined,
    );
  });
  window.addEventListener("unhandledrejection", (event) => {
    reportError("unhandledrejection", event.reason);
  });
}

export function getErrorLog(): ErrorLogEntry[] {
  return readErrorLog();
}

function mergeErrorLogs(...logs: ErrorLogEntry[][]) {
  const merged = new Map<string, ErrorLogEntry>();
  for (const entry of logs.flat()) {
    const key = `${entry.at}:${entry.kind}:${entry.message}:${entry.detail ?? ""}`;
    merged.set(key, entry);
  }
  return Array.from(merged.values())
    .sort((left, right) => left.at - right.at)
    .slice(-MAX_ERROR_ENTRIES);
}

export async function getPersistedErrorLog(): Promise<ErrorLogEntry[]> {
  if (!isTauri()) return [];
  try {
    return await invoke<ErrorLogEntry[]>("read_frontend_errors");
  } catch (error) {
    console.warn("[BiliMusic] 读取落盘错误日志失败", error);
    return [];
  }
}

export async function getLogDirectory(): Promise<string> {
  if (!isTauri()) return "";
  try {
    return await invoke<string>("get_log_location");
  } catch (error) {
    console.warn("[BiliMusic] 读取日志目录失败", error);
    return "";
  }
}

export function buildDiagnosticReport(
  error?: Error | null,
  entries: ErrorLogEntry[] = readErrorLog(),
) {
  const report = {
    generatedAt: new Date().toISOString(),
    app: "BiliMusic Next",
    href: window.location.href,
    userAgent: navigator.userAgent,
    error: error ? describeError(error) : null,
    recentErrors: entries,
  };
  return JSON.stringify(report, null, 2);
}

export async function exportDiagnosticReport(error?: Error | null) {
  if (!isTauri()) {
    throw new Error("诊断导出只在桌面客户端中可用。");
  }
  const entries = mergeErrorLogs(readErrorLog(), await getPersistedErrorLog());
  const report = buildDiagnosticReport(error, entries);
  return invoke<string>("export_diagnostics", { report });
}

export async function openLogDirectory() {
  if (!isTauri()) {
    throw new Error("日志目录只在桌面客户端中可用。");
  }
  await invoke("open_log_folder");
}