// v1.0 ｜ 2026-12-06 ｜ B 站接口数据结构与前端返回类型（从 bilibili.rs 拆出）

use serde::{Deserialize, Serialize};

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
pub struct BiliVideoSource {
    pub video_url: String,
    pub codecs: String,
    pub width: u32,
    pub height: u32,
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
    pub(super) fn logged_out() -> Self {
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

#[derive(Debug, Deserialize)]
pub(super) struct SearchData {
    pub(super) result: Option<Vec<SearchVideo>>,
    #[serde(default, rename = "numResults")]
    pub(super) total: u64,
    #[serde(default)]
    pub(super) page: u32,
}

#[derive(Debug, Deserialize)]
pub(super) struct LoginQrData {
    #[serde(default)]
    pub(super) url: String,
    #[serde(default)]
    pub(super) qrcode_key: String,
}

#[derive(Debug, Deserialize)]
pub(super) struct LoginPollData {
    #[serde(default)]
    pub(super) code: i32,
    #[serde(default)]
    pub(super) message: String,
}

#[derive(Debug, Deserialize)]
pub(super) struct NavData {
    #[serde(default, rename = "isLogin")]
    pub(super) is_login: bool,
    #[serde(default)]
    pub(super) mid: u64,
    #[serde(default)]
    pub(super) uname: String,
    #[serde(default)]
    pub(super) face: String,
    #[serde(default)]
    pub(super) level_info: Option<LevelInfo>,
    #[serde(default, rename = "vipStatus")]
    pub(super) vip_status: u8,
    #[serde(default, rename = "vipType")]
    pub(super) vip_type: u8,
    #[serde(default)]
    pub(super) vip_label: Option<VipLabel>,
    #[serde(default, rename = "is_senior_member")]
    pub(super) is_senior_member: u8,
}

#[derive(Debug, Deserialize)]
pub(super) struct LevelInfo {
    #[serde(default)]
    pub(super) current_level: u8,
}

#[derive(Debug, Deserialize)]
pub(super) struct VipLabel {
    #[serde(default)]
    pub(super) text: String,
}

#[derive(Debug, Deserialize)]
pub(super) struct FavoriteFolderListData {
    #[serde(default)]
    pub(super) list: Vec<FavoriteFolder>,
    #[serde(default)]
    pub(super) has_more: bool,
}

#[derive(Debug, Deserialize)]
pub(super) struct FavoriteFolder {
    #[serde(default)]
    pub(super) id: i64,
    #[serde(default)]
    pub(super) title: String,
    #[serde(default)]
    pub(super) cover: String,
    #[serde(default)]
    pub(super) media_count: u64,
}

#[derive(Debug, Deserialize)]
pub(super) struct FavoriteResourceData {
    #[serde(default)]
    pub(super) info: Option<FavoriteInfo>,
    #[serde(default)]
    pub(super) medias: Option<Vec<FavoriteMedia>>,
    #[serde(default)]
    pub(super) has_more: bool,
}

#[derive(Debug, Deserialize)]
pub(super) struct FavoriteInfo {
    #[serde(default)]
    pub(super) id: i64,
    #[serde(default)]
    pub(super) title: String,
    #[serde(default)]
    pub(super) media_count: u64,
    #[serde(default)]
    pub(super) cnt_info: Option<FavoriteFolderCountInfo>,
}

#[derive(Debug, Default, Deserialize)]
pub(super) struct FavoriteFolderCountInfo {
    #[serde(default)]
    pub(super) play: u64,
}

#[derive(Debug, Deserialize)]
pub(super) struct FavoriteFolderInfo {
    #[serde(default)]
    pub(super) cnt_info: Option<FavoriteFolderCountInfo>,
}

#[derive(Debug, Deserialize)]
pub(super) struct FavoriteMedia {
    #[serde(default)]
    pub(super) id: i64,
    #[serde(default)]
    pub(super) bvid: String,
    #[serde(default)]
    pub(super) title: String,
    #[serde(default)]
    pub(super) cover: String,
    #[serde(default)]
    pub(super) duration: u64,
    #[serde(default)]
    pub(super) page: u32,
    #[serde(default)]
    pub(super) intro: String,
    #[serde(default)]
    pub(super) upper: Option<FavoriteUpper>,
    #[serde(default)]
    pub(super) ugc: Option<FavoriteUgc>,
}

#[derive(Debug, Deserialize)]
pub(super) struct FavoriteUpper {
    #[serde(default)]
    pub(super) name: String,
}

#[derive(Debug, Deserialize)]
pub(super) struct FavoriteUgc {
    #[serde(default)]
    pub(super) first_cid: i64,
}

#[derive(Debug, Deserialize)]
pub(super) struct CreatedFavoriteFolder {
    #[serde(default)]
    pub(super) id: i64,
}

#[derive(Debug, Deserialize)]
pub(super) struct SearchVideo {
    #[serde(default)]
    pub(super) bvid: String,
    #[serde(default)]
    pub(super) title: String,
    #[serde(default)]
    pub(super) author: String,
    #[serde(default)]
    pub(super) pic: String,
    #[serde(default)]
    pub(super) duration: String,
    #[serde(default)]
    pub(super) play: u64,
    #[serde(default)]
    pub(super) description: String,
    #[serde(default)]
    pub(super) typeid: String,
    #[serde(default)]
    pub(super) typename: String,
}

#[derive(Debug, Deserialize)]
pub(super) struct DetailData {
    pub(super) bvid: String,
    pub(super) aid: i64,
    pub(super) title: String,
    #[serde(default)]
    pub(super) pic: String,
    #[serde(default)]
    pub(super) desc: Option<String>,
    pub(super) owner: Owner,
    #[serde(default)]
    pub(super) stat: Option<Stat>,
    pub(super) pages: Option<Vec<PageData>>,
}

#[derive(Debug, Deserialize)]
pub(super) struct Owner {
    pub(super) name: String,
}

#[derive(Debug, Deserialize)]
pub(super) struct Stat {
    #[serde(default)]
    pub(super) view: Option<u64>,
}

#[derive(Debug, Deserialize)]
pub(super) struct PageData {
    pub(super) cid: i64,
    pub(super) page: u32,
    #[serde(default)]
    pub(super) part: String,
    #[serde(default)]
    pub(super) duration: u64,
}

#[derive(Debug, Deserialize)]
pub(super) struct PlayData {
    pub(super) dash: Option<DashData>,
    #[serde(default)]
    pub(super) durl: Option<Vec<Durl>>,
}

#[derive(Debug, Deserialize)]
pub(super) struct DashData {
    pub(super) audio: Option<Vec<DashStream>>,
    pub(super) flac: Option<FlacData>,
    #[serde(default)]
    pub(super) video: Option<Vec<DashStream>>,
}

#[derive(Debug, Deserialize)]
pub(super) struct FlacData {
    pub(super) audio: Option<DashStream>,
}

#[derive(Debug, Deserialize)]
pub(super) struct DashStream {
    #[serde(default)]
    pub(super) id: u32,
    #[serde(default)]
    pub(super) base_url: String,
    #[serde(default, rename = "baseUrl")]
    pub(super) base_url_camel: String,
    #[serde(default)]
    pub(super) backup_url: Option<Vec<String>>,
    #[serde(default, rename = "backupUrl")]
    pub(super) backup_url_camel: Option<Vec<String>>,
    #[serde(default)]
    pub(super) mime_type: String,
    #[serde(default, rename = "mimeType")]
    pub(super) mime_type_camel: String,
    #[serde(default)]
    pub(super) codecs: String,
    #[serde(default)]
    pub(super) bandwidth: u64,
    #[serde(default)]
    pub(super) width: u32,
    #[serde(default)]
    pub(super) height: u32,
}

#[derive(Debug, Deserialize)]
pub(super) struct Durl {
    #[serde(default)]
    pub(super) url: String,
    #[serde(default)]
    pub(super) backup_url: Option<Vec<String>>,
}
