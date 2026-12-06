// v1.0 ｜ 2026-12-06 ｜ 本地歌词读取：同名 .lrc 优先，内嵌歌词兜底

use super::metadata::is_audio;
use lofty::{
    config::ParseOptions,
    file::TaggedFileExt,
    probe::Probe,
    tag::ItemKey,
};
use serde::Serialize;
use std::{
    fs,
    path::{Path, PathBuf},
};

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TrackLyrics {
    pub source: String,
    pub text: String,
}

#[tauri::command]
pub async fn read_local_lyrics(path: String) -> Result<Option<TrackLyrics>, String> {
    tauri::async_runtime::spawn_blocking(move || read_lyrics(&path))
        .await
        .map_err(|error| error.to_string())?
}

fn read_lyrics(raw_path: &str) -> Result<Option<TrackLyrics>, String> {
    let path = fs::canonicalize(raw_path)
        .map_err(|_| "音频文件不存在或无法访问。".to_string())?;
    if !path.is_file() || !is_audio(&path) {
        return Err("只能读取本地音频文件的歌词。".into());
    }

    if let Some(text) = read_lrc_file(&path)? {
        return Ok(Some(TrackLyrics {
            source: "lrc".into(),
            text,
        }));
    }
    if let Some(text) = read_embedded_lyrics(&path) {
        return Ok(Some(TrackLyrics {
            source: "embedded".into(),
            text,
        }));
    }
    Ok(None)
}

fn lrc_candidates(path: &Path) -> [PathBuf; 2] {
    [path.with_extension("lrc"), path.with_extension("LRC")]
}

fn read_lrc_file(path: &Path) -> Result<Option<String>, String> {
    let Some(lrc_path) = lrc_candidates(path)
        .into_iter()
        .find(|candidate| candidate.is_file())
    else {
        return Ok(None);
    };
    let bytes = fs::read(&lrc_path).map_err(|error| format!("读取歌词文件失败：{error}"))?;
    if bytes.is_empty() {
        return Ok(None);
    }
    let text = decode_text(&bytes);
    if text.trim().is_empty() {
        return Ok(None);
    }
    Ok(Some(text))
}

fn read_embedded_lyrics(path: &Path) -> Option<String> {
    let tagged = Probe::open(path)
        .and_then(|probe| probe.options(ParseOptions::new()).read())
        .ok()?;
    let tag = tagged.primary_tag().or_else(|| tagged.first_tag())?;
    tag.get_strings(ItemKey::Lyrics)
        .chain(tag.get_strings(ItemKey::UnsyncLyrics))
        .map(str::trim)
        .find(|text| !text.is_empty())
        .map(str::to_owned)
}

fn decode_text(bytes: &[u8]) -> String {
    if let Some(rest) = bytes.strip_prefix(&[0xFF, 0xFE]) {
        let units = rest
            .chunks_exact(2)
            .map(|pair| u16::from_le_bytes([pair[0], pair[1]]))
            .collect::<Vec<_>>();
        return String::from_utf16_lossy(&units);
    }
    if let Some(rest) = bytes.strip_prefix(&[0xFE, 0xFF]) {
        let units = rest
            .chunks_exact(2)
            .map(|pair| u16::from_be_bytes([pair[0], pair[1]]))
            .collect::<Vec<_>>();
        return String::from_utf16_lossy(&units);
    }
    let bytes = bytes.strip_prefix(&[0xEF, 0xBB, 0xBF]).unwrap_or(bytes);
    match std::str::from_utf8(bytes) {
        Ok(text) => text.to_owned(),
        Err(_) => String::from_utf8_lossy(bytes).into_owned(),
    }
}

#[cfg(test)]
mod tests {
    use super::{decode_text, read_lyrics};
    use std::{fs, path::PathBuf};

    fn temp_dir(label: &str) -> PathBuf {
        std::env::temp_dir().join(format!(
            "bilimusic-next-lyrics-{label}-{}",
            uuid::Uuid::new_v4()
        ))
    }

    #[test]
    fn prefers_sibling_lrc_file() {
        let root = temp_dir("lrc");
        fs::create_dir_all(&root).unwrap();
        let audio = root.join("song.mp3");
        fs::write(&audio, b"not-a-real-audio-file").unwrap();
        fs::write(
            root.join("song.lrc"),
            "\u{feff}[ti:测试]\n[00:01.50]第一句\n[00:03.00]第二句\n",
        )
        .unwrap();

        let lyrics = read_lyrics(audio.to_str().unwrap()).unwrap().unwrap();
        assert_eq!(lyrics.source, "lrc");
        assert!(lyrics.text.contains("[00:01.50]第一句"));
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn decodes_utf8_bom_and_utf16_lrc_text() {
        let utf16 = [0xFF, 0xFE, 0x16, 0x4E, 0x4C, 0x75];
        assert_eq!(decode_text(&utf16), "世界");
        assert_eq!(decode_text(&[0xEF, 0xBB, 0xBF, b'o', b'k']), "ok");
    }

    #[test]
    fn rejects_non_audio_paths() {
        let root = temp_dir("reject");
        fs::create_dir_all(&root).unwrap();
        let text = root.join("song.txt");
        fs::write(&text, b"lyrics").unwrap();
        assert!(read_lyrics(text.to_str().unwrap()).is_err());
        let _ = fs::remove_dir_all(root);
    }
}
