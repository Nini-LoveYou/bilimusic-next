// v1.3 ｜ 2026-12-06 ｜ 本地媒体服务入口；增加本地歌词子模块

use axum::{
    Router,
    body::Body,
    extract::{Path as AxumPath, State},
    http::{HeaderMap, StatusCode, header},
    response::{IntoResponse, Response},
    routing::get,
};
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

pub(crate) mod covers;
pub(crate) mod lyrics;
mod metadata;
pub(crate) mod tracks;

use covers::{CoverCache, CoverVariant, validate_cover_key};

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
