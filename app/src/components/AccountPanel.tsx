import { invoke } from "@tauri-apps/api/core";
import { QRCodeSVG } from "qrcode.react";
import { useEffect, useState } from "react";
import type { BiliAccount, BiliLoginPoll, BiliLoginQr, BiliLoginStatus } from "../types";
import { useExitPresence } from "../useExitMotion";
import { Icon } from "./Icon";

interface AccountPanelProps {
  open: boolean;
  account: BiliAccount | null;
  onClose: () => void;
  onAccountChange: (account: BiliAccount) => void;
  onNotify: (message: string) => void;
}

type LoginViewStatus = "loading" | Exclude<BiliLoginStatus, "confirmed">;

const loggedOutAccount: BiliAccount = {
  isLoggedIn: false,
  mid: 0,
  name: "",
  avatarUrl: "",
  level: 0,
  vipStatus: 0,
  vipType: 0,
  vipLabel: "",
  isSeniorMember: 0,
};

function errorMessage(error: unknown, fallback: string) {
  return typeof error === "string" ? error : error instanceof Error ? error.message : fallback;
}

export function AccountPanel({
  open,
  account,
  onClose,
  onAccountChange,
  onNotify,
}: AccountPanelProps) {
  const [qr, setQr] = useState<BiliLoginQr | null>(null);
  const [loginStatus, setLoginStatus] = useState<LoginViewStatus>("loading");
  const [message, setMessage] = useState("");
  const [generation, setGeneration] = useState(0);
  const [isLoggingOut, setIsLoggingOut] = useState(false);
  const isLoggedIn = Boolean(account?.isLoggedIn);

  useEffect(() => {
    if (!open) return;
    const handleKeydown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", handleKeydown);
    return () => window.removeEventListener("keydown", handleKeydown);
  }, [open, onClose]);

  useEffect(() => {
    if (!open || isLoggedIn) return;
    let cancelled = false;
    setQr(null);
    setLoginStatus("loading");
    setMessage("正在生成 B站登录二维码...");
    void invoke<BiliLoginQr>("get_bilibili_login_qr")
      .then((nextQr) => {
        if (cancelled) return;
        setQr(nextQr);
        setLoginStatus("pending");
        setMessage("打开 B站手机客户端，扫一扫完成登录。");
      })
      .catch((error) => {
        if (cancelled) return;
        setLoginStatus("error");
        setMessage(errorMessage(error, "二维码生成失败，请稍后重试。"));
      });
    return () => {
      cancelled = true;
    };
  }, [open, isLoggedIn, generation]);

  useEffect(() => {
    if (!open || !qr || isLoggedIn) return;
    let cancelled = false;
    let timer = 0;

    const poll = async () => {
      try {
        const result = await invoke<BiliLoginPoll>("poll_bilibili_login", {
          qrcodeKey: qr.qrcodeKey,
        });
        if (cancelled) return;
        setMessage(result.message);
        if (result.status === "confirmed") {
          try {
            const nextAccount = await invoke<BiliAccount>("get_bilibili_account");
            if (cancelled) return;
            onAccountChange(nextAccount);
            onNotify("B站登录成功，重新搜索会使用账号偏好");
          } catch (error) {
            if (cancelled) return;
            setLoginStatus("error");
            setMessage(errorMessage(error, "登录成功，但账号资料读取失败。"));
          }
          return;
        }
        setLoginStatus(result.status);
        if (result.status === "expired" || result.status === "error") return;
        timer = window.setTimeout(poll, 1800);
      } catch (error) {
        if (cancelled) return;
        setLoginStatus("error");
        setMessage(errorMessage(error, "登录状态读取失败，请重新生成二维码。"));
      }
    };

    timer = window.setTimeout(poll, 800);
    return () => {
      cancelled = true;
      if (timer) window.clearTimeout(timer);
    };
  }, [open, qr, isLoggedIn, onAccountChange, onNotify]);

  const refreshQr = () => {
    setGeneration((current) => current + 1);
  };

  const logout = async () => {
    setIsLoggingOut(true);
    try {
      await invoke("logout_bilibili");
      onAccountChange(loggedOutAccount);
      onNotify("已退出 B站账号，搜索将恢复匿名结果");
      setGeneration((current) => current + 1);
    } catch (error) {
      onNotify(errorMessage(error, "退出 B站账号失败。"));
    } finally {
      setIsLoggingOut(false);
    }
  };

  const { mounted, exiting } = useExitPresence(open);

  if (!mounted) return null;

  return (
    <div
      className={exiting ? "account-modal-backdrop is-exiting" : "account-modal-backdrop"}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <section className="account-modal" role="dialog" aria-modal="true" aria-label="B站账号">
        <header className="account-modal-head">
          <div>
            <span className="account-eyebrow">B站账号</span>
            <h2>{isLoggedIn ? "账号已连接" : "扫码登录"}</h2>
          </div>
          <button className="account-close" type="button" aria-label="关闭账号面板" onClick={onClose}>
            <Icon name="close" />
          </button>
        </header>

        {isLoggedIn && account ? (
          <div className="account-profile">
            <div className="account-profile-main">
              <span className="account-profile-avatar">
                {account.avatarUrl ? <img src={account.avatarUrl} alt="" /> : account.name.slice(0, 1)}
              </span>
              <div>
                <strong>{account.name}</strong>
                <span>UID {account.mid}</span>
              </div>
            </div>
            <div className="account-badges">
              <span>LV{account.level}</span>
              {account.vipLabel ? <span className="is-vip">{account.vipLabel}</span> : null}
              {account.isSeniorMember ? <span>硬核会员</span> : null}
            </div>
            <p className="account-profile-note">
              登录 Cookie 已保存在本机。搜索、收藏夹和后续高音质请求会自动使用当前账号。
            </p>
            <button
              className="account-logout"
              type="button"
              disabled={isLoggingOut}
              onClick={() => void logout()}
            >
              {isLoggingOut ? "正在退出..." : "退出 B站账号"}
            </button>
          </div>
        ) : (
          <div className="account-login">
            <p className="account-login-intro">
              使用 B站手机客户端扫码。登录后结果会更贴近你的账号偏好，并为收藏夹与高音质播放做准备。
            </p>
            <div className={`account-qr is-${loginStatus}`}>
              {qr && loginStatus !== "expired" ? (
                <QRCodeSVG
                  value={qr.url}
                  size={178}
                  marginSize={2}
                  level="M"
                  bgColor="#ffffff"
                  fgColor="#142126"
                  title="B站登录二维码"
                />
              ) : null}
              {loginStatus === "loading" ? <span className="bili-spinner" aria-hidden="true" /> : null}
              {loginStatus === "scanned" ? (
                <span className="account-qr-scanned">已扫码</span>
              ) : null}
            </div>
            <p className={`account-login-message is-${loginStatus}`} role="status">
              {message}
            </p>
            {loginStatus === "expired" || loginStatus === "error" || !qr ? (
              <button
                className="account-refresh"
                type="button"
                disabled={loginStatus === "loading"}
                onClick={refreshQr}
              >
                {loginStatus === "loading" ? "正在生成..." : "重新生成二维码"}
              </button>
            ) : (
              <button className="account-refresh is-quiet" type="button" onClick={refreshQr}>
                刷新二维码
              </button>
            )}
            <p className="account-privacy">Cookie 仅保存在本机应用数据目录，不会上传到其他服务。</p>
          </div>
        )}
      </section>
    </div>
  );
}
