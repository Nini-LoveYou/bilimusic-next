// v1.1 ｜ 2026-12-06 ｜ 封面缓存、远程封面命令、缓存统计与清理（从 local_media.rs 拆出）

use super::*;
use axum::http::header;
use image::{DynamicImage, GenericImageView, ImageFormat, imageops::FilterType};
use serde::Serialize;
use std::{
    collections::HashMap,
    fs,
    io::Write,
    path::{Path, PathBuf},
    sync::{
        Arc,
        atomic::{AtomicBool, Ordering},
    },
    time::SystemTime,
};
use uuid::Uuid;
#[derive(Clone)]
pub(super) struct CoverCache {
    directory: Arc<PathBuf>,
    prune_scheduled: Arc<AtomicBool>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) enum CoverVariant {
    Thumb,
    Card,
    Detail,
}

impl CoverVariant {
    pub(super) fn parse(value: &str) -> Result<Self, String> {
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
    pub(super) fn new(directory: PathBuf) -> Self {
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

    pub(super) fn find_variant_path(&self, key: &str, variant: CoverVariant) -> Option<PathBuf> {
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

    pub(super) fn store_original(&self, key: &str, data: &[u8]) -> Result<(), String> {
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

    pub(super) fn ensure_variant(
        &self,
        key: &str,
        variant: CoverVariant,
    ) -> Result<PathBuf, String> {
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

    pub(super) fn schedule_prune(&self) {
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
fn is_valid_cover_key(key: &str) -> bool {
    key.len() == 32 && key.bytes().all(|byte| byte.is_ascii_hexdigit())
}

pub(super) fn validate_cover_key(key: &str) -> Result<(), String> {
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

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CoverCacheInfo {
    pub bytes: u64,
    pub files: u64,
    pub directory: String,
}

fn cover_cache_directory(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    use tauri::Manager;
    app.path()
        .app_cache_dir()
        .map(|path| path.join("covers"))
        .map_err(|error| format!("无法定位封面缓存目录：{error}"))
}

fn directory_usage(path: &Path) -> (u64, u64) {
    let Ok(entries) = fs::read_dir(path) else {
        return (0, 0);
    };
    let mut bytes = 0_u64;
    let mut files = 0_u64;
    for entry in entries.flatten() {
        let path = entry.path();
        if path.is_dir() {
            let (child_bytes, child_files) = directory_usage(&path);
            bytes += child_bytes;
            files += child_files;
        } else if let Ok(metadata) = entry.metadata()
            && metadata.is_file()
        {
            bytes += metadata.len();
            files += 1;
        }
    }
    (bytes, files)
}

#[tauri::command]
pub fn get_cover_cache_info(app: tauri::AppHandle) -> Result<CoverCacheInfo, String> {
    let directory = cover_cache_directory(&app)?;
    let (bytes, files) = directory_usage(&directory);
    Ok(CoverCacheInfo {
        bytes,
        files,
        directory: directory.to_string_lossy().into_owned(),
    })
}

#[tauri::command]
pub fn clear_cover_cache(app: tauri::AppHandle) -> Result<u64, String> {
    let directory = cover_cache_directory(&app)?;
    let (bytes, _) = directory_usage(&directory);
    if directory.is_dir() {
        fs::remove_dir_all(&directory).map_err(|error| format!("无法清理封面缓存：{error}"))?;
    }
    fs::create_dir_all(&directory).map_err(|error| format!("无法重建封面缓存目录：{error}"))?;
    Ok(bytes)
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
#[cfg(test)]
mod tests {
    use super::{CoverCache, CoverVariant, directory_usage, resize_for_variant};
    use image::{DynamicImage, GenericImageView, RgbImage};
    use std::{fs, io::Cursor};
    #[test]
    fn sums_cover_cache_usage_recursively() {
        let root = std::env::temp_dir().join(format!(
            "bilimusic-next-cache-usage-{}",
            uuid::Uuid::new_v4()
        ));
        fs::create_dir_all(root.join("nested")).unwrap();
        fs::write(root.join("a.bin"), b"1234").unwrap();
        fs::write(root.join("nested").join("b.bin"), b"123456").unwrap();

        assert_eq!(directory_usage(&root), (10, 2));
        let _ = fs::remove_dir_all(root);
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
}
