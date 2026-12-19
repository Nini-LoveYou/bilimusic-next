// v1.0 ｜ 2026-12-19 ｜ 应用内自动更新：检查、确认后下载安装并重启，展示下载与安装进度

use serde::Serialize;
use std::{
    sync::{
        Arc,
        atomic::{AtomicBool, AtomicU64, Ordering},
    },
    time::{Duration, Instant},
};
use tauri::{AppHandle, Emitter};
use tauri_plugin_updater::{Error as UpdaterError, Update, Updater, UpdaterExt};
use url::Url;

/// 前端订阅同一事件名；payload 字段为 stage / downloadedBytes / totalBytes。
pub const UPDATE_PROGRESS_EVENT: &str = "update-progress";

const CHECK_TIMEOUT: Duration = Duration::from_secs(20);
const PROGRESS_INTERVAL: Duration = Duration::from_millis(100);

static INSTALL_IN_PROGRESS: AtomicBool = AtomicBool::new(false);

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateInfo {
    pub version: String,
    pub current_version: String,
    pub notes: Option<String>,
}

#[derive(Clone, Copy, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
enum UpdateStage {
    Downloading,
    Installing,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct UpdateProgressPayload {
    stage: UpdateStage,
    downloaded_bytes: u64,
    total_bytes: Option<u64>,
}

/// 同一时间只允许一个安装流程；失败或校验不匹配时由 Drop 复位。
struct InstallGuard;

impl InstallGuard {
    fn acquire() -> Result<Self, String> {
        INSTALL_IN_PROGRESS
            .compare_exchange(false, true, Ordering::Acquire, Ordering::Relaxed)
            .map(|_| Self)
            .map_err(|_| "更新正在进行中，请稍候。".to_string())
    }
}

impl Drop for InstallGuard {
    fn drop(&mut self) {
        INSTALL_IN_PROGRESS.store(false, Ordering::Release);
    }
}

fn parse_update_endpoint(raw: Option<&str>, allow_insecure_http: bool) -> Result<Url, String> {
    let raw = raw
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .ok_or_else(|| {
            "当前构建未配置更新源，请安装由 GitHub Releases 发布的正式版本。".to_string()
        })?;
    let url = Url::parse(raw).map_err(|_| "更新源地址无效，请检查发布构建的配置。".to_string())?;
    let https = url.scheme() == "https";
    // 调试构建可显式指定本机 HTTP 更新源验证流程；正式构建必须 HTTPS。
    let local_http = allow_insecure_http && url.scheme() == "http";
    if !https && !local_http {
        return Err("更新源地址必须使用 HTTPS。".to_string());
    }
    Ok(url)
}

/// 更新源在编译期写入：CI 根据 github.repository 注入，安装包不依赖运行时环境变量。
fn configured_update_endpoint() -> Result<Url, String> {
    parse_update_endpoint(
        option_env!("BILIMUSIC_UPDATER_ENDPOINT"),
        cfg!(debug_assertions),
    )
}

/// GitHub Release 的发布说明可直接出现在确认弹窗里；空白内容视为没有说明。
fn normalize_notes(notes: Option<&str>) -> Option<String> {
    notes
        .map(str::trim)
        .filter(|text| !text.is_empty())
        .map(str::to_string)
}

fn update_info(update: &Update) -> UpdateInfo {
    UpdateInfo {
        version: update.version.clone(),
        current_version: update.current_version.clone(),
        notes: normalize_notes(update.body.as_deref()),
    }
}

fn normalize_version(version: &str) -> &str {
    version
        .trim()
        .trim_start_matches(|character| character == 'v' || character == 'V')
}

fn versions_match(announced: &str, expected: &str) -> bool {
    normalize_version(announced) == normalize_version(expected)
}

fn describe_update_error(error: &UpdaterError) -> String {
    match error {
        UpdaterError::EmptyEndpoints => "当前构建未配置更新源。".to_string(),
        UpdaterError::Reqwest(cause) if cause.is_timeout() => {
            "连接更新服务器超时，请检查网络后重试。".to_string()
        }
        UpdaterError::Reqwest(cause) if cause.is_connect() => {
            "无法连接更新服务器，请检查网络或系统代理。".to_string()
        }
        UpdaterError::Reqwest(_) => "网络请求失败，请检查网络后重试。".to_string(),
        UpdaterError::ReleaseNotFound => "没有获取到可用的更新信息，请稍后重试。".to_string(),
        UpdaterError::TargetNotFound(_) | UpdaterError::TargetsNotFound(_) => {
            "最新版本暂未提供适用于当前设备的安装包。".to_string()
        }
        UpdaterError::UnsupportedOs | UpdaterError::UnsupportedArch => {
            "当前系统或架构暂不支持自动更新。".to_string()
        }
        UpdaterError::Network(_) => "下载更新包失败，请检查网络后重试。".to_string(),
        UpdaterError::Minisign(_)
        | UpdaterError::Base64(_)
        | UpdaterError::SignatureUtf8(_)
        | UpdaterError::SignedVersionMismatch { .. }
        | UpdaterError::MissingSignedVersion => "更新包签名校验失败，已中止安装。".to_string(),
        UpdaterError::Io(_) => "无法准备或启动安装程序，请稍后重试。".to_string(),
        other => format!("更新服务返回异常，请稍后重试。（{other}）"),
    }
}

fn build_updater(app: &AppHandle, timeout: Option<Duration>) -> Result<Updater, String> {
    let endpoint = configured_update_endpoint()?;
    let mut builder = app
        .updater_builder()
        .endpoints(vec![endpoint])
        .map_err(|error| describe_update_error(&error))?;
    if let Some(timeout) = timeout {
        builder = builder.timeout(timeout);
    }
    builder
        .build()
        .map_err(|error| describe_update_error(&error))
}

/// 检查 GitHub Releases 是否有比当前应用版本更高的发布；没有更新时返回 null。
#[tauri::command]
pub async fn check_for_update(app: AppHandle) -> Result<Option<UpdateInfo>, String> {
    if INSTALL_IN_PROGRESS.load(Ordering::Acquire) {
        return Err("正在更新，请等待完成。".to_string());
    }
    let updater = build_updater(&app, Some(CHECK_TIMEOUT))?;
    let update = updater
        .check()
        .await
        .map_err(|error| describe_update_error(&error))?;
    Ok(update.as_ref().map(update_info))
}

/// 用户确认后重新读取更新源并安装；若发布版本已变化则中止，让用户重新确认。
///
/// 下载期间每约 100ms 发送一次进度；下载完成后先通知前端进入校验/安装阶段。
/// Windows 由 NSIS 安装器退出旧进程并在安装后自动重启；其他桌面平台显式重启。
#[tauri::command]
pub async fn install_update(app: AppHandle, expected_version: String) -> Result<(), String> {
    let _guard = InstallGuard::acquire()?;
    let updater = build_updater(&app, None)?;
    let update = updater
        .check()
        .await
        .map_err(|error| describe_update_error(&error))?
        .ok_or_else(|| "当前已是最新版本，无需更新。".to_string())?;

    if !versions_match(&update.version, &expected_version) {
        return Err(format!(
            "可用版本已变为 {}，请关闭后重新检查更新。",
            update
                .version
                .trim_start_matches(|character| character == 'v' || character == 'V')
        ));
    }

    let downloaded = Arc::new(AtomicU64::new(0));
    let chunk_downloaded = Arc::clone(&downloaded);
    let finish_downloaded = Arc::clone(&downloaded);
    let chunk_app = app.clone();
    let finish_app = app.clone();
    let mut last_emitted: Option<Instant> = None;

    update
        .download_and_install(
            move |chunk_length, content_length| {
                let received = chunk_downloaded
                    .fetch_add(chunk_length as u64, Ordering::Relaxed)
                    .saturating_add(chunk_length as u64);
                let due = last_emitted.is_none_or(|instant| instant.elapsed() >= PROGRESS_INTERVAL);
                if due {
                    last_emitted = Some(Instant::now());
                    let _ = chunk_app.emit(
                        UPDATE_PROGRESS_EVENT,
                        UpdateProgressPayload {
                            stage: UpdateStage::Downloading,
                            downloaded_bytes: received,
                            total_bytes: content_length,
                        },
                    );
                }
            },
            move || {
                let _ = finish_app.emit(
                    UPDATE_PROGRESS_EVENT,
                    UpdateProgressPayload {
                        stage: UpdateStage::Installing,
                        downloaded_bytes: finish_downloaded.load(Ordering::Relaxed),
                        total_bytes: None,
                    },
                );
            },
        )
        .await
        .map_err(|error| describe_update_error(&error))?;

    // Windows 安装成功时 updater 已退出当前进程并由 NSIS `/R` 拉起新版，不会走到这里。
    #[cfg(not(windows))]
    app.restart();

    #[cfg(windows)]
    {
        app.request_restart();
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn endpoint_requires_configured_https_url() {
        assert!(parse_update_endpoint(None, false).is_err());
        assert!(parse_update_endpoint(Some("   "), false).is_err());
        assert!(parse_update_endpoint(Some("not a url"), false).is_err());
        assert!(
            parse_update_endpoint(
                Some("http://github.com/owner/repo/releases/latest/download/latest.json"),
                false
            )
            .is_err()
        );
        let https = parse_update_endpoint(
            Some("https://github.com/owner/repo/releases/latest/download/latest.json"),
            false,
        )
        .expect("HTTPS endpoint should be accepted");
        assert_eq!(https.scheme(), "https");
    }

    #[test]
    fn local_http_is_only_allowed_for_debug_verification() {
        let local = parse_update_endpoint(Some("http://127.0.0.1:8787/latest.json"), true)
            .expect("debug HTTP endpoint should be accepted");
        assert_eq!(local.host_str(), Some("127.0.0.1"));
        assert!(parse_update_endpoint(Some("file:///C:/latest.json"), true).is_err());
    }

    #[test]
    fn notes_trim_empty_and_keep_text() {
        assert_eq!(normalize_notes(None), None);
        assert_eq!(normalize_notes(Some("  \n\t")), None);
        assert_eq!(
            normalize_notes(Some(" \n新增更新流程\n修复问题 \n")),
            Some("新增更新流程\n修复问题".to_string())
        );
    }

    #[test]
    fn announced_version_must_match_confirmed_version() {
        assert!(versions_match("0.3.0", "0.3.0"));
        assert!(versions_match("v0.3.0", "0.3.0"));
        assert!(versions_match("0.3.0", " V0.3.0 "));
        assert!(!versions_match("0.3.1", "0.3.0"));
        assert!(!versions_match("0.3.0", ""));
    }

    #[test]
    fn install_guard_is_exclusive_and_releases_on_drop() {
        let guard = InstallGuard::acquire().expect("first acquire should succeed");
        assert!(InstallGuard::acquire().is_err());
        drop(guard);
        let guard = InstallGuard::acquire().expect("guard should release on drop");
        drop(guard);
    }

    #[test]
    fn common_errors_have_actionable_chinese_messages() {
        assert!(describe_update_error(&UpdaterError::ReleaseNotFound).contains("没有获取到"));
        assert!(describe_update_error(&UpdaterError::EmptyEndpoints).contains("未配置更新源"));
        assert!(describe_update_error(&UpdaterError::UnsupportedArch).contains("不支持自动更新"));
        assert!(
            describe_update_error(&UpdaterError::Network("502".into())).contains("下载更新包失败")
        );
    }
}
