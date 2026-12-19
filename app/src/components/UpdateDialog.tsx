// v1.1 ｜ 2026-12-19 ｜ 更新确认/进度/失败弹窗：去掉眉题与右上角关闭按钮

import type { AvailableUpdate, UpdateProgress } from "../autoUpdate";
import {
  formatVersion,
  updateProgressPercent,
  updateProgressText,
} from "../autoUpdate";
import { ModalOverlay } from "./ModalOverlay";

export type UpdateDialogPhase =
  | { kind: "available"; update: AvailableUpdate }
  | { kind: "installing"; update: AvailableUpdate; progress: UpdateProgress | null }
  | { kind: "failed"; update: AvailableUpdate; message: string };

interface UpdateDialogProps {
  open: boolean;
  phase: UpdateDialogPhase | null;
  onConfirm: () => void;
  onRetry: () => void;
  onClose: () => void;
}

export function UpdateDialog({
  open,
  phase,
  onConfirm,
  onRetry,
  onClose,
}: UpdateDialogProps) {
  if (!phase) return null;

  const installing = phase.kind === "installing";
  const dismissible = !installing;
  const version = formatVersion(phase.update.version);
  const title =
    phase.kind === "available"
      ? `发现新版本 ${version}`
      : phase.kind === "installing"
        ? `正在更新到 ${version}`
        : "更新未完成";
  const percent =
    phase.kind === "installing"
      ? updateProgressPercent(phase.progress)
      : null;
  const progressText =
    phase.kind === "installing"
      ? updateProgressText(phase.progress)
      : "";
  const indeterminate = installing && percent === null;

  return (
    <ModalOverlay
      open={open}
      className="playlist-modal-backdrop"
      onClose={() => {
        if (dismissible) onClose();
      }}
    >
      <section
        className="playlist-modal playlist-confirm-modal update-dialog"
        role="dialog"
        aria-modal="true"
        aria-label={title}
        aria-busy={installing || undefined}
      >
        <header className="playlist-modal-head">
          <div className="playlist-modal-title-wrap">
            <h2 className="playlist-modal-title">{title}</h2>
          </div>
        </header>

        <div className="playlist-confirm-copy update-dialog-copy">
          {phase.kind === "available" ? (
            <>
              <p>
                新版本 <strong>{version}</strong> 已准备好，当前版本为{" "}
                {formatVersion(phase.update.currentVersion)}。
              </p>
              <p>
                确认后将自动下载、校验签名并安装，完成后自动重启到新版本。账号、歌单、下载与设置数据都会保留。
              </p>
              {phase.update.notes ? (
                <div className="update-release-notes">
                  <strong>更新内容</strong>
                  <div className="update-release-body">{phase.update.notes}</div>
                </div>
              ) : null}
            </>
          ) : null}

          {phase.kind === "installing" ? (
            <>
              <p>
                {phase.progress?.stage === "installing"
                  ? "安装包已下载完成，正在校验签名并启动安装程序。"
                  : `正在下载 ${version} 安装包，完成后会自动校验并安装。`}
              </p>
              <div
                className={
                  indeterminate
                    ? "update-progress is-indeterminate"
                    : "update-progress"
                }
                role="progressbar"
                aria-label="更新安装进度"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={percent ?? undefined}
                aria-valuetext={progressText}
              >
                <div className="update-progress-track" aria-hidden="true">
                  <i
                    style={
                      percent === null
                        ? undefined
                        : { width: `${percent}%` }
                    }
                  />
                </div>
                <p className="update-progress-detail" aria-live="polite">
                  {progressText}
                </p>
              </div>
              <p className="update-dialog-hint">
                {phase.progress?.stage === "installing"
                  ? "安装完成后应用会自动重启，请不要手动关闭应用。"
                  : "请保持网络连接；安装完成前请不要关闭应用。"}
              </p>
            </>
          ) : null}

          {phase.kind === "failed" ? (
            <>
              <p>
                没能完成新版本 {version} 的安装，当前仍在运行{" "}
                {formatVersion(phase.update.currentVersion)}。
              </p>
              <p className="update-dialog-error" role="alert">
                {phase.message}
              </p>
              <p>
                可以重试更新；如果提示版本已变化或多次失败，请关闭后重新检查更新。
              </p>
            </>
          ) : null}
        </div>

        {phase.kind !== "installing" ? (
          <div className="playlist-create-actions">
            {phase.kind === "available" ? (
              <>
                <button type="button" autoFocus onClick={onClose}>
                  稍后再说
                </button>
                <button className="is-primary" type="button" onClick={onConfirm}>
                  确认更新
                </button>
              </>
            ) : (
              <>
                <button type="button" onClick={onClose}>
                  关闭
                </button>
                <button className="is-primary" type="button" onClick={onRetry}>
                  重试更新
                </button>
              </>
            )}
          </div>
        ) : null}
      </section>
    </ModalOverlay>
  );
}
