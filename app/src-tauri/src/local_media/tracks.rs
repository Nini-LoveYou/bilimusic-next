// v1.0 ｜ 2026-12-06 ｜ 本地曲库、下载列表与本地复制命令（从 local_media.rs 拆出）

use super::metadata::{
    TrackMetadata, is_audio, read_metadata, validate_metadata_text, write_local_metadata,
};
use super::*;
use crate::downloads;
use serde::Serialize;
use std::{
    path::{Path, PathBuf},
    time::SystemTime,
};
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
