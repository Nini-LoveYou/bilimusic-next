use std::{
    fs,
    path::{Path, PathBuf},
};
use tauri::Manager;

const DOWNLOAD_FOLDER: &str = "BiliMusic Next";
const MAX_FILE_STEM_CHARS: usize = 120;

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
    use super::sanitize_file_stem;

    #[test]
    fn sanitizes_windows_file_names() {
        assert_eq!(
            sanitize_file_stem("  周杰伦 / 夜曲: Live?  ", "B站音乐"),
            "周杰伦 夜曲 Live"
        );
        assert_eq!(sanitize_file_stem("...", "B站音乐"), "B站音乐");
        assert_eq!(sanitize_file_stem("CON", "B站音乐"), "_CON");
    }
}
