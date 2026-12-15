// v1.3 ｜ 2026-12-06 ｜ B 站客户端入口；账号、搜索、播放、下载、收藏夹拆分到子模块

use reqwest::{
    Client, Url,
    cookie::{CookieStore, Jar},
    header::{ACCEPT, ACCEPT_LANGUAGE, ORIGIN, REFERER},
};
use std::{collections::BTreeMap, fs, path::PathBuf, sync::Arc, time::Duration};
use tokio::sync::{Mutex, OnceCell};

use crate::session_crypto;

pub(crate) mod auth;
pub(crate) mod download;
pub(crate) mod favorites;
mod models;
pub(crate) mod playback;
pub(crate) mod search;
pub(crate) mod share;
pub(crate) mod subtitles;
#[cfg(test)]
mod tests;
mod util;

use auth::{StoredCookie, restore_cookies};
use favorites::FavoriteCacheStore;
use util::{api_error_message, network_error};

const API_BASE: &str = "https://api.bilibili.com";
const WEB_BASE: &str = "https://www.bilibili.com/";
const USER_AGENT: &str = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const SEARCH_PAGE_SIZE: u32 = 20;
const FAVORITE_PAGE_SIZE: u32 = 20;
const FOLDER_STATS_CONCURRENCY: usize = 4;
const MUSIC_CANDIDATE_TARGET: usize = 12;
const LAST_FALLBACK_PAGE: u32 = 2;
const FAVORITE_CACHE_VERSION: u32 = 1;

pub struct BilibiliClient {
    client: Client,
    jar: Arc<Jar>,
    cookie_file: PathBuf,
    session_file: PathBuf,
    favorites_cache: Mutex<FavoriteCacheStore>,
    guest_ready: OnceCell<()>,
}

impl BilibiliClient {
    pub fn new(cookie_file: PathBuf) -> Result<Self, String> {
        let session_file = cookie_file.with_extension("bin");
        let older_cookie_file = cookie_file.with_file_name("bilibili-cookies.json");
        let jar = Arc::new(Jar::default());
        restore_cookies(
            &jar,
            &session_file,
            &[cookie_file.as_path(), older_cookie_file.as_path()],
        );
        let client = Client::builder()
            .cookie_provider(jar.clone())
            .user_agent(USER_AGENT)
            .connect_timeout(Duration::from_secs(10))
            .timeout(Duration::from_secs(20))
            .build()
            .map_err(|error| format!("无法初始化 B站网络客户端：{error}"))?;
        let favorites_cache_file = cookie_file.with_file_name("bilibili-favorites-cache.json");
        Ok(Self {
            client,
            jar,
            cookie_file,
            session_file,
            favorites_cache: Mutex::new(FavoriteCacheStore::load(favorites_cache_file)),
            guest_ready: OnceCell::new(),
        })
    }

    fn persist_cookies(&self) -> Result<(), String> {
        let mut cookies = BTreeMap::new();
        for url in [
            "https://api.bilibili.com/",
            "https://www.bilibili.com/",
            "https://passport.bilibili.com/",
        ] {
            let Ok(url) = Url::parse(url) else {
                continue;
            };
            let Some(header) = self.jar.cookies(&url) else {
                continue;
            };
            let Ok(value) = header.to_str() else {
                continue;
            };
            for pair in value.split("; ") {
                if let Some((name, value)) = pair.split_once('=')
                    && !name.is_empty()
                    && !value.is_empty()
                {
                    cookies.insert(name.to_string(), value.to_string());
                }
            }
        }

        let stored: Vec<StoredCookie> = cookies
            .into_iter()
            .map(|(name, value)| StoredCookie { name, value })
            .collect();
        let bytes = serde_json::to_vec_pretty(&stored)
            .map_err(|error| format!("无法序列化 B站登录 Cookie：{error}"))?;
        let sealed = session_crypto::seal(&bytes)?;
        if let Some(parent) = self.session_file.parent() {
            fs::create_dir_all(parent)
                .map_err(|error| format!("无法创建 B站登录信息目录：{error}"))?;
        }
        fs::write(&self.session_file, sealed)
            .map_err(|error| format!("无法保存 B站登录 Cookie：{error}"))?;
        if self.cookie_file != self.session_file && self.cookie_file.exists() {
            fs::remove_file(&self.cookie_file)
                .map_err(|error| format!("无法删除旧的明文 B站登录信息：{error}"))?;
        }
        Ok(())
    }

    fn clear_session(&self) -> Result<(), String> {
        const AUTH_COOKIES: &[&str] = &[
            "SESSDATA",
            "bili_jct",
            "DedeUserID",
            "DedeUserID__ckMd5",
            "sid",
        ];

        let Ok(url) = Url::parse("https://api.bilibili.com/") else {
            return Err("B站退出地址无效。".into());
        };
        for name in AUTH_COOKIES {
            self.jar.add_cookie_str(
                &format!(
                    "{name}=; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT; Domain=.bilibili.com; Path=/"
                ),
                &url,
            );
        }
        self.persist_cookies()
    }

    async fn ensure_guest(&self) -> Result<(), String> {
        self.guest_ready
            .get_or_try_init(|| async {
                let response = self
                    .client
                    .get(WEB_BASE)
                    .header(ACCEPT, "text/html,application/xhtml+xml")
                    .header(ACCEPT_LANGUAGE, "zh-CN,zh;q=0.9,en;q=0.8")
                    .send()
                    .await
                    .map_err(network_error)?;
                if !response.status().is_success() {
                    return Err(format!(
                        "B站访客握手失败（HTTP {}），请稍后再试。",
                        response.status()
                    ));
                }
                Ok::<(), String>(())
            })
            .await
            .map(|_| ())
    }

    async fn get_data<T: serde::de::DeserializeOwned>(&self, url: Url) -> Result<T, String> {
        self.ensure_guest().await?;
        let response = self
            .client
            .get(url)
            .header(ACCEPT, "application/json, text/plain, */*")
            .header(ACCEPT_LANGUAGE, "zh-CN,zh;q=0.9,en;q=0.8")
            .header(REFERER, WEB_BASE)
            .header(ORIGIN, "https://www.bilibili.com")
            .send()
            .await
            .map_err(network_error)?;

        let status = response.status();
        if !status.is_success() {
            return Err(match status.as_u16() {
                412 => "B站暂时限制了请求（HTTP 412），请稍后再试。".into(),
                429 => "请求太快了，请稍后再搜索。".into(),
                _ => format!("B站请求失败（HTTP {status}）。"),
            });
        }

        let body = response.bytes().await.map_err(network_error)?;
        let value: serde_json::Value =
            serde_json::from_slice(&body).map_err(|_| "B站返回了无法读取的数据。".to_string())?;
        let code = value["code"].as_i64().unwrap_or(-1);
        if code != 0 {
            let message = value["message"].as_str().unwrap_or("未知错误");
            return Err(api_error_message(code, message));
        }

        let data = value.get("data").cloned().unwrap_or_default();
        serde_json::from_value(data).map_err(|error| format!("B站响应解析失败：{error}"))
    }

    fn csrf_token(&self) -> Option<String> {
        let url = Url::parse("https://api.bilibili.com/").ok()?;
        let header = self.jar.cookies(&url)?;
        let value = header.to_str().ok()?;
        value.split("; ").find_map(|pair| {
            let (name, value) = pair.split_once('=')?;
            (name == "bili_jct" && !value.is_empty()).then(|| value.to_string())
        })
    }

    async fn post_form_data<T: serde::de::DeserializeOwned>(
        &self,
        url: Url,
        form: &[(&str, String)],
    ) -> Result<T, String> {
        self.ensure_guest().await?;
        let response = self
            .client
            .post(url)
            .header(ACCEPT, "application/json, text/plain, */*")
            .header(ACCEPT_LANGUAGE, "zh-CN,zh;q=0.9,en;q=0.8")
            .header(REFERER, WEB_BASE)
            .header(ORIGIN, "https://www.bilibili.com")
            .form(form)
            .send()
            .await
            .map_err(network_error)?;

        let status = response.status();
        if !status.is_success() {
            return Err(match status.as_u16() {
                412 => "B站暂时限制了请求（HTTP 412），请稍后再试。".into(),
                429 => "请求太快了，请稍后再试。".into(),
                _ => format!("B站请求失败（HTTP {status}）。"),
            });
        }

        let body = response.bytes().await.map_err(network_error)?;
        let value: serde_json::Value =
            serde_json::from_slice(&body).map_err(|_| "B站返回了无法读取的数据。".to_string())?;
        let code = value["code"].as_i64().unwrap_or(-1);
        if code != 0 {
            let message = value["message"].as_str().unwrap_or("未知错误");
            return Err(api_error_message(code, message));
        }

        let data = value.get("data").cloned().unwrap_or_default();
        serde_json::from_value(data).map_err(|error| format!("B站响应解析失败：{error}"))
    }

    async fn post_form(&self, url: Url, form: &[(&str, String)]) -> Result<(), String> {
        self.post_form_data::<serde_json::Value>(url, form)
            .await
            .map(|_| ())
    }
}
