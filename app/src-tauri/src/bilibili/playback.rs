// v1.0 ｜ 2026-12-06 ｜ 视频分 P、音频流解析与音质选择（从 bilibili.rs 拆出）

use super::models::{
    BiliAudioOption, BiliPart, BiliPlayback, BiliVideo, DashStream, DetailData, PlayData,
};
use super::util::{clean_html, normalize_cover_url, valid_bvid};
use super::{API_BASE, BilibiliClient};
use crate::local_media::LocalMedia;
use reqwest::Url;
use std::collections::HashSet;

impl BilibiliClient {
    pub(super) async fn video_parts(&self, bvid: &str) -> Result<BiliVideo, String> {
        if !valid_bvid(bvid) {
            return Err("视频编号无效。".into());
        }
        let mut url = Url::parse(&format!("{API_BASE}/x/web-interface/view"))
            .map_err(|_| "视频地址无效。".to_string())?;
        url.query_pairs_mut().append_pair("bvid", bvid);
        let detail: DetailData = self.get_data(url).await?;

        let parts: Vec<BiliPart> = detail
            .pages
            .unwrap_or_default()
            .into_iter()
            .map(|part| BiliPart {
                cid: part.cid,
                page: part.page,
                title: if part.part.trim().is_empty() {
                    detail.title.clone()
                } else {
                    part.part
                },
                duration_seconds: part.duration,
            })
            .collect();
        if parts.is_empty() {
            return Err("这个视频没有可播放的分 P。".into());
        }

        Ok(BiliVideo {
            bvid: detail.bvid,
            aid: detail.aid,
            title: clean_html(&detail.title),
            artist: detail.owner.name,
            cover_url: normalize_cover_url(&detail.pic),
            source_cover_url: normalize_cover_url(&detail.pic),
            description: clean_html(detail.desc.as_deref().unwrap_or_default()),
            play_count: detail.stat.and_then(|stat| stat.view).unwrap_or(0),
            parts,
        })
    }

    pub(super) async fn audio_source(
        &self,
        bvid: &str,
        cid: i64,
        requested_quality: u32,
    ) -> Result<SelectedAudio, String> {
        if !valid_bvid(bvid) || cid <= 0 {
            return Err("音频来源参数无效。".into());
        }
        let mut url = Url::parse(&format!("{API_BASE}/x/player/playurl"))
            .map_err(|_| "播放地址无效。".to_string())?;
        url.query_pairs_mut()
            .append_pair("bvid", bvid)
            .append_pair("cid", &cid.to_string())
            .append_pair("qn", "120")
            .append_pair("voice_balance", "1")
            .append_pair("fnver", "0")
            .append_pair("fnval", "4048")
            .append_pair("fourk", "1");
        let play: PlayData = self.get_data(url).await?;
        select_audio(&play, requested_quality).ok_or_else(|| "这个视频没有可用的音频流。".into())
    }
}

#[tauri::command]
pub async fn get_bilibili_parts(
    client: tauri::State<'_, BilibiliClient>,
    media: tauri::State<'_, LocalMedia>,
    bvid: String,
) -> Result<BiliVideo, String> {
    let mut video = client.video_parts(&bvid).await?;
    if !video.cover_url.is_empty()
        && let Ok(cover_url) =
            media.register_remote(vec![video.cover_url.clone()], "image/jpeg".into())
    {
        video.cover_url = cover_url;
    }
    Ok(video)
}

#[tauri::command]
pub async fn get_bilibili_playback(
    client: tauri::State<'_, BilibiliClient>,
    media: tauri::State<'_, LocalMedia>,
    bvid: String,
    cid: i64,
    quality_id: Option<u32>,
) -> Result<BiliPlayback, String> {
    let source = client
        .audio_source(&bvid, cid, quality_id.unwrap_or(0))
        .await?;
    let stream_url = media.register_remote(source.urls.clone(), source.mime_type.clone())?;
    Ok(BiliPlayback {
        stream_url,
        requested_quality_id: source.requested_quality_id,
        quality_id: source.quality_id,
        quality_label: source.quality_label,
        bandwidth: source.bandwidth,
        mime_type: source.mime_type,
        lossless: source.lossless,
        fallback: source.fallback,
        fallback_message: source.fallback_message,
        options: source.options,
    })
}

#[derive(Debug)]
pub(super) struct SelectedAudio {
    pub(super) urls: Vec<String>,
    pub(super) requested_quality_id: u32,
    pub(super) quality_id: u32,
    pub(super) quality_label: String,
    pub(super) mime_type: String,
    pub(super) bandwidth: u64,
    pub(super) lossless: bool,
    pub(super) fallback: bool,
    pub(super) fallback_message: String,
    pub(super) options: Vec<BiliAudioOption>,
}

pub(super) fn audio_streams(play: &PlayData) -> Vec<&DashStream> {
    let mut streams = Vec::new();
    if let Some(dash) = &play.dash {
        streams.extend(dash.audio.iter().flatten());
        streams.extend(dash.flac.as_ref().and_then(|flac| flac.audio.as_ref()));
    }
    streams.retain(|stream| {
        !stream_url(stream).is_empty()
            && (stream.codecs.to_ascii_lowercase().starts_with("mp4a")
                || stream.codecs.eq_ignore_ascii_case("flac"))
    });
    streams
}

pub(super) fn audio_options(play: &PlayData) -> Vec<BiliAudioOption> {
    let mut streams = audio_streams(play);
    streams.sort_by(|left, right| {
        is_lossless(right)
            .cmp(&is_lossless(left))
            .then_with(|| right.bandwidth.cmp(&left.bandwidth))
    });
    let mut seen = HashSet::new();
    streams
        .into_iter()
        .filter(|stream| seen.insert(stream.id))
        .map(|stream| BiliAudioOption {
            id: stream.id,
            label: quality_label(stream.id, stream.bandwidth, is_lossless(stream)),
            lossless: is_lossless(stream),
            bandwidth: stream.bandwidth,
        })
        .collect()
}

pub(super) fn select_audio(play: &PlayData, requested_quality: u32) -> Option<SelectedAudio> {
    let streams = audio_streams(play);
    let options = audio_options(play);
    let explicit = if requested_quality == 0 {
        None
    } else {
        streams
            .iter()
            .find(|stream| stream.id == requested_quality)
            .copied()
    };
    let chosen = explicit
        .or_else(|| {
            streams
                .iter()
                .filter(|stream| !is_lossless(stream) && stream.id != 30251)
                .max_by_key(|stream| stream.bandwidth)
                .copied()
        })
        .or_else(|| {
            streams
                .iter()
                .max_by_key(|stream| stream.bandwidth)
                .copied()
        });

    if let Some(chosen) = chosen {
        let mut urls = vec![stream_url(chosen)];
        urls.extend(stream_backups(chosen));
        let mime_type = if chosen.mime_type_camel.is_empty() {
            chosen.mime_type.clone()
        } else {
            chosen.mime_type_camel.clone()
        };
        let fallback = requested_quality != 0 && chosen.id != requested_quality;
        let fallback_message = if fallback {
            if requested_quality == 30251 {
                "当前账号或该视频不提供 Hi-Res，已自动回退。".into()
            } else {
                "所选音质不可用，已自动回退到当前账号可用的最高音质。".into()
            }
        } else if requested_quality == 0 && is_lossless(chosen) {
            "当前视频没有 AAC 音轨，已使用 Hi-Res FLAC。".into()
        } else {
            String::new()
        };
        return Some(SelectedAudio {
            urls,
            requested_quality_id: requested_quality,
            quality_id: chosen.id,
            quality_label: quality_label(chosen.id, chosen.bandwidth, is_lossless(chosen)),
            mime_type: if mime_type.is_empty() {
                "audio/mp4".into()
            } else {
                mime_type
            },
            bandwidth: chosen.bandwidth,
            lossless: is_lossless(chosen),
            fallback,
            fallback_message,
            options,
        });
    }

    play.durl
        .as_ref()
        .and_then(|segments| segments.first())
        .filter(|segment| segment.url.starts_with("https://"))
        .map(|segment| {
            let mut urls = vec![segment.url.clone()];
            urls.extend(segment.backup_url.clone().unwrap_or_default());
            SelectedAudio {
                urls,
                requested_quality_id: requested_quality,
                quality_id: 0,
                quality_label: "兼容 MP4 音轨".into(),
                mime_type: "video/mp4".into(),
                bandwidth: 0,
                lossless: false,
                fallback: requested_quality != 0,
                fallback_message: if requested_quality == 0 {
                    String::new()
                } else {
                    "所选音质不可用，已使用兼容 MP4 音轨。".into()
                },
                options,
            }
        })
}

pub(super) fn stream_url(stream: &DashStream) -> String {
    if stream.base_url_camel.is_empty() {
        stream.base_url.clone()
    } else {
        stream.base_url_camel.clone()
    }
}

pub(super) fn stream_backups(stream: &DashStream) -> Vec<String> {
    if let Some(urls) = &stream.backup_url_camel
        && !urls.is_empty()
    {
        return urls.clone();
    }
    stream.backup_url.clone().unwrap_or_default()
}

pub(super) fn is_lossless(stream: &DashStream) -> bool {
    stream.codecs.eq_ignore_ascii_case("flac")
}

pub(super) fn quality_label(id: u32, bandwidth: u64, lossless: bool) -> String {
    let base = if lossless {
        "Hi-Res 无损 FLAC"
    } else {
        match id {
            30280 => "高品质 AAC",
            30232 => "标准 AAC",
            30216 => "流畅 AAC",
            _ => "AAC 音频",
        }
    };
    if bandwidth > 0 {
        format!("{base} · 约 {} kbps", (bandwidth + 500) / 1000)
    } else {
        base.into()
    }
}
