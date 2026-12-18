// v1.0 ｜ 2026-12-18 ｜ 用户数据备份文件读写与导入前自动备份

use std::{
    fs,
    io::Write,
    path::{Path, PathBuf},
    sync::Mutex,
    time::{SystemTime, UNIX_EPOCH},
};
use tauri::Manager;

/// 与前端 `userDataBackup.ts` 的上限一致；内置自定义封面可能让 JSON 变大，留足余量。
pub(crate) const MAX_BACKUP_BYTES: usize = 16 * 1024 * 1024;

static BACKUP_LOCK: Mutex<()> = Mutex::new(());

fn oversized_write_error() -> String {
    format!(
        "备份内容超过 {} MB，已拒绝写入。",
        MAX_BACKUP_BYTES / 1024 / 1024
    )
}

fn oversized_read_error() -> String {
    format!(
        "备份文件超过 {} MB，已拒绝读取。",
        MAX_BACKUP_BYTES / 1024 / 1024
    )
}

fn write_atomic(path: &Path, contents: &str) -> Result<(), String> {
    if contents.len() > MAX_BACKUP_BYTES {
        return Err(oversized_write_error());
    }
    if path.is_dir() {
        return Err("导出位置是一个文件夹，需要一个 .json 文件路径。".to_string());
    }
    let Some(file_name) = path.file_name().and_then(|value| value.to_str()) else {
        return Err("导出路径缺少文件名。".to_string());
    };
    let temporary = path.with_file_name(format!(
        ".{file_name}.{}.tmp",
        uuid::Uuid::new_v4().simple()
    ));
    let result = (|| -> Result<(), String> {
        let mut file = fs::File::create(&temporary)
            .map_err(|error| format!("无法创建备份文件 {}：{error}", path.display()))?;
        file.write_all(contents.as_bytes())
            .map_err(|error| format!("无法写入备份文件 {}：{error}", path.display()))?;
        file.sync_all()
            .map_err(|error| format!("无法完成备份文件写入 {}：{error}", path.display()))?;
        drop(file);
        fs::rename(&temporary, path)
            .map_err(|error| format!("无法保存备份文件 {}：{error}", path.display()))?;
        Ok(())
    })();
    if result.is_err() {
        let _ = fs::remove_file(&temporary);
    }
    result
}

fn read_limited(path: &Path) -> Result<String, String> {
    let metadata =
        fs::metadata(path).map_err(|_| "选择的备份文件不存在或无法读取。".to_string())?;
    if !metadata.is_file() {
        return Err("选择的路径不是备份文件。".to_string());
    }
    if metadata.len() > MAX_BACKUP_BYTES as u64 {
        return Err(oversized_read_error());
    }
    fs::read_to_string(path).map_err(|error| format!("无法读取备份文件：{error}"))
}

fn write_auto_backup(directory: &Path, contents: &str) -> Result<PathBuf, String> {
    if contents.len() > MAX_BACKUP_BYTES {
        return Err(oversized_write_error());
    }
    let _guard = BACKUP_LOCK
        .lock()
        .map_err(|_| "自动备份写入锁不可用。".to_string())?;
    fs::create_dir_all(directory)
        .map_err(|error| format!("无法创建自动备份目录 {}：{error}", directory.display()))?;
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_millis())
        .unwrap_or(0);
    let unique = uuid::Uuid::new_v4().simple().to_string();
    let path = directory.join(format!(
        "user-data-before-import-{now}-{}.json",
        &unique[..8]
    ));
    write_atomic(&path, contents)?;
    Ok(path)
}

#[tauri::command]
pub fn read_user_data_file(path: String) -> Result<String, String> {
    read_limited(Path::new(&path))
}

#[tauri::command]
pub fn write_user_data_file(path: String, contents: String) -> Result<String, String> {
    let target = PathBuf::from(&path);
    write_atomic(&target, &contents)?;
    Ok(target.to_string_lossy().into_owned())
}

#[tauri::command]
pub fn write_user_data_auto_backup(
    app: tauri::AppHandle,
    contents: String,
) -> Result<String, String> {
    let directory = app
        .path()
        .app_data_dir()
        .map_err(|error| format!("无法定位应用数据目录：{error}"))?
        .join("backups");
    let path = write_auto_backup(&directory, &contents)?;
    Ok(path.to_string_lossy().into_owned())
}

#[cfg(test)]
mod tests {
    use super::{MAX_BACKUP_BYTES, read_limited, write_atomic, write_auto_backup};
    use std::{fs, path::PathBuf};

    fn test_directory(label: &str) -> PathBuf {
        let directory = std::env::temp_dir().join(format!(
            "bilimusic-next-user-data-{label}-{}",
            uuid::Uuid::new_v4().simple()
        ));
        fs::create_dir_all(&directory).unwrap();
        directory
    }

    #[test]
    fn writes_reads_and_overwrites_backup_text() {
        let directory = test_directory("roundtrip");
        let path = directory.join("backup.json");

        write_atomic(&path, "{\"schemaVersion\":1}").unwrap();
        assert_eq!(read_limited(&path).unwrap(), "{\"schemaVersion\":1}");
        assert!(!directory.read_dir().unwrap().any(|entry| {
            entry
                .unwrap()
                .file_name()
                .to_string_lossy()
                .ends_with(".tmp")
        }));

        write_atomic(&path, "{\"schemaVersion\":1,\"again\":true}").unwrap();
        assert_eq!(
            read_limited(&path).unwrap(),
            "{\"schemaVersion\":1,\"again\":true}"
        );
        fs::remove_dir_all(directory).unwrap();
    }

    #[test]
    fn rejects_missing_oversized_and_directory_targets() {
        let directory = test_directory("limits");
        let missing = directory.join("missing.json");
        assert!(read_limited(&missing).unwrap_err().contains("不存在"));

        let oversized = "x".repeat(MAX_BACKUP_BYTES + 1);
        let target = directory.join("large.json");
        assert!(
            write_atomic(&target, &oversized)
                .unwrap_err()
                .contains("超过")
        );
        assert!(!target.exists());

        fs::write(&target, &oversized).unwrap();
        assert!(read_limited(&target).unwrap_err().contains("超过"));
        assert!(
            write_atomic(&directory, "{}")
                .unwrap_err()
                .contains("文件夹")
        );

        fs::remove_dir_all(directory).unwrap();
    }

    #[test]
    fn auto_backup_writes_unique_files_in_backup_directory() {
        let directory = test_directory("auto").join("backups");
        let first = write_auto_backup(&directory, "{\"first\":true}").unwrap();
        let second = write_auto_backup(&directory, "{\"second\":true}").unwrap();

        assert_ne!(first, second);
        assert!(
            first
                .file_name()
                .unwrap()
                .to_string_lossy()
                .starts_with("user-data-before-import-")
        );
        assert_eq!(fs::read_to_string(&first).unwrap(), "{\"first\":true}");
        assert_eq!(fs::read_to_string(&second).unwrap(), "{\"second\":true}");
        assert!(write_auto_backup(&directory, &"x".repeat(MAX_BACKUP_BYTES + 1)).is_err());
        fs::remove_dir_all(directory.parent().unwrap()).unwrap();
    }
}
