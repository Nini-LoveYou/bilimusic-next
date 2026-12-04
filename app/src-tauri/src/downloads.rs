use serde::Serialize;
use std::{
    fs,
    path::{Path, PathBuf},
};
use tauri::{Emitter, Manager};

const DOWNLOAD_FOLDER: &str = "BiliMusic Next";
const MAX_FILE_STEM_CHARS: usize = 120;
pub const DOWNLOAD_PROGRESS_EVENT: &str = "download-progress";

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
}

pub fn emit_download_progress(app: &tauri::AppHandle, progress: DownloadProgress) {
    if let Err(error) = app.emit(DOWNLOAD_PROGRESS_EVENT, progress) {
        eprintln!("发送下载任务进度失败：{error}");
    }
}

pub fn download_directory(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let base = app
        .path()
        .download_dir()
        .or_else(|_| app.path().app_data_dir().map(|path| path.join("downloads")))
        .map_err(|error| format!("无法定位下载文件夹：{error}"))?;
    let directory = base.join(DOWNLOAD_FOLDER);
    fs::create_dir_all(&directory).map_err(|error| format!("无法创建下载文件夹：{error}"))?;
    Ok(directory)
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

#[cfg(test)]
mod tests {
    use super::{DownloadProgress, DownloadStage, sanitize_file_stem};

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
            .with_message("正在下载音频流");
        let value = serde_json::to_value(progress).unwrap();

        assert_eq!(value["id"], "task-1");
        assert_eq!(value["stage"], "downloading");
        assert_eq!(value["downloadedBytes"], 512);
        assert_eq!(value["totalBytes"], 1024);
        assert_eq!(value["speedBytesPerSecond"], 256.0);
        assert_eq!(value["percent"], 50.0);
    }
}
