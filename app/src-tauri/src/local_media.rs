use axum::{
    Router,
    body::Body,
    extract::{Path as AxumPath, State},
    http::{HeaderMap, StatusCode, header},
    response::{IntoResponse, Response},
    routing::get,
};
use lofty::{
    config::ParseOptions,
    file::{AudioFile, TaggedFileExt},
    picture::PictureType,
    probe::Probe,
    tag::Accessor,
};
use serde::Serialize;
use std::{
    collections::HashMap,
    io::SeekFrom,
    path::{Path, PathBuf},
    sync::{Arc, RwLock},
    time::{Duration, Instant},
};
use tokio::{
    fs::File,
    io::{AsyncReadExt, AsyncSeekExt},
};
use tokio_util::io::ReaderStream;
use uuid::Uuid;

const ACCESS_CONTROL_ALLOW_HEADERS: &str = "Range";
const ACCESS_CONTROL_EXPOSE_HEADERS: &str = "Accept-Ranges, Content-Length, Content-Range";
const MAX_ARTWORK_BYTES: usize = 16 * 1024 * 1024;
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
    pub async fn start() -> Result<Self, std::io::Error> {
        let listener = tokio::net::TcpListener::bind(("127.0.0.1", 0)).await?;
        let port = listener.local_addr()?.port();
        let client = reqwest::Client::builder()
            .connect_timeout(Duration::from_secs(10))
            .pool_idle_timeout(Duration::from_secs(30))
            .build()
            .map_err(std::io::Error::other)?;
        let media = Self {
            base_url: Arc::new(format!("http://127.0.0.1:{port}")),
            files: Arc::new(RwLock::new(HashMap::new())),
            artwork: Arc::new(RwLock::new(HashMap::new())),
            remote: Arc::new(RwLock::new(HashMap::new())),
            client,
        };
        let router = Router::new()
            .route("/media/{token}", get(serve_media).options(media_options))
            .route("/art/{token}", get(serve_artwork).options(media_options))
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
        let artwork = Artwork {
            data: data.into(),
            mime_type: mime_type.into(),
        };
        if let Ok(mut artwork_map) = self.artwork.write() {
            artwork_map.entry(token.clone()).or_insert(artwork);
        }
        format!("{}/art/{token}", self.base_url)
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
pub fn cache_remote_image(
    media: tauri::State<'_, LocalMedia>,
    url: String,
) -> Result<String, String> {
    let url = url.trim();
    if !url.starts_with("https://") {
        return Err("只支持缓存 HTTPS 图片地址。".into());
    }
    media.register_remote(vec![url.to_string()], "image/jpeg".into())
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

#[cfg(test)]
mod tests {
    use super::parse_range;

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
}
