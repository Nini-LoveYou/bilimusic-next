use crate::{
    audio_convert,
    downloads::{self, DownloadProgress, DownloadStage},
    local_media::LocalMedia,
    session_crypto,
};
use futures_util::{StreamExt, future::join_all};
use reqwest::{
    Client, StatusCode, Url,
    cookie::{CookieStore, Jar},
    header::{ACCEPT, ACCEPT_ENCODING, ACCEPT_LANGUAGE, CONTENT_RANGE, ORIGIN, RANGE, REFERER},
};
use serde::{Deserialize, Serialize};
use std::{
    collections::{BTreeMap, HashSet},
    fs,
    path::{Path, PathBuf},
    sync::Arc,
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};
use tokio::{
    io::AsyncWriteExt,
    sync::{Mutex, OnceCell},
};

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

    async fn login_qr(&self) -> Result<BiliLoginQr, String> {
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

    async fn poll_login(&self, qrcode_key: &str) -> Result<BiliLoginPoll, String> {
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

    async fn account(&self) -> Result<BiliAccount, String> {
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

    fn logout(&self) -> Result<(), String> {
        self.clear_session()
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

    async fn search(
        &self,
        keyword: &str,
        page: u32,
        music_only: bool,
    ) -> Result<BiliSearchPage, String> {
        let keyword = keyword.trim();
        if keyword.is_empty() {
            return Err("请输入要搜索的歌曲或 UP 主。".into());
        }
        if keyword.chars().count() > 100 {
            return Err("搜索关键词太长了。".into());
        }

        let page = page.max(1);
        let mut data = self.search_page(keyword, page).await?;
        let total = data.total;
        let response_page = data.page.max(1);

        if !music_only {
            let items = data
                .result
                .unwrap_or_default()
                .into_iter()
                .filter(|item| valid_bvid(&item.bvid))
                .map(to_search_item)
                .collect();
            return Ok(BiliSearchPage {
                items,
                page: response_page,
                total,
            });
        }

        let mut candidates = data.result.take().unwrap_or_default();
        if page == 1 {
            let mut next_page = 2;
            while next_page <= LAST_FALLBACK_PAGE {
                let music_count = candidates
                    .iter()
                    .filter(|item| valid_bvid(&item.bvid) && is_music_search_result(item))
                    .count();
                if music_count >= MUSIC_CANDIDATE_TARGET {
                    break;
                }
                let Ok(next) = self.search_page(keyword, next_page).await else {
                    break;
                };
                let next_items = next.result.unwrap_or_default();
                let has_more = !next_items.is_empty();
                candidates.extend(next_items);
                if !has_more {
                    break;
                }
                next_page += 1;
            }
        }

        let mut seen = HashSet::new();
        let items = candidates
            .into_iter()
            .filter(|item| valid_bvid(&item.bvid) && is_music_search_result(item))
            .filter(|item| seen.insert(item.bvid.clone()))
            .map(to_search_item)
            .collect();
        let mut items = rerank_music_results(keyword, items);
        items.truncate(SEARCH_PAGE_SIZE as usize);

        Ok(BiliSearchPage {
            items,
            page: response_page,
            total,
        })
    }

    async fn search_page(&self, keyword: &str, page: u32) -> Result<SearchData, String> {
        let mut url = Url::parse(&format!("{API_BASE}/x/web-interface/search/type"))
            .map_err(|_| "搜索地址无效。".to_string())?;
        url.query_pairs_mut()
            .append_pair("search_type", "video")
            .append_pair("keyword", keyword)
            .append_pair("page", &page.max(1).to_string())
            .append_pair("pagesize", &SEARCH_PAGE_SIZE.to_string());
        self.get_data(url).await
    }

    async fn video_parts(&self, bvid: &str) -> Result<BiliVideo, String> {
        if !valid_bvid(bvid) {
            return Err("视频编号无效。".into());
        }
        let mut url = Url::parse(&format!("{API_BASE}/x/web-interface/view"))
            .map_err(|_| "视频地址无效。".to_string())?;
        url.query_pairs_mut().append_pair("bvid", bvid);
        let detail: DetailData = self.get_data(url).await?;

        let parts: Vec<BiliPart> = detail
            .pages
            .unwrap_or_default()
            .into_iter()
            .map(|part| BiliPart {
                cid: part.cid,
                page: part.page,
                title: if part.part.trim().is_empty() {
                    detail.title.clone()
                } else {
                    part.part
                },
                duration_seconds: part.duration,
            })
            .collect();
        if parts.is_empty() {
            return Err("这个视频没有可播放的分 P。".into());
        }

        Ok(BiliVideo {
            bvid: detail.bvid,
            aid: detail.aid,
            title: clean_html(&detail.title),
            artist: detail.owner.name,
            cover_url: normalize_cover_url(&detail.pic),
            source_cover_url: normalize_cover_url(&detail.pic),
            description: clean_html(detail.desc.as_deref().unwrap_or_default()),
            play_count: detail.stat.and_then(|stat| stat.view).unwrap_or(0),
            parts,
        })
    }

    async fn audio_source(
        &self,
        bvid: &str,
        cid: i64,
        requested_quality: u32,
    ) -> Result<SelectedAudio, String> {
        if !valid_bvid(bvid) || cid <= 0 {
            return Err("音频来源参数无效。".into());
        }
        let mut url = Url::parse(&format!("{API_BASE}/x/player/playurl"))
            .map_err(|_| "播放地址无效。".to_string())?;
        url.query_pairs_mut()
            .append_pair("bvid", bvid)
            .append_pair("cid", &cid.to_string())
            .append_pair("qn", "120")
            .append_pair("voice_balance", "1")
            .append_pair("fnver", "0")
            .append_pair("fnval", "4048")
            .append_pair("fourk", "1");
        let play: PlayData = self.get_data(url).await?;
        select_audio(&play, requested_quality).ok_or_else(|| "这个视频没有可用的音频流。".into())
    }

    async fn cached_favorite_folders(&self, mid: u64) -> Option<BiliFavoriteFoldersCache> {
        if mid == 0 {
            return None;
        }
        self.favorites_cache.lock().await.folders(mid)
    }

    async fn cached_favorite_page(
        &self,
        media_id: i64,
        page: u32,
        page_size: u32,
        order: &str,
    ) -> Option<BiliFavoritePageCache> {
        if media_id <= 0 {
            return None;
        }
        self.favorites_cache
            .lock()
            .await
            .page(media_id, page, page_size, order)
    }

    async fn store_favorite_folders(&self, mid: u64, folders: &[BiliFavoriteFolder]) {
        if mid == 0 {
            return;
        }
        let mut cache = self.favorites_cache.lock().await;
        cache.store_folders(mid, folders, unix_millis());
        cache.persist();
    }

    async fn store_favorite_page(&self, page: &BiliFavoritePage, order: &str) {
        let mut cache = self.favorites_cache.lock().await;
        cache.store_page(page, order, unix_millis());
        cache.persist();
    }

    async fn invalidate_favorite_folder_lists(&self) {
        let mut cache = self.favorites_cache.lock().await;
        cache.invalidate_folder_lists();
        cache.persist();
    }

    async fn invalidate_favorite_media(&self, media_id: i64) {
        let mut cache = self.favorites_cache.lock().await;
        cache.invalidate_folder_lists();
        cache.invalidate_pages(media_id);
        cache.persist();
    }

    async fn favorite_folders(&self) -> Result<Vec<BiliFavoriteFolder>, String> {
        let account = self.account().await?;
        if !account.is_logged_in {
            return Err("请先登录 B站账号，再读取收藏夹。".into());
        }

        let mut folders = Vec::new();
        let mut page = 1;
        loop {
            let mut url = Url::parse(&format!("{API_BASE}/x/v3/fav/folder/created/list"))
                .map_err(|_| "B站收藏夹地址无效。".to_string())?;
            url.query_pairs_mut()
                .append_pair("up_mid", &account.mid.to_string())
                .append_pair("pn", &page.to_string())
                .append_pair("ps", "50");
            let data: FavoriteFolderListData = self.get_data(url).await?;
            let has_more = data.has_more;
            folders.extend(data.list.into_iter().filter_map(|folder| {
                if folder.id <= 0 || folder.title.trim().is_empty() {
                    return None;
                }
                Some(BiliFavoriteFolder {
                    id: folder.id,
                    title: clean_html(&folder.title),
                    cover_url: normalize_cover_url(&folder.cover),
                    source_cover_url: normalize_cover_url(&folder.cover),
                    media_count: folder.media_count,
                    play_count: 0,
                })
            }));
            if !has_more || page >= 10 {
                break;
            }
            page += 1;
        }

        let mut index = 0;
        while index < folders.len() {
            let end = (index + FOLDER_STATS_CONCURRENCY).min(folders.len());
            let ids = folders[index..end]
                .iter()
                .map(|folder| folder.id)
                .collect::<Vec<_>>();
            let counts = join_all(
                ids.into_iter()
                    .map(|media_id| self.favorite_folder_play_count(media_id)),
            )
            .await;
            for (folder, count) in folders[index..end].iter_mut().zip(counts) {
                folder.play_count = count.unwrap_or(0);
            }
            index = end;
        }
        self.store_favorite_folders(account.mid, &folders).await;
        Ok(folders)
    }

    async fn favorite_folder_play_count(&self, media_id: i64) -> Result<u64, String> {
        if media_id <= 0 {
            return Err("收藏夹编号无效。".into());
        }
        let mut url = Url::parse(&format!("{API_BASE}/x/v3/fav/folder/info"))
            .map_err(|_| "B站收藏夹地址无效。".to_string())?;
        url.query_pairs_mut()
            .append_pair("media_id", &media_id.to_string());
        let data: FavoriteFolderInfo = self.get_data(url).await?;
        Ok(data.cnt_info.map(|counts| counts.play).unwrap_or(0))
    }

    async fn favorite_items(
        &self,
        media_id: i64,
        page: u32,
        page_size: u32,
        order: &str,
    ) -> Result<BiliFavoritePage, String> {
        if media_id <= 0 {
            return Err("收藏夹编号无效。".into());
        }
        let page = page.max(1);
        let page_size = page_size.clamp(1, FAVORITE_PAGE_SIZE);
        let order = favorite_order(order);
        let mut url = Url::parse(&format!("{API_BASE}/x/v3/fav/resource/list"))
            .map_err(|_| "B站收藏夹内容地址无效。".to_string())?;
        url.query_pairs_mut()
            .append_pair("media_id", &media_id.to_string())
            .append_pair("pn", &page.to_string())
            .append_pair("ps", &page_size.to_string())
            .append_pair("keyword", "")
            .append_pair("order", order)
            .append_pair("type", "0")
            .append_pair("tid", "0")
            .append_pair("platform", "web");
        let data: FavoriteResourceData = self.get_data(url).await?;
        let info = data
            .info
            .ok_or_else(|| "这个收藏夹不存在，或者当前账号没有访问权限。".to_string())?;
        let play_count = info
            .cnt_info
            .as_ref()
            .map(|counts| counts.play)
            .unwrap_or(0);
        let items = data
            .medias
            .unwrap_or_default()
            .into_iter()
            .filter(|media| valid_bvid(&media.bvid))
            .map(|media| BiliFavoriteMedia {
                aid: media.id,
                bvid: media.bvid,
                title: clean_html(&media.title),
                artist: media.upper.map(|upper| upper.name).unwrap_or_default(),
                cover_url: normalize_cover_url(&media.cover),
                source_cover_url: normalize_cover_url(&media.cover),
                duration_seconds: media.duration,
                part_count: media.page,
                first_cid: media
                    .ugc
                    .and_then(|ugc| (ugc.first_cid > 0).then_some(ugc.first_cid)),
                description: clean_html(&media.intro),
            })
            .collect();

        let result = BiliFavoritePage {
            folder_id: info.id,
            folder_title: clean_html(&info.title),
            media_count: info.media_count,
            play_count,
            page,
            page_size,
            has_more: data.has_more,
            items,
        };
        self.store_favorite_page(&result, order).await;
        Ok(result)
    }

    async fn add_favorite(&self, bvid: &str, media_id: i64) -> Result<(), String> {
        if !valid_bvid(bvid) {
            return Err("视频编号无效。".into());
        }
        if media_id <= 0 {
            return Err("收藏夹编号无效。".into());
        }
        let csrf = self
            .csrf_token()
            .ok_or_else(|| "请先登录 B站账号，再加入收藏夹。".to_string())?;
        let video = self.video_parts(bvid).await?;
        let url = Url::parse(&format!("{API_BASE}/x/v3/fav/resource/deal"))
            .map_err(|_| "B站收藏夹地址无效。".to_string())?;
        let form = vec![
            ("rid", video.aid.to_string()),
            ("type", "2".into()),
            ("add_media_ids", media_id.to_string()),
            ("del_media_ids", String::new()),
            ("csrf", csrf),
            ("platform", "web".into()),
        ];
        self.post_form(url, &form).await?;
        self.invalidate_favorite_media(media_id).await;
        Ok(())
    }

    async fn create_favorite_folder(
        &self,
        title: &str,
        intro: &str,
        private: bool,
    ) -> Result<BiliFavoriteFolder, String> {
        let title = title.trim();
        let intro = intro.trim();
        if title.is_empty() {
            return Err("收藏夹名称不能为空。".into());
        }
        if title.chars().count() > 20 {
            return Err("收藏夹名称不能超过 20 个字。".into());
        }
        if intro.chars().count() > 200 {
            return Err("收藏夹简介不能超过 200 个字。".into());
        }
        let csrf = self
            .csrf_token()
            .ok_or_else(|| "请先登录 B站账号，再新建收藏夹。".to_string())?;
        let url = Url::parse(&format!("{API_BASE}/x/v3/fav/folder/add"))
            .map_err(|_| "B站收藏夹地址无效。".to_string())?;
        let form = vec![
            ("title", title.to_string()),
            ("intro", intro.to_string()),
            ("privacy", if private { "1" } else { "0" }.to_string()),
            ("cover", String::new()),
            ("csrf", csrf),
            ("platform", "web".into()),
        ];
        let created: CreatedFavoriteFolder = self.post_form_data(url, &form).await?;
        if created.id <= 0 {
            return Err("B站没有返回新收藏夹编号。".into());
        }
        self.invalidate_favorite_folder_lists().await;
        Ok(BiliFavoriteFolder {
            id: created.id,
            title: clean_html(title),
            cover_url: String::new(),
            source_cover_url: String::new(),
            media_count: 0,
            play_count: 0,
        })
    }

    async fn delete_favorite_folder(&self, media_id: i64) -> Result<(), String> {
        if media_id <= 0 {
            return Err("收藏夹编号无效。".into());
        }
        let csrf = self
            .csrf_token()
            .ok_or_else(|| "请先登录 B站账号，再删除收藏夹。".to_string())?;
        let url = Url::parse(&format!("{API_BASE}/x/v3/fav/folder/del"))
            .map_err(|_| "B站收藏夹地址无效。".to_string())?;
        let form = vec![
            ("media_ids", media_id.to_string()),
            ("csrf", csrf),
            ("platform", "web".into()),
        ];
        self.post_form(url, &form).await?;
        self.invalidate_favorite_media(media_id).await;
        Ok(())
    }

    async fn remove_favorite_items(&self, media_id: i64, aids: &[i64]) -> Result<(), String> {
        if media_id <= 0 {
            return Err("收藏夹编号无效。".into());
        }
        let mut seen = HashSet::new();
        let resources = aids
            .iter()
            .copied()
            .filter(|aid| *aid > 0 && seen.insert(*aid))
            .map(|aid| format!("{aid}:2"))
            .collect::<Vec<_>>();
        if resources.is_empty() {
            return Err("没有可移除的收藏视频。".into());
        }
        if resources.len() > 100 {
            return Err("一次最多移除 100 个收藏视频。".into());
        }
        let csrf = self
            .csrf_token()
            .ok_or_else(|| "请先登录 B站账号，再移除收藏视频。".to_string())?;
        let url = Url::parse(&format!("{API_BASE}/x/v3/fav/resource/batch-del"))
            .map_err(|_| "B站收藏夹内容地址无效。".to_string())?;
        let form = vec![
            ("media_id", media_id.to_string()),
            ("resources", resources.join(",")),
            ("csrf", csrf),
            ("platform", "web".into()),
        ];
        self.post_form(url, &form).await?;
        self.invalidate_favorite_media(media_id).await;
        Ok(())
    }
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BiliSearchPage {
    pub items: Vec<BiliSearchItem>,
    pub page: u32,
    pub total: u64,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BiliSearchItem {
    pub bvid: String,
    pub title: String,
    pub artist: String,
    pub cover_url: String,
    pub source_cover_url: String,
    pub duration_seconds: u64,
    pub play_count: u64,
    pub description: String,
    pub category: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BiliVideo {
    pub bvid: String,
    pub aid: i64,
    pub title: String,
    pub artist: String,
    pub cover_url: String,
    pub source_cover_url: String,
    pub description: String,
    pub play_count: u64,
    pub parts: Vec<BiliPart>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BiliPart {
    pub cid: i64,
    pub page: u32,
    pub title: String,
    pub duration_seconds: u64,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BiliPlayback {
    pub stream_url: String,
    pub requested_quality_id: u32,
    pub quality_id: u32,
    pub quality_label: String,
    pub bandwidth: u64,
    pub mime_type: String,
    pub lossless: bool,
    pub fallback: bool,
    pub fallback_message: String,
    pub options: Vec<BiliAudioOption>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BiliDownload {
    pub file_name: String,
    pub quality_label: String,
    pub format: String,
    pub cover_embedded: bool,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BiliAudioOption {
    pub id: u32,
    pub label: String,
    pub lossless: bool,
    pub bandwidth: u64,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BiliLoginQr {
    pub url: String,
    pub qrcode_key: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BiliLoginPoll {
    pub status: String,
    pub message: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BiliAccount {
    pub is_logged_in: bool,
    pub mid: u64,
    pub name: String,
    pub avatar_url: String,
    pub level: u8,
    pub vip_status: u8,
    pub vip_type: u8,
    pub vip_label: String,
    pub is_senior_member: u8,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BiliFavoriteFolder {
    pub id: i64,
    pub title: String,
    pub cover_url: String,
    pub source_cover_url: String,
    pub media_count: u64,
    pub play_count: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BiliFavoriteMedia {
    pub aid: i64,
    pub bvid: String,
    pub title: String,
    pub artist: String,
    pub cover_url: String,
    pub source_cover_url: String,
    pub duration_seconds: u64,
    pub part_count: u32,
    pub first_cid: Option<i64>,
    pub description: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BiliFavoritePage {
    pub folder_id: i64,
    pub folder_title: String,
    pub media_count: u64,
    pub play_count: u64,
    pub page: u32,
    pub page_size: u32,
    pub has_more: bool,
    pub items: Vec<BiliFavoriteMedia>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BiliFavoriteFoldersCache {
    pub folders: Vec<BiliFavoriteFolder>,
    pub cached_at: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BiliFavoritePageCache {
    pub page: BiliFavoritePage,
    pub cached_at: u64,
}

impl BiliAccount {
    fn logged_out() -> Self {
        Self {
            is_logged_in: false,
            mid: 0,
            name: String::new(),
            avatar_url: String::new(),
            level: 0,
            vip_status: 0,
            vip_type: 0,
            vip_label: String::new(),
            is_senior_member: 0,
        }
    }
}

#[tauri::command]
pub async fn search_bilibili(
    client: tauri::State<'_, BilibiliClient>,
    media: tauri::State<'_, LocalMedia>,
    keyword: String,
    page: Option<u32>,
    music_only: Option<bool>,
) -> Result<BiliSearchPage, String> {
    let mut result = client
        .search(&keyword, page.unwrap_or(1), music_only.unwrap_or(true))
        .await?;
    for item in &mut result.items {
        if item.cover_url.is_empty() {
            continue;
        }
        if let Ok(cover_url) =
            media.register_remote(vec![item.cover_url.clone()], "image/jpeg".into())
        {
            item.cover_url = cover_url;
        }
    }
    Ok(result)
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

#[tauri::command]
pub async fn get_bilibili_parts(
    client: tauri::State<'_, BilibiliClient>,
    media: tauri::State<'_, LocalMedia>,
    bvid: String,
) -> Result<BiliVideo, String> {
    let mut video = client.video_parts(&bvid).await?;
    if !video.cover_url.is_empty()
        && let Ok(cover_url) =
            media.register_remote(vec![video.cover_url.clone()], "image/jpeg".into())
    {
        video.cover_url = cover_url;
    }
    Ok(video)
}

#[tauri::command]
pub async fn get_bilibili_playback(
    client: tauri::State<'_, BilibiliClient>,
    media: tauri::State<'_, LocalMedia>,
    bvid: String,
    cid: i64,
    quality_id: Option<u32>,
) -> Result<BiliPlayback, String> {
    let source = client
        .audio_source(&bvid, cid, quality_id.unwrap_or(0))
        .await?;
    let stream_url = media.register_remote(source.urls.clone(), source.mime_type.clone())?;
    Ok(BiliPlayback {
        stream_url,
        requested_quality_id: source.requested_quality_id,
        quality_id: source.quality_id,
        quality_label: source.quality_label,
        bandwidth: source.bandwidth,
        mime_type: source.mime_type,
        lossless: source.lossless,
        fallback: source.fallback,
        fallback_message: source.fallback_message,
        options: source.options,
    })
}

#[tauri::command]
pub async fn download_bilibili_audio(
    app: tauri::AppHandle,
    client: tauri::State<'_, BilibiliClient>,
    bvid: String,
    cid: i64,
    quality_id: Option<u32>,
    title: String,
    artist: String,
    cover_url: Option<String>,
    album: Option<String>,
    download_id: Option<String>,
    expected_total_bytes: Option<u64>,
) -> Result<BiliDownload, String> {
    let task_id = download_id
        .map(|value| value.trim().to_owned())
        .filter(|value| !value.is_empty() && value.len() <= 128)
        .unwrap_or_else(|| uuid::Uuid::new_v4().to_string());
    let title = title.trim().to_owned();
    let artist = artist.trim().to_owned();
    let task_title = if title.is_empty() {
        bvid.clone()
    } else {
        title.clone()
    };
    let display_name = downloads::clean_bilibili_download_name(&title, &artist);
    downloads::emit_download_progress(
        &app,
        DownloadProgress::new(&task_id, &task_title, DownloadStage::Downloading)
            .with_message("正在获取音频地址"),
    );

    let mut temporary_paths = None;
    let mut temporary_file_name = None;
    let mut keep_temporary_source = true;
    let mut reported_downloaded_bytes = 0_u64;
    let mut reported_total_bytes = None;
    let result = async {
        let source = client
            .audio_source(&bvid, cid, quality_id.unwrap_or(0))
            .await?;
        let source_extension = audio_download_extension(&source.mime_type);
        let output_extension = if source.lossless { "flac" } else { "mp3" };
        let requested_name = if title.is_empty() {
            bvid.clone()
        } else {
            let clean_name = display_name.file_stem();
            if clean_name.trim().is_empty() {
                bvid.clone()
            } else {
                clean_name
            }
        };
        let stem = downloads::sanitize_file_stem(&requested_name, &bvid);
        let directory = downloads::download_directory(&app)?;
        let target = downloads::unique_download_path(&directory, &stem, output_extension);
        let temporary_prefix = format!(".bilimusic-{:x}", md5::compute(task_id.as_bytes()));
        let temporary_source =
            directory.join(format!("{temporary_prefix}.part.{source_extension}"));
        let temporary_flac = directory.join(format!("{temporary_prefix}.tmp.flac"));
        let temporary_mp3 = directory.join(format!("{temporary_prefix}.tmp.mp3"));
        let temporary_source_name = temporary_source
            .file_name()
            .and_then(|value| value.to_str())
            .ok_or_else(|| "无法生成下载临时文件名。".to_string())?
            .to_owned();
        temporary_file_name = Some(temporary_source_name.clone());
        temporary_paths = Some((
            temporary_source.clone(),
            temporary_flac.clone(),
            temporary_mp3.clone(),
        ));

        let mut last_error = String::new();
        let mut downloaded = false;
        let mut last_total_bytes = None;
        for (index, url) in source.urls.iter().enumerate() {
            let resume_from = tokio::fs::metadata(&temporary_source)
                .await
                .map(|metadata| metadata.len())
                .unwrap_or(0);
            last_total_bytes = None;
            let attempt = download_audio_url(
                &client.client,
                url,
                &temporary_source,
                resume_from,
                expected_total_bytes,
                |downloaded_bytes, total_bytes, speed_bytes_per_second| {
                    last_total_bytes = total_bytes;
                    reported_downloaded_bytes = downloaded_bytes;
                    reported_total_bytes = total_bytes;
                    downloads::emit_download_progress(
                        &app,
                        DownloadProgress::new(&task_id, &task_title, DownloadStage::Downloading)
                            .with_download_stats(
                                downloaded_bytes,
                                total_bytes,
                                Some(speed_bytes_per_second),
                            )
                            .with_message(if resume_from > 0 {
                                "正在从断点继续下载"
                            } else {
                                "正在下载音频流"
                            })
                            .with_temporary_file(temporary_source_name.clone()),
                    );
                },
            )
            .await;
            match attempt {
                Ok(()) => {
                    downloaded = true;
                    last_error.clear();
                    break;
                }
                Err(error) => {
                    last_error = error;
                    if index + 1 < source.urls.len() {
                        downloads::emit_download_progress(
                            &app,
                            DownloadProgress::new(
                                &task_id,
                                &task_title,
                                DownloadStage::Downloading,
                            )
                            .with_message(if resume_from > 0 {
                                "下载线路不可用，正在续传"
                            } else {
                                "下载线路不可用，正在重试"
                            })
                            .with_temporary_file(temporary_source_name.clone()),
                        );
                    }
                }
            }
        }
        if !downloaded {
            return Err(if last_error.is_empty() {
                "B站没有返回可下载的音频流。".into()
            } else {
                format!("下载 B站音频失败：{last_error}")
            });
        }
        keep_temporary_source = false;

        let downloaded_size = tokio::fs::metadata(&temporary_source)
            .await
            .map_err(|error| format!("读取下载文件大小失败：{error}"))?
            .len();
        downloads::emit_download_progress(
            &app,
            DownloadProgress::new(&task_id, &task_title, DownloadStage::Transcoding)
                .with_download_stats(downloaded_size, last_total_bytes, None)
                .with_message(if source.lossless {
                    "正在整理 FLAC 无损音频"
                } else {
                    "正在转码为 MP3 320K"
                })
                .with_temporary_file(temporary_source_name.clone()),
        );

        let (processed_path, _extracted) = if source.lossless {
            let input = temporary_source.clone();
            let flac_output = temporary_flac.clone();
            tauri::async_runtime::spawn_blocking(move || {
                if audio_convert::is_native_flac(&input)? {
                    Ok::<_, String>((input, false))
                } else {
                    audio_convert::extract_flac_from_mp4(&input, &flac_output)?;
                    Ok((flac_output, true))
                }
            })
            .await
            .map_err(|error| format!("FLAC 整理任务失败：{error}"))??
        } else {
            let input = temporary_source.clone();
            let output = temporary_mp3.clone();
            tauri::async_runtime::spawn_blocking(move || {
                audio_convert::transcode_to_mp3(&input, &output)?;
                Ok::<_, String>((output, false))
            })
            .await
            .map_err(|error| format!("MP3 转码任务失败：{error}"))??
        };

        downloads::emit_download_progress(
            &app,
            DownloadProgress::new(&task_id, &task_title, DownloadStage::Embedding)
                .with_download_stats(downloaded_size, last_total_bytes, None)
                .with_message("正在获取并嵌入封面")
                .with_temporary_file(temporary_source_name.clone()),
        );

        let mut cover_warning = None;
        let mut cover_url = cover_url
            .as_deref()
            .map(str::trim)
            .filter(|value| !value.is_empty())
            .map(str::to_owned);
        if cover_url.is_none() {
            match client.video_parts(&bvid).await {
                Ok(video) if !video.source_cover_url.is_empty() => {
                    cover_url = Some(video.source_cover_url);
                }
                Ok(_) => {}
                Err(error) => {
                    cover_warning = Some(format!("无法获取封面信息：{error}"));
                }
            }
        }
        let cover = match cover_url.as_deref() {
            Some(url) => match download_cover_url(&client.client, url).await {
                Ok(data) => match audio_convert::square_cover_jpeg(&data) {
                    Ok(cover) => Some(cover),
                    Err(error) => {
                        cover_warning = Some(format!("封面处理失败：{error}"));
                        None
                    }
                },
                Err(error) => {
                    cover_warning = Some(format!("封面下载失败：{error}"));
                    None
                }
            },
            None => {
                cover_warning.get_or_insert_with(|| "没有找到可用的封面。".into());
                None
            }
        };

        let tag_path = processed_path.clone();
        let tag_title = if display_name.title.trim().is_empty() {
            title.clone()
        } else {
            display_name.title.clone()
        };
        let tag_artist = if display_name.artist.trim().is_empty() {
            artist.clone()
        } else {
            display_name.artist.clone()
        };
        let tag_album = album.clone();
        let tag_cover = cover.clone();
        let tag_result = tauri::async_runtime::spawn_blocking(move || {
            write_download_tags(
                &tag_path,
                &tag_title,
                &tag_artist,
                tag_album.as_deref(),
                tag_cover.as_deref(),
            )
        })
        .await
        .map_err(|error| format!("封面嵌入任务失败：{error}"))?;

        tokio::fs::rename(&processed_path, &target)
            .await
            .map_err(|error| format!("保存下载歌曲失败：{error}"))?;
        let _ = downloads::mark_download_visible(&app, &target);
        let _ = tokio::fs::remove_file(&temporary_source).await;
        let _ = tokio::fs::remove_file(&temporary_flac).await;
        let _ = tokio::fs::remove_file(&temporary_mp3).await;

        let (format, quality_label) = if source.lossless {
            ("FLAC".to_string(), "FLAC 无损".to_string())
        } else {
            (
                "MP3".to_string(),
                format!("MP3 {}K", audio_convert::MP3_BITRATE_KBPS),
            )
        };
        let mut warnings = Vec::new();
        if let Some(warning) = cover_warning {
            warnings.push(warning);
        }
        if let Some(warning) = tag_result.warning {
            warnings.push(warning);
        }
        let warning = (!warnings.is_empty()).then(|| warnings.join("；"));
        let download = BiliDownload {
            file_name: target
                .file_name()
                .and_then(|value| value.to_str())
                .unwrap_or(&bvid)
                .to_owned(),
            quality_label,
            format,
            cover_embedded: tag_result.cover_embedded,
        };
        let final_size = tokio::fs::metadata(&target)
            .await
            .map_err(|error| format!("读取下载歌曲大小失败：{error}"))?
            .len();
        Ok::<_, String>((download, warning, final_size))
    }
    .await;

    if result.is_err()
        && let Some((temporary_source, temporary_flac, temporary_mp3)) = &temporary_paths
    {
        if !keep_temporary_source {
            let _ = tokio::fs::remove_file(temporary_source).await;
        }
        let _ = tokio::fs::remove_file(temporary_flac).await;
        let _ = tokio::fs::remove_file(temporary_mp3).await;
    }
    match result {
        Ok((download, warning, final_size)) => {
            let message = warning.unwrap_or_else(|| "已保存到下载目录".into());
            let progress = DownloadProgress::new(&task_id, &task_title, DownloadStage::Completed)
                .with_download_stats(final_size, Some(final_size), None)
                .with_output(
                    &download.file_name,
                    &download.format,
                    &download.quality_label,
                    download.cover_embedded,
                )
                .with_message(message);
            downloads::emit_download_progress(&app, progress);
            Ok(download)
        }
        Err(error) => {
            let mut progress = DownloadProgress::new(&task_id, &task_title, DownloadStage::Failed)
                .with_download_stats(reported_downloaded_bytes, reported_total_bytes, None)
                .with_error(&error)
                .with_message("下载失败");
            if keep_temporary_source && let Some(file_name) = temporary_file_name.clone() {
                progress = progress.with_temporary_file(file_name);
            }
            downloads::emit_download_progress(&app, progress);
            Err(error)
        }
    }
}

struct DownloadTagResult {
    cover_embedded: bool,
    warning: Option<String>,
}

fn write_download_tags(
    path: &Path,
    title: &str,
    artist: &str,
    album: Option<&str>,
    cover: Option<&[u8]>,
) -> DownloadTagResult {
    match audio_convert::write_audio_tags(path, title, artist, album, cover) {
        Ok(cover_embedded) => DownloadTagResult {
            cover_embedded,
            warning: None,
        },
        Err(error) => {
            eprintln!("写入下载歌曲标签失败：{error}");
            DownloadTagResult {
                cover_embedded: false,
                warning: Some(format!("标签写入失败：{error}")),
            }
        }
    }
}

async fn download_cover_url(client: &Client, url: &str) -> Result<Vec<u8>, String> {
    let parsed = Url::parse(url).map_err(|_| "封面地址无效。".to_string())?;
    if parsed.scheme() != "https" {
        return Err("封面地址必须使用 HTTPS。".into());
    }
    let host = parsed
        .host_str()
        .ok_or_else(|| "封面地址缺少主机名。".to_string())?;
    if !is_allowed_cover_host(host) {
        return Err("封面地址不在 B站图片域名内。".into());
    }
    let response = client
        .get(parsed)
        .header(REFERER, WEB_BASE)
        .header(ORIGIN, "https://www.bilibili.com")
        .header(ACCEPT, "image/jpeg,image/png,image/webp,image/*;q=0.8")
        .timeout(Duration::from_secs(30))
        .send()
        .await
        .map_err(|error| format!("下载封面失败：{error}"))?;
    if !response.status().is_success() {
        return Err(format!("下载封面失败：HTTP {}", response.status()));
    }
    if response
        .content_length()
        .is_some_and(|length| length > 20 * 1024 * 1024)
    {
        return Err("封面图片超过 20 MB 限制。".into());
    }
    let data = response
        .bytes()
        .await
        .map_err(|error| format!("读取封面失败：{error}"))?;
    if data.is_empty() || data.len() > 20 * 1024 * 1024 {
        return Err("封面图片为空或超过 20 MB 限制。".into());
    }
    Ok(data.to_vec())
}

fn is_allowed_cover_host(host: &str) -> bool {
    const ALLOWED_SUFFIXES: &[&str] =
        &["hdslb.com", "bilibili.com", "biliimg.com", "bilivideo.com"];
    ALLOWED_SUFFIXES
        .iter()
        .any(|suffix| host == *suffix || host.ends_with(&format!(".{suffix}")))
}

fn parse_content_range(value: &str) -> Option<(Option<u64>, Option<u64>)> {
    let value = value.trim().strip_prefix("bytes")?.trim();
    let (range, total) = value.split_once('/')?;
    let total = if total.trim() == "*" {
        None
    } else {
        Some(total.trim().parse().ok()?)
    };
    let start = if range.trim() == "*" {
        None
    } else {
        Some(range.trim().split_once('-')?.0.parse().ok()?)
    };
    Some((start, total))
}

fn response_content_range_total(headers: &reqwest::header::HeaderMap) -> Option<u64> {
    headers
        .get(CONTENT_RANGE)
        .and_then(|value| value.to_str().ok())
        .and_then(parse_content_range)
        .and_then(|(_, total)| total)
}

async fn download_audio_url<F>(
    client: &Client,
    url: &str,
    destination: &Path,
    resume_from: u64,
    expected_total: Option<u64>,
    mut on_progress: F,
) -> Result<(), String>
where
    F: FnMut(u64, Option<u64>, f64),
{
    let mut start = resume_from;
    loop {
        let mut request = client
            .get(url)
            .header(REFERER, WEB_BASE)
            .header(ORIGIN, "https://www.bilibili.com")
            .header(ACCEPT_ENCODING, "identity")
            .timeout(Duration::from_secs(180));
        if start > 0 {
            request = request.header(RANGE, format!("bytes={start}-"));
        }
        let response = request.send().await.map_err(network_error)?;
        let status = response.status();
        if status == StatusCode::RANGE_NOT_SATISFIABLE {
            let total = response_content_range_total(response.headers());
            if start > 0 && total == Some(start) {
                if expected_total.is_none_or(|expected| Some(expected) == total) {
                    on_progress(start, total, 0.0);
                    return Ok(());
                }
                start = 0;
                continue;
            }
            if start > 0 {
                start = 0;
                continue;
            }
            return Err(format!("HTTP {}", status));
        }
        if !status.is_success() {
            return Err(format!("HTTP {}", status));
        }

        let content_range = response
            .headers()
            .get(CONTENT_RANGE)
            .and_then(|value| value.to_str().ok())
            .and_then(parse_content_range);
        if status == StatusCode::PARTIAL_CONTENT {
            let Some((range_start, _)) = content_range else {
                if start > 0 {
                    start = 0;
                    continue;
                }
                return Err("服务器返回的分段响应缺少 Content-Range。".into());
            };
            if range_start != Some(start) {
                if start > 0 {
                    start = 0;
                    continue;
                }
                return Err("服务器返回的续传位置不正确。".into());
            }
        } else {
            start = 0;
        }
        let total = content_range
            .and_then(|(_, total)| total)
            .or_else(|| response.content_length());
        if total.is_some_and(|length| length > 512 * 1024 * 1024) {
            return Err("音频文件超过 512 MB 限制。".into());
        }
        if start > 0 {
            let Some(actual_total) = total else {
                start = 0;
                continue;
            };
            if expected_total.is_some_and(|expected| expected != actual_total) {
                start = 0;
                continue;
            }
        }

        let mut file = if start > 0 {
            tokio::fs::OpenOptions::new()
                .append(true)
                .open(destination)
                .await
                .map_err(|error| format!("无法继续写入下载文件：{error}"))?
        } else {
            tokio::fs::File::create(destination)
                .await
                .map_err(|error| format!("无法写入下载文件：{error}"))?
        };
        let mut stream = response.bytes_stream();
        let mut written = start;
        let download_started_at = Instant::now();
        let mut last_report_at = Instant::now();
        let mut last_report_bytes = start;
        let mut last_speed = 0.0;
        on_progress(written, total, 0.0);
        while let Some(chunk) = stream.next().await {
            let chunk = chunk.map_err(network_error)?;
            written += chunk.len() as u64;
            if written > 512 * 1024 * 1024 {
                return Err("音频文件超过 512 MB 限制。".into());
            }
            file.write_all(&chunk)
                .await
                .map_err(|error| format!("无法写入下载文件：{error}"))?;
            if last_report_at.elapsed() >= Duration::from_millis(200) {
                let elapsed = last_report_at.elapsed().as_secs_f64();
                if elapsed > 0.0 {
                    let current_speed = (written - last_report_bytes) as f64 / elapsed;
                    last_speed = if last_speed > 0.0 {
                        last_speed * 0.65 + current_speed * 0.35
                    } else {
                        current_speed
                    };
                }
                on_progress(written, total, last_speed);
                last_report_at = Instant::now();
                last_report_bytes = written;
            }
        }
        file.flush()
            .await
            .map_err(|error| format!("无法完成下载文件：{error}"))?;
        if written == 0 {
            return Err("B站返回了空音频文件。".into());
        }
        if let Some(total) = total
            && written != total
        {
            return Err(format!(
                "下载数据长度异常（{written} / {total} 字节），可继续下载。"
            ));
        }
        let final_speed = if last_speed > 0.0 {
            last_speed
        } else {
            (written - start) as f64 / download_started_at.elapsed().as_secs_f64().max(0.001)
        };
        on_progress(written, total, final_speed);
        return Ok(());
    }
}

fn audio_download_extension(mime_type: &str) -> &'static str {
    if mime_type.to_ascii_lowercase().contains("flac") {
        "flac"
    } else {
        "m4a"
    }
}

#[tauri::command]
pub async fn get_cached_bilibili_favorite_folders(
    client: tauri::State<'_, BilibiliClient>,
    media: tauri::State<'_, LocalMedia>,
    mid: u64,
) -> Result<Option<BiliFavoriteFoldersCache>, String> {
    let Some(mut cached) = client.cached_favorite_folders(mid).await else {
        return Ok(None);
    };
    for folder in &mut cached.folders {
        register_favorite_folder_cover(media.inner(), folder);
    }
    Ok(Some(cached))
}

#[tauri::command]
pub async fn get_cached_bilibili_favorite_items(
    client: tauri::State<'_, BilibiliClient>,
    media: tauri::State<'_, LocalMedia>,
    media_id: i64,
    page: Option<u32>,
    page_size: Option<u32>,
    order: Option<String>,
) -> Result<Option<BiliFavoritePageCache>, String> {
    let page = page.unwrap_or(1);
    let page_size = page_size.unwrap_or(FAVORITE_PAGE_SIZE);
    let order = order.as_deref().unwrap_or("mtime");
    let Some(mut cached) = client
        .cached_favorite_page(media_id, page, page_size, order)
        .await
    else {
        return Ok(None);
    };
    for item in &mut cached.page.items {
        register_favorite_media_cover(media.inner(), item);
    }
    Ok(Some(cached))
}

#[tauri::command]
pub async fn get_bilibili_favorite_folders(
    client: tauri::State<'_, BilibiliClient>,
    media: tauri::State<'_, LocalMedia>,
) -> Result<Vec<BiliFavoriteFolder>, String> {
    let mut folders = client.favorite_folders().await?;
    for folder in &mut folders {
        register_favorite_folder_cover(media.inner(), folder);
    }
    Ok(folders)
}

#[tauri::command]
pub async fn get_bilibili_favorite_items(
    client: tauri::State<'_, BilibiliClient>,
    media: tauri::State<'_, LocalMedia>,
    media_id: i64,
    page: Option<u32>,
    page_size: Option<u32>,
    order: Option<String>,
) -> Result<BiliFavoritePage, String> {
    let mut result = client
        .favorite_items(
            media_id,
            page.unwrap_or(1),
            page_size.unwrap_or(FAVORITE_PAGE_SIZE),
            order.as_deref().unwrap_or("mtime"),
        )
        .await?;
    for item in &mut result.items {
        register_favorite_media_cover(media.inner(), item);
    }
    Ok(result)
}

fn register_favorite_folder_cover(media: &LocalMedia, folder: &mut BiliFavoriteFolder) {
    let source = if folder.source_cover_url.starts_with("https://") {
        folder.source_cover_url.clone()
    } else if folder.cover_url.starts_with("https://") {
        folder.cover_url.clone()
    } else {
        return;
    };
    folder.source_cover_url = source.clone();
    folder.cover_url = media
        .register_remote(vec![source.clone()], "image/jpeg".into())
        .unwrap_or(source);
}

fn register_favorite_media_cover(media: &LocalMedia, item: &mut BiliFavoriteMedia) {
    let source = if item.source_cover_url.starts_with("https://") {
        item.source_cover_url.clone()
    } else if item.cover_url.starts_with("https://") {
        item.cover_url.clone()
    } else {
        return;
    };
    item.source_cover_url = source.clone();
    item.cover_url = media
        .register_remote(vec![source.clone()], "image/jpeg".into())
        .unwrap_or(source);
}

#[tauri::command]
pub async fn add_bilibili_favorite(
    client: tauri::State<'_, BilibiliClient>,
    bvid: String,
    media_id: i64,
) -> Result<(), String> {
    client.add_favorite(&bvid, media_id).await
}

#[tauri::command]
pub async fn create_bilibili_favorite_folder(
    client: tauri::State<'_, BilibiliClient>,
    title: String,
    intro: Option<String>,
    private: Option<bool>,
) -> Result<BiliFavoriteFolder, String> {
    client
        .create_favorite_folder(
            &title,
            intro.as_deref().unwrap_or_default(),
            private.unwrap_or(false),
        )
        .await
}

#[tauri::command]
pub async fn delete_bilibili_favorite_folder(
    client: tauri::State<'_, BilibiliClient>,
    media_id: i64,
) -> Result<(), String> {
    client.delete_favorite_folder(media_id).await
}

#[tauri::command]
pub async fn remove_bilibili_favorite_items(
    client: tauri::State<'_, BilibiliClient>,
    media_id: i64,
    aids: Vec<i64>,
) -> Result<(), String> {
    client.remove_favorite_items(media_id, &aids).await
}

#[derive(Debug, Deserialize)]
struct SearchData {
    result: Option<Vec<SearchVideo>>,
    #[serde(default, rename = "numResults")]
    total: u64,
    #[serde(default)]
    page: u32,
}

#[derive(Debug, Deserialize)]
struct LoginQrData {
    #[serde(default)]
    url: String,
    #[serde(default)]
    qrcode_key: String,
}

#[derive(Debug, Deserialize)]
struct LoginPollData {
    #[serde(default)]
    code: i32,
    #[serde(default)]
    message: String,
}

#[derive(Debug, Deserialize)]
struct NavData {
    #[serde(default, rename = "isLogin")]
    is_login: bool,
    #[serde(default)]
    mid: u64,
    #[serde(default)]
    uname: String,
    #[serde(default)]
    face: String,
    #[serde(default)]
    level_info: Option<LevelInfo>,
    #[serde(default, rename = "vipStatus")]
    vip_status: u8,
    #[serde(default, rename = "vipType")]
    vip_type: u8,
    #[serde(default)]
    vip_label: Option<VipLabel>,
    #[serde(default, rename = "is_senior_member")]
    is_senior_member: u8,
}

#[derive(Debug, Deserialize)]
struct LevelInfo {
    #[serde(default)]
    current_level: u8,
}

#[derive(Debug, Deserialize)]
struct VipLabel {
    #[serde(default)]
    text: String,
}

#[derive(Debug, Serialize, Deserialize)]
struct StoredCookie {
    name: String,
    value: String,
}

#[derive(Debug, Serialize, Deserialize)]
struct FavoriteCacheFile {
    #[serde(default)]
    version: u32,
    #[serde(default)]
    folders: BTreeMap<String, BiliFavoriteFoldersCache>,
    #[serde(default)]
    pages: BTreeMap<String, BiliFavoritePageCache>,
}

impl Default for FavoriteCacheFile {
    fn default() -> Self {
        Self {
            version: FAVORITE_CACHE_VERSION,
            folders: BTreeMap::new(),
            pages: BTreeMap::new(),
        }
    }
}

struct FavoriteCacheStore {
    path: PathBuf,
    data: FavoriteCacheFile,
}

impl FavoriteCacheStore {
    fn load(path: PathBuf) -> Self {
        let data = fs::read(&path)
            .ok()
            .and_then(|bytes| serde_json::from_slice::<FavoriteCacheFile>(&bytes).ok())
            .filter(|data| data.version == FAVORITE_CACHE_VERSION)
            .unwrap_or_default();
        Self { path, data }
    }

    fn folders(&self, mid: u64) -> Option<BiliFavoriteFoldersCache> {
        self.data.folders.get(&mid.to_string()).cloned()
    }

    fn store_folders(&mut self, mid: u64, folders: &[BiliFavoriteFolder], cached_at: u64) {
        self.data.folders.insert(
            mid.to_string(),
            BiliFavoriteFoldersCache {
                folders: folders.to_vec(),
                cached_at,
            },
        );
    }

    fn page(
        &self,
        media_id: i64,
        page: u32,
        page_size: u32,
        order: &str,
    ) -> Option<BiliFavoritePageCache> {
        self.data
            .pages
            .get(&favorite_page_cache_key(media_id, page, page_size, order))
            .cloned()
    }

    fn store_page(&mut self, page: &BiliFavoritePage, order: &str, cached_at: u64) {
        self.data.pages.insert(
            favorite_page_cache_key(page.folder_id, page.page, page.page_size, order),
            BiliFavoritePageCache {
                page: page.clone(),
                cached_at,
            },
        );
    }

    fn invalidate_folder_lists(&mut self) {
        self.data.folders.clear();
    }

    fn invalidate_pages(&mut self, media_id: i64) {
        let prefix = format!("{media_id}:");
        self.data.pages.retain(|key, _| !key.starts_with(&prefix));
    }

    fn persist(&self) {
        if let Err(error) = self.write() {
            eprintln!("B站收藏夹缓存写入失败：{error}");
        }
    }

    fn write(&self) -> Result<(), String> {
        let bytes = serde_json::to_vec_pretty(&self.data)
            .map_err(|error| format!("无法序列化收藏夹缓存：{error}"))?;
        if let Some(parent) = self.path.parent() {
            fs::create_dir_all(parent)
                .map_err(|error| format!("无法创建收藏夹缓存目录：{error}"))?;
        }
        let temporary = self
            .path
            .with_extension(format!("tmp-{}", uuid::Uuid::new_v4().simple()));
        fs::write(&temporary, bytes).map_err(|error| format!("无法写入收藏夹缓存：{error}"))?;
        if let Err(error) = fs::rename(&temporary, &self.path) {
            let _ = fs::remove_file(&self.path);
            fs::rename(&temporary, &self.path)
                .map_err(|retry| format!("无法更新收藏夹缓存：{error}；{retry}"))?;
        }
        Ok(())
    }
}

fn favorite_page_cache_key(media_id: i64, page: u32, page_size: u32, order: &str) -> String {
    format!(
        "{media_id}:{}:{}:{}",
        page.max(1),
        page_size.clamp(1, FAVORITE_PAGE_SIZE),
        favorite_order(order)
    )
}

fn unix_millis() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_millis() as u64)
        .unwrap_or(0)
}

#[derive(Debug, Deserialize)]
struct FavoriteFolderListData {
    #[serde(default)]
    list: Vec<FavoriteFolder>,
    #[serde(default)]
    has_more: bool,
}

#[derive(Debug, Deserialize)]
struct FavoriteFolder {
    #[serde(default)]
    id: i64,
    #[serde(default)]
    title: String,
    #[serde(default)]
    cover: String,
    #[serde(default)]
    media_count: u64,
}

#[derive(Debug, Deserialize)]
struct FavoriteResourceData {
    #[serde(default)]
    info: Option<FavoriteInfo>,
    #[serde(default)]
    medias: Option<Vec<FavoriteMedia>>,
    #[serde(default)]
    has_more: bool,
}

#[derive(Debug, Deserialize)]
struct FavoriteInfo {
    #[serde(default)]
    id: i64,
    #[serde(default)]
    title: String,
    #[serde(default)]
    media_count: u64,
    #[serde(default)]
    cnt_info: Option<FavoriteFolderCountInfo>,
}

#[derive(Debug, Default, Deserialize)]
struct FavoriteFolderCountInfo {
    #[serde(default)]
    play: u64,
}

#[derive(Debug, Deserialize)]
struct FavoriteFolderInfo {
    #[serde(default)]
    cnt_info: Option<FavoriteFolderCountInfo>,
}

#[derive(Debug, Deserialize)]
struct FavoriteMedia {
    #[serde(default)]
    id: i64,
    #[serde(default)]
    bvid: String,
    #[serde(default)]
    title: String,
    #[serde(default)]
    cover: String,
    #[serde(default)]
    duration: u64,
    #[serde(default)]
    page: u32,
    #[serde(default)]
    intro: String,
    #[serde(default)]
    upper: Option<FavoriteUpper>,
    #[serde(default)]
    ugc: Option<FavoriteUgc>,
}

#[derive(Debug, Deserialize)]
struct FavoriteUpper {
    #[serde(default)]
    name: String,
}

#[derive(Debug, Deserialize)]
struct FavoriteUgc {
    #[serde(default)]
    first_cid: i64,
}

#[derive(Debug, Deserialize)]
struct CreatedFavoriteFolder {
    #[serde(default)]
    id: i64,
}

#[derive(Debug, Deserialize)]
struct SearchVideo {
    #[serde(default)]
    bvid: String,
    #[serde(default)]
    title: String,
    #[serde(default)]
    author: String,
    #[serde(default)]
    pic: String,
    #[serde(default)]
    duration: String,
    #[serde(default)]
    play: u64,
    #[serde(default)]
    description: String,
    #[serde(default)]
    typeid: String,
    #[serde(default)]
    typename: String,
}

#[derive(Debug, Deserialize)]
struct DetailData {
    bvid: String,
    aid: i64,
    title: String,
    #[serde(default)]
    pic: String,
    #[serde(default)]
    desc: Option<String>,
    owner: Owner,
    #[serde(default)]
    stat: Option<Stat>,
    pages: Option<Vec<PageData>>,
}

#[derive(Debug, Deserialize)]
struct Owner {
    name: String,
}

#[derive(Debug, Deserialize)]
struct Stat {
    #[serde(default)]
    view: Option<u64>,
}

#[derive(Debug, Deserialize)]
struct PageData {
    cid: i64,
    page: u32,
    #[serde(default)]
    part: String,
    #[serde(default)]
    duration: u64,
}

#[derive(Debug, Deserialize)]
struct PlayData {
    dash: Option<DashData>,
    #[serde(default)]
    durl: Option<Vec<Durl>>,
}

#[derive(Debug, Deserialize)]
struct DashData {
    audio: Option<Vec<DashStream>>,
    flac: Option<FlacData>,
}

#[derive(Debug, Deserialize)]
struct FlacData {
    audio: Option<DashStream>,
}

#[derive(Debug, Deserialize)]
struct DashStream {
    #[serde(default)]
    id: u32,
    #[serde(default)]
    base_url: String,
    #[serde(default, rename = "baseUrl")]
    base_url_camel: String,
    #[serde(default)]
    backup_url: Option<Vec<String>>,
    #[serde(default, rename = "backupUrl")]
    backup_url_camel: Option<Vec<String>>,
    #[serde(default)]
    mime_type: String,
    #[serde(default, rename = "mimeType")]
    mime_type_camel: String,
    #[serde(default)]
    codecs: String,
    #[serde(default)]
    bandwidth: u64,
}

#[derive(Debug, Deserialize)]
struct Durl {
    #[serde(default)]
    url: String,
    #[serde(default)]
    backup_url: Option<Vec<String>>,
}

#[derive(Debug)]
struct SelectedAudio {
    urls: Vec<String>,
    requested_quality_id: u32,
    quality_id: u32,
    quality_label: String,
    mime_type: String,
    bandwidth: u64,
    lossless: bool,
    fallback: bool,
    fallback_message: String,
    options: Vec<BiliAudioOption>,
}

fn audio_streams(play: &PlayData) -> Vec<&DashStream> {
    let mut streams = Vec::new();
    if let Some(dash) = &play.dash {
        streams.extend(dash.audio.iter().flatten());
        streams.extend(dash.flac.as_ref().and_then(|flac| flac.audio.as_ref()));
    }
    streams.retain(|stream| {
        !stream_url(stream).is_empty()
            && (stream.codecs.to_ascii_lowercase().starts_with("mp4a")
                || stream.codecs.eq_ignore_ascii_case("flac"))
    });
    streams
}

fn audio_options(play: &PlayData) -> Vec<BiliAudioOption> {
    let mut streams = audio_streams(play);
    streams.sort_by(|left, right| {
        is_lossless(right)
            .cmp(&is_lossless(left))
            .then_with(|| right.bandwidth.cmp(&left.bandwidth))
    });
    let mut seen = HashSet::new();
    streams
        .into_iter()
        .filter(|stream| seen.insert(stream.id))
        .map(|stream| BiliAudioOption {
            id: stream.id,
            label: quality_label(stream.id, stream.bandwidth, is_lossless(stream)),
            lossless: is_lossless(stream),
            bandwidth: stream.bandwidth,
        })
        .collect()
}

fn select_audio(play: &PlayData, requested_quality: u32) -> Option<SelectedAudio> {
    let streams = audio_streams(play);
    let options = audio_options(play);
    let explicit = if requested_quality == 0 {
        None
    } else {
        streams
            .iter()
            .find(|stream| stream.id == requested_quality)
            .copied()
    };
    let chosen = explicit
        .or_else(|| {
            streams
                .iter()
                .filter(|stream| !is_lossless(stream) && stream.id != 30251)
                .max_by_key(|stream| stream.bandwidth)
                .copied()
        })
        .or_else(|| {
            streams
                .iter()
                .max_by_key(|stream| stream.bandwidth)
                .copied()
        });

    if let Some(chosen) = chosen {
        let mut urls = vec![stream_url(chosen)];
        urls.extend(stream_backups(chosen));
        let mime_type = if chosen.mime_type_camel.is_empty() {
            chosen.mime_type.clone()
        } else {
            chosen.mime_type_camel.clone()
        };
        let fallback = requested_quality != 0 && chosen.id != requested_quality;
        let fallback_message = if fallback {
            if requested_quality == 30251 {
                "当前账号或该视频不提供 Hi-Res，已自动回退。".into()
            } else {
                "所选音质不可用，已自动回退到当前账号可用的最高音质。".into()
            }
        } else if requested_quality == 0 && is_lossless(chosen) {
            "当前视频没有 AAC 音轨，已使用 Hi-Res FLAC。".into()
        } else {
            String::new()
        };
        return Some(SelectedAudio {
            urls,
            requested_quality_id: requested_quality,
            quality_id: chosen.id,
            quality_label: quality_label(chosen.id, chosen.bandwidth, is_lossless(chosen)),
            mime_type: if mime_type.is_empty() {
                "audio/mp4".into()
            } else {
                mime_type
            },
            bandwidth: chosen.bandwidth,
            lossless: is_lossless(chosen),
            fallback,
            fallback_message,
            options,
        });
    }

    play.durl
        .as_ref()
        .and_then(|segments| segments.first())
        .filter(|segment| segment.url.starts_with("https://"))
        .map(|segment| {
            let mut urls = vec![segment.url.clone()];
            urls.extend(segment.backup_url.clone().unwrap_or_default());
            SelectedAudio {
                urls,
                requested_quality_id: requested_quality,
                quality_id: 0,
                quality_label: "兼容 MP4 音轨".into(),
                mime_type: "video/mp4".into(),
                bandwidth: 0,
                lossless: false,
                fallback: requested_quality != 0,
                fallback_message: if requested_quality == 0 {
                    String::new()
                } else {
                    "所选音质不可用，已使用兼容 MP4 音轨。".into()
                },
                options,
            }
        })
}

fn stream_url(stream: &DashStream) -> String {
    if stream.base_url_camel.is_empty() {
        stream.base_url.clone()
    } else {
        stream.base_url_camel.clone()
    }
}

fn stream_backups(stream: &DashStream) -> Vec<String> {
    if let Some(urls) = &stream.backup_url_camel
        && !urls.is_empty()
    {
        return urls.clone();
    }
    stream.backup_url.clone().unwrap_or_default()
}

fn is_lossless(stream: &DashStream) -> bool {
    stream.codecs.eq_ignore_ascii_case("flac")
}

fn quality_label(id: u32, bandwidth: u64, lossless: bool) -> String {
    let base = if lossless {
        "Hi-Res 无损 FLAC"
    } else {
        match id {
            30280 => "高品质 AAC",
            30232 => "标准 AAC",
            30216 => "流畅 AAC",
            _ => "AAC 音频",
        }
    };
    if bandwidth > 0 {
        format!("{base} · 约 {} kbps", (bandwidth + 500) / 1000)
    } else {
        base.into()
    }
}

fn valid_bvid(value: &str) -> bool {
    (10..=16).contains(&value.len())
        && value.starts_with("BV")
        && value.bytes().all(|byte| byte.is_ascii_alphanumeric())
}

fn normalize_cover_url(value: &str) -> String {
    if let Some(path) = value.strip_prefix("//") {
        format!("https://{path}")
    } else if let Some(path) = value.strip_prefix("http://") {
        format!("https://{path}")
    } else {
        value.to_owned()
    }
}

fn restore_cookies(jar: &Jar, session_file: &Path, legacy_files: &[&Path]) {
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

fn login_poll_message(code: i32, detail: &str) -> (&'static str, String) {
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

fn to_search_item(item: SearchVideo) -> BiliSearchItem {
    BiliSearchItem {
        bvid: item.bvid,
        title: clean_html(&item.title),
        artist: item.author,
        cover_url: normalize_cover_url(&item.pic),
        source_cover_url: normalize_cover_url(&item.pic),
        duration_seconds: parse_duration(&item.duration),
        play_count: item.play,
        description: clean_html(&item.description),
        category: item.typename,
    }
}

fn is_music_zone(item: &SearchVideo) -> bool {
    let type_id = item.typeid.trim().parse::<u32>().ok();
    matches!(
        type_id,
        Some(3 | 28 | 29 | 30 | 31 | 59 | 130 | 193 | 241 | 242 | 243 | 244)
    ) || ["音乐", "翻唱", "演奏", "VOCALOID", "MV"]
        .iter()
        .any(|category| item.typename.contains(category))
}

fn is_music_search_result(item: &SearchVideo) -> bool {
    is_music_zone(item)
        && item.typeid != "244"
        && !item.typename.contains("教学")
        && !is_teaching_title(&clean_html(&item.title))
}

fn is_teaching_title(title: &str) -> bool {
    const TEACHING_TERMS: &[&str] = &[
        "教程",
        "教学",
        "鼓谱",
        "乐谱",
        "曲谱",
        "吉他谱",
        "钢琴谱",
        "附谱",
        "简谱",
        "五线谱",
        "识谱",
        "指法",
        "和弦",
        "乐理",
        "速成",
        "零基础",
    ];
    let title = title.to_lowercase();
    TEACHING_TERMS.iter().any(|term| title.contains(term))
}

fn is_editorial_title(title: &str) -> bool {
    const EDITORIAL_TERMS: &[&str] = &[
        "乐评",
        "测评",
        "评测",
        "盘点",
        "排行榜",
        "reaction",
        "反应",
        "解析",
        "拆解",
        "分析",
        "科普",
        "音高",
        "测量",
        "采访",
        "访谈",
        "幕后",
        "花絮",
        "预告",
    ];
    let title = title.to_lowercase();
    EDITORIAL_TERMS.iter().any(|term| title.contains(term))
}

fn normalize_search_text(value: &str) -> String {
    value
        .chars()
        .filter(|character| character.is_alphanumeric())
        .flat_map(char::to_lowercase)
        .collect()
}

fn query_terms(keyword: &str) -> Vec<String> {
    let mut terms = Vec::new();
    for part in keyword
        .split(|character: char| {
            character.is_whitespace()
                || matches!(character, '，' | ',' | '、' | '/' | '|' | '·' | '＋' | '+')
        })
        .filter(|part| !part.trim().is_empty())
    {
        let term = normalize_search_text(part);
        if !term.is_empty() && !terms.iter().any(|existing| existing == &term) {
            terms.push(term);
        }
    }
    terms
}

fn rerank_music_results(keyword: &str, items: Vec<BiliSearchItem>) -> Vec<BiliSearchItem> {
    let terms = query_terms(keyword);
    if terms.is_empty() {
        return items;
    }
    let phrase = terms.join("");
    let mut ranked: Vec<_> = items
        .into_iter()
        .enumerate()
        .map(|(original_rank, item)| {
            let score = search_relevance_score(&item, &terms, &phrase);
            (score, original_rank, item)
        })
        .collect();
    ranked.sort_by(|left, right| right.0.cmp(&left.0).then_with(|| left.1.cmp(&right.1)));
    ranked.into_iter().map(|(_, _, item)| item).collect()
}

fn search_relevance_score(item: &BiliSearchItem, terms: &[String], phrase: &str) -> i32 {
    let title = normalize_search_text(&item.title);
    let artist = normalize_search_text(&item.artist);
    let description = normalize_search_text(&item.description);
    let mut title_hits = 0;
    let mut artist_hits = 0;
    let mut combined_hits = 0;
    let mut score = 0;

    for (index, term) in terms.iter().enumerate() {
        let in_title = title.contains(term.as_str());
        let in_artist = artist.contains(term.as_str());
        let in_description = description.contains(term.as_str());
        let weight = if index == 0 { 190 } else { 160 };
        if in_title {
            title_hits += 1;
            score += weight;
        }
        if in_artist {
            artist_hits += 1;
            score += weight / 3;
        }
        if in_description {
            score += 8;
        }
        if in_title || in_artist || in_description {
            combined_hits += 1;
        }
    }

    if terms.len() == 1 {
        if title_hits == 1 {
            score += 500;
        } else if artist_hits == 1 {
            score += 220;
        }
    } else {
        if title.contains(phrase) {
            score += 900;
        } else if title_hits == terms.len() {
            score += 600;
        } else if combined_hits == terms.len() {
            score += 260;
        }
        if artist.contains(phrase) {
            score += 160;
        }
    }

    if is_editorial_title(&item.title) {
        score -= 240;
    }
    if item.duration_seconds > 60 * 60 {
        score -= 50;
    } else if item.duration_seconds > 30 * 60 {
        score -= 25;
    }
    score
}

fn parse_duration(value: &str) -> u64 {
    value.split(':').fold(0_u64, |total, part| {
        total
            .saturating_mul(60)
            .saturating_add(part.trim().parse().unwrap_or(0))
    })
}

fn clean_html(value: &str) -> String {
    let mut result = String::with_capacity(value.len());
    let mut inside_tag = false;
    for character in value.chars() {
        match character {
            '<' => inside_tag = true,
            '>' => inside_tag = false,
            _ if !inside_tag => result.push(character),
            _ => {}
        }
    }
    result
        .replace("&amp;", "&")
        .replace("&quot;", "\"")
        .replace("&#39;", "'")
        .replace("&#x27;", "'")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&nbsp;", " ")
}

fn network_error(error: reqwest::Error) -> String {
    if error.is_timeout() {
        "连接 B站超时，请检查网络后重试。".into()
    } else if error.is_connect() {
        "无法连接 B站，请检查网络或代理设置。".into()
    } else {
        format!("B站网络请求失败：{error}")
    }
}

fn favorite_order(value: &str) -> &'static str {
    match value {
        "view" => "view",
        "pubtime" => "pubtime",
        _ => "mtime",
    }
}

fn api_error_message(code: i64, message: &str) -> String {
    match code {
        -101 => "需要登录 B站后才能使用这个功能。".into(),
        -111 => "B站登录校验已失效，请重新登录后再试。".into(),
        -400 => format!("B站不接受这个请求：{message}"),
        -403 => "当前账号没有执行这个操作的权限。".into(),
        -404 => "视频不存在或已经被删除。".into(),
        -412 => "B站触发了风控验证，请稍后再试。".into(),
        -509 => "请求过于频繁，请稍后再试。".into(),
        _ => format!("B站接口错误 {code}：{message}"),
    }
}

#[cfg(test)]
mod tests {
    use super::{
        BiliFavoriteFolder, BiliFavoriteMedia, BiliFavoritePage, BiliSearchItem, BilibiliClient,
        FAVORITE_PAGE_SIZE, FavoriteCacheStore, FavoriteFolderInfo, FavoriteFolderListData,
        FavoriteResourceData, PlayData, SearchVideo, audio_download_extension, audio_options,
        clean_html, download_audio_url, download_cover_url, favorite_order, is_editorial_title,
        is_music_search_result, normalize_search_text, parse_duration, quality_label, query_terms,
        rerank_music_results, select_audio, valid_bvid,
    };
    use reqwest::{Url, cookie::CookieStore};
    use std::{fs, path::PathBuf};

    fn test_cookie_path() -> PathBuf {
        std::env::temp_dir().join(format!(
            "bilimusic-next-cookies-{}.json",
            uuid::Uuid::new_v4()
        ))
    }

    fn test_client() -> BilibiliClient {
        BilibiliClient::new(test_cookie_path()).unwrap()
    }

    fn test_cover_cache_dir() -> PathBuf {
        std::env::temp_dir().join(format!(
            "bilimusic-next-test-covers-{}",
            uuid::Uuid::new_v4()
        ))
    }

    #[test]
    fn caches_favorite_folders_and_pages_per_account_and_media() {
        let path = std::env::temp_dir().join(format!(
            "bilimusic-next-favorites-cache-{}.json",
            uuid::Uuid::new_v4()
        ));
        let folder = BiliFavoriteFolder {
            id: 123,
            title: "夜间播放".into(),
            cover_url: "https://i0.hdslb.com/folder.jpg".into(),
            source_cover_url: "https://i0.hdslb.com/folder.jpg".into(),
            media_count: 1,
            play_count: 16,
        };
        let page = BiliFavoritePage {
            folder_id: 123,
            folder_title: "夜间播放".into(),
            media_count: 1,
            play_count: 16,
            page: 1,
            page_size: FAVORITE_PAGE_SIZE,
            has_more: false,
            items: vec![BiliFavoriteMedia {
                aid: 456,
                bvid: "BV1q4FTeBEMj".into(),
                title: "测试歌曲".into(),
                artist: "测试 UP".into(),
                cover_url: "https://i0.hdslb.com/video.jpg".into(),
                source_cover_url: "https://i0.hdslb.com/video.jpg".into(),
                duration_seconds: 180,
                part_count: 1,
                first_cid: Some(789),
                description: String::new(),
            }],
        };

        let mut cache = FavoriteCacheStore::load(path.clone());
        cache.store_folders(42, &[folder], 1_000);
        cache.store_page(&page, "mtime", 2_000);
        cache.write().unwrap();

        let mut restored = FavoriteCacheStore::load(path.clone());
        let folders = restored.folders(42).expect("cached folders");
        assert_eq!(folders.cached_at, 1_000);
        assert_eq!(folders.folders[0].title, "夜间播放");
        let cached_page = restored
            .page(123, 1, FAVORITE_PAGE_SIZE, "mtime")
            .expect("cached page");
        assert_eq!(cached_page.cached_at, 2_000);
        assert_eq!(cached_page.page.items[0].bvid, "BV1q4FTeBEMj");

        let other_page = BiliFavoritePage {
            folder_id: 1234,
            ..page
        };
        restored.store_page(&other_page, "view", 3_000);
        restored.invalidate_pages(123);
        assert!(restored.page(123, 1, FAVORITE_PAGE_SIZE, "mtime").is_none());
        assert!(restored.page(1234, 1, FAVORITE_PAGE_SIZE, "view").is_some());

        restored.invalidate_folder_lists();
        assert!(restored.folders(42).is_none());
        let _ = fs::remove_file(path);
    }

    fn search_item(title: &str, artist: &str) -> BiliSearchItem {
        BiliSearchItem {
            bvid: String::new(),
            title: title.into(),
            artist: artist.into(),
            cover_url: String::new(),
            source_cover_url: String::new(),
            duration_seconds: 180,
            play_count: 0,
            description: String::new(),
            category: "音乐综合".into(),
        }
    }

    fn search_video(title: &str, type_id: &str, type_name: &str) -> SearchVideo {
        SearchVideo {
            bvid: "BV1q4FTeBEMj".into(),
            title: title.into(),
            author: String::new(),
            pic: String::new(),
            duration: "3:00".into(),
            play: 0,
            description: String::new(),
            typeid: type_id.into(),
            typename: type_name.into(),
        }
    }

    #[test]
    fn parses_search_durations_and_highlight_markup() {
        assert_eq!(parse_duration("03:45"), 225);
        assert_eq!(parse_duration("1:02:03"), 3723);
        assert_eq!(parse_duration("419:2"), 25142);
        assert_eq!(
            clean_html(r#"城市<em class="keyword">音乐</em>&amp;夜"#),
            "城市音乐&夜"
        );
    }

    #[test]
    fn validates_bvids_and_labels_audio_quality() {
        assert!(valid_bvid("BV1q4FTeBEMj"));
        assert!(!valid_bvid("BV1"));
        assert!(!valid_bvid("av123"));
        assert!(quality_label(30280, 216_670, false).contains("高品质"));
        assert!(quality_label(30251, 1_500_000, true).contains("FLAC"));
        assert_eq!(audio_download_extension("audio/mp4"), "m4a");
        assert_eq!(audio_download_extension("audio/flac"), "flac");
    }

    #[test]
    fn selects_hires_only_when_requested_and_falls_back_to_aac() {
        let play: PlayData = serde_json::from_value(serde_json::json!({
            "dash": {
                "audio": [
                    {"id": 30216, "codecs": "mp4a.40.2", "bandwidth": 64000, "base_url": "https://cdn/64"},
                    {"id": 30232, "codecs": "mp4a.40.2", "bandwidth": 128000, "base_url": "https://cdn/128"},
                    {"id": 30280, "codecs": "mp4a.40.2", "bandwidth": 192000, "base_url": "https://cdn/192"}
                ],
                "flac": {
                    "audio": {
                        "id": 30251,
                        "codecs": "fLaC",
                        "bandwidth": 1500000,
                        "base_url": "https://cdn/hires"
                    }
                }
            }
        }))
        .unwrap();

        let automatic = select_audio(&play, 0).unwrap();
        assert_eq!(automatic.quality_id, 30280);
        assert!(!automatic.lossless);
        assert!(!automatic.fallback);

        let hires = select_audio(&play, 30251).unwrap();
        assert_eq!(hires.quality_id, 30251);
        assert!(hires.lossless);
        assert!(!hires.fallback);

        let options = audio_options(&play);
        assert_eq!(
            options.iter().map(|option| option.id).collect::<Vec<_>>(),
            vec![30251, 30280, 30232, 30216]
        );
        assert!(options[0].label.contains("FLAC"));
        assert!(options[0].lossless);

        let without_flac: PlayData = serde_json::from_value(serde_json::json!({
            "dash": {
                "audio": [
                    {"id": 30280, "codecs": "mp4a.40.2", "bandwidth": 192000, "base_url": "https://cdn/192"}
                ]
            }
        }))
        .unwrap();
        let fallback = select_audio(&without_flac, 30251).unwrap();
        assert_eq!(fallback.quality_id, 30280);
        assert!(fallback.fallback);
        assert!(fallback.fallback_message.contains("Hi-Res"));
    }

    #[tokio::test]
    async fn reports_stream_download_progress() {
        let payload = vec![7_u8; 300_000];
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let address = listener.local_addr().unwrap();
        let app = axum::Router::new().route(
            "/audio",
            axum::routing::get(move || {
                let payload = payload.clone();
                async move { payload }
            }),
        );
        let server = tokio::spawn(async move {
            let _ = axum::serve(listener, app).await;
        });
        let directory = std::env::temp_dir().join(format!(
            "bilimusic-next-progress-test-{}",
            uuid::Uuid::new_v4()
        ));
        fs::create_dir_all(&directory).unwrap();
        let destination = directory.join("audio.m4a");
        let client = reqwest::Client::new();
        let mut reports = Vec::new();

        download_audio_url(
            &client,
            &format!("http://{address}/audio"),
            &destination,
            0,
            None,
            |downloaded, total, speed| reports.push((downloaded, total, speed)),
        )
        .await
        .unwrap();

        assert_eq!(fs::metadata(&destination).unwrap().len(), 300_000);
        let (downloaded, total, speed) = reports.last().copied().unwrap();
        assert_eq!(downloaded, 300_000);
        assert_eq!(total, Some(300_000));
        assert!(speed > 0.0);

        server.abort();
        fs::remove_dir_all(directory).unwrap();
    }

    #[tokio::test]
    async fn resumes_stream_download_with_range_request() {
        let payload = (0..300_000)
            .map(|index| (index % 251) as u8)
            .collect::<Vec<_>>();
        let observed_range = std::sync::Arc::new(std::sync::Mutex::new(None::<String>));
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let address = listener.local_addr().unwrap();
        let app = axum::Router::new().route(
            "/audio",
            axum::routing::get({
                let payload = payload.clone();
                let observed_range = observed_range.clone();
                move |headers: axum::http::HeaderMap| {
                    let payload = payload.clone();
                    let observed_range = observed_range.clone();
                    async move {
                        let range = headers
                            .get(axum::http::header::RANGE)
                            .and_then(|value| value.to_str().ok())
                            .map(str::to_owned);
                        *observed_range.lock().unwrap() = range.clone();
                        if let Some(range) = range {
                            let start = range
                                .strip_prefix("bytes=")
                                .and_then(|value| value.strip_suffix('-'))
                                .and_then(|value| value.parse::<usize>().ok())
                                .expect("range start");
                            let body = payload[start..].to_vec();
                            let content_range = format!(
                                "bytes {start}-{}/{total}",
                                payload.len() - 1,
                                total = payload.len()
                            );
                            axum::http::Response::builder()
                                .status(axum::http::StatusCode::PARTIAL_CONTENT)
                                .header(axum::http::header::CONTENT_RANGE, content_range)
                                .body(axum::body::Body::from(body))
                                .unwrap()
                        } else {
                            axum::http::Response::builder()
                                .status(axum::http::StatusCode::OK)
                                .body(axum::body::Body::from(payload))
                                .unwrap()
                        }
                    }
                }
            }),
        );
        let server = tokio::spawn(async move {
            let _ = axum::serve(listener, app).await;
        });
        let directory = std::env::temp_dir().join(format!(
            "bilimusic-next-resume-test-{}",
            uuid::Uuid::new_v4()
        ));
        fs::create_dir_all(&directory).unwrap();
        let destination = directory.join("audio.m4a");
        let resume_from = 100_000usize;
        fs::write(&destination, &payload[..resume_from]).unwrap();
        let client = reqwest::Client::new();
        let mut reports = Vec::new();

        download_audio_url(
            &client,
            &format!("http://{address}/audio"),
            &destination,
            resume_from as u64,
            Some(payload.len() as u64),
            |downloaded, total, speed| reports.push((downloaded, total, speed)),
        )
        .await
        .unwrap();

        assert_eq!(fs::read(&destination).unwrap(), payload);
        assert_eq!(
            observed_range.lock().unwrap().as_deref(),
            Some("bytes=100000-")
        );
        let (downloaded, total, _) = reports.last().copied().unwrap();
        assert_eq!(downloaded, 300_000);
        assert_eq!(total, Some(300_000));

        server.abort();
        fs::remove_dir_all(directory).unwrap();
    }

    #[tokio::test]
    #[ignore = "requires live Bilibili network access"]
    async fn live_download_resumes_with_range_request() {
        let client = test_client();
        let search = client.search("夜曲 周杰伦", 1, true).await.unwrap();
        let item = search.items.first().expect("search result");
        let video = client.video_parts(&item.bvid).await.unwrap();
        let part = video.parts.first().expect("playable part");
        let audio = client.audio_source(&video.bvid, part.cid, 0).await.unwrap();
        let url = audio.urls.first().expect("audio url");
        let payload = client
            .client
            .get(url)
            .header("Referer", "https://www.bilibili.com/")
            .header("Origin", "https://www.bilibili.com")
            .send()
            .await
            .unwrap()
            .bytes()
            .await
            .unwrap();
        let total = payload.len() as u64;
        let split = total / 2;
        let directory = std::env::temp_dir().join(format!(
            "bilimusic-next-live-resume-{}",
            uuid::Uuid::new_v4()
        ));
        fs::create_dir_all(&directory).unwrap();
        let destination = directory.join("audio.m4a");
        fs::write(&destination, &payload[..split as usize]).unwrap();

        download_audio_url(
            &client.client,
            url,
            &destination,
            split,
            Some(total),
            |_, _, _| {},
        )
        .await
        .unwrap();

        assert_eq!(fs::read(&destination).unwrap(), payload);
        fs::remove_dir_all(directory).unwrap();
    }

    #[test]
    fn keeps_music_results_and_filters_lessons() {
        assert!(is_music_search_result(&search_video(
            "周杰伦《夜曲》官方 MV",
            "193",
            "MV"
        )));
        assert!(is_music_search_result(&search_video(
            "《失眠》完整版",
            "243",
            "乐评盘点"
        )));
        assert!(!is_music_search_result(&search_video(
            "钢琴教学：分解和弦",
            "244",
            "音乐教学"
        )));
        assert!(!is_music_search_result(&search_video(
            "周杰伦《晴天》吉他教学",
            "31",
            "翻唱"
        )));
        assert!(!is_music_search_result(&search_video(
            "今天失眠了",
            "21",
            "日常"
        )));
        assert!(is_editorial_title("歌手访谈：创作幕后"));
        assert!(!is_editorial_title("周杰伦《夜曲》官方 MV"));
    }

    #[test]
    fn normalizes_query_terms_and_ranks_exact_matches_first() {
        assert_eq!(query_terms("  阿梓，失眠 / 阿梓 "), vec!["阿梓", "失眠"]);
        assert_eq!(normalize_search_text("《City-Pop》 2026"), "citypop2026");

        let ranked = rerank_music_results(
            "阿梓 失眠",
            vec![
                search_item("【Hi-Res无损音质】《失眠》- Suki刘舒妤", "VV音乐局"),
                search_item("【阿梓歌】《暗号》！！！纯享版！！", "CC无名酱"),
                search_item(
                    "【阿梓】被你牵着的手是不可能的画面『失眠』",
                    "海蓝时不见神海",
                ),
                search_item("【阿梓歌】《失眠》（2026.5.10）", "YiPLusDa"),
                search_item("《失眠》循环歌曲 60 分钟", "蜗牛不知道-"),
            ],
        );

        assert!(ranked[0].title.contains("阿梓") && ranked[0].title.contains("失眠"));
        assert!(ranked[1].title.contains("阿梓") && ranked[1].title.contains("失眠"));
        let azi_only = ranked
            .iter()
            .position(|item| item.title.contains("暗号"))
            .unwrap();
        let generic_insomnia = ranked
            .iter()
            .position(|item| item.title.contains("Suki"))
            .unwrap();
        assert!(azi_only < generic_insomnia);
    }

    #[test]
    fn persists_restores_and_clears_login_cookies() {
        let cookie_file = test_cookie_path();
        let client = BilibiliClient::new(cookie_file.clone()).unwrap();
        let url = Url::parse("https://api.bilibili.com/").unwrap();
        client.jar.add_cookie_str(
            "SESSDATA=abc%2C123; Domain=.bilibili.com; Path=/; Secure; HttpOnly",
            &url,
        );
        client
            .jar
            .add_cookie_str("buvid3=guest-id; Domain=.bilibili.com; Path=/", &url);
        client.persist_cookies().unwrap();

        let session_file = cookie_file.with_extension("bin");
        assert!(session_file.is_file());
        assert!(!cookie_file.exists(), "plaintext session was not removed");

        let restored = BilibiliClient::new(cookie_file.clone()).unwrap();
        let header = restored.jar.cookies(&url).expect("restored cookies");
        let value = header.to_str().unwrap();
        assert!(value.contains("SESSDATA=abc%2C123"));
        assert!(value.contains("buvid3=guest-id"));

        restored.clear_session().unwrap();
        let header = restored.jar.cookies(&url).expect("guest cookies remain");
        let value = header.to_str().unwrap();
        assert!(!value.contains("SESSDATA="));
        assert!(value.contains("buvid3=guest-id"));
        let _ = fs::remove_file(&cookie_file);
        let _ = fs::remove_file(cookie_file.with_extension("bin"));
        let _ = fs::remove_file(session_file);
    }

    #[test]
    fn reads_csrf_token_from_cookie_jar() {
        let client = test_client();
        let url = Url::parse("https://api.bilibili.com/").unwrap();
        client
            .jar
            .add_cookie_str("bili_jct=test-csrf; Domain=.bilibili.com; Path=/", &url);
        assert_eq!(client.csrf_token().as_deref(), Some("test-csrf"));
    }

    #[test]
    fn migrates_legacy_bilibili_cookies_file() {
        let cookie_file = test_cookie_path();
        let older_cookie_file = cookie_file.with_file_name("bilibili-cookies.json");
        let session_file = cookie_file.with_extension("bin");
        let payload = br#"[{"name":"SESSDATA","value":"legacy-session"}]"#;
        fs::write(&older_cookie_file, payload).unwrap();

        let client = BilibiliClient::new(cookie_file.clone()).unwrap();
        let url = Url::parse("https://api.bilibili.com/").unwrap();
        let header = client.jar.cookies(&url).expect("restored legacy cookies");
        assert!(header.to_str().unwrap().contains("SESSDATA=legacy-session"));
        assert!(session_file.is_file());
        assert!(!cookie_file.exists());
        assert!(!older_cookie_file.exists());

        let restored = BilibiliClient::new(cookie_file.clone()).unwrap();
        let header = restored
            .jar
            .cookies(&url)
            .expect("restored encrypted cookies");
        assert!(header.to_str().unwrap().contains("SESSDATA=legacy-session"));

        let _ = fs::remove_file(&cookie_file);
        let _ = fs::remove_file(session_file);
        let _ = fs::remove_file(older_cookie_file);
    }

    #[tokio::test]
    async fn favorite_add_requires_login_before_network() {
        let error = test_client()
            .add_favorite("BV1q4FTeBEMj", 123456)
            .await
            .unwrap_err();
        assert!(error.contains("登录"));
    }

    #[tokio::test]
    async fn favorite_folder_writes_require_login_before_network() {
        let client = test_client();
        let create_error = client
            .create_favorite_folder("夜间播放", "", false)
            .await
            .unwrap_err();
        assert!(create_error.contains("登录"));

        let delete_error = client.delete_favorite_folder(123456).await.unwrap_err();
        assert!(delete_error.contains("登录"));

        let remove_error = client
            .remove_favorite_items(123456, &[987654])
            .await
            .unwrap_err();
        assert!(remove_error.contains("登录"));
    }

    #[test]
    fn normalizes_favorite_content_order() {
        assert_eq!(favorite_order("mtime"), "mtime");
        assert_eq!(favorite_order("view"), "view");
        assert_eq!(favorite_order("pubtime"), "pubtime");
        assert_eq!(favorite_order("unsupported"), "mtime");
    }

    #[test]
    fn parses_favorite_folders_and_media_pages() {
        let folders: FavoriteFolderListData = serde_json::from_value(serde_json::json!({
            "count": 1,
            "has_more": false,
            "list": [{
                "id": 123456,
                "title": "夜间播放",
                "cover": "http://i0.hdslb.com/cover.jpg",
                "media_count": 24
            }]
        }))
        .unwrap();
        assert!(!folders.has_more);
        assert_eq!(folders.list[0].id, 123456);
        assert_eq!(folders.list[0].media_count, 24);

        let info: FavoriteFolderInfo = serde_json::from_value(serde_json::json!({
            "id": 123456,
            "media_count": 24,
            "cnt_info": {
                "collect": 0,
                "play": 163
            }
        }))
        .unwrap();
        assert_eq!(info.cnt_info.unwrap().play, 163);

        let page: FavoriteResourceData = serde_json::from_value(serde_json::json!({
            "info": {
                "id": 123456,
                "title": "夜间播放",
                "media_count": 24,
                "cnt_info": {
                    "play": 163
                }
            },
            "has_more": true,
            "medias": [{
                "id": 987654321,
                "bvid": "BV1q4FTeBEMj",
                "title": "第一首 <em class=\"keyword\">歌</em>",
                "cover": "//i0.hdslb.com/cover.jpg",
                "duration": 245,
                "page": 3,
                "intro": "简介",
                "upper": {"name": "音乐 UP"},
                "ugc": {"first_cid": 987654}
            }, {
                "bvid": "not-a-bvid",
                "title": "无效视频"
            }]
        }))
        .unwrap();
        let media = page.medias.unwrap();
        let info = page.info.unwrap();
        assert_eq!(info.media_count, 24);
        assert_eq!(info.cnt_info.unwrap().play, 163);
        assert_eq!(media.len(), 2);
        assert!(valid_bvid(&media[0].bvid));
        assert_eq!(media[0].id, 987654321);
        assert_eq!(media[0].page, 3);
        assert_eq!(media[0].ugc.as_ref().unwrap().first_cid, 987654);
        assert!(!valid_bvid(&media[1].bvid));
    }

    #[tokio::test]
    #[ignore = "requires live Bilibili network access"]
    async fn live_search_parts_and_proxied_audio() {
        let client = test_client();
        let search = client.search("夜曲 周杰伦", 1, true).await.unwrap();
        let item = search.items.first().expect("search result");
        let video = client.video_parts(&item.bvid).await.unwrap();
        let part = video.parts.first().expect("playable part");
        let audio = client.audio_source(&video.bvid, part.cid, 0).await.unwrap();
        assert!(!audio.options.is_empty());
        let hires = client
            .audio_source(&video.bvid, part.cid, 30251)
            .await
            .unwrap();
        if hires.options.iter().any(|option| option.id == 30251) {
            assert_eq!(hires.quality_id, 30251);
        } else {
            assert!(hires.fallback);
            assert_ne!(hires.quality_id, 30251);
        }
        let media = crate::local_media::LocalMedia::start(test_cover_cache_dir())
            .await
            .unwrap();
        let url = media
            .register_remote(audio.urls, audio.mime_type)
            .expect("proxy url");
        let response = reqwest::Client::new()
            .get(url)
            .header("Range", "bytes=0-1023")
            .send()
            .await
            .unwrap();
        assert_eq!(response.status(), reqwest::StatusCode::PARTIAL_CONTENT);
        assert_eq!(response.bytes().await.unwrap().len(), 1024);
    }

    #[tokio::test]
    #[ignore = "requires live Bilibili network access"]
    async fn live_download_source_and_transcode_to_mp3() {
        let client = test_client();
        let search = client.search("夜曲 周杰伦", 1, true).await.unwrap();
        let item = search.items.first().expect("search result");
        let video = client.video_parts(&item.bvid).await.unwrap();
        let part = video.parts.first().expect("playable part");
        let cover = if video.source_cover_url.is_empty() {
            None
        } else {
            Some(
                crate::audio_convert::square_cover_jpeg(
                    &download_cover_url(&client.client, &video.source_cover_url)
                        .await
                        .unwrap(),
                )
                .unwrap(),
            )
        };
        let audio = client.audio_source(&video.bvid, part.cid, 0).await.unwrap();
        let extension = audio_download_extension(&audio.mime_type);
        let directory = std::env::temp_dir().join(format!(
            "bilimusic-next-live-download-{}",
            uuid::Uuid::new_v4()
        ));
        fs::create_dir_all(&directory).unwrap();
        let source = directory.join(format!("source.{extension}"));
        let mut downloaded = false;
        for url in &audio.urls {
            if download_audio_url(&client.client, url, &source, 0, None, |_, _, _| {})
                .await
                .is_ok()
            {
                downloaded = true;
                break;
            }
        }
        assert!(downloaded);
        if audio.lossless {
            let flac = if crate::audio_convert::is_native_flac(&source).unwrap() {
                source.clone()
            } else {
                let flac = directory.join("source.flac");
                crate::audio_convert::extract_flac_from_mp4(&source, &flac).unwrap();
                flac
            };
            assert!(fs::metadata(&flac).unwrap().len() > source.metadata().unwrap().len() / 2);
            crate::audio_convert::write_audio_tags(
                &flac,
                &video.title,
                &video.artist,
                Some("B站音乐"),
                cover.as_deref(),
            )
            .unwrap();
        } else if extension == "m4a" {
            let mp3 = directory.join("source.mp3");
            crate::audio_convert::transcode_to_mp3(&source, &mp3).unwrap();
            assert!(fs::metadata(&mp3).unwrap().len() > 8_000);
            crate::audio_convert::write_audio_tags(
                &mp3,
                &video.title,
                &video.artist,
                Some("B站音乐"),
                cover.as_deref(),
            )
            .unwrap();
            let header = fs::read(&mp3).unwrap();
            assert_eq!(&header[..5], b"ID3\x03\x00");
        }
        fs::remove_dir_all(directory).unwrap();
    }

    #[tokio::test]
    #[ignore = "requires live Bilibili network access"]
    async fn live_search_prioritizes_artist_and_song_terms() {
        let client = test_client();
        let search = client.search("阿梓 失眠", 1, true).await.unwrap();
        let top = &search.items[..search.items.len().min(5)];
        assert!(!top.is_empty());
        assert!(
            top.iter()
                .all(|item| item.title.contains("阿梓") && item.title.contains("失眠"))
        );
    }

    #[tokio::test]
    #[ignore = "requires live Bilibili network access"]
    async fn live_login_qr_generation_returns_poll_state() {
        let client = test_client();
        let qr = client.login_qr().await.unwrap();
        assert!(qr.url.starts_with("https://"));
        assert!(!qr.qrcode_key.is_empty());
        let poll = client.poll_login(&qr.qrcode_key).await.unwrap();
        assert!(matches!(
            poll.status.as_str(),
            "pending" | "scanned" | "confirmed" | "expired"
        ));
        let account = client.account().await.unwrap();
        assert!(!account.is_logged_in);
    }

    #[tokio::test]
    #[ignore = "requires a logged-in Bilibili account session"]
    async fn live_logged_in_account_reads_favorites() {
        let source = PathBuf::from(
            std::env::var("BILIMUSIC_SESSION_FILE")
                .expect("set BILIMUSIC_SESSION_FILE to the saved account session"),
        );
        let cookie_file = test_cookie_path();
        let cache_file = cookie_file.with_file_name("bilibili-favorites-cache.json");
        fs::copy(&source, &cookie_file).expect("copy account session");
        let client = BilibiliClient::new(cookie_file.clone()).unwrap();

        let folders = client.favorite_folders().await.unwrap();
        assert!(
            !folders.is_empty(),
            "logged-in account has no favorite folders"
        );
        let first = folders
            .iter()
            .find(|folder| folder.media_count > 0)
            .unwrap_or(&folders[0]);
        assert!(!first.source_cover_url.is_empty());
        let page = client
            .favorite_items(first.id, 1, FAVORITE_PAGE_SIZE, "mtime")
            .await
            .unwrap();
        assert_eq!(page.page, 1);
        assert_eq!(page.page_size, FAVORITE_PAGE_SIZE);
        assert!(page.media_count >= page.items.len() as u64);
        if let Some(item) = page.items.first() {
            assert!(!item.source_cover_url.is_empty());
            let video = client.video_parts(&item.bvid).await.unwrap();
            assert!(!video.parts.is_empty());
            assert!(!video.source_cover_url.is_empty());
        }
        assert!(cache_file.is_file(), "favorite cache was not written");

        let _ = fs::remove_file(&cookie_file);
        let _ = fs::remove_file(cookie_file.with_extension("bin"));
        let _ = fs::remove_file(cache_file);
    }

    #[tokio::test]
    #[ignore = "requires a logged-in Bilibili account session"]
    async fn live_logged_in_account_can_request_hires() {
        let source = PathBuf::from(
            std::env::var("BILIMUSIC_SESSION_FILE")
                .expect("set BILIMUSIC_SESSION_FILE to the saved account session"),
        );
        let cookie_file = test_cookie_path();
        fs::copy(&source, &cookie_file).expect("copy account session");
        let client = BilibiliClient::new(cookie_file.clone()).unwrap();

        let account = client.account().await.unwrap();
        assert!(
            account.is_logged_in,
            "saved Bilibili session is not logged in"
        );
        assert_eq!(account.vip_status, 1, "saved account has no active VIP");

        let mut selected = None;
        'queries: for query in ["Hi-Res 无损 音乐", "周杰伦 夜曲 Hi-Res", "Hi-Res 歌曲"]
        {
            let search = client.search(query, 1, true).await.unwrap();
            for item in search.items.iter().take(8) {
                let video = client.video_parts(&item.bvid).await.unwrap();
                for part in video.parts.iter().take(2) {
                    let audio = client
                        .audio_source(&video.bvid, part.cid, 30251)
                        .await
                        .unwrap();
                    if audio.quality_id == 30251 {
                        println!(
                            "Hi-Res verified: bvid={} quality={} bandwidth={}",
                            video.bvid, audio.quality_label, audio.bandwidth
                        );
                        selected = Some(audio);
                        break 'queries;
                    }
                }
            }
        }

        let hires = selected.expect("no tested video exposed Hi-Res audio");
        assert!(hires.lossless);
        assert!(!hires.fallback);
        assert_eq!(hires.requested_quality_id, 30251);

        let media = crate::local_media::LocalMedia::start(test_cover_cache_dir())
            .await
            .unwrap();
        let url = media
            .register_remote(hires.urls, hires.mime_type)
            .expect("proxy url");
        let response = reqwest::Client::new()
            .get(url)
            .header("Range", "bytes=0-1023")
            .send()
            .await
            .unwrap();
        assert_eq!(response.status(), reqwest::StatusCode::PARTIAL_CONTENT);
        assert_eq!(response.bytes().await.unwrap().len(), 1024);

        let _ = fs::remove_file(&cookie_file);
        let _ = fs::remove_file(cookie_file.with_extension("bin"));
    }
}
