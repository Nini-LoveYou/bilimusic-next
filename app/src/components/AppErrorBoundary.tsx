import { Component, type ErrorInfo, type ReactNode } from "react";
import { buildDiagnosticReport, reportError } from "../errorReporting";

interface AppErrorBoundaryProps {
  children: ReactNode;
}

interface AppErrorBoundaryState {
  error: Error | null;
  copied: boolean;
}

export class AppErrorBoundary extends Component<
  AppErrorBoundaryProps,
  AppErrorBoundaryState
> {
  state: AppErrorBoundaryState = { error: null, copied: false };

  static getDerivedStateFromError(error: Error): AppErrorBoundaryState {
    return { error, copied: false };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    reportError("react-render", error, info.componentStack ?? undefined);
  }

  private copyDiagnostics = async () => {
    const report = buildDiagnosticReport(this.state.error);
    try {
      await navigator.clipboard.writeText(report);
      this.setState({ copied: true });
      return;
    } catch {
      // 某些 WebView 环境没有剪贴板权限，退回旧的复制方式。
    }
    try {
      const textarea = document.createElement("textarea");
      textarea.value = report;
      textarea.setAttribute("readonly", "true");
      textarea.style.position = "fixed";
      textarea.style.opacity = "0";
      document.body.appendChild(textarea);
      textarea.select();
      const copied = document.execCommand("copy");
      textarea.remove();
      this.setState({ copied });
    } catch {
      this.setState({ copied: false });
    }
  };

  render() {
    if (!this.state.error) return this.props.children;

    return (
      <div className="app-crash" role="alert">
        <div className="app-crash-card">
          <span className="app-crash-badge">BiliMusic Next</span>
          <h1>应用遇到了一个错误</h1>
          <p>
            界面已经暂停，重新加载通常可以恢复。如果反复出现，可以把诊断信息复制给开发者。
          </p>
          <pre>{this.state.error.message || "未知错误"}</pre>
          <div className="app-crash-actions">
            <button type="button" onClick={() => window.location.reload()}>
              重新加载
            </button>
            <button type="button" onClick={() => void this.copyDiagnostics()}>
              {this.state.copied ? "已复制诊断信息" : "复制诊断信息"}
            </button>
          </div>
        </div>
      </div>
    );
  }
}