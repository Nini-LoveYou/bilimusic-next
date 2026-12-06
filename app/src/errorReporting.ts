const ERROR_LOG_KEY = ["bilimusic", "error", "log"].join("-");
const MAX_ERROR_ENTRIES = 30;

export interface ErrorLogEntry {
  at: number;
  kind: string;
  message: string;
  detail?: string;
}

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
  } catch {
    return [];
  }
}

function writeErrorLog(entries: ErrorLogEntry[]) {
  try {
    localStorage.setItem(ERROR_LOG_KEY, JSON.stringify(entries.slice(-MAX_ERROR_ENTRIES)));
  } catch {
    // 本地存储不可用时仍然保留控制台输出。
  }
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
  } catch {
    // 记录失败不应影响错误兜底界面。
  }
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

export function buildDiagnosticReport(error?: Error | null) {
  const report = {
    generatedAt: new Date().toISOString(),
    app: "BiliMusic Next",
    href: window.location.href,
    userAgent: navigator.userAgent,
    error: error ? describeError(error) : null,
    recentErrors: readErrorLog(),
  };
  return JSON.stringify(report, null, 2);
}