// v1.2 ｜ 2026-12-06 ｜ B 站音频下载、续传、暂停取消与离线索引登记

use super::models::BiliDownload;
use super::util::network_error;
use super::{BilibiliClient, WEB_BASE};
use crate::audio_convert;
use crate::downloads::{self, DownloadCancelKind, DownloadProgress, DownloadStage};
use futures_util::StreamExt;
use reqwest::{
    Client, StatusCode, Url,
    header::{ACCEPT, ACCEPT_ENCODING, CONTENT_RANGE, ORIGIN, RANGE, REFERER},
};
use std::{
    path::Path,
    time::{Duration, Instant},
};
use tokio::io::AsyncWriteExt;

#[tauri::command]
pub async fn download_bilibili_audio(
    app: tauri::AppHandle,
    control: tauri::State<'_, downloads::DownloadControl>,
    client: tauri::State<'_, BilibiliClient>,
    bvid: String,
    cid: i64,
    quality_id: Option<u32>,
    title: String,
    artist: String,
    cover_url: Option<String>,
    album: Option<String>,
    download_id: Option<String>,
    expected_total_bytes: Option<u64>,
) -> Result<BiliDownload, String> {
    let task_id = download_id
        .map(|value| value.trim().to_owned())
        .filter(|value| !value.is_empty() && value.len() <= 128)
        .unwrap_or_else(|| uuid::Uuid::new_v4().to_string());
    control.clear(&task_id);
    let title = title.trim().to_owned();
    let artist = artist.trim().to_owned();
    let task_title = if title.is_empty() {
        bvid.clone()
    } else {
        title.clone()
    };
    let display_name = downloads::clean_bilibili_download_name(&title, &artist);
    let file_name_rule = downloads::download_file_name_rule(&app);
    downloads::emit_download_progress(
        &app,
        DownloadProgress::new(&task_id, &task_title, DownloadStage::Downloading)
            .with_message("正在获取音频地址"),
    );

    let mut temporary_paths = None;
    let mut temporary_file_name = None;
    let mut keep_temporary_source = true;
    let mut reported_downloaded_bytes = 0_u64;
    let mut reported_total_bytes = None;
    let result = async {
        let source = client
            .audio_source(&bvid, cid, quality_id.unwrap_or(0))
            .await?;
        let source_extension = audio_download_extension(&source.mime_type);
        let output_extension = if source.lossless { "flac" } else { "mp3" };
        let requested_name = if title.is_empty() {
            bvid.clone()
        } else {
            let clean_name = display_name.file_stem_with_rule(file_name_rule);
            if clean_name.trim().is_empty() {
                bvid.clone()
            } else {
                clean_name
            }
        };
        let stem = downloads::sanitize_file_stem(&requested_name, &bvid);
        let directory = downloads::download_directory(&app)?;
        let target = downloads::unique_download_path(&directory, &stem, output_extension);
        let temporary_prefix = format!(".bilimusic-{:x}", md5::compute(task_id.as_bytes()));
        let temporary_source =
            directory.join(format!("{temporary_prefix}.part.{source_extension}"));
        let temporary_flac = directory.join(format!("{temporary_prefix}.tmp.flac"));
        let temporary_mp3 = directory.join(format!("{temporary_prefix}.tmp.mp3"));
        let temporary_source_name = temporary_source
            .file_name()
            .and_then(|value| value.to_str())
            .ok_or_else(|| "无法生成下载临时文件名。".to_string())?
            .to_owned();
        temporary_file_name = Some(temporary_source_name.clone());
        temporary_paths = Some((
            temporary_source.clone(),
            temporary_flac.clone(),
            temporary_mp3.clone(),
        ));

        let mut last_error = String::new();
        let mut downloaded = false;
        let mut last_total_bytes = None;
        for (index, url) in source.urls.iter().enumerate() {
            let resume_from = tokio::fs::metadata(&temporary_source)
                .await
                .map(|metadata| metadata.len())
                .unwrap_or(0);
            last_total_bytes = None;
            let attempt = download_audio_url(
                &client.client,
                url,
                &temporary_source,
                resume_from,
                expected_total_bytes,
                |downloaded_bytes, total_bytes, speed_bytes_per_second| {
                    last_total_bytes = total_bytes;
                    reported_downloaded_bytes = downloaded_bytes;
                    reported_total_bytes = total_bytes;
                    downloads::emit_download_progress(
                        &app,
                        DownloadProgress::new(&task_id, &task_title, DownloadStage::Downloading)
                            .with_download_stats(
                                downloaded_bytes,
                                total_bytes,
                                Some(speed_bytes_per_second),
                            )
                            .with_message(if resume_from > 0 {
                                "正在从断点继续下载"
                            } else {
                                "正在下载音频流"
                            })
                            .with_temporary_file(temporary_source_name.clone()),
                    );
                },
                || control.requested(&task_id),
            )
            .await;
            match attempt {
                Ok(()) => {
                    downloaded = true;
                    last_error.clear();
                    break;
                }
                Err(error) => {
                    last_error = error;
                    if index + 1 < source.urls.len() {
                        downloads::emit_download_progress(
                            &app,
                            DownloadProgress::new(
                                &task_id,
                                &task_title,
                                DownloadStage::Downloading,
                            )
                            .with_message(if resume_from > 0 {
                                "下载线路不可用，正在续传"
                            } else {
                                "下载线路不可用，正在重试"
                            })
                            .with_temporary_file(temporary_source_name.clone()),
                        );
                    }
                }
            }
        }
        if !downloaded {
            return Err(if last_error.is_empty() {
                "B站没有返回可下载的音频流。".into()
            } else {
                format!("下载 B站音频失败：{last_error}")
            });
        }
        keep_temporary_source = false;

        let downloaded_size = tokio::fs::metadata(&temporary_source)
            .await
            .map_err(|error| format!("读取下载文件大小失败：{error}"))?
            .len();
        downloads::emit_download_progress(
            &app,
            DownloadProgress::new(&task_id, &task_title, DownloadStage::Transcoding)
                .with_download_stats(downloaded_size, last_total_bytes, None)
                .with_message(if source.lossless {
                    "正在整理 FLAC 无损音频"
                } else {
                    "正在转码为 MP3 320K"
                })
                .with_temporary_file(temporary_source_name.clone()),
        );

        let (processed_path, _extracted) = if source.lossless {
            let input = temporary_source.clone();
            let flac_output = temporary_flac.clone();
            tauri::async_runtime::spawn_blocking(move || {
                if audio_convert::is_native_flac(&input)? {
                    Ok::<_, String>((input, false))
                } else {
                    audio_convert::extract_flac_from_mp4(&input, &flac_output)?;
                    Ok((flac_output, true))
                }
            })
            .await
            .map_err(|error| format!("FLAC 整理任务失败：{error}"))??
        } else {
            let input = temporary_source.clone();
            let output = temporary_mp3.clone();
            tauri::async_runtime::spawn_blocking(move || {
                audio_convert::transcode_to_mp3(&input, &output)?;
                Ok::<_, String>((output, false))
            })
            .await
            .map_err(|error| format!("MP3 转码任务失败：{error}"))??
        };

        downloads::emit_download_progress(
            &app,
            DownloadProgress::new(&task_id, &task_title, DownloadStage::Embedding)
                .with_download_stats(downloaded_size, last_total_bytes, None)
                .with_message("正在获取并嵌入封面")
                .with_temporary_file(temporary_source_name.clone()),
        );

        let mut cover_warning = None;
        let mut cover_url = cover_url
            .as_deref()
            .map(str::trim)
            .filter(|value| !value.is_empty())
            .map(str::to_owned);
        if cover_url.is_none() {
            match client.video_parts(&bvid).await {
                Ok(video) if !video.source_cover_url.is_empty() => {
                    cover_url = Some(video.source_cover_url);
                }
                Ok(_) => {}
                Err(error) => {
                    cover_warning = Some(format!("无法获取封面信息：{error}"));
                }
            }
        }
        let cover = match cover_url.as_deref() {
            Some(url) => match download_cover_url(&client.client, url).await {
                Ok(data) => match audio_convert::square_cover_jpeg(&data) {
                    Ok(cover) => Some(cover),
                    Err(error) => {
                        cover_warning = Some(format!("封面处理失败：{error}"));
                        None
                    }
                },
                Err(error) => {
                    cover_warning = Some(format!("封面下载失败：{error}"));
                    None
                }
            },
            None => {
                cover_warning.get_or_insert_with(|| "没有找到可用的封面。".into());
                None
            }
        };

        let tag_path = processed_path.clone();
        let tag_title = if display_name.title.trim().is_empty() {
            title.clone()
        } else {
            display_name.title.clone()
        };
        let tag_artist = if display_name.artist.trim().is_empty() {
            artist.clone()
        } else {
            display_name.artist.clone()
        };
        let tag_album = album.clone();
        let tag_cover = cover.clone();
        let tag_result = tauri::async_runtime::spawn_blocking(move || {
            write_download_tags(
                &tag_path,
                &tag_title,
                &tag_artist,
                tag_album.as_deref(),
                tag_cover.as_deref(),
            )
        })
        .await
        .map_err(|error| format!("封面嵌入任务失败：{error}"))?;

        tokio::fs::rename(&processed_path, &target)
            .await
            .map_err(|error| format!("保存下载歌曲失败：{error}"))?;
        let _ = downloads::mark_download_visible(&app, &target);
        let _ = tokio::fs::remove_file(&temporary_source).await;
        let _ = tokio::fs::remove_file(&temporary_flac).await;
        let _ = tokio::fs::remove_file(&temporary_mp3).await;

        let (format, quality_label) = if source.lossless {
            ("FLAC".to_string(), "FLAC 无损".to_string())
        } else {
            (
                "MP3".to_string(),
                format!("MP3 {}K", audio_convert::MP3_BITRATE_KBPS),
            )
        };
        let mut warnings = Vec::new();
        if let Some(warning) = cover_warning {
            warnings.push(warning);
        }
        if let Some(warning) = tag_result.warning {
            warnings.push(warning);
        }
        let warning = (!warnings.is_empty()).then(|| warnings.join("；"));
        let download = BiliDownload {
            file_name: target
                .file_name()
                .and_then(|value| value.to_str())
                .unwrap_or(&bvid)
                .to_owned(),
            quality_label,
            format,
            cover_embedded: tag_result.cover_embedded,
        };
        let final_size = tokio::fs::metadata(&target)
            .await
            .map_err(|error| format!("读取下载歌曲大小失败：{error}"))?
            .len();
        Ok::<_, String>((download, warning, final_size))
    }
    .await;

    let cancel_kind = control.requested(&task_id);
    control.clear(&task_id);
    if result.is_err() && cancel_kind == Some(DownloadCancelKind::Cancel) {
        keep_temporary_source = false;
    }
    if result.is_err()
        && let Some((temporary_source, temporary_flac, temporary_mp3)) = &temporary_paths
    {
        if !keep_temporary_source {
            let _ = tokio::fs::remove_file(temporary_source).await;
        }
        let _ = tokio::fs::remove_file(temporary_flac).await;
        let _ = tokio::fs::remove_file(temporary_mp3).await;
    }
    match result {
        Ok((download, warning, final_size)) => {
            downloads::record_downloaded_bilibili_track(&app, &bvid, cid, &download.file_name);
            let message = warning.unwrap_or_else(|| "已保存到下载目录".into());
            let progress = DownloadProgress::new(&task_id, &task_title, DownloadStage::Completed)
                .with_download_stats(final_size, Some(final_size), None)
                .with_output(
                    &download.file_name,
                    &download.format,
                    &download.quality_label,
                    download.cover_embedded,
                )
                .with_message(message);
            downloads::emit_download_progress(&app, progress);
            Ok(download)
        }
        Err(error) => {
            if let Some(kind) = cancel_kind
                && error == kind.error_message()
            {
                return Err(error);
            }
            let mut progress = DownloadProgress::new(&task_id, &task_title, DownloadStage::Failed)
                .with_download_stats(reported_downloaded_bytes, reported_total_bytes, None)
                .with_error(&error)
                .with_message("下载失败");
            if keep_temporary_source && let Some(file_name) = temporary_file_name.clone() {
                progress = progress.with_temporary_file(file_name);
            }
            downloads::emit_download_progress(&app, progress);
            Err(error)
        }
    }
}

pub(super) struct DownloadTagResult {
    cover_embedded: bool,
    warning: Option<String>,
}

pub(super) fn write_download_tags(
    path: &Path,
    title: &str,
    artist: &str,
    album: Option<&str>,
    cover: Option<&[u8]>,
) -> DownloadTagResult {
    match audio_convert::write_audio_tags(path, title, artist, album, cover) {
        Ok(cover_embedded) => DownloadTagResult {
            cover_embedded,
            warning: None,
        },
        Err(error) => {
            eprintln!("写入下载歌曲标签失败：{error}");
            DownloadTagResult {
                cover_embedded: false,
                warning: Some(format!("标签写入失败：{error}")),
            }
        }
    }
}

pub(super) async fn download_cover_url(client: &Client, url: &str) -> Result<Vec<u8>, String> {
    let parsed = Url::parse(url).map_err(|_| "封面地址无效。".to_string())?;
    if parsed.scheme() != "https" {
        return Err("封面地址必须使用 HTTPS。".into());
    }
    let host = parsed
        .host_str()
        .ok_or_else(|| "封面地址缺少主机名。".to_string())?;
    if !is_allowed_cover_host(host) {
        return Err("封面地址不在 B站图片域名内。".into());
    }
    let response = client
        .get(parsed)
        .header(REFERER, WEB_BASE)
        .header(ORIGIN, "https://www.bilibili.com")
        .header(ACCEPT, "image/jpeg,image/png,image/webp,image/*;q=0.8")
        .timeout(Duration::from_secs(30))
        .send()
        .await
        .map_err(|error| format!("下载封面失败：{error}"))?;
    if !response.status().is_success() {
        return Err(format!("下载封面失败：HTTP {}", response.status()));
    }
    if response
        .content_length()
        .is_some_and(|length| length > 20 * 1024 * 1024)
    {
        return Err("封面图片超过 20 MB 限制。".into());
    }
    let data = response
        .bytes()
        .await
        .map_err(|error| format!("读取封面失败：{error}"))?;
    if data.is_empty() || data.len() > 20 * 1024 * 1024 {
        return Err("封面图片为空或超过 20 MB 限制。".into());
    }
    Ok(data.to_vec())
}

pub(super) fn is_allowed_cover_host(host: &str) -> bool {
    const ALLOWED_SUFFIXES: &[&str] =
        &["hdslb.com", "bilibili.com", "biliimg.com", "bilivideo.com"];
    ALLOWED_SUFFIXES
        .iter()
        .any(|suffix| host == *suffix || host.ends_with(&format!(".{suffix}")))
}

pub(super) fn parse_content_range(value: &str) -> Option<(Option<u64>, Option<u64>)> {
    let value = value.trim().strip_prefix("bytes")?.trim();
    let (range, total) = value.split_once('/')?;
    let total = if total.trim() == "*" {
        None
    } else {
        Some(total.trim().parse().ok()?)
    };
    let start = if range.trim() == "*" {
        None
    } else {
        Some(range.trim().split_once('-')?.0.parse().ok()?)
    };
    Some((start, total))
}

pub(super) fn response_content_range_total(headers: &reqwest::header::HeaderMap) -> Option<u64> {
    headers
        .get(CONTENT_RANGE)
        .and_then(|value| value.to_str().ok())
        .and_then(parse_content_range)
        .and_then(|(_, total)| total)
}

pub(super) async fn download_audio_url<F, C>(
    client: &Client,
    url: &str,
    destination: &Path,
    resume_from: u64,
    expected_total: Option<u64>,
    mut on_progress: F,
    mut cancellation: C,
) -> Result<(), String>
where
    F: FnMut(u64, Option<u64>, f64),
    C: FnMut() -> Option<DownloadCancelKind>,
{
    let mut start = resume_from;
    loop {
        if let Some(kind) = cancellation() {
            return Err(kind.error_message().into());
        }
        let mut request = client
            .get(url)
            .header(REFERER, WEB_BASE)
            .header(ORIGIN, "https://www.bilibili.com")
            .header(ACCEPT_ENCODING, "identity")
            .timeout(Duration::from_secs(180));
        if start > 0 {
            request = request.header(RANGE, format!("bytes={start}-"));
        }
        let response = request.send().await.map_err(network_error)?;
        let status = response.status();
        if status == StatusCode::RANGE_NOT_SATISFIABLE {
            let total = response_content_range_total(response.headers());
            if start > 0 && total == Some(start) {
                if expected_total.is_none_or(|expected| Some(expected) == total) {
                    on_progress(start, total, 0.0);
                    return Ok(());
                }
                start = 0;
                continue;
            }
            if start > 0 {
                start = 0;
                continue;
            }
            return Err(format!("HTTP {}", status));
        }
        if !status.is_success() {
            return Err(format!("HTTP {}", status));
        }

        let content_range = response
            .headers()
            .get(CONTENT_RANGE)
            .and_then(|value| value.to_str().ok())
            .and_then(parse_content_range);
        if status == StatusCode::PARTIAL_CONTENT {
            let Some((range_start, _)) = content_range else {
                if start > 0 {
                    start = 0;
                    continue;
                }
                return Err("服务器返回的分段响应缺少 Content-Range。".into());
            };
            if range_start != Some(start) {
                if start > 0 {
                    start = 0;
                    continue;
                }
                return Err("服务器返回的续传位置不正确。".into());
            }
        } else {
            start = 0;
        }
        let total = content_range
            .and_then(|(_, total)| total)
            .or_else(|| response.content_length());
        if total.is_some_and(|length| length > 512 * 1024 * 1024) {
            return Err("音频文件超过 512 MB 限制。".into());
        }
        if start > 0 {
            let Some(actual_total) = total else {
                start = 0;
                continue;
            };
            if expected_total.is_some_and(|expected| expected != actual_total) {
                start = 0;
                continue;
            }
        }

        let mut file = if start > 0 {
            tokio::fs::OpenOptions::new()
                .append(true)
                .open(destination)
                .await
                .map_err(|error| format!("无法继续写入下载文件：{error}"))?
        } else {
            tokio::fs::File::create(destination)
                .await
                .map_err(|error| format!("无法写入下载文件：{error}"))?
        };
        let mut stream = response.bytes_stream();
        let mut written = start;
        let download_started_at = Instant::now();
        let mut last_report_at = Instant::now();
        let mut last_report_bytes = start;
        let mut last_speed = 0.0;
        on_progress(written, total, 0.0);
        while let Some(chunk) = stream.next().await {
            if let Some(kind) = cancellation() {
                return Err(kind.error_message().into());
            }
            let chunk = chunk.map_err(network_error)?;
            written += chunk.len() as u64;
            if written > 512 * 1024 * 1024 {
                return Err("音频文件超过 512 MB 限制。".into());
            }
            file.write_all(&chunk)
                .await
                .map_err(|error| format!("无法写入下载文件：{error}"))?;
            if last_report_at.elapsed() >= Duration::from_millis(200) {
                let elapsed = last_report_at.elapsed().as_secs_f64();
                if elapsed > 0.0 {
                    let current_speed = (written - last_report_bytes) as f64 / elapsed;
                    last_speed = if last_speed > 0.0 {
                        last_speed * 0.65 + current_speed * 0.35
                    } else {
                        current_speed
                    };
                }
                on_progress(written, total, last_speed);
                last_report_at = Instant::now();
                last_report_bytes = written;
            }
        }
        file.flush()
            .await
            .map_err(|error| format!("无法完成下载文件：{error}"))?;
        if written == 0 {
            return Err("B站返回了空音频文件。".into());
        }
        if let Some(total) = total
            && written != total
        {
            return Err(format!(
                "下载数据长度异常（{written} / {total} 字节），可继续下载。"
            ));
        }
        let final_speed = if last_speed > 0.0 {
            last_speed
        } else {
            (written - start) as f64 / download_started_at.elapsed().as_secs_f64().max(0.001)
        };
        on_progress(written, total, final_speed);
        return Ok(());
    }
}

pub(super) fn audio_download_extension(mime_type: &str) -> &'static str {
    if mime_type.to_ascii_lowercase().contains("flac") {
        "flac"
    } else {
        "m4a"
    }
}
