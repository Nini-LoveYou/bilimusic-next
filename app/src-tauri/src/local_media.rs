use axum::{
    Router,
    body::Body,
    extract::{Path as AxumPath, State},
    http::{HeaderMap, StatusCode, header},
    response::{IntoResponse, Response},
    routing::get,
};
use image::{DynamicImage, GenericImageView, ImageFormat, imageops::FilterType};
use lofty::{
    config::ParseOptions,
    file::{AudioFile, TaggedFileExt},
    picture::PictureType,
    probe::Probe,
    tag::{Accessor, Tag},
};
use serde::Serialize;
use std::{
    collections::HashMap,
    fs,
    io::{SeekFrom, Write},
    path::{Path, PathBuf},
    sync::{
        Arc, RwLock,
        atomic::{AtomicBool, Ordering},
    },
    time::{Duration, Instant, SystemTime},
};
use tokio::{
    fs::File,
    io::{AsyncReadExt, AsyncSeekExt},
};
use tokio_util::io::ReaderStream;
use uuid::Uuid;

use crate::{audio_convert, downloads};

const ACCESS_CONTROL_ALLOW_HEADERS: &str = "Range";
const ACCESS_CONTROL_EXPOSE_HEADERS: &str = "Accept-Ranges, Content-Length, Content-Range";
const MAX_ARTWORK_BYTES: usize = 16 * 1024 * 1024;
const MAX_COVER_BYTES: usize = 20 * 1024 * 1024;
const MAX_COVER_CACHE_BYTES: u64 = 300 * 1024 * 1024;
const MAX_REMOTE_ENTRIES: usize = 512;
const REMOTE_ENTRY_TTL: Duration = Duration::from_secs(6 * 60 * 60);
const REMOTE_REFERER: &str = "https://www.bilibili.com/";
const REMOTE_ORIGIN: &str = "https://www.bilibili.com";
const REMOTE_USER_AGENT: &str = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

#[derive(Clone)]
pub struct LocalMedia {
    base_url: Arc<String>,
    files: Arc<RwLock<HashMap<String, PathBuf>>>,
    artwork: Arc<RwLock<HashMap<String, Artwork>>>,
    remote: Arc<RwLock<HashMap<String, RemoteMedia>>>,
    cover_cache: CoverCache,
    client: reqwest::Client,
}

#[derive(Clone)]
struct Artwork {
    data: Arc<[u8]>,
    mime_type: Arc<str>,
}

#[derive(Clone)]
struct RemoteMedia {
    urls: Arc<[String]>,
    mime_type: Arc<str>,
    expires_at: Instant,
}

#[derive(Clone)]
struct CoverCache {
    directory: Arc<PathBuf>,
    prune_scheduled: Arc<AtomicBool>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum CoverVariant {
    Thumb,
    Card,
    Detail,
}

impl CoverVariant {
    fn parse(value: &str) -> Result<Self, String> {
        match value {
            "thumb" => Ok(Self::Thumb),
            "card" => Ok(Self::Card),
            "detail" => Ok(Self::Detail),
            _ => Err("不支持的封面尺寸。".into()),
        }
    }

    fn as_str(self) -> &'static str {
        match self {
            Self::Thumb => "thumb",
            Self::Card => "card",
            Self::Detail => "detail",
        }
    }

    fn max_dimension(self) -> u32 {
        match self {
            Self::Thumb => 192,
            Self::Card => 480,
            Self::Detail => 960,
        }
    }
}

impl CoverCache {
    fn new(directory: PathBuf) -> Self {
        Self {
            directory: Arc::new(directory),
            prune_scheduled: Arc::new(AtomicBool::new(false)),
        }
    }

    fn original_path(&self, key: &str) -> PathBuf {
        self.directory.join(format!("{key}.orig"))
    }

    fn variant_path(&self, key: &str, variant: CoverVariant, extension: &str) -> PathBuf {
        self.directory
            .join(format!("{key}-{}.{extension}", variant.as_str()))
    }

    fn find_variant_path(&self, key: &str, variant: CoverVariant) -> Option<PathBuf> {
        ["jpg", "png"]
            .into_iter()
            .map(|extension| self.variant_path(key, variant, extension))
            .find(|path| path.is_file())
    }

    fn has_source(&self, key: &str) -> bool {
        self.original_path(key).is_file()
            || [
                CoverVariant::Thumb,
                CoverVariant::Card,
                CoverVariant::Detail,
            ]
            .into_iter()
            .any(|variant| self.find_variant_path(key, variant).is_some())
    }

    fn url(&self, base_url: &str, key: &str, variant: CoverVariant) -> String {
        format!("{base_url}/covers/{key}/{}", variant.as_str())
    }

    fn store_original(&self, key: &str, data: &[u8]) -> Result<(), String> {
        validate_cover_key(key)?;
        if data.is_empty() || data.len() > MAX_COVER_BYTES {
            return Err("封面图片大小不合法。".into());
        }
        let path = self.original_path(key);
        if path.is_file() {
            return Ok(());
        }
        write_atomic(&path, data).map_err(|error| format!("封面缓存写入失败：{error}"))?;
        self.schedule_prune();
        Ok(())
    }

    fn ensure_variant(&self, key: &str, variant: CoverVariant) -> Result<PathBuf, String> {
        validate_cover_key(key)?;
        if let Some(path) = self.find_variant_path(key, variant) {
            return Ok(path);
        }

        let original_path = self.original_path(key);
        let source = fs::read(&original_path).map_err(|_| "封面原图缓存不存在。".to_string())?;
        let image =
            image::load_from_memory(&source).map_err(|_| "无法解析封面图片。".to_string())?;
        let resized = resize_for_variant(image, variant);
        let extension = if resized.color().has_alpha() {
            "png"
        } else {
            "jpg"
        };
        let target = self.variant_path(key, variant, extension);
        if target.is_file() {
            return Ok(target);
        }

        let temporary = temporary_path(&target);
        let result = (|| -> Result<(), String> {
            let mut file = fs::File::create(&temporary)
                .map_err(|error| format!("封面缓存写入失败：{error}"))?;
            if extension == "png" {
                resized
                    .write_to(&mut file, ImageFormat::Png)
                    .map_err(|error| format!("封面转码失败：{error}"))?;
            } else {
                let rgb = DynamicImage::ImageRgb8(resized.to_rgb8());
                let mut encoder = image::codecs::jpeg::JpegEncoder::new_with_quality(&mut file, 86);
                encoder
                    .encode_image(&rgb)
                    .map_err(|error| format!("封面转码失败：{error}"))?;
            }
            file.flush()
                .map_err(|error| format!("封面缓存写入失败：{error}"))?;
            match fs::rename(&temporary, &target) {
                Ok(()) => Ok(()),
                Err(error) if target.is_file() => {
                    let _ = fs::remove_file(&temporary);
                    let _ = error;
                    Ok(())
                }
                Err(error) => Err(format!("封面缓存写入失败：{error}")),
            }
        })();
        if result.is_err() {
            let _ = fs::remove_file(&temporary);
        }
        result?;
        self.schedule_prune();
        Ok(target)
    }

    fn schedule_prune(&self) {
        if self.prune_scheduled.swap(true, Ordering::AcqRel) {
            return;
        }
        let cache = self.clone();
        std::thread::spawn(move || {
            cache.prune();
            cache.prune_scheduled.store(false, Ordering::Release);
        });
    }

    fn prune(&self) {
        let Ok(entries) = fs::read_dir(self.directory.as_ref()) else {
            return;
        };
        let mut groups: HashMap<String, (u64, SystemTime, Vec<PathBuf>)> = HashMap::new();
        for entry in entries.flatten() {
            let path = entry.path();
            if !path.is_file() {
                continue;
            }
            let Some(name) = path.file_name().and_then(|value| value.to_str()) else {
                continue;
            };
            let Some(key) = name.get(..32) else {
                continue;
            };
            if !is_valid_cover_key(key) {
                continue;
            }
            let Ok(metadata) = entry.metadata() else {
                continue;
            };
            let modified = metadata.modified().unwrap_or(SystemTime::UNIX_EPOCH);
            let group = groups
                .entry(key.to_owned())
                .or_insert((0, modified, Vec::new()));
            group.0 += metadata.len();
            group.1 = group.1.max(modified);
            group.2.push(path);
        }

        let mut total = groups.values().map(|group| group.0).sum::<u64>();
        if total <= MAX_COVER_CACHE_BYTES {
            return;
        }
        let mut groups = groups.into_values().collect::<Vec<_>>();
        groups.sort_by_key(|(_, modified, _)| *modified);
        for (_, _, paths) in groups {
            if total <= MAX_COVER_CACHE_BYTES {
                break;
            }
            for path in paths {
                let size = fs::metadata(&path)
                    .map(|metadata| metadata.len())
                    .unwrap_or(0);
                if fs::remove_file(path).is_ok() {
                    total = total.saturating_sub(size);
                }
            }
        }
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalTrack {
    pub id: String,
    pub title: String,
    pub artist: String,
    pub album: Option<String>,
    pub cover_url: Option<String>,
    pub duration_seconds: f64,
    pub stream_url: String,
    pub path: String,
    pub source: String,
}

impl LocalMedia {
    pub async fn start(cover_cache_dir: PathBuf) -> Result<Self, std::io::Error> {
        std::fs::create_dir_all(&cover_cache_dir)?;
        let listener = tokio::net::TcpListener::bind(("127.0.0.1", 0)).await?;
        let port = listener.local_addr()?.port();
        let client = reqwest::Client::builder()
            .connect_timeout(Duration::from_secs(10))
            .pool_idle_timeout(Duration::from_secs(30))
            .build()
            .map_err(std::io::Error::other)?;
        let cover_cache = CoverCache::new(cover_cache_dir);
        cover_cache.schedule_prune();
        let media = Self {
            base_url: Arc::new(format!("http://127.0.0.1:{port}")),
            files: Arc::new(RwLock::new(HashMap::new())),
            artwork: Arc::new(RwLock::new(HashMap::new())),
            remote: Arc::new(RwLock::new(HashMap::new())),
            cover_cache,
            client,
        };
        let router = Router::new()
            .route("/media/{token}", get(serve_media).options(media_options))
            .route("/art/{token}", get(serve_artwork).options(media_options))
            .route(
                "/covers/{key}/{variant}",
                get(serve_cover).options(media_options),
            )
            .route("/remote/{token}", get(serve_remote).options(media_options))
            .with_state(media.clone());

        tauri::async_runtime::spawn(async move {
            if let Err(error) = axum::serve(listener, router).await {
                eprintln!("local media server stopped: {error}");
            }
        });

        Ok(media)
    }

    fn register(&self, path: PathBuf) -> String {
        let token = Uuid::new_v4().simple().to_string();
        if let Ok(mut files) = self.files.write() {
            files.insert(token.clone(), path);
        }
        format!("{}/media/{token}", self.base_url)
    }

    fn register_artwork(&self, data: Vec<u8>, mime_type: String) -> String {
        let token = format!("{:x}", md5::compute(&data));
        let cached = self.cover_cache.store_original(&token, &data).is_ok();
        if !cached {
            let artwork = Artwork {
                data: data.into(),
                mime_type: mime_type.into(),
            };
            if let Ok(mut artwork_map) = self.artwork.write() {
                artwork_map.entry(token.clone()).or_insert(artwork);
            }
        }
        if cached {
            format!("{}/covers/{token}/card", self.base_url)
        } else {
            format!("{}/art/{token}", self.base_url)
        }
    }

    pub fn register_remote(&self, urls: Vec<String>, mime_type: String) -> Result<String, String> {
        let mut unique_urls = Vec::new();
        for url in urls {
            if url.starts_with("https://") && !unique_urls.contains(&url) {
                unique_urls.push(url);
            }
        }
        let Some(primary) = unique_urls.first() else {
            return Err("音频来源没有可用的播放地址。".into());
        };

        let token = format!("{:x}", md5::compute(primary.as_bytes()));
        let now = Instant::now();
        if let Ok(mut entries) = self.remote.write() {
            entries.retain(|_, entry| entry.expires_at > now);
            if entries.len() >= MAX_REMOTE_ENTRIES && !entries.contains_key(&token) {
                let oldest = entries
                    .iter()
                    .min_by_key(|(_, entry)| entry.expires_at)
                    .map(|(token, _)| token.clone());
                if let Some(oldest) = oldest {
                    entries.remove(&oldest);
                }
            }
            entries.insert(
                token.clone(),
                RemoteMedia {
                    urls: unique_urls.into(),
                    mime_type: mime_type.into(),
                    expires_at: now + REMOTE_ENTRY_TTL,
                },
            );
        }
        Ok(format!("{}/remote/{token}", self.base_url))
    }
}

#[tauri::command]
pub async fn register_local_tracks(
    media: tauri::State<'_, LocalMedia>,
    paths: Vec<String>,
) -> Result<Vec<LocalTrack>, String> {
    if paths.is_empty() {
        return Ok(Vec::new());
    }
    if paths.len() > 500 {
        return Err("一次最多导入 500 个音频文件".into());
    }

    let media = media.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let mut tracks = Vec::new();
        for raw_path in paths {
            let path = PathBuf::from(raw_path);
            let Ok(path) = std::fs::canonicalize(path) else {
                continue;
            };
            if !path.is_file() || !is_audio(&path) {
                continue;
            }
            let Some(metadata) = read_metadata(&path) else {
                continue;
            };
            let TrackMetadata {
                title,
                artist,
                album,
                duration_seconds,
                cover,
            } = metadata;
            let id = format!(
                "local:{:x}",
                md5::compute(path.to_string_lossy().as_bytes())
            );
            tracks.push(LocalTrack {
                id,
                title,
                artist,
                album,
                cover_url: cover.map(|cover| media.register_artwork(cover.data, cover.mime_type)),
                duration_seconds,
                path: path.to_string_lossy().into_owned(),
                stream_url: media.register(path),
                source: "local".into(),
            });
        }
        Ok(tracks)
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn register_local_folder(
    media: tauri::State<'_, LocalMedia>,
    folder_path: String,
) -> Result<Vec<LocalTrack>, String> {
    let media = media.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let root = std::fs::canonicalize(&folder_path)
            .map_err(|_| "选择的音乐文件夹不存在或无法访问。".to_string())?;
        if !root.is_dir() {
            return Err("选择的路径不是文件夹。".into());
        }

        let mut paths = Vec::new();
        collect_audio_files(&root, &mut paths, 0);
        paths.sort();
        paths.truncate(1000);

        let mut tracks = Vec::new();
        for path in paths {
            let Some(metadata) = read_metadata(&path) else {
                continue;
            };
            let TrackMetadata {
                title,
                artist,
                album,
                duration_seconds,
                cover,
            } = metadata;
            let id = format!(
                "local:{:x}",
                md5::compute(path.to_string_lossy().as_bytes())
            );
            tracks.push(LocalTrack {
                id,
                title,
                artist,
                album,
                cover_url: cover.map(|cover| media.register_artwork(cover.data, cover.mime_type)),
                duration_seconds,
                path: path.to_string_lossy().into_owned(),
                stream_url: media.register(path),
                source: "local".into(),
            });
        }
        Ok(tracks)
    })
    .await
    .map_err(|error| error.to_string())?
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DownloadedTrack {
    pub id: String,
    pub title: String,
    pub artist: String,
    pub album: Option<String>,
    pub cover_url: Option<String>,
    pub duration_seconds: f64,
    pub stream_url: String,
    pub path: String,
    pub source: String,
    pub file_name: String,
    pub size_bytes: u64,
    pub modified_at: u64,
}

#[tauri::command]
pub async fn list_downloaded_tracks(
    app: tauri::AppHandle,
    media: tauri::State<'_, LocalMedia>,
) -> Result<Vec<DownloadedTrack>, String> {
    let directory = downloads::download_directory(&app)?;
    let hidden = downloads::hidden_download_keys(&app)?;
    let media = media.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let entries = std::fs::read_dir(&directory)
            .map_err(|error| format!("无法读取下载文件夹：{error}"))?;
        let mut files = Vec::new();
        for entry in entries.flatten() {
            let path = entry.path();
            if !path.is_file()
                || !is_audio(&path)
                || hidden.contains(&downloads::hidden_download_key(&path))
            {
                continue;
            }
            let modified = entry
                .metadata()
                .and_then(|value| value.modified())
                .unwrap_or(SystemTime::UNIX_EPOCH);
            files.push((path, modified));
        }
        files.sort_by(|left, right| right.1.cmp(&left.1));
        files.truncate(2000);

        let mut tracks = Vec::new();
        for (path, modified) in files {
            let Some(metadata) = read_metadata(&path) else {
                continue;
            };
            let TrackMetadata {
                title,
                artist,
                album,
                duration_seconds,
                cover,
            } = metadata;
            let file_metadata = std::fs::metadata(&path).ok();
            let file_name = path
                .file_name()
                .and_then(|value| value.to_str())
                .unwrap_or("下载音乐")
                .to_owned();
            let modified_at = modified
                .duration_since(SystemTime::UNIX_EPOCH)
                .map(|value| value.as_millis() as u64)
                .unwrap_or(0);
            tracks.push(DownloadedTrack {
                id: format!(
                    "download:{:x}",
                    md5::compute(path.to_string_lossy().as_bytes())
                ),
                title: if title.trim().is_empty() {
                    file_name.clone()
                } else {
                    title
                },
                artist: if artist.trim().is_empty() {
                    "未知艺人".into()
                } else {
                    artist
                },
                album,
                cover_url: cover.map(|cover| media.register_artwork(cover.data, cover.mime_type)),
                duration_seconds,
                stream_url: media.register(path.clone()),
                path: path.to_string_lossy().into_owned(),
                source: "local".into(),
                file_name,
                size_bytes: file_metadata.map(|value| value.len()).unwrap_or(0),
                modified_at,
            });
        }
        Ok(tracks)
    })
    .await
    .map_err(|error| error.to_string())?
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalDownload {
    pub file_name: String,
}

#[tauri::command]
pub async fn update_local_track_metadata(
    path: String,
    title: String,
    artist: String,
    album: Option<String>,
) -> Result<(), String> {
    let title = validate_metadata_text(title, "歌曲标题", 200, false)?;
    let artist = validate_metadata_text(artist, "艺人", 200, true)?;
    let album = match album {
        Some(value) => validate_metadata_text(value, "专辑", 200, true)?,
        None => String::new(),
    };

    tauri::async_runtime::spawn_blocking(move || {
        let path = std::fs::canonicalize(path)
            .map_err(|_| "本地音频文件不存在或无法访问。".to_string())?;
        if !path.is_file() || !is_audio(&path) {
            return Err("只能编辑支持的本地音频文件。".into());
        }
        write_local_metadata(&path, &title, &artist, &album)
    })
    .await
    .map_err(|error| error.to_string())?
}

fn write_local_metadata(path: &Path, title: &str, artist: &str, album: &str) -> Result<(), String> {
    let mut tagged_file = Probe::open(path)
        .and_then(|probe| {
            probe
                .options(ParseOptions::new().read_cover_art(true))
                .read()
        })
        .map_err(|error| format!("读取音频标签失败：{error}"))?;
    let tag_type = tagged_file.primary_tag_type();
    if tagged_file.primary_tag_mut().is_none() {
        tagged_file.insert_tag(Tag::new(tag_type));
    }
    let tag = tagged_file
        .primary_tag_mut()
        .ok_or_else(|| "这个音频文件不支持写入标签。".to_string())?;
    tag.set_title(title.to_owned());
    tag.set_artist(artist.to_owned());
    if album.is_empty() {
        tag.remove_album();
    } else {
        tag.set_album(album.to_owned());
    }
    tagged_file
        .save_to_path(path, audio_convert::tag_write_options(path))
        .map_err(|error| format!("写入音频标签失败：{error}"))
}

#[tauri::command]
pub async fn download_local_track(
    app: tauri::AppHandle,
    path: String,
    title: String,
    artist: String,
    download_id: Option<String>,
) -> Result<LocalDownload, String> {
    let task_id = download_id
        .map(|value| value.trim().to_owned())
        .filter(|value| !value.is_empty() && value.len() <= 128)
        .unwrap_or_else(|| uuid::Uuid::new_v4().to_string());
    let task_title = {
        let value = title.trim();
        if value.is_empty() {
            Path::new(&path)
                .file_stem()
                .and_then(|value| value.to_str())
                .unwrap_or("本地音乐")
                .to_owned()
        } else {
            value.to_owned()
        }
    };
    downloads::emit_download_progress(
        &app,
        downloads::DownloadProgress::new(
            &task_id,
            &task_title,
            downloads::DownloadStage::Downloading,
        )
        .with_message("正在复制本地音乐"),
    );

    let copy_app = app.clone();
    let result = tauri::async_runtime::spawn_blocking(move || {
        let source = std::fs::canonicalize(path)
            .map_err(|_| "本地音频文件不存在或无法访问。".to_string())?;
        if !source.is_file() || !is_audio(&source) {
            return Err("只能下载支持的本地音频文件。".into());
        }
        let extension = source
            .extension()
            .and_then(|value| value.to_str())
            .unwrap_or("audio")
            .to_ascii_lowercase();
        let fallback = source
            .file_stem()
            .and_then(|value| value.to_str())
            .unwrap_or("本地音乐");
        let title = title.trim();
        let artist = artist.trim();
        let requested_name = if title.is_empty() {
            fallback.to_owned()
        } else if artist.is_empty() || artist == "未知艺术家" || artist == "未知艺人" {
            title.to_owned()
        } else {
            format!("{artist} - {title}")
        };
        let stem = downloads::sanitize_file_stem(&requested_name, "本地音乐");
        let directory = downloads::download_directory(&copy_app)?;
        let target = downloads::unique_download_path(&directory, &stem, &extension);
        std::fs::copy(&source, &target).map_err(|error| format!("复制本地歌曲失败：{error}"))?;
        let _ = downloads::mark_download_visible(&copy_app, &target);
        let size_bytes = std::fs::metadata(&target)
            .map_err(|error| format!("读取本地歌曲大小失败：{error}"))?
            .len();
        Ok((
            LocalDownload {
                file_name: target
                    .file_name()
                    .and_then(|value| value.to_str())
                    .unwrap_or("本地音乐")
                    .to_owned(),
            },
            size_bytes,
            extension.to_ascii_uppercase(),
        ))
    })
    .await;

    match result {
        Ok(Ok((download, size_bytes, format))) => {
            let mut progress = downloads::DownloadProgress::new(
                &task_id,
                &task_title,
                downloads::DownloadStage::Completed,
            )
            .with_download_stats(size_bytes, Some(size_bytes), None)
            .with_message("已复制到下载目录");
            progress.file_name = Some(download.file_name.clone());
            progress.format = Some(format);
            downloads::emit_download_progress(&app, progress);
            Ok(download)
        }
        Ok(Err(error)) => {
            downloads::emit_download_progress(
                &app,
                downloads::DownloadProgress::new(
                    &task_id,
                    &task_title,
                    downloads::DownloadStage::Failed,
                )
                .with_error(&error)
                .with_message("本地歌曲下载失败"),
            );
            Err(error)
        }
        Err(error) => {
            let error = error.to_string();
            downloads::emit_download_progress(
                &app,
                downloads::DownloadProgress::new(
                    &task_id,
                    &task_title,
                    downloads::DownloadStage::Failed,
                )
                .with_error(&error)
                .with_message("本地歌曲下载失败"),
            );
            Err(error)
        }
    }
}

fn validate_metadata_text(
    value: String,
    label: &str,
    max_chars: usize,
    allow_empty: bool,
) -> Result<String, String> {
    let value = value.trim().to_owned();
    if value.is_empty() && !allow_empty {
        return Err(format!("{label}不能为空。"));
    }
    if value.chars().count() > max_chars {
        return Err(format!("{label}最多 {max_chars} 个字符。"));
    }
    Ok(value)
}

fn collect_audio_files(directory: &Path, paths: &mut Vec<PathBuf>, depth: usize) {
    if depth > 16 || paths.len() >= 1000 {
        return;
    }
    let Ok(entries) = std::fs::read_dir(directory) else {
        return;
    };
    for entry in entries.flatten() {
        if paths.len() >= 1000 {
            break;
        }
        let path = entry.path();
        if path.is_dir() {
            collect_audio_files(&path, paths, depth + 1);
        } else if path.is_file() && is_audio(&path) {
            paths.push(path);
        }
    }
}

#[tauri::command]
pub async fn cache_remote_image(
    media: tauri::State<'_, LocalMedia>,
    url: String,
    variant: Option<String>,
) -> Result<String, String> {
    let url = url.trim();
    if !url.starts_with("https://") {
        return Err("只支持缓存 HTTPS 图片地址。".into());
    }
    let variant = CoverVariant::parse(variant.as_deref().unwrap_or("card"))?;
    let key = format!("{:x}", md5::compute(url.as_bytes()));
    let cache = media.cover_cache.clone();
    if !cache.original_path(&key).is_file() {
        let upstream = media
            .client
            .get(url)
            .header(header::USER_AGENT, REMOTE_USER_AGENT)
            .header(header::REFERER, REMOTE_REFERER)
            .header(header::ORIGIN, REMOTE_ORIGIN)
            .header(
                header::ACCEPT,
                "image/webp,image/png,image/jpeg,image/*;q=0.8",
            )
            .send()
            .await
            .map_err(|_| "封面下载失败。".to_string())?;
        if !upstream.status().is_success() {
            return Err(format!("封面下载失败：HTTP {}", upstream.status()));
        }
        if upstream
            .content_length()
            .is_some_and(|length| length > MAX_COVER_BYTES as u64)
        {
            return Err("封面图片超过缓存大小限制。".into());
        }
        let data = upstream
            .bytes()
            .await
            .map_err(|_| "封面下载失败。".to_string())?;
        if data.is_empty() || data.len() > MAX_COVER_BYTES {
            return Err("封面图片超过缓存大小限制。".into());
        }
        let data = data.to_vec();
        let cache_for_write = cache.clone();
        let key_for_write = key.clone();
        tauri::async_runtime::spawn_blocking(move || {
            cache_for_write.store_original(&key_for_write, &data)
        })
        .await
        .map_err(|error| error.to_string())??;
    }
    Ok(cache.url(media.base_url.as_str(), &key, variant))
}

#[tauri::command]
pub fn resolve_cached_cover(
    media: tauri::State<'_, LocalMedia>,
    key: String,
    variant: Option<String>,
) -> Result<String, String> {
    validate_cover_key(&key)?;
    let variant = CoverVariant::parse(variant.as_deref().unwrap_or("card"))?;
    if !media.cover_cache.has_source(&key) {
        return Err("封面缓存不存在。".into());
    }
    Ok(media
        .cover_cache
        .url(media.base_url.as_str(), &key, variant))
}

struct TrackMetadata {
    title: String,
    artist: String,
    album: Option<String>,
    duration_seconds: f64,
    cover: Option<CoverArt>,
}

struct CoverArt {
    data: Vec<u8>,
    mime_type: String,
}

fn is_audio(path: &Path) -> bool {
    if path
        .file_name()
        .and_then(|value| value.to_str())
        .is_some_and(downloads::is_temporary_download_name)
    {
        return false;
    }
    path.extension()
        .and_then(|value| value.to_str())
        .is_some_and(|extension| {
            matches!(
                extension.to_ascii_lowercase().as_str(),
                "mp3"
                    | "flac"
                    | "m4a"
                    | "aac"
                    | "ogg"
                    | "opus"
                    | "wav"
                    | "aif"
                    | "aiff"
                    | "ape"
                    | "mpc"
                    | "wv"
            )
        })
}

fn read_metadata(path: &Path) -> Option<TrackMetadata> {
    let stem = path.file_stem()?.to_string_lossy();
    let fallback = filename_metadata(&stem);
    let tagged = Probe::open(path)
        .and_then(|probe| {
            probe
                .options(ParseOptions::new().read_cover_art(true))
                .read()
        })
        .ok();
    let tag = tagged
        .as_ref()
        .and_then(|file| file.primary_tag().or_else(|| file.first_tag()));

    let title = tag
        .and_then(Accessor::title)
        .map(|value| value.trim().to_owned())
        .filter(|value| !value.is_empty())
        .unwrap_or_else(|| fallback.0);
    let artist = tag
        .and_then(Accessor::artist)
        .map(|value| value.trim().to_owned())
        .filter(|value| !value.is_empty())
        .unwrap_or_else(|| fallback.1);
    let album = tag
        .and_then(Accessor::album)
        .map(|value| value.trim().to_owned())
        .filter(|value| !value.is_empty());
    let duration_seconds = tagged
        .as_ref()
        .map(|file| file.properties().duration().as_secs_f64())
        .filter(|value| value.is_finite() && *value > 0.0)
        .unwrap_or_default();
    let cover = tag
        .and_then(extract_cover)
        .or_else(|| find_folder_cover(path));

    Some(TrackMetadata {
        title,
        artist,
        album,
        duration_seconds,
        cover,
    })
}

fn extract_cover(tag: &lofty::tag::Tag) -> Option<CoverArt> {
    let pictures = tag.pictures();
    let picture = pictures
        .iter()
        .find(|picture| matches!(picture.pic_type(), PictureType::CoverFront))
        .or_else(|| pictures.iter().max_by_key(|picture| picture.data().len()))?;
    let data = picture.data();
    if data.is_empty() || data.len() > MAX_ARTWORK_BYTES {
        return None;
    }

    Some(CoverArt {
        data: data.to_vec(),
        mime_type: normalize_image_mime(picture.mime_type().map(|value| value.as_str()), data),
    })
}

fn find_folder_cover(path: &Path) -> Option<CoverArt> {
    const COVER_NAMES: &[&str] = &[
        "cover.jpg",
        "cover.jpeg",
        "cover.png",
        "cover.webp",
        "folder.jpg",
        "folder.jpeg",
        "folder.png",
        "folder.webp",
        "front.jpg",
        "front.jpeg",
        "front.png",
        "album.jpg",
        "album.jpeg",
        "album.png",
    ];

    let directory = path.parent()?;
    for name in COVER_NAMES {
        let candidate = directory.join(name);
        if !candidate.is_file() {
            continue;
        }
        let Ok(data) = std::fs::read(&candidate) else {
            continue;
        };
        if data.is_empty() || data.len() > MAX_ARTWORK_BYTES {
            continue;
        }
        return Some(CoverArt {
            mime_type: normalize_image_mime(None, &data),
            data,
        });
    }
    None
}

fn normalize_image_mime(declared: Option<&str>, data: &[u8]) -> String {
    let declared = declared.unwrap_or_default().to_ascii_lowercase();
    let mime = match declared.as_str() {
        "image/jpeg" | "image/jpg" => "image/jpeg",
        "image/png" => "image/png",
        "image/webp" => "image/webp",
        "image/gif" => "image/gif",
        "image/bmp" => "image/bmp",
        "image/tiff" => "image/tiff",
        _ => "",
    };
    if !mime.is_empty() {
        return mime.into();
    }

    if data.len() >= 12 && &data[..4] == b"RIFF" && &data[8..12] == b"WEBP" {
        return "image/webp".into();
    }
    match data {
        [0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A, ..] => "image/png".into(),
        [0xFF, 0xD8, ..] => "image/jpeg".into(),
        [b'G', b'I', b'F', 0x38, b'7' | b'9', b'a', ..] => "image/gif".into(),
        [b'B', b'M', ..] => "image/bmp".into(),
        [b'I', b'I', b'*', 0x00, ..] | [b'M', b'M', 0x00, b'*', ..] => "image/tiff".into(),
        _ => "image/jpeg".into(),
    }
}

fn filename_metadata(stem: &str) -> (String, String) {
    let stem = stem.trim();
    let rest = stem.trim_start_matches(|ch: char| ch.is_ascii_digit());
    let digits = stem.len() - rest.len();
    let numbered = (1..=3).contains(&digits) && rest.starts_with(['.', '、'])
        || digits == 2 && stem.starts_with('0') && rest.starts_with(' ');
    let stem = if numbered {
        rest.trim_start_matches([' ', '.', '、'])
    } else {
        stem
    };

    stem.split_once(" - ")
        .filter(|(artist, title)| !artist.trim().is_empty() && !title.trim().is_empty())
        .map(|(artist, title)| (title.trim().to_owned(), artist.trim().to_owned()))
        .unwrap_or_else(|| (stem.to_owned(), "未知艺术家".to_owned()))
}

fn is_valid_cover_key(key: &str) -> bool {
    key.len() == 32 && key.bytes().all(|byte| byte.is_ascii_hexdigit())
}

fn validate_cover_key(key: &str) -> Result<(), String> {
    if is_valid_cover_key(key) {
        Ok(())
    } else {
        Err("封面缓存标识不合法。".into())
    }
}

fn resize_for_variant(image: DynamicImage, variant: CoverVariant) -> DynamicImage {
    let (width, height) = image.dimensions();
    if width.max(height) <= variant.max_dimension() {
        image
    } else {
        image.resize(
            variant.max_dimension(),
            variant.max_dimension(),
            FilterType::CatmullRom,
        )
    }
}

fn temporary_path(target: &Path) -> PathBuf {
    let name = target
        .file_name()
        .and_then(|value| value.to_str())
        .unwrap_or("cover");
    target.with_file_name(format!(".{name}.{}.tmp", Uuid::new_v4().simple()))
}

fn write_atomic(path: &Path, data: &[u8]) -> std::io::Result<()> {
    if path.is_file() {
        return Ok(());
    }
    let temporary = temporary_path(path);
    let result = (|| {
        fs::write(&temporary, data)?;
        match fs::rename(&temporary, path) {
            Ok(()) => Ok(()),
            Err(error) if path.is_file() => {
                let _ = fs::remove_file(&temporary);
                let _ = error;
                Ok(())
            }
            Err(error) => Err(error),
        }
    })();
    if result.is_err() {
        let _ = fs::remove_file(&temporary);
    }
    result
}

async fn serve_media(
    State(media): State<LocalMedia>,
    AxumPath(token): AxumPath<String>,
    headers: HeaderMap,
) -> Response {
    let path = media
        .files
        .read()
        .ok()
        .and_then(|files| files.get(&token).cloned());
    let Some(path) = path else {
        return StatusCode::NOT_FOUND.into_response();
    };

    match file_response(&path, &headers).await {
        Ok(response) => response,
        Err(status) => status.into_response(),
    }
}

async fn serve_artwork(
    State(media): State<LocalMedia>,
    AxumPath(token): AxumPath<String>,
) -> Response {
    let artwork = media
        .artwork
        .read()
        .ok()
        .and_then(|artwork| artwork.get(&token).cloned());
    let Some(artwork) = artwork else {
        return StatusCode::NOT_FOUND.into_response();
    };

    Response::builder()
        .status(StatusCode::OK)
        .header(header::CONTENT_TYPE, artwork.mime_type.as_ref())
        .header(header::CONTENT_LENGTH, artwork.data.len().to_string())
        .header(header::CACHE_CONTROL, "public, max-age=31536000, immutable")
        .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
        .body(Body::from(artwork.data.as_ref().to_vec()))
        .unwrap_or_else(|_| StatusCode::INTERNAL_SERVER_ERROR.into_response())
}

async fn serve_cover(
    State(media): State<LocalMedia>,
    AxumPath((key, variant)): AxumPath<(String, String)>,
) -> Response {
    let Ok(variant) = CoverVariant::parse(&variant) else {
        return StatusCode::NOT_FOUND.into_response();
    };
    if validate_cover_key(&key).is_err() {
        return StatusCode::NOT_FOUND.into_response();
    }

    let path = if let Some(path) = media.cover_cache.find_variant_path(&key, variant) {
        path
    } else {
        let cache = media.cover_cache.clone();
        let cache_key = key.clone();
        match tauri::async_runtime::spawn_blocking(move || {
            cache.ensure_variant(&cache_key, variant)
        })
        .await
        {
            Ok(Ok(path)) => path,
            _ => return StatusCode::NOT_FOUND.into_response(),
        }
    };

    let data = match tokio::fs::read(&path).await {
        Ok(data) => data,
        Err(_) => return StatusCode::NOT_FOUND.into_response(),
    };
    Response::builder()
        .status(StatusCode::OK)
        .header(header::CONTENT_TYPE, cover_mime_for(&path))
        .header(header::CONTENT_LENGTH, data.len().to_string())
        .header(header::CACHE_CONTROL, "public, max-age=31536000, immutable")
        .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
        .body(Body::from(data))
        .unwrap_or_else(|_| StatusCode::INTERNAL_SERVER_ERROR.into_response())
}

async fn serve_remote(
    State(media): State<LocalMedia>,
    AxumPath(token): AxumPath<String>,
    headers: HeaderMap,
) -> Response {
    let remote = media
        .remote
        .read()
        .ok()
        .and_then(|entries| entries.get(&token).cloned());
    let Some(remote) = remote else {
        return StatusCode::NOT_FOUND.into_response();
    };
    if remote.expires_at <= Instant::now() {
        return StatusCode::NOT_FOUND.into_response();
    }

    let range = headers.get(header::RANGE).cloned();
    let mut last_status = None;
    for url in remote.urls.iter() {
        let mut request = media
            .client
            .get(url)
            .header(header::USER_AGENT, REMOTE_USER_AGENT)
            .header(header::REFERER, REMOTE_REFERER)
            .header(header::ORIGIN, REMOTE_ORIGIN)
            .header(header::ACCEPT, "*/*");
        if let Some(range) = &range {
            request = request.header(header::RANGE, range.clone());
        }

        match request.send().await {
            Ok(upstream) if upstream.status().is_success() => {
                return remote_response(upstream, &remote.mime_type);
            }
            Ok(upstream) => {
                last_status = Some(upstream.status());
            }
            Err(_) => {}
        }
    }

    last_status
        .unwrap_or(StatusCode::BAD_GATEWAY)
        .into_response()
}

fn remote_response(upstream: reqwest::Response, fallback_mime: &str) -> Response {
    let status = upstream.status();
    let upstream_headers = upstream.headers().clone();
    let content_type = upstream_headers
        .get(header::CONTENT_TYPE)
        .and_then(|value| value.to_str().ok())
        .filter(|value| {
            !value.is_empty()
                && !value
                    .to_ascii_lowercase()
                    .starts_with("application/octet-stream")
        })
        .unwrap_or(fallback_mime);

    let mut response = Response::builder()
        .status(status)
        .header(header::CONTENT_TYPE, content_type)
        .header(header::ACCEPT_RANGES, "bytes")
        .header(header::CACHE_CONTROL, "no-store")
        .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
        .header(
            header::ACCESS_CONTROL_EXPOSE_HEADERS,
            ACCESS_CONTROL_EXPOSE_HEADERS,
        );
    for name in [
        header::CONTENT_RANGE,
        header::CONTENT_LENGTH,
        header::ETAG,
        header::LAST_MODIFIED,
    ] {
        if let Some(value) = upstream_headers.get(&name) {
            response = response.header(name, value.clone());
        }
    }

    response
        .body(Body::from_stream(upstream.bytes_stream()))
        .unwrap_or_else(|_| StatusCode::INTERNAL_SERVER_ERROR.into_response())
}

async fn media_options() -> Response {
    Response::builder()
        .status(StatusCode::NO_CONTENT)
        .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
        .header(header::ACCESS_CONTROL_ALLOW_METHODS, "GET, HEAD, OPTIONS")
        .header(
            header::ACCESS_CONTROL_ALLOW_HEADERS,
            ACCESS_CONTROL_ALLOW_HEADERS,
        )
        .header(
            header::ACCESS_CONTROL_EXPOSE_HEADERS,
            ACCESS_CONTROL_EXPOSE_HEADERS,
        )
        .body(Body::empty())
        .expect("valid preflight response")
}

async fn file_response(path: &Path, headers: &HeaderMap) -> Result<Response, StatusCode> {
    let metadata = tokio::fs::metadata(path)
        .await
        .map_err(|_| StatusCode::NOT_FOUND)?;
    if !metadata.is_file() || metadata.len() == 0 {
        return Err(StatusCode::NOT_FOUND);
    }

    let total = metadata.len();
    let range = headers
        .get(header::RANGE)
        .and_then(|value| value.to_str().ok());
    let range = parse_range(range, total).map_err(|_| StatusCode::RANGE_NOT_SATISFIABLE)?;
    let (start, end) = range.unwrap_or((0, total - 1));
    let length = end - start + 1;

    let mut file = File::open(path).await.map_err(|_| StatusCode::NOT_FOUND)?;
    if start > 0 {
        file.seek(SeekFrom::Start(start))
            .await
            .map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)?;
    }
    let stream = ReaderStream::new(file.take(length));

    let mut response = Response::builder()
        .status(if range.is_some() {
            StatusCode::PARTIAL_CONTENT
        } else {
            StatusCode::OK
        })
        .header(header::CONTENT_TYPE, mime_for(path))
        .header(header::ACCEPT_RANGES, "bytes")
        .header(header::CONTENT_LENGTH, length.to_string())
        .header(header::CACHE_CONTROL, "no-store")
        .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
        .header(
            header::ACCESS_CONTROL_EXPOSE_HEADERS,
            ACCESS_CONTROL_EXPOSE_HEADERS,
        );

    if range.is_some() {
        response = response.header(
            header::CONTENT_RANGE,
            format!("bytes {start}-{end}/{total}"),
        );
    }

    response
        .body(Body::from_stream(stream))
        .map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)
}

fn parse_range(value: Option<&str>, size: u64) -> Result<Option<(u64, u64)>, ()> {
    let Some(value) = value else {
        return Ok(None);
    };
    let value = value.strip_prefix("bytes=").ok_or(())?;
    if value.contains(',') || size == 0 {
        return Err(());
    }
    let (start, end) = value.split_once('-').ok_or(())?;

    if start.is_empty() {
        let suffix = end.parse::<u64>().map_err(|_| ())?;
        if suffix == 0 {
            return Err(());
        }
        let length = suffix.min(size);
        return Ok(Some((size - length, size - 1)));
    }

    let start = start.parse::<u64>().map_err(|_| ())?;
    if start >= size {
        return Err(());
    }
    let end = if end.is_empty() {
        size - 1
    } else {
        end.parse::<u64>().map_err(|_| ())?.min(size - 1)
    };
    if start > end {
        return Err(());
    }
    Ok(Some((start, end)))
}

fn mime_for(path: &Path) -> &'static str {
    match path
        .extension()
        .and_then(|value| value.to_str())
        .map(str::to_ascii_lowercase)
        .as_deref()
    {
        Some("mp3") => "audio/mpeg",
        Some("flac") => "audio/flac",
        Some("m4a") | Some("aac") => "audio/mp4",
        Some("ogg") | Some("opus") => "audio/ogg",
        Some("wav") => "audio/wav",
        Some("aif") | Some("aiff") => "audio/aiff",
        Some("ape") => "audio/x-ape",
        Some("mpc") => "audio/x-musepack",
        Some("wv") => "audio/x-wavpack",
        _ => "application/octet-stream",
    }
}

fn cover_mime_for(path: &Path) -> &'static str {
    match path
        .extension()
        .and_then(|value| value.to_str())
        .map(str::to_ascii_lowercase)
        .as_deref()
    {
        Some("jpg") | Some("jpeg") => "image/jpeg",
        Some("png") => "image/png",
        Some("webp") => "image/webp",
        Some("gif") => "image/gif",
        Some("bmp") => "image/bmp",
        Some("tif") | Some("tiff") => "image/tiff",
        _ => "application/octet-stream",
    }
}

#[cfg(test)]
mod tests {
    use super::{
        CoverCache, CoverVariant, parse_range, read_metadata, resize_for_variant,
        validate_metadata_text, write_local_metadata,
    };
    use image::{DynamicImage, GenericImageView, RgbImage};
    use std::io::Cursor;

    #[test]
    fn parses_standard_open_and_suffix_ranges() {
        assert_eq!(parse_range(None, 10), Ok(None));
        assert_eq!(parse_range(Some("bytes=0-3"), 10), Ok(Some((0, 3))));
        assert_eq!(parse_range(Some("bytes=4-"), 10), Ok(Some((4, 9))));
        assert_eq!(parse_range(Some("bytes=-3"), 10), Ok(Some((7, 9))));
        assert_eq!(parse_range(Some("bytes=8-99"), 10), Ok(Some((8, 9))));
    }

    #[test]
    fn rejects_unsatisfiable_or_multi_ranges() {
        assert!(parse_range(Some("bytes=10-"), 10).is_err());
        assert!(parse_range(Some("bytes=5-3"), 10).is_err());
        assert!(parse_range(Some("bytes=0-1,3-4"), 10).is_err());
        assert!(parse_range(Some("bytes=-0"), 10).is_err());
    }

    #[test]
    fn resizes_covers_to_variant_bounds_without_upscaling() {
        let large = DynamicImage::ImageRgb8(RgbImage::new(1600, 900));
        assert_eq!(
            resize_for_variant(large, CoverVariant::Thumb).dimensions(),
            (192, 108)
        );

        let small = DynamicImage::ImageRgb8(RgbImage::new(120, 80));
        assert_eq!(
            resize_for_variant(small, CoverVariant::Card).dimensions(),
            (120, 80)
        );
    }

    #[test]
    fn writes_and_reuses_generated_cover_files() {
        let directory = std::env::temp_dir().join(format!(
            "bilimusic-next-cover-test-{}",
            uuid::Uuid::new_v4()
        ));
        std::fs::create_dir_all(&directory).unwrap();
        let cache = CoverCache::new(directory.clone());
        let key = "0123456789abcdef0123456789abcdef";
        let image =
            DynamicImage::ImageRgb8(RgbImage::from_pixel(800, 600, image::Rgb([20, 80, 120])));
        let mut encoded = Vec::new();
        image
            .write_to(&mut Cursor::new(&mut encoded), image::ImageFormat::Jpeg)
            .unwrap();

        cache.store_original(key, &encoded).unwrap();
        let variant = cache.ensure_variant(key, CoverVariant::Thumb).unwrap();
        assert_eq!(image::image_dimensions(&variant).unwrap(), (192, 144));
        assert_eq!(
            cache.ensure_variant(key, CoverVariant::Thumb).unwrap(),
            variant
        );
        let _ = std::fs::remove_dir_all(directory);
    }

    #[test]
    fn validates_track_metadata_text() {
        assert_eq!(
            validate_metadata_text("  夜曲  ".into(), "歌曲标题", 200, false).unwrap(),
            "夜曲"
        );
        assert!(validate_metadata_text(" ".into(), "歌曲标题", 200, false).is_err());
        assert!(validate_metadata_text("a".repeat(201), "艺人", 200, true).is_err());
    }

    #[test]
    fn writes_local_track_metadata() {
        let path = std::env::temp_dir().join(format!(
            "bilimusic-next-metadata-test-{}.wav",
            uuid::Uuid::new_v4()
        ));
        let samples = vec![0_u8; 1600];
        let data_len = samples.len() as u32;
        let mut wav = Vec::with_capacity(44 + samples.len());
        wav.extend_from_slice(b"RIFF");
        wav.extend_from_slice(&(36 + data_len).to_le_bytes());
        wav.extend_from_slice(b"WAVEfmt ");
        wav.extend_from_slice(&16_u32.to_le_bytes());
        wav.extend_from_slice(&1_u16.to_le_bytes());
        wav.extend_from_slice(&1_u16.to_le_bytes());
        wav.extend_from_slice(&8000_u32.to_le_bytes());
        wav.extend_from_slice(&16000_u32.to_le_bytes());
        wav.extend_from_slice(&2_u16.to_le_bytes());
        wav.extend_from_slice(&16_u16.to_le_bytes());
        wav.extend_from_slice(b"data");
        wav.extend_from_slice(&data_len.to_le_bytes());
        wav.extend_from_slice(&samples);
        std::fs::write(&path, wav).unwrap();

        write_local_metadata(&path, "测试歌曲", "测试艺人", "测试专辑").unwrap();
        let metadata = read_metadata(&path).unwrap();
        assert_eq!(metadata.title, "测试歌曲");
        assert_eq!(metadata.artist, "测试艺人");
        assert_eq!(metadata.album.as_deref(), Some("测试专辑"));

        let _ = std::fs::remove_file(path);
    }
}
