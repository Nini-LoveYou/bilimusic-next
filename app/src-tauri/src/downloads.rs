use serde::{Deserialize, Serialize};
use std::{
    collections::HashSet,
    fs,
    path::{Path, PathBuf},
};
use tauri::{Emitter, Manager};

const DOWNLOAD_FOLDER: &str = "BiliMusic Next";
const DOWNLOAD_SETTINGS_FILE: &str = "download-settings.json";
const HIDDEN_DOWNLOADS_FILE: &str = "hidden-downloads.json";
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

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DownloadSettings {
    pub directory: String,
    pub default_directory: String,
    pub is_custom: bool,
}

#[derive(Default, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct DownloadSettingsFile {
    directory: Option<String>,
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
        .map_err(|error| format!("无法序列化下载目录设置：{error}"))?;
    fs::write(path, bytes).map_err(|error| format!("无法保存下载目录设置：{error}"))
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
    let configured = read_settings_file(app)
        .directory
        .map(|value| value.trim().to_owned())
        .filter(|value| !value.is_empty() && Path::new(value).is_absolute());
    let directory = configured
        .as_deref()
        .map(PathBuf::from)
        .unwrap_or_else(|| default_directory.clone());
    fs::create_dir_all(&directory).map_err(|error| format!("无法创建下载文件夹：{error}"))?;
    Ok(DownloadSettings {
        directory: directory.to_string_lossy().into_owned(),
        default_directory: default_directory.to_string_lossy().into_owned(),
        is_custom: configured.is_some(),
    })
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
    write_settings_file(
        &app,
        &DownloadSettingsFile {
            directory: (!is_default).then(|| selected.to_string_lossy().into_owned()),
        },
    )?;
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
    use super::{DownloadProgress, DownloadStage, hidden_download_key, sanitize_file_stem};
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
            .with_message("正在下载音频流");
        let value = serde_json::to_value(progress).unwrap();

        assert_eq!(value["id"], "task-1");
        assert_eq!(value["stage"], "downloading");
        assert_eq!(value["downloadedBytes"], 512);
        assert_eq!(value["totalBytes"], 1024);
        assert_eq!(value["speedBytesPerSecond"], 256.0);
        assert_eq!(value["percent"], 50.0);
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
}
