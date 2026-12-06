// v1.1 ｜ 2026-12-06 ｜ 前端错误日志落盘、诊断导出、日志目录与数据目录入口

use serde::{Deserialize, Serialize};
use std::{
    fs::{self, OpenOptions},
    io::Write,
    path::{Path, PathBuf},
    sync::Mutex,
    time::{SystemTime, UNIX_EPOCH},
};
use tauri::Manager;

const ERROR_LOG_FILE: &str = "frontend-errors.log";
const MAX_LOG_BYTES: u64 = 512 * 1024;
const MAX_LOG_ENTRIES: usize = 400;
const MAX_MESSAGE_CHARS: usize = 2_000;
const MAX_DETAIL_CHARS: usize = 8_000;
const MAX_REPORT_BYTES: usize = 2 * 1024 * 1024;

static LOG_LOCK: Mutex<()> = Mutex::new(());

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct FrontendErrorEntry {
    pub at: u64,
    pub kind: String,
    pub message: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub detail: Option<String>,
}

fn now_millis() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_millis() as u64)
        .unwrap_or(0)
}

fn log_directory(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let directory = app
        .path()
        .app_log_dir()
        .map_err(|error| format!("无法确定日志目录：{error}"))?;
    fs::create_dir_all(&directory)
        .map_err(|error| format!("无法创建日志目录 {}：{error}", directory.display()))?;
    Ok(directory)
}

fn truncate_chars(value: &str, max_chars: usize) -> String {
    if value.chars().count() <= max_chars {
        return value.to_string();
    }
    let mut truncated: String = value.chars().take(max_chars).collect();
    truncated.push_str("…");
    truncated
}

fn sanitize_entry(mut entry: FrontendErrorEntry) -> FrontendErrorEntry {
    entry.kind = truncate_chars(&entry.kind, 120);
    entry.message = truncate_chars(&entry.message, MAX_MESSAGE_CHARS);
    entry.detail = entry
        .detail
        .map(|detail| truncate_chars(&detail, MAX_DETAIL_CHARS));
    entry
}

fn append_entry(directory: &Path, entry: &FrontendErrorEntry) -> Result<(), String> {
    fs::create_dir_all(directory)
        .map_err(|error| format!("无法创建日志目录 {}：{error}", directory.display()))?;
    let path = directory.join(ERROR_LOG_FILE);
    let mut line = serde_json::to_string(&sanitize_entry(entry.clone()))
        .map_err(|error| format!("无法序列化错误日志：{error}"))?;
    line.push('\n');
    let mut file = OpenOptions::new()
        .create(true)
        .append(true)
        .open(&path)
        .map_err(|error| format!("无法写入错误日志 {}：{error}", path.display()))?;
    file.write_all(line.as_bytes())
        .map_err(|error| format!("无法写入错误日志 {}：{error}", path.display()))?;
    drop(file);
    if fs::metadata(&path)
        .map(|metadata| metadata.len())
        .unwrap_or(0)
        > MAX_LOG_BYTES
    {
        rotate_log(&path)?;
    }
    Ok(())
}

fn rotate_log(path: &Path) -> Result<(), String> {
    let content = fs::read_to_string(path).unwrap_or_default();
    let lines: Vec<&str> = content
        .lines()
        .filter(|line| !line.trim().is_empty())
        .collect();
    let target_bytes = (MAX_LOG_BYTES as usize) * 3 / 4;
    let mut kept: Vec<&str> = Vec::new();
    let mut bytes = 0usize;
    for line in lines.iter().rev().take(MAX_LOG_ENTRIES) {
        let line_bytes = line.len() + 1;
        if !kept.is_empty() && bytes + line_bytes > target_bytes {
            break;
        }
        bytes += line_bytes;
        kept.push(line);
    }
    kept.reverse();
    let mut kept_text = kept.join("\n");
    kept_text.push('\n');
    let temporary = path.with_extension("log.tmp");
    fs::write(&temporary, kept_text)
        .map_err(|error| format!("无法整理错误日志 {}：{error}", path.display()))?;
    fs::rename(&temporary, path)
        .map_err(|error| format!("无法替换错误日志 {}：{error}", path.display()))?;
    Ok(())
}

fn read_entries(directory: &Path) -> Vec<FrontendErrorEntry> {
    let Ok(content) = fs::read_to_string(directory.join(ERROR_LOG_FILE)) else {
        return Vec::new();
    };
    content
        .lines()
        .filter_map(|line| serde_json::from_str::<FrontendErrorEntry>(line).ok())
        .collect()
}

fn write_report(directory: &Path, report: &str) -> Result<PathBuf, String> {
    if report.len() > MAX_REPORT_BYTES {
        return Err("诊断报告超过 2 MB，已拒绝写入。".to_string());
    }
    fs::create_dir_all(directory)
        .map_err(|error| format!("无法创建日志目录 {}：{error}", directory.display()))?;
    let path = directory.join(format!(
        "diagnostics-{}-{}.json",
        now_millis(),
        &uuid::Uuid::new_v4().simple().to_string()[..8]
    ));
    fs::write(&path, report)
        .map_err(|error| format!("无法写入诊断报告 {}：{error}", path.display()))?;
    Ok(path)
}

#[tauri::command]
pub fn log_frontend_error(app: tauri::AppHandle, entry: FrontendErrorEntry) -> Result<(), String> {
    let _guard = LOG_LOCK
        .lock()
        .map_err(|_| "错误日志写入锁不可用。".to_string())?;
    let directory = log_directory(&app)?;
    append_entry(&directory, &entry)
}

#[tauri::command]
pub fn read_frontend_errors(app: tauri::AppHandle) -> Result<Vec<FrontendErrorEntry>, String> {
    let _guard = LOG_LOCK
        .lock()
        .map_err(|_| "错误日志读取锁不可用。".to_string())?;
    let directory = log_directory(&app)?;
    Ok(read_entries(&directory))
}

#[tauri::command]
pub fn get_log_location(app: tauri::AppHandle) -> Result<String, String> {
    let directory = log_directory(&app)?;
    Ok(directory.to_string_lossy().into_owned())
}

#[tauri::command]
pub fn export_diagnostics(app: tauri::AppHandle, report: String) -> Result<String, String> {
    let _guard = LOG_LOCK
        .lock()
        .map_err(|_| "诊断报告写入锁不可用。".to_string())?;
    let directory = log_directory(&app)?;
    let path = write_report(&directory, &report)?;
    Ok(path.to_string_lossy().into_owned())
}

#[tauri::command]
pub fn open_log_folder(app: tauri::AppHandle) -> Result<(), String> {
    let directory = log_directory(&app)?;
    tauri_plugin_opener::open_path(directory, None::<&str>).map_err(|error| error.to_string())
}

#[tauri::command]
pub fn open_data_folder(app: tauri::AppHandle) -> Result<(), String> {
    use tauri::Manager;
    let directory = app
        .path()
        .app_data_dir()
        .map_err(|error| format!("无法定位应用数据目录：{error}"))?;
    tauri_plugin_opener::open_path(directory, None::<&str>).map_err(|error| error.to_string())
}

#[cfg(test)]
mod tests {
    use super::{
        ERROR_LOG_FILE, FrontendErrorEntry, MAX_DETAIL_CHARS, MAX_LOG_ENTRIES, append_entry,
        read_entries, sanitize_entry, write_report,
    };
    use std::fs;

    fn test_directory(label: &str) -> std::path::PathBuf {
        std::env::temp_dir().join(format!(
            "bilimusic-next-diagnostics-{label}-{}",
            uuid::Uuid::new_v4()
        ))
    }

    fn entry(index: usize) -> FrontendErrorEntry {
        FrontendErrorEntry {
            at: index as u64,
            kind: "test".to_string(),
            message: format!("错误 {index}"),
            detail: None,
        }
    }

    #[test]
    fn appends_reads_and_skips_malformed_lines() {
        let directory = test_directory("roundtrip");
        append_entry(&directory, &entry(1)).unwrap();
        append_entry(&directory, &entry(2)).unwrap();
        fs::OpenOptions::new()
            .append(true)
            .open(directory.join(ERROR_LOG_FILE))
            .map(|file| {
                use std::io::Write;
                let mut file = file;
                file.write_all(b"{not-json}\n").unwrap();
            })
            .unwrap();

        let entries = read_entries(&directory);
        assert_eq!(entries.len(), 2);
        assert_eq!(entries[1].message, "错误 2");
        let _ = fs::remove_dir_all(directory);
    }

    #[test]
    fn truncates_long_details_before_writing() {
        let sanitized = sanitize_entry(FrontendErrorEntry {
            at: 1,
            kind: "test".to_string(),
            message: "错误".repeat(2_500),
            detail: Some("细节".repeat(5_000)),
        });
        assert!(sanitized.message.chars().count() <= 2_001);
        assert!(sanitized.detail.as_deref().unwrap().chars().count() <= MAX_DETAIL_CHARS + 1);
    }

    #[test]
    fn rotation_keeps_only_the_latest_entries() {
        let directory = test_directory("rotation");
        for index in 0..(MAX_LOG_ENTRIES + 80) {
            let mut item = entry(index);
            item.detail = Some("x".repeat(1_600));
            append_entry(&directory, &item).unwrap();
        }
        let entries = read_entries(&directory);
        assert!(entries.len() <= MAX_LOG_ENTRIES);
        assert_eq!(
            entries.last().map(|item| item.at),
            Some((MAX_LOG_ENTRIES + 79) as u64)
        );
        let _ = fs::remove_dir_all(directory);
    }

    #[test]
    fn writes_and_rejects_oversized_reports() {
        let directory = test_directory("report");
        let path = write_report(&directory, "{\"ok\":true}").unwrap();
        assert_eq!(fs::read_to_string(&path).unwrap(), "{\"ok\":true}");
        assert!(write_report(&directory, &"x".repeat(2 * 1024 * 1024 + 1)).is_err());
        let _ = fs::remove_dir_all(directory);
    }
}
