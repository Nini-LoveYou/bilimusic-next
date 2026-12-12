// v1.2 ｜ 2026-12-06 ｜ 下载设置、暂停取消控制与离线索引

use regex::Regex;
use serde::{Deserialize, Serialize};
use std::{
    collections::{HashMap, HashSet},
    fs,
    path::{Path, PathBuf},
    sync::{LazyLock, Mutex},
};
use tauri::{Emitter, Manager};

const DOWNLOAD_FOLDER: &str = "BiliMusic Next";
const DOWNLOAD_SETTINGS_FILE: &str = "download-settings.json";
const DOWNLOAD_INDEX_FILE: &str = "download-index.json";
const HIDDEN_DOWNLOADS_FILE: &str = "hidden-downloads.json";
const MAX_FILE_STEM_CHARS: usize = 120;
pub const DOWNLOAD_PROGRESS_EVENT: &str = "download-progress";
pub const DOWNLOAD_PAUSED_ERROR: &str = "下载已暂停";
pub const DOWNLOAD_CANCELLED_ERROR: &str = "下载已取消";

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum DownloadCancelKind {
    Pause,
    Cancel,
}

impl DownloadCancelKind {
    pub fn error_message(self) -> &'static str {
        match self {
            Self::Pause => DOWNLOAD_PAUSED_ERROR,
            Self::Cancel => DOWNLOAD_CANCELLED_ERROR,
        }
    }
}

#[derive(Default)]
pub struct DownloadControl {
    requests: Mutex<HashMap<String, DownloadCancelKind>>,
}

impl DownloadControl {
    fn request(&self, download_id: &str, kind: DownloadCancelKind) {
        if let Ok(mut requests) = self.requests.lock() {
            requests.insert(download_id.to_owned(), kind);
        }
    }

    pub fn requested(&self, download_id: &str) -> Option<DownloadCancelKind> {
        self.requests
            .lock()
            .ok()
            .and_then(|requests| requests.get(download_id).copied())
    }

    pub fn clear(&self, download_id: &str) {
        if let Ok(mut requests) = self.requests.lock() {
            requests.remove(download_id);
        }
    }
}

fn validated_download_id(download_id: &str) -> Result<&str, String> {
    let download_id = download_id.trim();
    if download_id.is_empty() || download_id.len() > 128 {
        return Err("下载任务标识不合法。".into());
    }
    Ok(download_id)
}

#[tauri::command]
pub fn pause_download(
    control: tauri::State<'_, DownloadControl>,
    download_id: String,
) -> Result<(), String> {
    control.request(
        validated_download_id(&download_id)?,
        DownloadCancelKind::Pause,
    );
    Ok(())
}

#[tauri::command]
pub fn cancel_download(
    control: tauri::State<'_, DownloadControl>,
    download_id: String,
) -> Result<(), String> {
    control.request(
        validated_download_id(&download_id)?,
        DownloadCancelKind::Cancel,
    );
    Ok(())
}

#[derive(Clone, Copy, Debug, Default, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum DownloadStage {
    #[default]
    Downloading,
    Transcoding,
    Embedding,
    Completed,
    Failed,
}

#[derive(Clone, Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DownloadProgress {
    pub id: String,
    pub title: String,
    pub stage: DownloadStage,
    pub percent: Option<f64>,
    pub downloaded_bytes: u64,
    pub total_bytes: Option<u64>,
    pub speed_bytes_per_second: Option<f64>,
    pub file_name: Option<String>,
    pub format: Option<String>,
    pub quality_label: Option<String>,
    pub cover_embedded: Option<bool>,
    pub message: Option<String>,
    pub error: Option<String>,
    pub temporary_file: Option<String>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DownloadSettings {
    pub directory: String,
    pub default_directory: String,
    pub is_custom: bool,
    pub file_name_rule: String,
    pub delete_local_file_on_remove: bool,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct DownloadDisplayName {
    pub artist: String,
    pub title: String,
}

#[derive(Default, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct DownloadSettingsFile {
    directory: Option<String>,
    file_name_rule: Option<String>,
    #[serde(default)]
    delete_local_file_on_remove: Option<bool>,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum DownloadFileNameRule {
    #[default]
    ArtistTitle,
    TitleArtist,
    Title,
}

impl DownloadFileNameRule {
    pub fn parse(value: &str) -> Self {
        match value.trim() {
            "title-artist" => Self::TitleArtist,
            "title" => Self::Title,
            _ => Self::ArtistTitle,
        }
    }

    pub fn as_str(self) -> &'static str {
        match self {
            Self::ArtistTitle => "artist-title",
            Self::TitleArtist => "title-artist",
            Self::Title => "title",
        }
    }
}

#[derive(Default, Deserialize, Serialize)]
struct HiddenDownloadsFile {
    #[serde(default)]
    keys: Vec<String>,
}

impl DownloadProgress {
    pub fn new(id: &str, title: &str, stage: DownloadStage) -> Self {
        Self {
            id: id.to_owned(),
            title: title.to_owned(),
            stage,
            ..Self::default()
        }
    }

    pub fn with_download_stats(
        mut self,
        downloaded_bytes: u64,
        total_bytes: Option<u64>,
        speed_bytes_per_second: Option<f64>,
    ) -> Self {
        self.downloaded_bytes = downloaded_bytes;
        self.total_bytes = total_bytes;
        self.speed_bytes_per_second = speed_bytes_per_second;
        self.percent = total_bytes
            .filter(|total| *total > 0)
            .map(|total| (downloaded_bytes as f64 / total as f64 * 100.0).clamp(0.0, 100.0));
        self
    }

    pub fn with_message(mut self, message: impl Into<String>) -> Self {
        self.message = Some(message.into());
        self
    }

    pub fn with_error(mut self, error: impl Into<String>) -> Self {
        self.error = Some(error.into());
        self
    }

    pub fn with_output(
        mut self,
        file_name: impl Into<String>,
        format: impl Into<String>,
        quality_label: impl Into<String>,
        cover_embedded: bool,
    ) -> Self {
        self.file_name = Some(file_name.into());
        self.format = Some(format.into());
        self.quality_label = Some(quality_label.into());
        self.cover_embedded = Some(cover_embedded);
        self
    }

    pub fn with_temporary_file(mut self, file_name: impl Into<String>) -> Self {
        self.temporary_file = Some(file_name.into());
        self
    }
}

pub fn emit_download_progress(app: &tauri::AppHandle, progress: DownloadProgress) {
    if let Err(error) = app.emit(DOWNLOAD_PROGRESS_EVENT, progress) {
        eprintln!("发送下载任务进度失败：{error}");
    }
}

fn app_config_path(app: &tauri::AppHandle, file_name: &str) -> Result<PathBuf, String> {
    let directory = app
        .path()
        .app_data_dir()
        .map_err(|error| format!("无法定位应用数据目录：{error}"))?;
    fs::create_dir_all(&directory).map_err(|error| format!("无法创建应用数据目录：{error}"))?;
    Ok(directory.join(file_name))
}

fn read_settings_file(app: &tauri::AppHandle) -> DownloadSettingsFile {
    let Ok(path) = app_config_path(app, DOWNLOAD_SETTINGS_FILE) else {
        return DownloadSettingsFile::default();
    };
    fs::read(path)
        .ok()
        .and_then(|bytes| serde_json::from_slice(&bytes).ok())
        .unwrap_or_default()
}

fn write_settings_file(
    app: &tauri::AppHandle,
    settings: &DownloadSettingsFile,
) -> Result<(), String> {
    let path = app_config_path(app, DOWNLOAD_SETTINGS_FILE)?;
    let bytes = serde_json::to_vec_pretty(settings)
        .map_err(|error| format!("无法序列化下载设置：{error}"))?;
    fs::write(path, bytes).map_err(|error| format!("无法保存下载设置：{error}"))
}

#[derive(Default, Deserialize, Serialize)]
struct DownloadIndexFile {
    #[serde(default)]
    version: u32,
    #[serde(default)]
    tracks: HashMap<String, String>,
}

static DOWNLOAD_INDEX_LOCK: LazyLock<Mutex<()>> = LazyLock::new(|| Mutex::new(()));

fn read_download_index(app: &tauri::AppHandle) -> DownloadIndexFile {
    let Ok(path) = app_config_path(app, DOWNLOAD_INDEX_FILE) else {
        return DownloadIndexFile::default();
    };
    fs::read(path)
        .ok()
        .and_then(|bytes| serde_json::from_slice(&bytes).ok())
        .unwrap_or_default()
}

fn write_download_index(app: &tauri::AppHandle, index: &DownloadIndexFile) -> Result<(), String> {
    let path = app_config_path(app, DOWNLOAD_INDEX_FILE)?;
    let bytes =
        serde_json::to_vec_pretty(index).map_err(|error| format!("无法序列化下载索引：{error}"))?;
    fs::write(path, bytes).map_err(|error| format!("无法保存下载索引：{error}"))
}

fn download_index_key(bvid: &str, cid: i64) -> String {
    format!("{bvid}:{cid}")
}

pub fn record_downloaded_bilibili_track(
    app: &tauri::AppHandle,
    bvid: &str,
    cid: i64,
    file_name: &str,
) {
    let Some(file_name) = Path::new(file_name)
        .file_name()
        .and_then(|value| value.to_str())
    else {
        return;
    };
    let Ok(_guard) = DOWNLOAD_INDEX_LOCK.lock() else {
        return;
    };
    let mut index = read_download_index(app);
    index.version = 1;
    index
        .tracks
        .insert(download_index_key(bvid, cid), file_name.to_owned());
    let _ = write_download_index(app, &index);
}

fn forget_downloaded_index_files(app: &tauri::AppHandle, paths: &[PathBuf]) {
    let names = paths
        .iter()
        .filter_map(|path| path.file_name().and_then(|value| value.to_str()))
        .collect::<HashSet<_>>();
    if names.is_empty() {
        return;
    }
    let Ok(_guard) = DOWNLOAD_INDEX_LOCK.lock() else {
        return;
    };
    let mut index = read_download_index(app);
    let before = index.tracks.len();
    index
        .tracks
        .retain(|_, file_name| !names.contains(file_name.as_str()));
    if index.tracks.len() != before {
        let _ = write_download_index(app, &index);
    }
}

#[tauri::command]
pub fn find_downloaded_bilibili_track(
    app: tauri::AppHandle,
    bvid: String,
    cid: i64,
) -> Result<Option<String>, String> {
    let bvid = bvid.trim();
    if bvid.is_empty()
        || bvid.len() > 32
        || !bvid.bytes().all(|byte| byte.is_ascii_alphanumeric())
        || cid <= 0
    {
        return Ok(None);
    }
    let Ok(_guard) = DOWNLOAD_INDEX_LOCK.lock() else {
        return Ok(None);
    };
    let key = download_index_key(bvid, cid);
    let mut index = read_download_index(&app);
    let Some(file_name) = index.tracks.get(&key).cloned() else {
        return Ok(None);
    };
    let directory = download_directory(&app)?;
    let path = directory.join(&file_name);
    if path.is_file() {
        return Ok(Some(path.to_string_lossy().into_owned()));
    }
    index.tracks.remove(&key);
    let _ = write_download_index(&app, &index);
    Ok(None)
}

fn read_hidden_downloads_file(app: &tauri::AppHandle) -> HiddenDownloadsFile {
    let Ok(path) = app_config_path(app, HIDDEN_DOWNLOADS_FILE) else {
        return HiddenDownloadsFile::default();
    };
    fs::read(path)
        .ok()
        .and_then(|bytes| serde_json::from_slice(&bytes).ok())
        .unwrap_or_default()
}

fn write_hidden_downloads_file(
    app: &tauri::AppHandle,
    hidden: &HiddenDownloadsFile,
) -> Result<(), String> {
    let path = app_config_path(app, HIDDEN_DOWNLOADS_FILE)?;
    let bytes = serde_json::to_vec_pretty(hidden)
        .map_err(|error| format!("无法序列化下载记录：{error}"))?;
    fs::write(path, bytes).map_err(|error| format!("无法保存下载记录：{error}"))
}

pub fn default_download_directory(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let base = app
        .path()
        .download_dir()
        .or_else(|_| app.path().app_data_dir().map(|path| path.join("downloads")))
        .map_err(|error| format!("无法定位下载文件夹：{error}"))?;
    Ok(base.join(DOWNLOAD_FOLDER))
}

pub fn download_directory(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let configured = read_settings_file(app)
        .directory
        .map(|value| value.trim().to_owned())
        .filter(|value| !value.is_empty() && Path::new(value).is_absolute());
    let directory = configured
        .map(PathBuf::from)
        .unwrap_or(default_download_directory(app)?);
    fs::create_dir_all(&directory).map_err(|error| format!("无法创建下载文件夹：{error}"))?;
    Ok(directory)
}

fn download_settings(app: &tauri::AppHandle) -> Result<DownloadSettings, String> {
    let default_directory = default_download_directory(app)?;
    let file = read_settings_file(app);
    let configured = file
        .directory
        .map(|value| value.trim().to_owned())
        .filter(|value| !value.is_empty() && Path::new(value).is_absolute());
    let directory = configured
        .as_deref()
        .map(PathBuf::from)
        .unwrap_or_else(|| default_directory.clone());
    fs::create_dir_all(&directory).map_err(|error| format!("无法创建下载文件夹：{error}"))?;
    let file_name_rule = DownloadFileNameRule::parse(file.file_name_rule.as_deref().unwrap_or(""));
    Ok(DownloadSettings {
        directory: directory.to_string_lossy().into_owned(),
        default_directory: default_directory.to_string_lossy().into_owned(),
        is_custom: configured.is_some(),
        file_name_rule: file_name_rule.as_str().to_owned(),
        delete_local_file_on_remove: file.delete_local_file_on_remove.unwrap_or(false),
    })
}

pub fn download_file_name_rule(app: &tauri::AppHandle) -> DownloadFileNameRule {
    DownloadFileNameRule::parse(
        read_settings_file(app)
            .file_name_rule
            .as_deref()
            .unwrap_or(""),
    )
}

fn validate_download_directory(value: &str) -> Result<PathBuf, String> {
    let value = value.trim().trim_matches('"');
    if value.is_empty() {
        return Err("下载目录不能为空。".into());
    }
    let path = PathBuf::from(value);
    if !path.is_absolute() {
        return Err("请选择绝对路径作为下载目录。".into());
    }
    fs::create_dir_all(&path).map_err(|error| format!("无法创建下载目录：{error}"))?;
    if !path.is_dir() {
        return Err("选择的下载位置不是文件夹。".into());
    }
    Ok(path)
}

fn normalized_download_path(path: &Path) -> String {
    let text = path.to_string_lossy().replace('/', "\\");
    let text = text
        .strip_prefix(r"\\?\UNC\")
        .map(|value| format!(r"\\{value}"))
        .or_else(|| text.strip_prefix(r"\\?\").map(str::to_owned))
        .unwrap_or(text);
    text.to_lowercase()
}

pub fn hidden_download_key(path: &Path) -> String {
    format!(
        "{:x}",
        md5::compute(normalized_download_path(path).as_bytes())
    )
}

pub fn hidden_download_keys(app: &tauri::AppHandle) -> Result<HashSet<String>, String> {
    Ok(read_hidden_downloads_file(app).keys.into_iter().collect())
}

pub fn is_temporary_download_name(file_name: &str) -> bool {
    let name = file_name.to_ascii_lowercase();
    name.starts_with(".bilimusic-")
        || name.ends_with(".source.m4a")
        || name.ends_with(".source.flac")
        || name.ends_with(".tmp.flac")
        || name.ends_with(".tmp.mp3")
}

fn is_legacy_temporary_download_name(file_name: &str) -> bool {
    let name = file_name.to_ascii_lowercase();
    !name.starts_with(".bilimusic-")
        && (name.ends_with(".source.m4a")
            || name.ends_with(".source.flac")
            || name.ends_with(".tmp.flac")
            || name.ends_with(".tmp.mp3"))
}

pub fn cleanup_legacy_temporary_downloads(app: &tauri::AppHandle) {
    let Ok(directory) = download_directory(app) else {
        return;
    };
    let Ok(entries) = fs::read_dir(&directory) else {
        return;
    };
    for entry in entries.flatten() {
        let path = entry.path();
        let Some(file_name) = path.file_name().and_then(|value| value.to_str()) else {
            continue;
        };
        if path.is_file() && is_legacy_temporary_download_name(file_name) {
            let _ = fs::remove_file(&path);
        }
    }
}

#[tauri::command]
pub fn remove_download_temporary(app: tauri::AppHandle, file_name: String) -> Result<(), String> {
    let file_name = file_name.trim();
    if file_name.is_empty()
        || Path::new(file_name)
            .file_name()
            .and_then(|value| value.to_str())
            != Some(file_name)
        || !is_temporary_download_name(file_name)
    {
        return Ok(());
    }
    let path = download_directory(&app)?.join(file_name);
    if path.is_file() {
        fs::remove_file(&path).map_err(|error| format!("无法清理未完成的下载文件：{error}"))?;
    }
    Ok(())
}

fn add_hidden_download_paths(app: &tauri::AppHandle, paths: &[PathBuf]) -> Result<(), String> {
    let mut hidden = hidden_download_keys(app)?;
    for path in paths {
        hidden.insert(hidden_download_key(path));
    }
    let mut values: Vec<String> = hidden.into_iter().collect();
    values.sort();
    write_hidden_downloads_file(app, &HiddenDownloadsFile { keys: values })
}

fn remove_hidden_download_paths(app: &tauri::AppHandle, paths: &[PathBuf]) -> Result<(), String> {
    let remove: HashSet<String> = paths.iter().map(|path| hidden_download_key(path)).collect();
    let mut remaining: Vec<String> = hidden_download_keys(app)?
        .into_iter()
        .filter(|value| !remove.contains(value))
        .collect();
    remaining.sort();
    write_hidden_downloads_file(app, &HiddenDownloadsFile { keys: remaining })
}

pub fn mark_download_visible(app: &tauri::AppHandle, path: &Path) -> Result<(), String> {
    remove_hidden_download_paths(app, &[path.to_path_buf()])
}

fn validated_download_file(app: &tauri::AppHandle, path: &Path) -> Result<PathBuf, String> {
    let directory = fs::canonicalize(download_directory(app)?)
        .map_err(|error| format!("无法访问下载文件夹：{error}"))?;
    let path = fs::canonicalize(path).map_err(|_| "下载文件不存在或已经被移动。".to_string())?;
    if !path.starts_with(&directory) || !path.is_file() {
        return Err("只能操作下载文件夹内的音频文件。".into());
    }
    Ok(path)
}

static BRACKET_TAG_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"[【\[［]([^】\]］]{1,60})[】\]］]").unwrap());
static LEADING_ARTIST_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"^\s*[【\[［]([^】\]］]{1,40})[】\]］]\s*(.+)$").unwrap());
static BRACKETED_SONG_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"《([^》]{1,120})》").unwrap());
static SPACED_DASH_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"^(.+?)\s+[-–—－]\s+(.+)$").unwrap());
static CJK_DASH_RE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(
        r"^(.+?[\u{3400}-\u{4dbf}\u{4e00}-\u{9fff}\u{3040}-\u{30ff}])\s*[-–—－]\s*([\u{3400}-\u{4dbf}\u{4e00}-\u{9fff}\u{3040}-\u{30ff}].*)$",
    )
    .unwrap()
});
static ASCII_ARTIST_DASH_RE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(
        r"^([A-Za-z0-9][A-Za-z0-9 .&']{0,24})[-–—－]([\u{3400}-\u{4dbf}\u{4e00}-\u{9fff}].*)$",
    )
    .unwrap()
});
static DATE_LIKE_RE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(
        r"^(?:(?:19|20)\d{2}(?:[./\-年]\d{1,2}(?:[./\-月]\d{1,2}日?)?)?|\d{6}|\d{1,2}[./\-]\d{1,2})$",
    )
    .unwrap()
});
static TRAILING_GROUP_RE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?s)\s*[（(【\[]([^（()）【】\[\]]{1,160})[)）】\]]\s*$").unwrap()
});
static LEADING_GROUP_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"^\s*[（(]([^（()）]{1,160})[)）]\s*").unwrap());
static TRAILING_QUOTE_RE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r#"(?s)\s*(?:『([^』]{1,160})』|“([^”]{1,200})”|"([^"]{1,200})")\s*$"#).unwrap()
});
static SPACED_DASH_SPLIT_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"\s+[-–—－]\s*").unwrap());
static TRAILING_NOISE_RE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(
        r"(?i)(?:^|[\s!！?？.。,，、~～_\-–—|｜/·:：])(?:官方\s*MV|Official\s*MV|MV|PV|Hi-?\s*Res(?:无损音质)?|HIRES|FLAC|APE|无损(?:音质)?|4K|8K|1080P|720P|60帧|纯享版?|完整版|高清(?:版)?|现场(?:版)?|Live|翻唱|Cover|动态歌词|歌词版|伴奏|纯音乐|助眠|收藏|自用|搬运|推荐|首发|首播|新歌|主题曲|片尾曲|插曲|臻享|单曲|循环|试听)\s*[!！?？.。,，、~～_\-]*$",
    )
    .unwrap()
});
static TRAILING_COMPACT_NOISE_RE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(
        r"(?i)(?:官方\s*MV|MV|PV|Hi-?\s*Res(?:无损音质)?|HIRES|FLAC|APE|无损(?:音质)?|4K|8K|1080P|720P|60帧|纯享版?|完整版|高清(?:版)?|现场(?:版)?|翻唱|动态歌词|歌词版|伴奏|纯音乐|主题曲|片尾曲|插曲|臻享|试听)\s*[!！?？.。,，、~～_\-]*$",
    )
    .unwrap()
});
static TRAILING_DATE_RE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(
        r"(?i)(?:\s*[（(\[]?\s*(?:(?:19|20)\d{2}(?:[./\-年]\d{1,2}(?:[./\-月]\d{1,2}日?)?)|\d{6}|\d{1,2}[./\-]\d{1,2})\s*[)）\]]?)\s*$",
    )
    .unwrap()
});

impl DownloadDisplayName {
    pub fn file_stem_with_rule(&self, rule: DownloadFileNameRule) -> String {
        let artist = self.artist.trim();
        let title = self.title.trim();
        let has_artist = !artist.is_empty() && !artist.starts_with("未知");
        match rule {
            DownloadFileNameRule::Title => {
                if title.is_empty() {
                    artist.to_owned()
                } else {
                    title.to_owned()
                }
            }
            DownloadFileNameRule::TitleArtist => {
                if title.is_empty() {
                    artist.to_owned()
                } else if has_artist {
                    format!("{title}-{artist}")
                } else {
                    title.to_owned()
                }
            }
            DownloadFileNameRule::ArtistTitle => {
                if title.is_empty() {
                    artist.to_owned()
                } else if has_artist {
                    format!("{artist}-{title}")
                } else {
                    title.to_owned()
                }
            }
        }
    }
}

pub fn clean_bilibili_download_name(title: &str, uploader: &str) -> DownloadDisplayName {
    let uploader = clean_component(uploader);
    let uploader = if uploader.is_empty() {
        "未知歌手".to_owned()
    } else {
        uploader
    };
    let source = normalize_spaces(&strip_tag_brackets(title));
    if source.is_empty() {
        return DownloadDisplayName {
            artist: uploader,
            title: String::new(),
        };
    }

    let (mut artist, mut song) = if let Some((candidate, rest)) = leading_artist_bracket(&source) {
        let rest = strip_trailing_date_groups(&rest);
        let song = extract_bracketed_song(&rest)
            .map(|(song, _, _)| song)
            .or_else(|| quoted_tail_title(&rest))
            .unwrap_or(rest);
        (candidate, song)
    } else if let Some((song, prefix, suffix)) = extract_bracketed_song(&source) {
        let prefix = trim_leading_separators(&prefix);
        let artist = if is_name_like(prefix) {
            clean_component(prefix)
        } else {
            artist_from_suffix(&suffix).unwrap_or_else(|| uploader.clone())
        };
        (artist, song)
    } else if let Some((artist, song)) = split_artist_title(&source) {
        (artist, song)
    } else {
        (uploader.clone(), source.clone())
    };

    artist = clean_component(&artist);
    song = clean_component(&song);
    if artist.is_empty() {
        artist = uploader;
    }
    if song.is_empty() {
        song = clean_component(&source);
    }
    if song.is_empty() {
        song = "未知歌曲".to_owned();
    }
    DownloadDisplayName {
        artist,
        title: song,
    }
}

fn normalize_spaces(value: &str) -> String {
    value.split_whitespace().collect::<Vec<_>>().join(" ")
}

fn trim_leading_separators(value: &str) -> &str {
    value.trim_start_matches(|character: char| {
        character.is_whitespace()
            || matches!(
                character,
                '-' | '–'
                    | '—'
                    | '－'
                    | '_'
                    | '·'
                    | '|'
                    | '｜'
                    | '/'
                    | '\\'
                    | ','
                    | '，'
                    | ':'
                    | '：'
                    | ';'
                    | '；'
                    | '~'
                    | '～'
                    | '、'
            )
    })
}

fn is_separator(character: char) -> bool {
    character.is_whitespace()
        || matches!(
            character,
            '-' | '–'
                | '—'
                | '－'
                | '_'
                | '·'
                | '|'
                | '｜'
                | '/'
                | '\\'
                | ','
                | '，'
                | ':'
                | '：'
                | ';'
                | '；'
                | '~'
                | '～'
                | '!'
                | '！'
                | '?'
                | '？'
                | '.'
                | '。'
                | '、'
                | '"'
                | '“'
                | '”'
                | '『'
                | '』'
                | '「'
                | '」'
                | '《'
                | '》'
                | '【'
                | '】'
                | '['
                | ']'
                | '［'
                | '］'
        )
}

fn is_name_like(value: &str) -> bool {
    let value = value.trim();
    let count = value.chars().count();
    if !(1..=40).contains(&count)
        || is_noise_tag(value)
        || DATE_LIKE_RE.is_match(value)
        || value.chars().any(|character| {
            matches!(
                character,
                '。' | '！'
                    | '!'
                    | '?'
                    | '？'
                    | '，'
                    | ','
                    | '；'
                    | ';'
                    | '：'
                    | ':'
                    | '、'
                    | '“'
                    | '”'
                    | '"'
                    | '『'
                    | '』'
                    | '《'
                    | '》'
            )
        })
    {
        return false;
    }
    true
}

fn is_noise_tag(value: &str) -> bool {
    let value = value.trim();
    if value.is_empty() {
        return true;
    }
    if DATE_LIKE_RE.is_match(value) {
        return true;
    }
    let lower = value.to_lowercase();
    const NOISE_TERMS: &[&str] = &[
        "mv",
        "pv",
        "翻唱",
        "cover",
        "填词",
        "完整版",
        "纯享",
        "现场",
        "live",
        "4k",
        "8k",
        "1080p",
        "720p",
        "60帧",
        "hi-res",
        "hires",
        "hi res",
        "flac",
        "ape",
        "无损",
        "高清",
        "帧",
        "单曲",
        "循环",
        "收藏",
        "自用",
        "搬运",
        "推荐",
        "伴奏",
        "纯音乐",
        "remix",
        "官方",
        "首发",
        "首播",
        "上线",
        "新歌",
        "主题曲",
        "片尾曲",
        "插曲",
        "原唱",
        "原创",
        "臻享",
        "试听",
        "歌词",
        "助眠",
        "合集",
        "歌单",
    ];
    if NOISE_TERMS.iter().any(|term| lower.contains(term)) {
        return true;
    }
    let compact: String = value
        .chars()
        .filter(|character| !character.is_whitespace())
        .collect();
    compact.chars().count() <= 8
        && compact.chars().all(|character| {
            character.is_ascii_digit() || matches!(character, 'k' | 'K' | 'p' | 'P' | 'f' | 'F')
        })
}

fn strip_tag_brackets(value: &str) -> String {
    BRACKET_TAG_RE
        .replace_all(value, |captures: &regex::Captures<'_>| {
            let content = captures.get(1).map(|value| value.as_str()).unwrap_or("");
            if is_noise_tag(content) {
                String::new()
            } else {
                captures
                    .get(0)
                    .map(|value| value.as_str().to_owned())
                    .unwrap_or_default()
            }
        })
        .into_owned()
}

fn leading_artist_bracket(value: &str) -> Option<(String, String)> {
    let captures = LEADING_ARTIST_RE.captures(value)?;
    let artist = captures.get(1)?.as_str().trim();
    if !is_name_like(artist) {
        return None;
    }
    Some((
        artist.to_owned(),
        captures.get(2)?.as_str().trim().to_owned(),
    ))
}

fn extract_bracketed_song(value: &str) -> Option<(String, String, String)> {
    let captures = BRACKETED_SONG_RE.captures(value)?;
    let whole = captures.get(0)?;
    Some((
        captures.get(1)?.as_str().trim().to_owned(),
        value[..whole.start()].trim().to_owned(),
        value[whole.end()..].trim().to_owned(),
    ))
}

fn split_artist_title(value: &str) -> Option<(String, String)> {
    for pattern in [&*SPACED_DASH_RE, &*CJK_DASH_RE, &*ASCII_ARTIST_DASH_RE] {
        let Some(captures) = pattern.captures(value) else {
            continue;
        };
        let artist = captures.get(1)?.as_str().trim();
        let title = captures.get(2)?.as_str().trim();
        if is_name_like(artist) && !title.is_empty() {
            return Some((artist.to_owned(), title.to_owned()));
        }
    }
    None
}

fn artist_from_suffix(value: &str) -> Option<String> {
    let mut suffix = value.trim().to_owned();
    loop {
        let Some(captures) = LEADING_GROUP_RE.captures(&suffix) else {
            break;
        };
        let whole = captures.get(0)?;
        let content = captures.get(1)?.as_str().trim();
        let rest = suffix[whole.end()..].trim();
        if is_removable_group(content) || rest.chars().next().is_some_and(is_separator) {
            suffix = rest.to_owned();
        } else {
            break;
        }
    }
    let suffix = trim_leading_separators(&suffix);
    let suffix = strip_artist_promo_tail(suffix).trim();
    if suffix.is_empty() {
        return None;
    }
    let candidate = SPACED_DASH_SPLIT_RE
        .split(suffix)
        .next()
        .unwrap_or(suffix)
        .trim();
    is_name_like(candidate).then(|| candidate.to_owned())
}

fn strip_artist_promo_tail(value: &str) -> &str {
    const PROMO_BOUNDARIES: &[&str] = &[
        "百万装录音棚",
        "百万级录音棚",
        "百万录音棚",
        "录音棚",
        "试听",
        "双语歌词",
        "中英歌词",
        "中英字幕",
        "动态歌词",
        "歌词版",
        "完整版",
        "纯享版",
        "纯享",
        "现场版",
        "官方MV",
        "MV",
        "mv",
        "Hi-Res",
        "HIRES",
        "hires",
        "无损音质",
        "无损",
        "高清",
        "高音质",
        "戴上耳机",
        "建议佩戴耳机",
        "4K",
        "8K",
    ];

    let mut cut = value.len();
    for marker in PROMO_BOUNDARIES {
        for (index, _) in value.match_indices(marker) {
            if index > 0 && value[..index].chars().next_back().is_some_and(is_separator) {
                cut = cut.min(index);
            }
            break;
        }
    }
    value[..cut].trim_end_matches(is_separator)
}

fn quoted_tail_title(value: &str) -> Option<String> {
    let captures = TRAILING_QUOTE_RE.captures(value)?;
    let whole = captures.get(0)?;
    let prefix = value[..whole.start()].trim();
    let quoted = captures
        .get(1)
        .or_else(|| captures.get(2))
        .or_else(|| captures.get(3))?
        .as_str()
        .trim();
    if prefix.chars().count() < 4
        || quoted.chars().count() > 24
        || is_noise_tag(quoted)
        || !is_name_like(quoted)
    {
        return None;
    }
    Some(quoted.to_owned())
}

fn is_removable_group(value: &str) -> bool {
    let lower = value.to_lowercase();
    is_date_like(value)
        || is_noise_tag(value)
        || [
            "原唱",
            "翻唱",
            "cover",
            "live",
            "官方",
            "无损",
            "hi-res",
            "高清",
            "完整版",
            "纯享",
            "电影",
            "电视剧",
            "动画",
            "游戏",
            "主题曲",
            "片尾曲",
            "插曲",
            "伴奏",
        ]
        .iter()
        .any(|term| lower.contains(term))
}

fn is_date_like(value: &str) -> bool {
    DATE_LIKE_RE.is_match(value.trim())
}

fn strip_trailing_date_groups(value: &str) -> String {
    let mut text = value.trim().to_owned();
    loop {
        let Some(captures) = TRAILING_GROUP_RE.captures(&text) else {
            break;
        };
        let whole = captures.get(0).unwrap();
        let content = captures.get(1).map(|value| value.as_str()).unwrap_or("");
        if !is_date_like(content) {
            break;
        }
        let prefix = text[..whole.start()].trim();
        if prefix.is_empty() {
            break;
        }
        text = prefix.to_owned();
    }
    text
}

fn clean_component(value: &str) -> String {
    let mut text = normalize_spaces(value);

    loop {
        let Some(captures) = TRAILING_QUOTE_RE.captures(&text) else {
            break;
        };
        let whole = captures.get(0).unwrap();
        let prefix = text[..whole.start()].trim();
        if prefix.is_empty() {
            break;
        }
        text = prefix.to_owned();
    }

    loop {
        let Some(captures) = TRAILING_GROUP_RE.captures(&text) else {
            break;
        };
        let whole = captures.get(0).unwrap();
        let content = captures.get(1).map(|value| value.as_str()).unwrap_or("");
        if !is_removable_group(content) {
            break;
        }
        let prefix = text[..whole.start()].trim();
        if prefix.is_empty() {
            break;
        }
        text = prefix.to_owned();
    }

    for _ in 0..4 {
        let mut stripped = false;
        for pattern in [
            &*TRAILING_DATE_RE,
            &*TRAILING_NOISE_RE,
            &*TRAILING_COMPACT_NOISE_RE,
        ] {
            let Some(found) = pattern.find(&text) else {
                continue;
            };
            let prefix = text[..found.start()].trim();
            if !prefix.is_empty() {
                text = prefix.to_owned();
                stripped = true;
                break;
            }
        }
        if !stripped {
            break;
        }
    }

    text = text
        .replace('《', "")
        .replace('》', "")
        .replace('【', "")
        .replace('】', "")
        .replace('[', "")
        .replace(']', "")
        .replace('［', "")
        .replace('］', "");
    text = text
        .trim_matches(|character: char| character.is_whitespace() || is_separator(character))
        .to_owned();
    normalize_spaces(&text)
}

pub fn sanitize_file_stem(value: &str, fallback: &str) -> String {
    let mut sanitized = String::with_capacity(value.len());
    let mut last_was_space = false;
    for character in value.chars() {
        let replacement = character.is_control()
            || matches!(
                character,
                '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*'
            );
        let next = if replacement { ' ' } else { character };
        if next.is_whitespace() {
            if !last_was_space {
                sanitized.push(' ');
            }
            last_was_space = true;
        } else {
            sanitized.push(next);
            last_was_space = false;
        }
    }

    let mut sanitized: String = sanitized
        .trim()
        .trim_matches('.')
        .chars()
        .take(MAX_FILE_STEM_CHARS)
        .collect();
    sanitized = sanitized.trim().trim_matches('.').to_owned();

    let reserved = matches!(
        sanitized.to_ascii_uppercase().as_str(),
        "CON"
            | "PRN"
            | "AUX"
            | "NUL"
            | "COM1"
            | "COM2"
            | "COM3"
            | "COM4"
            | "COM5"
            | "COM6"
            | "COM7"
            | "COM8"
            | "COM9"
            | "LPT1"
            | "LPT2"
            | "LPT3"
            | "LPT4"
            | "LPT5"
            | "LPT6"
            | "LPT7"
            | "LPT8"
            | "LPT9"
    );
    if sanitized.is_empty() {
        return fallback.to_owned();
    }
    if reserved {
        return format!("_{sanitized}");
    }
    sanitized
}

pub fn unique_download_path(directory: &Path, stem: &str, extension: &str) -> PathBuf {
    let extension = extension.trim_start_matches('.');
    for index in 1..10_000 {
        let suffix = if index == 1 {
            String::new()
        } else {
            format!(" ({index})")
        };
        let candidate = directory.join(format!("{stem}{suffix}.{extension}"));
        if !candidate.exists() {
            return candidate;
        }
    }
    directory.join(format!("{stem}-{}.{extension}", uuid::Uuid::new_v4()))
}

#[tauri::command]
pub fn open_download_folder(app: tauri::AppHandle) -> Result<(), String> {
    let directory = download_directory(&app)?;
    tauri_plugin_opener::open_path(directory, None::<&str>)
        .map_err(|error| format!("无法打开下载文件夹：{error}"))
}

#[tauri::command]
pub fn get_download_settings(app: tauri::AppHandle) -> Result<DownloadSettings, String> {
    download_settings(&app)
}

#[tauri::command]
pub fn set_download_directory(
    app: tauri::AppHandle,
    path: String,
) -> Result<DownloadSettings, String> {
    let selected = validate_download_directory(&path)?;
    let default_directory = default_download_directory(&app)?;
    let is_default = selected
        .to_string_lossy()
        .eq_ignore_ascii_case(&default_directory.to_string_lossy());
    let mut settings = read_settings_file(&app);
    settings.directory = (!is_default).then(|| selected.to_string_lossy().into_owned());
    write_settings_file(&app, &settings)?;
    download_settings(&app)
}

#[tauri::command]
pub fn set_download_file_name_rule(
    app: tauri::AppHandle,
    rule: String,
) -> Result<DownloadSettings, String> {
    let parsed = match rule.trim() {
        "artist-title" => DownloadFileNameRule::ArtistTitle,
        "title-artist" => DownloadFileNameRule::TitleArtist,
        "title" => DownloadFileNameRule::Title,
        _ => return Err("不支持的下载文件名规则。".into()),
    };
    let mut settings = read_settings_file(&app);
    settings.file_name_rule = Some(parsed.as_str().to_owned());
    write_settings_file(&app, &settings)?;
    download_settings(&app)
}

#[tauri::command]
pub fn set_download_delete_local_file(
    app: tauri::AppHandle,
    enabled: bool,
) -> Result<DownloadSettings, String> {
    let mut settings = read_settings_file(&app);
    settings.delete_local_file_on_remove = Some(enabled);
    write_settings_file(&app, &settings)?;
    download_settings(&app)
}

#[tauri::command]
pub fn reveal_downloaded_track(app: tauri::AppHandle, path: String) -> Result<(), String> {
    let path = validated_download_file(&app, Path::new(&path))?;
    tauri_plugin_opener::reveal_item_in_dir(path)
        .map_err(|error| format!("无法在文件夹中显示下载歌曲：{error}"))
}

fn remove_downloaded_file(
    app: &tauri::AppHandle,
    path: &Path,
    delete_file: bool,
) -> Result<(), String> {
    let path = validated_download_file(app, path)?;
    forget_downloaded_index_files(app, std::slice::from_ref(&path));
    if delete_file {
        fs::remove_file(&path).map_err(|error| format!("无法删除本地歌曲文件：{error}"))?;
        remove_hidden_download_paths(app, &[path])
    } else {
        add_hidden_download_paths(app, &[path])
    }
}

#[tauri::command]
pub fn remove_downloaded_track(
    app: tauri::AppHandle,
    path: String,
    delete_file: bool,
) -> Result<(), String> {
    remove_downloaded_file(&app, Path::new(&path), delete_file)
}

#[tauri::command]
pub fn clear_downloaded_tracks(
    app: tauri::AppHandle,
    paths: Vec<String>,
    delete_file: bool,
) -> Result<(), String> {
    let mut files = Vec::new();
    let mut errors = Vec::new();
    for path in paths {
        match validated_download_file(&app, Path::new(&path)) {
            Ok(path) => files.push(path),
            Err(error) => errors.push(error),
        }
    }

    forget_downloaded_index_files(&app, &files);

    if delete_file {
        let mut deleted = Vec::new();
        for path in files {
            match fs::remove_file(&path) {
                Ok(()) => deleted.push(path),
                Err(error) => errors.push(format!(
                    "无法删除“{}”：{error}",
                    path.file_name()
                        .and_then(|value| value.to_str())
                        .unwrap_or("下载歌曲")
                )),
            }
        }
        if !deleted.is_empty() {
            remove_hidden_download_paths(&app, &deleted)?;
        }
    } else if !files.is_empty() {
        add_hidden_download_paths(&app, &files)?;
    }

    if errors.is_empty() {
        Ok(())
    } else {
        Err(errors.join("；"))
    }
}

#[cfg(test)]
mod tests {
    use super::{
        DownloadCancelKind, DownloadControl, DownloadDisplayName, DownloadFileNameRule,
        DownloadProgress, DownloadStage, clean_bilibili_download_name, hidden_download_key,
        is_temporary_download_name, sanitize_file_stem,
    };
    use std::path::Path;

    #[test]
    fn sanitizes_windows_file_names() {
        assert_eq!(
            sanitize_file_stem("  周杰伦 / 夜曲: Live?  ", "B站音乐"),
            "周杰伦 夜曲 Live"
        );
        assert_eq!(sanitize_file_stem("...", "B站音乐"), "B站音乐");
        assert_eq!(sanitize_file_stem("CON", "B站音乐"), "_CON");
    }

    #[test]
    fn serializes_download_progress_for_webview() {
        let progress = DownloadProgress::new("task-1", "测试歌曲", DownloadStage::Downloading)
            .with_download_stats(512, Some(1024), Some(256.0))
            .with_message("正在下载音频流")
            .with_temporary_file(".bilimusic-test.part.m4a");
        let value = serde_json::to_value(progress).unwrap();

        assert_eq!(value["id"], "task-1");
        assert_eq!(value["stage"], "downloading");
        assert_eq!(value["downloadedBytes"], 512);
        assert_eq!(value["totalBytes"], 1024);
        assert_eq!(value["speedBytesPerSecond"], 256.0);
        assert_eq!(value["percent"], 50.0);
        assert_eq!(value["temporaryFile"], ".bilimusic-test.part.m4a");
    }

    #[test]
    fn identifies_temporary_download_files() {
        assert!(is_temporary_download_name(".bilimusic-test.source.m4a"));
        assert!(is_temporary_download_name("Artist-Song.source.flac"));
        assert!(is_temporary_download_name("Artist-Song.tmp.mp3"));
        assert!(!is_temporary_download_name("Artist-Song.mp3"));
        assert!(!is_temporary_download_name("Artist-Song.source.txt"));
    }

    #[test]
    fn hidden_download_keys_do_not_expose_file_paths() {
        let first = hidden_download_key(Path::new(r"C:\Users\Example\Downloads\Song.mp3"));
        let second = hidden_download_key(Path::new(r"C:\Users\Example\Downloads\Song.mp3"));
        let different = hidden_download_key(Path::new(r"C:\Users\Example\Downloads\Other.mp3"));

        assert_eq!(first, second);
        assert_ne!(first, different);
        assert_eq!(first.len(), 32);
        assert!(!first.contains("Song"));
    }

    #[test]
    fn cleans_bilibili_video_titles_for_download_names() {
        let cases = [
            (
                "【Hi-Res无损】TC《熄灭》完整版“为何总是我在受伤害”",
                "半夜旋转冰淇淋",
                "TC-熄灭",
            ),
            ("【阿梓歌】Call Me Maybe", "某UP", "阿梓歌-Call Me Maybe"),
            (
                "【阿梓歌】《爱我还是他》（2025.1.5）",
                "YiPLusDa",
                "阿梓歌-爱我还是他",
            ),
            (
                "【阿梓歌】《慢冷》！！！纯享版！？",
                "CC无名酱",
                "阿梓歌-慢冷",
            ),
            ("【阿梓】连名带姓", "阿梓从小就很可爱", "阿梓-连名带姓"),
            ("【AI阿梓】《甲乙丙丁》", "花Q", "AI阿梓-甲乙丙丁"),
            (
                "【阿梓】被你牵着的手是不可能的画面😭『失眠』（260819）",
                "海蓝时不见神海",
                "阿梓-失眠",
            ),
            (
                "【𝐇𝐢-𝐑𝐞𝐬无损音质】｜《习惯失恋》- 容祖儿 -‘为何这么快看清楚’",
                "VV音乐局",
                "容祖儿-习惯失恋",
            ),
            (
                "王琪玮 - 雨爱（氛围版）（原唱：杨丞琳）『听雨的声音，一滴滴清晰』",
                "EHPMusic音乐频道",
                "王琪玮-雨爱（氛围版）",
            ),
            (
                "“氤氲着七八十年代美式气息的复古舞曲。” 《I'm Callin'》",
                "星光note",
                "星光note-I'm Callin'",
            ),
            (
                "《不值得DJ》完整版，这样的你不值得我恨你！",
                "音乐老友",
                "音乐老友-不值得DJ",
            ),
            (
                "【Hi-Res无损音质】《Whatever Happens》-迈克尔杰克逊Michael Jackson 百万装录音棚试听",
                "大西洋电台",
                "迈克尔杰克逊Michael Jackson-Whatever Happens",
            ),
            (
                "【Hi-Res无损音质】《Creepin' up on You》(情不自禁爱上你) - 戴伦·海斯Darren Hayes 百万装录音棚试听 双语歌词",
                "大西洋电台",
                "戴伦·海斯Darren Hayes-Creepin' up on You",
            ),
        ];

        for (title, uploader, expected) in cases {
            let parsed = clean_bilibili_download_name(title, uploader);
            assert_eq!(
                parsed.file_stem_with_rule(DownloadFileNameRule::ArtistTitle),
                expected,
                "title={title}, uploader={uploader}"
            );
        }
    }

    #[test]
    fn tracks_and_clears_download_cancel_requests() {
        let control = DownloadControl::default();
        assert_eq!(control.requested("task-1"), None);

        control.request("task-1", DownloadCancelKind::Pause);
        assert_eq!(control.requested("task-1"), Some(DownloadCancelKind::Pause));

        control.request("task-1", DownloadCancelKind::Cancel);
        assert_eq!(
            control.requested("task-1"),
            Some(DownloadCancelKind::Cancel)
        );

        control.clear("task-1");
        assert_eq!(control.requested("task-1"), None);
    }

    #[test]
    fn applies_download_file_name_rules() {
        let name = DownloadDisplayName {
            artist: "周杰伦".into(),
            title: "夜曲".into(),
        };
        assert_eq!(
            name.file_stem_with_rule(DownloadFileNameRule::ArtistTitle),
            "周杰伦-夜曲"
        );
        assert_eq!(
            name.file_stem_with_rule(DownloadFileNameRule::TitleArtist),
            "夜曲-周杰伦"
        );
        assert_eq!(
            name.file_stem_with_rule(DownloadFileNameRule::Title),
            "夜曲"
        );

        let unknown_artist = DownloadDisplayName {
            artist: "未知歌手".into(),
            title: "夜曲".into(),
        };
        assert_eq!(
            unknown_artist.file_stem_with_rule(DownloadFileNameRule::ArtistTitle),
            "夜曲"
        );
        assert_eq!(DownloadFileNameRule::parse("title").as_str(), "title");
        assert_eq!(
            DownloadFileNameRule::parse("unknown").as_str(),
            "artist-title"
        );
    }

    #[test]
    fn keeps_plain_song_names_without_fake_artist_parsing() {
        let parsed = clean_bilibili_download_name("Call Me Maybe", "阿梓歌");

        assert_eq!(parsed.artist, "阿梓歌");
        assert_eq!(parsed.title, "Call Me Maybe");
        assert_eq!(
            parsed.file_stem_with_rule(DownloadFileNameRule::ArtistTitle),
            "阿梓歌-Call Me Maybe"
        );

        let parsed = clean_bilibili_download_name("熄灭完整版 2024.12.8", "TC");
        assert_eq!(parsed.artist, "TC");
        assert_eq!(parsed.title, "熄灭");
    }
}
