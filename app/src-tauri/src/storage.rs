use std::{
    env, fs,
    path::{Path, PathBuf},
};
use tauri::utils::config::{AppDirectoriesOverride, AppDirectoryOverrides};

const LEGACY_APP_DIR: &str = "com.bilimusic.next";
const MIGRATION_MARKER: &str = ".migrated-from-appdata-v1";
const WEBVIEW_SKIP_ROOT_FILES: &[&str] = &["lockfile"];
const INSTALLED_DEBUG_DIR: &str = "BiliMusic Next";

#[derive(Debug, Clone, PartialEq, Eq)]
struct StorageLayout {
    data: PathBuf,
    local_data: PathBuf,
    cache: PathBuf,
    config: PathBuf,
    log: PathBuf,
}

impl StorageLayout {
    fn new(install_dir: &Path) -> Self {
        let data = install_dir.join("data");
        Self {
            local_data: data.join("webview"),
            config: data.join("config"),
            log: data.join("logs"),
            cache: install_dir.join("cache"),
            data,
        }
    }

    fn current() -> Result<Self, String> {
        let executable =
            env::current_exe().map_err(|error| format!("无法确定程序安装目录：{error}"))?;
        let install_dir = executable
            .parent()
            .ok_or_else(|| "程序安装目录无效。".to_string())?;
        Ok(Self::new(install_dir))
    }

    fn dev_debug() -> Option<Self> {
        let local_app_data = PathBuf::from(env::var_os("LOCALAPPDATA")?);
        let install_dir = installed_debug_dir(&local_app_data);
        install_dir.is_dir().then(|| Self::new(&install_dir))
    }

    fn prepare(&self) -> Result<(), String> {
        for directory in [
            &self.data,
            &self.local_data,
            &self.cache,
            &self.config,
            &self.log,
        ] {
            fs::create_dir_all(directory)
                .map_err(|error| format!("无法创建目录 {}：{error}", directory.display()))?;
            let probe = directory.join(format!(
                ".write-test-{}-{}",
                std::process::id(),
                uuid::Uuid::new_v4().simple()
            ));
            fs::write(&probe, b"ok")
                .map_err(|error| format!("目录不可写 {}：{error}", directory.display()))?;
            let _ = fs::remove_file(probe);
        }
        Ok(())
    }

    fn override_config(&self) -> AppDirectoriesOverride {
        AppDirectoriesOverride::Directories(AppDirectoryOverrides {
            config: Some(self.config.clone()),
            data: Some(self.data.clone()),
            local_data: Some(self.local_data.clone()),
            cache: Some(self.cache.clone()),
            log: Some(self.log.clone()),
        })
    }

    fn migrate_legacy(&self, identifier: &str) {
        if self.data.join(MIGRATION_MARKER).is_file() {
            return;
        }
        let legacy_data = env::var_os("APPDATA")
            .map(PathBuf::from)
            .map(|path| path.join(identifier));
        let legacy_local = env::var_os("LOCALAPPDATA")
            .map(PathBuf::from)
            .map(|path| path.join(identifier));
        if let Err(error) =
            self.migrate_legacy_from(legacy_data.as_deref(), legacy_local.as_deref())
        {
            eprintln!("BiliMusic Next: 旧数据迁移未完成，下次启动会重试：{error}");
        }
    }

    fn migrate_legacy_from(
        &self,
        legacy_data: Option<&Path>,
        legacy_local: Option<&Path>,
    ) -> Result<(), String> {
        let marker = self.data.join(MIGRATION_MARKER);
        if marker.is_file() {
            return Ok(());
        }
        if let Some(source) = legacy_data.filter(|path| path.is_dir()) {
            copy_directory(source, &self.data, &[])?;
        }
        if let Some(source) = legacy_local.filter(|path| path.is_dir()) {
            let covers = source.join("covers");
            if covers.is_dir() {
                copy_directory(&covers, &self.cache.join("covers"), &[])?;
            }
            let webview = source.join("EBWebView");
            if webview.is_dir() {
                copy_directory(
                    &webview,
                    &self.local_data.join("EBWebView"),
                    WEBVIEW_SKIP_ROOT_FILES,
                )?;
            }
        }
        fs::write(&marker, b"1\n").map_err(|error| format!("无法写入迁移标记：{error}"))?;
        Ok(())
    }
}

fn installed_debug_dir(local_app_data: &Path) -> PathBuf {
    local_app_data.join("Programs").join(INSTALLED_DEBUG_DIR)
}

pub fn configure_install_directories<R: tauri::Runtime>(context: &mut tauri::Context<R>) {
    if tauri::is_dev() {
        if let Some(layout) = StorageLayout::dev_debug() {
            match layout.prepare() {
                Ok(()) => {
                    context.config_mut().app.app_directories_override =
                        Some(layout.override_config());
                }
                Err(error) => eprintln!(
                    "BiliMusic Next: dev 无法使用 debug 安装目录，继续使用系统 AppData。{error}"
                ),
            }
        }
        return;
    }
    let layout = match StorageLayout::current().and_then(|layout| {
        layout.prepare()?;
        Ok(layout)
    }) {
        Ok(layout) => layout,
        Err(error) => {
            eprintln!("BiliMusic Next: 安装目录不可写，继续使用系统 AppData。{error}");
            return;
        }
    };
    layout.migrate_legacy(LEGACY_APP_DIR);
    context.config_mut().app.app_directories_override = Some(layout.override_config());
}

fn copy_directory(
    source: &Path,
    destination: &Path,
    skip_root_files: &[&str],
) -> Result<(), String> {
    fs::create_dir_all(destination)
        .map_err(|error| format!("无法创建目录 {}：{error}", destination.display()))?;
    let entries = fs::read_dir(source)
        .map_err(|error| format!("无法读取目录 {}：{error}", source.display()))?;
    for entry in entries {
        let entry =
            entry.map_err(|error| format!("无法读取目录项 {}：{error}", source.display()))?;
        let source_path = entry.path();
        let name = entry.file_name();
        if skip_root_files.iter().any(|skip| name == *skip) {
            continue;
        }
        let destination_path = destination.join(&name);
        let file_type = entry
            .file_type()
            .map_err(|error| format!("无法读取文件类型 {}：{error}", source_path.display()))?;
        if file_type.is_dir() {
            copy_directory(&source_path, &destination_path, &[])?;
        } else if file_type.is_file() {
            let source_size = entry
                .metadata()
                .map_err(|error| format!("无法读取文件信息 {}：{error}", source_path.display()))?
                .len();
            let destination_size = fs::metadata(&destination_path)
                .ok()
                .filter(|metadata| metadata.is_file())
                .map(|metadata| metadata.len());
            if destination_size == Some(source_size) {
                continue;
            }
            fs::copy(&source_path, &destination_path).map_err(|error| {
                format!(
                    "无法迁移文件 {} 到 {}：{error}",
                    source_path.display(),
                    destination_path.display()
                )
            })?;
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::{StorageLayout, WEBVIEW_SKIP_ROOT_FILES, copy_directory, installed_debug_dir};
    use std::{fs, path::Path};

    fn test_root(label: &str) -> std::path::PathBuf {
        std::env::temp_dir().join(format!(
            "bilimusic-next-storage-{label}-{}",
            uuid::Uuid::new_v4()
        ))
    }

    #[test]
    fn keeps_all_app_directories_beside_the_installation() {
        let root = Path::new("D:\\Apps\\BiliMusic Next");
        let layout = StorageLayout::new(root);
        assert_eq!(layout.data, root.join("data"));
        assert_eq!(layout.local_data, root.join("data\\webview"));
        assert_eq!(layout.cache, root.join("cache"));
        assert_eq!(layout.config, root.join("data\\config"));
        assert_eq!(layout.log, root.join("data\\logs"));
    }

    #[test]
    fn dev_uses_installed_debug_data_and_cache() {
        let local_app_data = Path::new("C:\\Users\\Example\\AppData\\Local");
        let install_dir = installed_debug_dir(local_app_data);
        assert_eq!(
            install_dir,
            local_app_data.join("Programs").join("BiliMusic Next")
        );
        let layout = StorageLayout::new(&install_dir);
        assert_eq!(layout.data, install_dir.join("data"));
        assert_eq!(layout.local_data, install_dir.join("data\\webview"));
        assert_eq!(layout.cache, install_dir.join("cache"));
    }

    #[test]
    fn migrates_legacy_app_data_and_webview_once() {
        let root = test_root("migration");
        let legacy_data = root.join("legacy-data");
        let legacy_local = root.join("legacy-local");
        fs::create_dir_all(&legacy_data).unwrap();
        fs::create_dir_all(legacy_local.join("covers")).unwrap();
        fs::create_dir_all(legacy_local.join("EBWebView\\Default\\Local Storage")).unwrap();
        fs::write(
            legacy_data.join("account-session.json"),
            b"{\"session\":true}",
        )
        .unwrap();
        fs::write(legacy_local.join("covers\\cover.orig"), b"original-cover").unwrap();
        fs::write(
            legacy_local.join("EBWebView\\Default\\Local Storage\\leveldb.data"),
            b"local-storage",
        )
        .unwrap();
        fs::write(legacy_local.join("EBWebView\\lockfile"), b"stale").unwrap();

        let layout = StorageLayout::new(&root.join("install"));
        layout
            .migrate_legacy_from(Some(&legacy_data), Some(&legacy_local))
            .unwrap();
        assert_eq!(
            fs::read(layout.data.join("account-session.json")).unwrap(),
            b"{\"session\":true}"
        );
        assert_eq!(
            fs::read(layout.cache.join("covers\\cover.orig")).unwrap(),
            b"original-cover"
        );
        assert_eq!(
            fs::read(
                layout
                    .local_data
                    .join("EBWebView\\Default\\Local Storage\\leveldb.data")
            )
            .unwrap(),
            b"local-storage"
        );
        assert!(!layout.local_data.join("EBWebView\\lockfile").exists());

        fs::write(legacy_data.join("late.json"), b"late").unwrap();
        layout
            .migrate_legacy_from(Some(&legacy_data), Some(&legacy_local))
            .unwrap();
        assert!(!layout.data.join("late.json").exists());

        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn copy_directory_preserves_missing_files_without_overwriting_same_size() {
        let root = test_root("copy");
        let source = root.join("source");
        let destination = root.join("destination");
        fs::create_dir_all(&source).unwrap();
        fs::create_dir_all(&destination).unwrap();
        fs::write(source.join("same.txt"), b"same").unwrap();
        fs::write(destination.join("same.txt"), b"keep").unwrap();
        fs::write(source.join("new.txt"), b"new").unwrap();
        fs::write(source.join("lockfile"), b"lock").unwrap();

        copy_directory(&source, &destination, WEBVIEW_SKIP_ROOT_FILES).unwrap();
        assert_eq!(fs::read(destination.join("same.txt")).unwrap(), b"keep");
        assert_eq!(fs::read(destination.join("new.txt")).unwrap(), b"new");
        assert!(!destination.join("lockfile").exists());

        let _ = fs::remove_dir_all(root);
    }
}
