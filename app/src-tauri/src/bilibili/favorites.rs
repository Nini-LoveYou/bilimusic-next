// v1.0 ｜ 2026-12-06 ｜ 收藏夹读写、分页与本地缓存（从 bilibili.rs 拆出）

use super::models::{
    BiliFavoriteFolder, BiliFavoriteFoldersCache, BiliFavoriteMedia, BiliFavoritePage,
    BiliFavoritePageCache, CreatedFavoriteFolder, FavoriteFolderInfo, FavoriteFolderListData,
    FavoriteResourceData,
};
use super::util::{clean_html, favorite_order, normalize_cover_url, valid_bvid};
use super::{
    API_BASE, BilibiliClient, FAVORITE_CACHE_VERSION, FAVORITE_PAGE_SIZE, FOLDER_STATS_CONCURRENCY,
};
use crate::local_media::LocalMedia;
use futures_util::future::join_all;
use reqwest::Url;
use serde::{Deserialize, Serialize};
use std::{
    collections::{BTreeMap, HashSet},
    fs,
    path::PathBuf,
    time::{SystemTime, UNIX_EPOCH},
};

impl BilibiliClient {
    pub(super) async fn cached_favorite_folders(
        &self,
        mid: u64,
    ) -> Option<BiliFavoriteFoldersCache> {
        if mid == 0 {
            return None;
        }
        self.favorites_cache.lock().await.folders(mid)
    }

    pub(super) async fn cached_favorite_page(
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

    pub(super) async fn store_favorite_folders(&self, mid: u64, folders: &[BiliFavoriteFolder]) {
        if mid == 0 {
            return;
        }
        let mut cache = self.favorites_cache.lock().await;
        cache.store_folders(mid, folders, unix_millis());
        cache.persist();
    }

    pub(super) async fn store_favorite_page(&self, page: &BiliFavoritePage, order: &str) {
        let mut cache = self.favorites_cache.lock().await;
        cache.store_page(page, order, unix_millis());
        cache.persist();
    }

    pub(super) async fn invalidate_favorite_folder_lists(&self) {
        let mut cache = self.favorites_cache.lock().await;
        cache.invalidate_folder_lists();
        cache.persist();
    }

    pub(super) async fn invalidate_favorite_media(&self, media_id: i64) {
        let mut cache = self.favorites_cache.lock().await;
        cache.invalidate_folder_lists();
        cache.invalidate_pages(media_id);
        cache.persist();
    }

    pub(super) async fn favorite_folders(&self) -> Result<Vec<BiliFavoriteFolder>, String> {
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

    pub(super) async fn favorite_folder_play_count(&self, media_id: i64) -> Result<u64, String> {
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

    pub(super) async fn favorite_items(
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

    pub(super) async fn add_favorite(&self, bvid: &str, media_id: i64) -> Result<(), String> {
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

    pub(super) async fn create_favorite_folder(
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

    pub(super) async fn delete_favorite_folder(&self, media_id: i64) -> Result<(), String> {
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

    pub(super) async fn remove_favorite_items(
        &self,
        media_id: i64,
        aids: &[i64],
    ) -> Result<(), String> {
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

#[derive(Debug, Serialize, Deserialize)]
pub(super) struct FavoriteCacheFile {
    #[serde(default)]
    pub(super) version: u32,
    #[serde(default)]
    pub(super) folders: BTreeMap<String, BiliFavoriteFoldersCache>,
    #[serde(default)]
    pub(super) pages: BTreeMap<String, BiliFavoritePageCache>,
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

pub(super) struct FavoriteCacheStore {
    pub(super) path: PathBuf,
    pub(super) data: FavoriteCacheFile,
}

impl FavoriteCacheStore {
    pub(super) fn load(path: PathBuf) -> Self {
        let data = fs::read(&path)
            .ok()
            .and_then(|bytes| serde_json::from_slice::<FavoriteCacheFile>(&bytes).ok())
            .filter(|data| data.version == FAVORITE_CACHE_VERSION)
            .unwrap_or_default();
        Self { path, data }
    }

    pub(super) fn folders(&self, mid: u64) -> Option<BiliFavoriteFoldersCache> {
        self.data.folders.get(&mid.to_string()).cloned()
    }

    pub(super) fn store_folders(
        &mut self,
        mid: u64,
        folders: &[BiliFavoriteFolder],
        cached_at: u64,
    ) {
        self.data.folders.insert(
            mid.to_string(),
            BiliFavoriteFoldersCache {
                folders: folders.to_vec(),
                cached_at,
            },
        );
    }

    pub(super) fn page(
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

    pub(super) fn store_page(&mut self, page: &BiliFavoritePage, order: &str, cached_at: u64) {
        self.data.pages.insert(
            favorite_page_cache_key(page.folder_id, page.page, page.page_size, order),
            BiliFavoritePageCache {
                page: page.clone(),
                cached_at,
            },
        );
    }

    pub(super) fn invalidate_folder_lists(&mut self) {
        self.data.folders.clear();
    }

    pub(super) fn invalidate_pages(&mut self, media_id: i64) {
        let prefix = format!("{media_id}:");
        self.data.pages.retain(|key, _| !key.starts_with(&prefix));
    }

    pub(super) fn persist(&self) {
        if let Err(error) = self.write() {
            eprintln!("B站收藏夹缓存写入失败：{error}");
        }
    }

    pub(super) fn write(&self) -> Result<(), String> {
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

pub(super) fn favorite_page_cache_key(
    media_id: i64,
    page: u32,
    page_size: u32,
    order: &str,
) -> String {
    format!(
        "{media_id}:{}:{}:{}",
        page.max(1),
        page_size.clamp(1, FAVORITE_PAGE_SIZE),
        favorite_order(order)
    )
}

pub(super) fn unix_millis() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_millis() as u64)
        .unwrap_or(0)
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

pub(super) fn register_favorite_folder_cover(media: &LocalMedia, folder: &mut BiliFavoriteFolder) {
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

pub(super) fn register_favorite_media_cover(media: &LocalMedia, item: &mut BiliFavoriteMedia) {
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
