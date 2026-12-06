// v1.0 ｜ 2026-12-06 ｜ 扫码登录、账号读取、退出与会话迁移（从 bilibili.rs 拆出）

use super::models::{BiliAccount, BiliLoginPoll, BiliLoginQr, LoginPollData, LoginQrData, NavData};
use super::util::normalize_cover_url;
use super::{API_BASE, BilibiliClient};
use crate::local_media::LocalMedia;
use crate::session_crypto;
use reqwest::{Url, cookie::Jar};
use serde::{Deserialize, Serialize};
use std::{fs, path::Path};

impl BilibiliClient {
    pub(super) async fn login_qr(&self) -> Result<BiliLoginQr, String> {
        let url = Url::parse(
            "https://passport.bilibili.com/x/passport-login/web/qrcode/generate?source=main-fe-header",
        )
        .map_err(|_| "B站登录地址无效。".to_string())?;
        let data: LoginQrData = self.get_data(url).await?;
        if data.url.is_empty() || data.qrcode_key.is_empty() {
            return Err("B站没有返回有效的登录二维码。".into());
        }
        Ok(BiliLoginQr {
            url: data.url,
            qrcode_key: data.qrcode_key,
        })
    }

    pub(super) async fn poll_login(&self, qrcode_key: &str) -> Result<BiliLoginPoll, String> {
        let qrcode_key = qrcode_key.trim();
        if qrcode_key.is_empty() || qrcode_key.len() > 256 {
            return Err("二维码凭证无效，请重新生成。".into());
        }
        let mut url = Url::parse("https://passport.bilibili.com/x/passport-login/web/qrcode/poll")
            .map_err(|_| "B站登录地址无效。".to_string())?;
        url.query_pairs_mut()
            .append_pair("qrcode_key", qrcode_key)
            .append_pair("source", "main-fe-header");
        let data: LoginPollData = self.get_data(url).await?;
        let (status, message) = login_poll_message(data.code, &data.message);
        let message = if status == "confirmed" {
            match self.persist_cookies() {
                Ok(()) => "登录成功，账号 Cookie 已保存。".into(),
                Err(error) => format!("登录成功，但 Cookie 持久化失败：{error}"),
            }
        } else {
            message
        };
        Ok(BiliLoginPoll {
            status: status.into(),
            message,
        })
    }

    pub(super) async fn account(&self) -> Result<BiliAccount, String> {
        let url = Url::parse(&format!("{API_BASE}/x/web-interface/nav"))
            .map_err(|_| "B站账号地址无效。".to_string())?;
        let nav: NavData = match self.get_data(url).await {
            Ok(nav) => nav,
            Err(error) if error.starts_with("需要登录") => return Ok(BiliAccount::logged_out()),
            Err(error) => return Err(error),
        };
        if !nav.is_login {
            return Ok(BiliAccount::logged_out());
        }
        let level = nav.level_info.map(|level| level.current_level).unwrap_or(0);
        let vip_label = nav
            .vip_label
            .map(|label| label.text)
            .filter(|label| !label.trim().is_empty())
            .unwrap_or_else(|| {
                if nav.vip_status == 1 {
                    match nav.vip_type {
                        2 => "年度大会员".into(),
                        _ => "大会员".into(),
                    }
                } else {
                    String::new()
                }
            });
        Ok(BiliAccount {
            is_logged_in: true,
            mid: nav.mid,
            name: if nav.uname.trim().is_empty() {
                "B站用户".into()
            } else {
                nav.uname
            },
            avatar_url: normalize_cover_url(&nav.face),
            level,
            vip_status: nav.vip_status,
            vip_type: nav.vip_type,
            vip_label,
            is_senior_member: nav.is_senior_member,
        })
    }

    pub(super) fn logout(&self) -> Result<(), String> {
        self.clear_session()
    }
}

#[derive(Debug, Serialize, Deserialize)]
pub(super) struct StoredCookie {
    pub(super) name: String,
    pub(super) value: String,
}

pub(super) fn restore_cookies(jar: &Jar, session_file: &Path, legacy_files: &[&Path]) {
    let mut source = None;
    let mut needs_migration = false;

    if let Ok(data) = fs::read(session_file) {
        match session_crypto::open(&data) {
            Ok(Some(plain)) => source = Some(plain),
            Ok(None) => {
                // 旧版本或未知格式：先按明文尝试，成功后再迁移。
                source = Some(data);
                needs_migration = true;
            }
            Err(_) => {
                // 加密文件损坏时回退到旧明文文件。
            }
        }
    }

    let selected = source.and_then(|data| {
        serde_json::from_slice::<Vec<StoredCookie>>(&data)
            .ok()
            .map(|stored| (data, stored, needs_migration))
    });
    let selected = selected.or_else(|| {
        legacy_files.iter().find_map(|legacy_file| {
            if *legacy_file == session_file {
                return None;
            }
            let data = fs::read(legacy_file).ok()?;
            let stored = serde_json::from_slice::<Vec<StoredCookie>>(&data).ok()?;
            Some((data, stored, true))
        })
    });
    let Some((bytes, stored, needs_migration)) = selected else {
        return;
    };

    let Ok(url) = Url::parse("https://api.bilibili.com/") else {
        return;
    };
    for cookie in stored {
        let valid_name = !cookie.name.is_empty()
            && cookie
                .name
                .bytes()
                .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'_' | b'-' | b'.'));
        let valid_value = !cookie.value.is_empty()
            && !cookie
                .value
                .bytes()
                .any(|byte| matches!(byte, b'\r' | b'\n' | b';'));
        if valid_name && valid_value {
            jar.add_cookie_str(
                &format!(
                    "{}={}; Domain=.bilibili.com; Path=/; Secure; HttpOnly; SameSite=Lax",
                    cookie.name, cookie.value
                ),
                &url,
            );
        }
    }

    let migrated = if needs_migration {
        session_crypto::seal(&bytes)
            .and_then(|sealed| {
                fs::write(session_file, sealed)
                    .map_err(|error| format!("无法写入加密会话：{error}"))
            })
            .is_ok()
    } else {
        true
    };
    if migrated {
        for legacy_file in legacy_files {
            if *legacy_file != session_file {
                let _ = fs::remove_file(legacy_file);
            }
        }
    }
}

pub(super) fn login_poll_message(code: i32, detail: &str) -> (&'static str, String) {
    match code {
        0 => ("confirmed", "登录成功。".into()),
        86090 => ("scanned", "已扫码，请在手机上确认登录。".into()),
        86101 => ("pending", "等待使用 B站手机客户端扫码。".into()),
        86038 => ("expired", "二维码已过期，请重新生成。".into()),
        _ => {
            let detail = detail.trim();
            (
                "error",
                if detail.is_empty() {
                    "B站登录状态读取失败，请重新生成二维码。".into()
                } else {
                    format!("B站登录失败：{detail}")
                },
            )
        }
    }
}

#[tauri::command]
pub async fn get_bilibili_login_qr(
    client: tauri::State<'_, BilibiliClient>,
) -> Result<BiliLoginQr, String> {
    client.login_qr().await
}

#[tauri::command]
pub async fn poll_bilibili_login(
    client: tauri::State<'_, BilibiliClient>,
    qrcode_key: String,
) -> Result<BiliLoginPoll, String> {
    client.poll_login(&qrcode_key).await
}

#[tauri::command]
pub async fn get_bilibili_account(
    client: tauri::State<'_, BilibiliClient>,
    media: tauri::State<'_, LocalMedia>,
) -> Result<BiliAccount, String> {
    let mut account = client.account().await?;
    if !account.avatar_url.is_empty()
        && let Ok(avatar_url) =
            media.register_remote(vec![account.avatar_url.clone()], "image/jpeg".to_string())
    {
        account.avatar_url = avatar_url;
    }
    Ok(account)
}

#[tauri::command]
pub fn logout_bilibili(client: tauri::State<'_, BilibiliClient>) -> Result<(), String> {
    client.logout()
}
