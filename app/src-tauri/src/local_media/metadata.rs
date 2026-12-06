// v1.0 ｜ 2026-12-06 ｜ 音频元数据、封面提取与标签写入（从 local_media.rs 拆出）

use super::*;
use crate::{audio_convert, downloads};
use lofty::{
    config::ParseOptions,
    file::{AudioFile, TaggedFileExt},
    picture::PictureType,
    probe::Probe,
    tag::{Accessor, Tag},
};
use std::path::Path;
pub(super) fn validate_metadata_text(
    value: String,
    label: &str,
    max_chars: usize,
    allow_empty: bool,
) -> Result<String, String> {
    let value = value.trim().to_owned();
    if value.is_empty() && !allow_empty {
        return Err(format!("{label}不能为空。"));
    }
    if value.chars().count() > max_chars {
        return Err(format!("{label}最多 {max_chars} 个字符。"));
    }
    Ok(value)
}
pub(super) fn write_local_metadata(
    path: &Path,
    title: &str,
    artist: &str,
    album: &str,
) -> Result<(), String> {
    let mut tagged_file = Probe::open(path)
        .and_then(|probe| {
            probe
                .options(ParseOptions::new().read_cover_art(true))
                .read()
        })
        .map_err(|error| format!("读取音频标签失败：{error}"))?;
    let tag_type = tagged_file.primary_tag_type();
    if tagged_file.primary_tag_mut().is_none() {
        tagged_file.insert_tag(Tag::new(tag_type));
    }
    let tag = tagged_file
        .primary_tag_mut()
        .ok_or_else(|| "这个音频文件不支持写入标签。".to_string())?;
    tag.set_title(title.to_owned());
    tag.set_artist(artist.to_owned());
    if album.is_empty() {
        tag.remove_album();
    } else {
        tag.set_album(album.to_owned());
    }
    tagged_file
        .save_to_path(path, audio_convert::tag_write_options(path))
        .map_err(|error| format!("写入音频标签失败：{error}"))
}
pub(super) struct TrackMetadata {
    pub(super) title: String,
    pub(super) artist: String,
    pub(super) album: Option<String>,
    pub(super) duration_seconds: f64,
    pub(super) cover: Option<CoverArt>,
}

pub(super) struct CoverArt {
    pub(super) data: Vec<u8>,
    pub(super) mime_type: String,
}

pub(super) fn is_audio(path: &Path) -> bool {
    if path
        .file_name()
        .and_then(|value| value.to_str())
        .is_some_and(downloads::is_temporary_download_name)
    {
        return false;
    }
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

pub(super) fn read_metadata(path: &Path) -> Option<TrackMetadata> {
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

#[cfg(test)]
mod tests {
    use super::{read_metadata, validate_metadata_text, write_local_metadata};
    #[test]
    fn validates_track_metadata_text() {
        assert_eq!(
            validate_metadata_text("  夜曲  ".into(), "歌曲标题", 200, false).unwrap(),
            "夜曲"
        );
        assert!(validate_metadata_text(" ".into(), "歌曲标题", 200, false).is_err());
        assert!(validate_metadata_text("a".repeat(201), "艺人", 200, true).is_err());
    }

    #[test]
    fn writes_local_track_metadata() {
        let path = std::env::temp_dir().join(format!(
            "bilimusic-next-metadata-test-{}.wav",
            uuid::Uuid::new_v4()
        ));
        let samples = vec![0_u8; 1600];
        let data_len = samples.len() as u32;
        let mut wav = Vec::with_capacity(44 + samples.len());
        wav.extend_from_slice(b"RIFF");
        wav.extend_from_slice(&(36 + data_len).to_le_bytes());
        wav.extend_from_slice(b"WAVEfmt ");
        wav.extend_from_slice(&16_u32.to_le_bytes());
        wav.extend_from_slice(&1_u16.to_le_bytes());
        wav.extend_from_slice(&1_u16.to_le_bytes());
        wav.extend_from_slice(&8000_u32.to_le_bytes());
        wav.extend_from_slice(&16000_u32.to_le_bytes());
        wav.extend_from_slice(&2_u16.to_le_bytes());
        wav.extend_from_slice(&16_u16.to_le_bytes());
        wav.extend_from_slice(b"data");
        wav.extend_from_slice(&data_len.to_le_bytes());
        wav.extend_from_slice(&samples);
        std::fs::write(&path, wav).unwrap();

        write_local_metadata(&path, "测试歌曲", "测试艺人", "测试专辑").unwrap();
        let metadata = read_metadata(&path).unwrap();
        assert_eq!(metadata.title, "测试歌曲");
        assert_eq!(metadata.artist, "测试艺人");
        assert_eq!(metadata.album.as_deref(), Some("测试专辑"));

        let _ = std::fs::remove_file(path);
    }
}
