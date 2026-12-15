// v1.0 ｜ 2026-12-06 ｜ B 站客户端既有单元测试与联网回归（从 bilibili.rs 拆出）

use super::download::{audio_download_extension, download_audio_url, download_cover_url};
use super::favorites::FavoriteCacheStore;
use super::models::{
    BiliFavoriteFolder, BiliFavoriteMedia, BiliFavoritePage, BiliSearchItem, FavoriteFolderInfo,
    FavoriteFolderListData, FavoriteResourceData, PlayData, SearchVideo,
};
use super::playback::{audio_options, quality_label, select_audio, select_video};
use super::subtitles::language_key;
use super::search::{
    is_editorial_title, is_music_search_result, normalize_search_text, query_terms,
    rerank_music_results,
};
use super::util::{clean_html, favorite_order, parse_duration, valid_bvid};
use super::{BilibiliClient, FAVORITE_PAGE_SIZE};
use reqwest::{Url, cookie::CookieStore};
use std::{fs, path::PathBuf};

fn test_cookie_path() -> PathBuf {
    std::env::temp_dir().join(format!(
        "bilimusic-next-cookies-{}.json",
        uuid::Uuid::new_v4()
    ))
}

fn test_client() -> BilibiliClient {
    BilibiliClient::new(test_cookie_path()).unwrap()
}

fn test_cover_cache_dir() -> PathBuf {
    std::env::temp_dir().join(format!(
        "bilimusic-next-test-covers-{}",
        uuid::Uuid::new_v4()
    ))
}

#[test]
fn caches_favorite_folders_and_pages_per_account_and_media() {
    let path = std::env::temp_dir().join(format!(
        "bilimusic-next-favorites-cache-{}.json",
        uuid::Uuid::new_v4()
    ));
    let folder = BiliFavoriteFolder {
        id: 123,
        title: "夜间播放".into(),
        cover_url: "https://i0.hdslb.com/folder.jpg".into(),
        source_cover_url: "https://i0.hdslb.com/folder.jpg".into(),
        media_count: 1,
        play_count: 16,
    };
    let page = BiliFavoritePage {
        folder_id: 123,
        folder_title: "夜间播放".into(),
        media_count: 1,
        play_count: 16,
        page: 1,
        page_size: FAVORITE_PAGE_SIZE,
        has_more: false,
        items: vec![BiliFavoriteMedia {
            aid: 456,
            bvid: "BV1q4FTeBEMj".into(),
            title: "测试歌曲".into(),
            artist: "测试 UP".into(),
            cover_url: "https://i0.hdslb.com/video.jpg".into(),
            source_cover_url: "https://i0.hdslb.com/video.jpg".into(),
            duration_seconds: 180,
            part_count: 1,
            first_cid: Some(789),
            description: String::new(),
        }],
    };

    let mut cache = FavoriteCacheStore::load(path.clone());
    cache.store_folders(42, &[folder], 1_000);
    cache.store_page(&page, "mtime", 2_000);
    cache.write().unwrap();

    let mut restored = FavoriteCacheStore::load(path.clone());
    let folders = restored.folders(42).expect("cached folders");
    assert_eq!(folders.cached_at, 1_000);
    assert_eq!(folders.folders[0].title, "夜间播放");
    let cached_page = restored
        .page(123, 1, FAVORITE_PAGE_SIZE, "mtime")
        .expect("cached page");
    assert_eq!(cached_page.cached_at, 2_000);
    assert_eq!(cached_page.page.items[0].bvid, "BV1q4FTeBEMj");

    let other_page = BiliFavoritePage {
        folder_id: 1234,
        ..page
    };
    restored.store_page(&other_page, "view", 3_000);
    restored.invalidate_pages(123);
    assert!(restored.page(123, 1, FAVORITE_PAGE_SIZE, "mtime").is_none());
    assert!(restored.page(1234, 1, FAVORITE_PAGE_SIZE, "view").is_some());

    restored.invalidate_folder_lists();
    assert!(restored.folders(42).is_none());
    let _ = fs::remove_file(path);
}

fn search_item(title: &str, artist: &str) -> BiliSearchItem {
    BiliSearchItem {
        bvid: String::new(),
        title: title.into(),
        artist: artist.into(),
        cover_url: String::new(),
        source_cover_url: String::new(),
        duration_seconds: 180,
        play_count: 0,
        description: String::new(),
        category: "音乐综合".into(),
    }
}

fn search_video(title: &str, type_id: &str, type_name: &str) -> SearchVideo {
    SearchVideo {
        bvid: "BV1q4FTeBEMj".into(),
        title: title.into(),
        author: String::new(),
        pic: String::new(),
        duration: "3:00".into(),
        play: 0,
        description: String::new(),
        typeid: type_id.into(),
        typename: type_name.into(),
    }
}

#[test]
fn parses_search_durations_and_highlight_markup() {
    assert_eq!(parse_duration("03:45"), 225);
    assert_eq!(parse_duration("1:02:03"), 3723);
    assert_eq!(parse_duration("419:2"), 25142);
    assert_eq!(
        clean_html(r#"城市<em class="keyword">音乐</em>&amp;夜"#),
        "城市音乐&夜"
    );
}

#[test]
fn validates_bvids_and_labels_audio_quality() {
    assert!(valid_bvid("BV1q4FTeBEMj"));
    assert!(!valid_bvid("BV1"));
    assert!(!valid_bvid("av123"));
    assert!(quality_label(30280, 216_670, false).contains("高品质"));
    assert!(quality_label(30251, 1_500_000, true).contains("FLAC"));
    assert_eq!(audio_download_extension("audio/mp4"), "m4a");
    assert_eq!(audio_download_extension("audio/flac"), "flac");
}

#[test]
fn selects_hires_only_when_requested_and_falls_back_to_aac() {
    let play: PlayData = serde_json::from_value(serde_json::json!({
            "dash": {
                "audio": [
                    {"id": 30216, "codecs": "mp4a.40.2", "bandwidth": 64000, "base_url": "https://cdn/64"},
                    {"id": 30232, "codecs": "mp4a.40.2", "bandwidth": 128000, "base_url": "https://cdn/128"},
                    {"id": 30280, "codecs": "mp4a.40.2", "bandwidth": 192000, "base_url": "https://cdn/192"}
                ],
                "flac": {
                    "audio": {
                        "id": 30251,
                        "codecs": "fLaC",
                        "bandwidth": 1500000,
                        "base_url": "https://cdn/hires"
                    }
                }
            }
        }))
        .unwrap();

    let automatic = select_audio(&play, 0).unwrap();
    assert_eq!(automatic.quality_id, 30280);
    assert!(!automatic.lossless);
    assert!(!automatic.fallback);

    let hires = select_audio(&play, 30251).unwrap();
    assert_eq!(hires.quality_id, 30251);
    assert!(hires.lossless);
    assert!(!hires.fallback);

    let options = audio_options(&play);
    assert_eq!(
        options.iter().map(|option| option.id).collect::<Vec<_>>(),
        vec![30251, 30280, 30232, 30216]
    );
    assert!(options[0].label.contains("FLAC"));
    assert!(options[0].lossless);

    let without_flac: PlayData = serde_json::from_value(serde_json::json!({
            "dash": {
                "audio": [
                    {"id": 30280, "codecs": "mp4a.40.2", "bandwidth": 192000, "base_url": "https://cdn/192"}
                ]
            }
        }))
        .unwrap();
    let fallback = select_audio(&without_flac, 30251).unwrap();
    assert_eq!(fallback.quality_id, 30280);
    assert!(fallback.fallback);
    assert!(fallback.fallback_message.contains("Hi-Res"));
}

#[tokio::test]
async fn reports_stream_download_progress() {
    let payload = vec![7_u8; 300_000];
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let address = listener.local_addr().unwrap();
    let app = axum::Router::new().route(
        "/audio",
        axum::routing::get(move || {
            let payload = payload.clone();
            async move { payload }
        }),
    );
    let server = tokio::spawn(async move {
        let _ = axum::serve(listener, app).await;
    });
    let directory = std::env::temp_dir().join(format!(
        "bilimusic-next-progress-test-{}",
        uuid::Uuid::new_v4()
    ));
    fs::create_dir_all(&directory).unwrap();
    let destination = directory.join("audio.m4a");
    let client = reqwest::Client::new();
    let mut reports = Vec::new();

    download_audio_url(
        &client,
        &format!("http://{address}/audio"),
        &destination,
        0,
        None,
        |downloaded, total, speed| reports.push((downloaded, total, speed)),
        || None,
    )
    .await
    .unwrap();

    assert_eq!(fs::metadata(&destination).unwrap().len(), 300_000);
    let (downloaded, total, speed) = reports.last().copied().unwrap();
    assert_eq!(downloaded, 300_000);
    assert_eq!(total, Some(300_000));
    assert!(speed > 0.0);

    server.abort();
    fs::remove_dir_all(directory).unwrap();
}

#[tokio::test]
async fn resumes_stream_download_with_range_request() {
    let payload = (0..300_000)
        .map(|index| (index % 251) as u8)
        .collect::<Vec<_>>();
    let observed_range = std::sync::Arc::new(std::sync::Mutex::new(None::<String>));
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let address = listener.local_addr().unwrap();
    let app = axum::Router::new().route(
        "/audio",
        axum::routing::get({
            let payload = payload.clone();
            let observed_range = observed_range.clone();
            move |headers: axum::http::HeaderMap| {
                let payload = payload.clone();
                let observed_range = observed_range.clone();
                async move {
                    let range = headers
                        .get(axum::http::header::RANGE)
                        .and_then(|value| value.to_str().ok())
                        .map(str::to_owned);
                    *observed_range.lock().unwrap() = range.clone();
                    if let Some(range) = range {
                        let start = range
                            .strip_prefix("bytes=")
                            .and_then(|value| value.strip_suffix('-'))
                            .and_then(|value| value.parse::<usize>().ok())
                            .expect("range start");
                        let body = payload[start..].to_vec();
                        let content_range = format!(
                            "bytes {start}-{}/{total}",
                            payload.len() - 1,
                            total = payload.len()
                        );
                        axum::http::Response::builder()
                            .status(axum::http::StatusCode::PARTIAL_CONTENT)
                            .header(axum::http::header::CONTENT_RANGE, content_range)
                            .body(axum::body::Body::from(body))
                            .unwrap()
                    } else {
                        axum::http::Response::builder()
                            .status(axum::http::StatusCode::OK)
                            .body(axum::body::Body::from(payload))
                            .unwrap()
                    }
                }
            }
        }),
    );
    let server = tokio::spawn(async move {
        let _ = axum::serve(listener, app).await;
    });
    let directory = std::env::temp_dir().join(format!(
        "bilimusic-next-resume-test-{}",
        uuid::Uuid::new_v4()
    ));
    fs::create_dir_all(&directory).unwrap();
    let destination = directory.join("audio.m4a");
    let resume_from = 100_000usize;
    fs::write(&destination, &payload[..resume_from]).unwrap();
    let client = reqwest::Client::new();
    let mut reports = Vec::new();

    download_audio_url(
        &client,
        &format!("http://{address}/audio"),
        &destination,
        resume_from as u64,
        Some(payload.len() as u64),
        |downloaded, total, speed| reports.push((downloaded, total, speed)),
        || None,
    )
    .await
    .unwrap();

    assert_eq!(fs::read(&destination).unwrap(), payload);
    assert_eq!(
        observed_range.lock().unwrap().as_deref(),
        Some("bytes=100000-")
    );
    let (downloaded, total, _) = reports.last().copied().unwrap();
    assert_eq!(downloaded, 300_000);
    assert_eq!(total, Some(300_000));

    server.abort();
    fs::remove_dir_all(directory).unwrap();
}

#[tokio::test]
#[ignore = "requires live Bilibili network access"]
async fn live_download_resumes_with_range_request() {
    let client = test_client();
    let search = client.search("夜曲 周杰伦", 1, true).await.unwrap();
    let item = search.items.first().expect("search result");
    let video = client.video_parts(&item.bvid).await.unwrap();
    let part = video.parts.first().expect("playable part");
    let audio = client.audio_source(&video.bvid, part.cid, 0).await.unwrap();
    let url = audio.urls.first().expect("audio url");
    let payload = client
        .client
        .get(url)
        .header("Referer", "https://www.bilibili.com/")
        .header("Origin", "https://www.bilibili.com")
        .send()
        .await
        .unwrap()
        .bytes()
        .await
        .unwrap();
    let total = payload.len() as u64;
    let split = total / 2;
    let directory = std::env::temp_dir().join(format!(
        "bilimusic-next-live-resume-{}",
        uuid::Uuid::new_v4()
    ));
    fs::create_dir_all(&directory).unwrap();
    let destination = directory.join("audio.m4a");
    fs::write(&destination, &payload[..split as usize]).unwrap();

    download_audio_url(
        &client.client,
        url,
        &destination,
        split,
        Some(total),
        |_, _, _| {},
        || None,
    )
    .await
    .unwrap();

    assert_eq!(fs::read(&destination).unwrap(), payload);
    fs::remove_dir_all(directory).unwrap();
}

#[test]
fn keeps_music_results_and_filters_lessons() {
    assert!(is_music_search_result(&search_video(
        "周杰伦《夜曲》官方 MV",
        "193",
        "MV"
    )));
    assert!(is_music_search_result(&search_video(
        "《失眠》完整版",
        "243",
        "乐评盘点"
    )));
    assert!(!is_music_search_result(&search_video(
        "钢琴教学：分解和弦",
        "244",
        "音乐教学"
    )));
    assert!(!is_music_search_result(&search_video(
        "周杰伦《晴天》吉他教学",
        "31",
        "翻唱"
    )));
    assert!(!is_music_search_result(&search_video(
        "今天失眠了",
        "21",
        "日常"
    )));
    assert!(is_editorial_title("歌手访谈：创作幕后"));
    assert!(!is_editorial_title("周杰伦《夜曲》官方 MV"));
}

#[test]
fn normalizes_query_terms_and_ranks_exact_matches_first() {
    assert_eq!(query_terms("  阿梓，失眠 / 阿梓 "), vec!["阿梓", "失眠"]);
    assert_eq!(normalize_search_text("《City-Pop》 2026"), "citypop2026");

    let ranked = rerank_music_results(
        "阿梓 失眠",
        vec![
            search_item("【Hi-Res无损音质】《失眠》- Suki刘舒妤", "VV音乐局"),
            search_item("【阿梓歌】《暗号》！！！纯享版！！", "CC无名酱"),
            search_item(
                "【阿梓】被你牵着的手是不可能的画面『失眠』",
                "海蓝时不见神海",
            ),
            search_item("【阿梓歌】《失眠》（2026.5.10）", "YiPLusDa"),
            search_item("《失眠》循环歌曲 60 分钟", "蜗牛不知道-"),
        ],
    );

    assert!(ranked[0].title.contains("阿梓") && ranked[0].title.contains("失眠"));
    assert!(ranked[1].title.contains("阿梓") && ranked[1].title.contains("失眠"));
    let azi_only = ranked
        .iter()
        .position(|item| item.title.contains("暗号"))
        .unwrap();
    let generic_insomnia = ranked
        .iter()
        .position(|item| item.title.contains("Suki"))
        .unwrap();
    assert!(azi_only < generic_insomnia);
}

#[test]
fn persists_restores_and_clears_login_cookies() {
    let cookie_file = test_cookie_path();
    let client = BilibiliClient::new(cookie_file.clone()).unwrap();
    let url = Url::parse("https://api.bilibili.com/").unwrap();
    client.jar.add_cookie_str(
        "SESSDATA=abc%2C123; Domain=.bilibili.com; Path=/; Secure; HttpOnly",
        &url,
    );
    client
        .jar
        .add_cookie_str("buvid3=guest-id; Domain=.bilibili.com; Path=/", &url);
    client.persist_cookies().unwrap();

    let session_file = cookie_file.with_extension("bin");
    assert!(session_file.is_file());
    assert!(!cookie_file.exists(), "plaintext session was not removed");

    let restored = BilibiliClient::new(cookie_file.clone()).unwrap();
    let header = restored.jar.cookies(&url).expect("restored cookies");
    let value = header.to_str().unwrap();
    assert!(value.contains("SESSDATA=abc%2C123"));
    assert!(value.contains("buvid3=guest-id"));

    restored.clear_session().unwrap();
    let header = restored.jar.cookies(&url).expect("guest cookies remain");
    let value = header.to_str().unwrap();
    assert!(!value.contains("SESSDATA="));
    assert!(value.contains("buvid3=guest-id"));
    let _ = fs::remove_file(&cookie_file);
    let _ = fs::remove_file(cookie_file.with_extension("bin"));
    let _ = fs::remove_file(session_file);
}

#[test]
fn reads_csrf_token_from_cookie_jar() {
    let client = test_client();
    let url = Url::parse("https://api.bilibili.com/").unwrap();
    client
        .jar
        .add_cookie_str("bili_jct=test-csrf; Domain=.bilibili.com; Path=/", &url);
    assert_eq!(client.csrf_token().as_deref(), Some("test-csrf"));
}

#[test]
fn migrates_legacy_bilibili_cookies_file() {
    let cookie_file = test_cookie_path();
    let older_cookie_file = cookie_file.with_file_name("bilibili-cookies.json");
    let session_file = cookie_file.with_extension("bin");
    let payload = br#"[{"name":"SESSDATA","value":"legacy-session"}]"#;
    fs::write(&older_cookie_file, payload).unwrap();

    let client = BilibiliClient::new(cookie_file.clone()).unwrap();
    let url = Url::parse("https://api.bilibili.com/").unwrap();
    let header = client.jar.cookies(&url).expect("restored legacy cookies");
    assert!(header.to_str().unwrap().contains("SESSDATA=legacy-session"));
    assert!(session_file.is_file());
    assert!(!cookie_file.exists());
    assert!(!older_cookie_file.exists());

    let restored = BilibiliClient::new(cookie_file.clone()).unwrap();
    let header = restored
        .jar
        .cookies(&url)
        .expect("restored encrypted cookies");
    assert!(header.to_str().unwrap().contains("SESSDATA=legacy-session"));

    let _ = fs::remove_file(&cookie_file);
    let _ = fs::remove_file(session_file);
    let _ = fs::remove_file(older_cookie_file);
}

#[tokio::test]
async fn favorite_add_requires_login_before_network() {
    let error = test_client()
        .add_favorite("BV1q4FTeBEMj", 123456)
        .await
        .unwrap_err();
    assert!(error.contains("登录"));
}

#[tokio::test]
async fn favorite_folder_writes_require_login_before_network() {
    let client = test_client();
    let create_error = client
        .create_favorite_folder("夜间播放", "", false)
        .await
        .unwrap_err();
    assert!(create_error.contains("登录"));

    let delete_error = client.delete_favorite_folder(123456).await.unwrap_err();
    assert!(delete_error.contains("登录"));

    let remove_error = client
        .remove_favorite_items(123456, &[987654])
        .await
        .unwrap_err();
    assert!(remove_error.contains("登录"));
}

#[test]
fn normalizes_favorite_content_order() {
    assert_eq!(favorite_order("mtime"), "mtime");
    assert_eq!(favorite_order("view"), "view");
    assert_eq!(favorite_order("pubtime"), "pubtime");
    assert_eq!(favorite_order("unsupported"), "mtime");
}

#[test]
fn parses_favorite_folders_and_media_pages() {
    let folders: FavoriteFolderListData = serde_json::from_value(serde_json::json!({
        "count": 1,
        "has_more": false,
        "list": [{
            "id": 123456,
            "title": "夜间播放",
            "cover": "http://i0.hdslb.com/cover.jpg",
            "media_count": 24
        }]
    }))
    .unwrap();
    assert!(!folders.has_more);
    assert_eq!(folders.list[0].id, 123456);
    assert_eq!(folders.list[0].media_count, 24);

    let info: FavoriteFolderInfo = serde_json::from_value(serde_json::json!({
        "id": 123456,
        "media_count": 24,
        "cnt_info": {
            "collect": 0,
            "play": 163
        }
    }))
    .unwrap();
    assert_eq!(info.cnt_info.unwrap().play, 163);

    let page: FavoriteResourceData = serde_json::from_value(serde_json::json!({
        "info": {
            "id": 123456,
            "title": "夜间播放",
            "media_count": 24,
            "cnt_info": {
                "play": 163
            }
        },
        "has_more": true,
        "medias": [{
            "id": 987654321,
            "bvid": "BV1q4FTeBEMj",
            "title": "第一首 <em class=\"keyword\">歌</em>",
            "cover": "//i0.hdslb.com/cover.jpg",
            "duration": 245,
            "page": 3,
            "intro": "简介",
            "upper": {"name": "音乐 UP"},
            "ugc": {"first_cid": 987654}
        }, {
            "bvid": "not-a-bvid",
            "title": "无效视频"
        }]
    }))
    .unwrap();
    let media = page.medias.unwrap();
    let info = page.info.unwrap();
    assert_eq!(info.media_count, 24);
    assert_eq!(info.cnt_info.unwrap().play, 163);
    assert_eq!(media.len(), 2);
    assert!(valid_bvid(&media[0].bvid));
    assert_eq!(media[0].id, 987654321);
    assert_eq!(media[0].page, 3);
    assert_eq!(media[0].ugc.as_ref().unwrap().first_cid, 987654);
    assert!(!valid_bvid(&media[1].bvid));
}

#[tokio::test]
#[ignore = "requires live Bilibili network access"]
async fn live_search_parts_and_proxied_audio() {
    let client = test_client();
    let search = client.search("夜曲 周杰伦", 1, true).await.unwrap();
    let item = search.items.first().expect("search result");
    let video = client.video_parts(&item.bvid).await.unwrap();
    let part = video.parts.first().expect("playable part");
    let audio = client.audio_source(&video.bvid, part.cid, 0).await.unwrap();
    assert!(!audio.options.is_empty());
    let hires = client
        .audio_source(&video.bvid, part.cid, 30251)
        .await
        .unwrap();
    if hires.options.iter().any(|option| option.id == 30251) {
        assert_eq!(hires.quality_id, 30251);
    } else {
        assert!(hires.fallback);
        assert_ne!(hires.quality_id, 30251);
    }
    let media = crate::local_media::LocalMedia::start(test_cover_cache_dir())
        .await
        .unwrap();
    let url = media
        .register_remote(audio.urls, audio.mime_type)
        .expect("proxy url");
    let response = reqwest::Client::new()
        .get(url)
        .header("Range", "bytes=0-1023")
        .send()
        .await
        .unwrap();
    assert_eq!(response.status(), reqwest::StatusCode::PARTIAL_CONTENT);
    assert_eq!(response.bytes().await.unwrap().len(), 1024);
}

#[tokio::test]
#[ignore = "requires live Bilibili network access"]
async fn live_download_source_and_transcode_to_mp3() {
    let client = test_client();
    let search = client.search("夜曲 周杰伦", 1, true).await.unwrap();
    let item = search.items.first().expect("search result");
    let video = client.video_parts(&item.bvid).await.unwrap();
    let part = video.parts.first().expect("playable part");
    let cover = if video.source_cover_url.is_empty() {
        None
    } else {
        Some(
            crate::audio_convert::square_cover_jpeg(
                &download_cover_url(&client.client, &video.source_cover_url)
                    .await
                    .unwrap(),
            )
            .unwrap(),
        )
    };
    let audio = client.audio_source(&video.bvid, part.cid, 0).await.unwrap();
    let extension = audio_download_extension(&audio.mime_type);
    let directory = std::env::temp_dir().join(format!(
        "bilimusic-next-live-download-{}",
        uuid::Uuid::new_v4()
    ));
    fs::create_dir_all(&directory).unwrap();
    let source = directory.join(format!("source.{extension}"));
    let mut downloaded = false;
    for url in &audio.urls {
        if download_audio_url(&client.client, url, &source, 0, None, |_, _, _| {}, || None)
            .await
            .is_ok()
        {
            downloaded = true;
            break;
        }
    }
    assert!(downloaded);
    if audio.lossless {
        let flac = if crate::audio_convert::is_native_flac(&source).unwrap() {
            source.clone()
        } else {
            let flac = directory.join("source.flac");
            crate::audio_convert::extract_flac_from_mp4(&source, &flac).unwrap();
            flac
        };
        assert!(fs::metadata(&flac).unwrap().len() > source.metadata().unwrap().len() / 2);
        crate::audio_convert::write_audio_tags(
            &flac,
            &video.title,
            &video.artist,
            Some("B站音乐"),
            cover.as_deref(),
        )
        .unwrap();
    } else if extension == "m4a" {
        let mp3 = directory.join("source.mp3");
        crate::audio_convert::transcode_to_mp3(&source, &mp3).unwrap();
        assert!(fs::metadata(&mp3).unwrap().len() > 8_000);
        crate::audio_convert::write_audio_tags(
            &mp3,
            &video.title,
            &video.artist,
            Some("B站音乐"),
            cover.as_deref(),
        )
        .unwrap();
        let header = fs::read(&mp3).unwrap();
        assert_eq!(&header[..5], b"ID3\x03\x00");
    }
    fs::remove_dir_all(directory).unwrap();
}

#[tokio::test]
#[ignore = "requires live Bilibili network access"]
async fn live_search_prioritizes_artist_and_song_terms() {
    let client = test_client();
    let search = client.search("阿梓 失眠", 1, true).await.unwrap();
    let top = &search.items[..search.items.len().min(5)];
    assert!(!top.is_empty());
    assert!(
        top.iter()
            .all(|item| item.title.contains("阿梓") && item.title.contains("失眠"))
    );
}

#[tokio::test]
#[ignore = "requires live Bilibili network access"]
async fn live_login_qr_generation_returns_poll_state() {
    let client = test_client();
    let qr = client.login_qr().await.unwrap();
    assert!(qr.url.starts_with("https://"));
    assert!(!qr.qrcode_key.is_empty());
    let poll = client.poll_login(&qr.qrcode_key).await.unwrap();
    assert!(matches!(
        poll.status.as_str(),
        "pending" | "scanned" | "confirmed" | "expired"
    ));
    let account = client.account().await.unwrap();
    assert!(!account.is_logged_in);
}

#[tokio::test]
#[ignore = "requires a logged-in Bilibili account session"]
async fn live_logged_in_account_reads_favorites() {
    let source = PathBuf::from(
        std::env::var("BILIMUSIC_SESSION_FILE")
            .expect("set BILIMUSIC_SESSION_FILE to the saved account session"),
    );
    let cookie_file = test_cookie_path();
    let cache_file = cookie_file.with_file_name("bilibili-favorites-cache.json");
    fs::copy(&source, &cookie_file).expect("copy account session");
    let client = BilibiliClient::new(cookie_file.clone()).unwrap();

    let folders = client.favorite_folders().await.unwrap();
    assert!(
        !folders.is_empty(),
        "logged-in account has no favorite folders"
    );
    let first = folders
        .iter()
        .find(|folder| folder.media_count > 0)
        .unwrap_or(&folders[0]);
    assert!(!first.source_cover_url.is_empty());
    let page = client
        .favorite_items(first.id, 1, FAVORITE_PAGE_SIZE, "mtime")
        .await
        .unwrap();
    assert_eq!(page.page, 1);
    assert_eq!(page.page_size, FAVORITE_PAGE_SIZE);
    assert!(page.media_count >= page.items.len() as u64);
    if let Some(item) = page.items.first() {
        assert!(!item.source_cover_url.is_empty());
        let video = client.video_parts(&item.bvid).await.unwrap();
        assert!(!video.parts.is_empty());
        assert!(!video.source_cover_url.is_empty());
    }
    assert!(cache_file.is_file(), "favorite cache was not written");

    let _ = fs::remove_file(&cookie_file);
    let _ = fs::remove_file(cookie_file.with_extension("bin"));
    let _ = fs::remove_file(cache_file);
}

#[tokio::test]
#[ignore = "requires a logged-in Bilibili account session"]
async fn live_logged_in_account_can_request_hires() {
    let source = PathBuf::from(
        std::env::var("BILIMUSIC_SESSION_FILE")
            .expect("set BILIMUSIC_SESSION_FILE to the saved account session"),
    );
    let cookie_file = test_cookie_path();
    fs::copy(&source, &cookie_file).expect("copy account session");
    let client = BilibiliClient::new(cookie_file.clone()).unwrap();

    let account = client.account().await.unwrap();
    assert!(
        account.is_logged_in,
        "saved Bilibili session is not logged in"
    );
    assert_eq!(account.vip_status, 1, "saved account has no active VIP");

    let mut selected = None;
    'queries: for query in ["Hi-Res 无损 音乐", "周杰伦 夜曲 Hi-Res", "Hi-Res 歌曲"] {
        let search = client.search(query, 1, true).await.unwrap();
        for item in search.items.iter().take(8) {
            let video = client.video_parts(&item.bvid).await.unwrap();
            for part in video.parts.iter().take(2) {
                let audio = client
                    .audio_source(&video.bvid, part.cid, 30251)
                    .await
                    .unwrap();
                if audio.quality_id == 30251 {
                    println!(
                        "Hi-Res verified: bvid={} quality={} bandwidth={}",
                        video.bvid, audio.quality_label, audio.bandwidth
                    );
                    selected = Some(audio);
                    break 'queries;
                }
            }
        }
    }

    let hires = selected.expect("no tested video exposed Hi-Res audio");
    assert!(hires.lossless);
    assert!(!hires.fallback);
    assert_eq!(hires.requested_quality_id, 30251);

    let media = crate::local_media::LocalMedia::start(test_cover_cache_dir())
        .await
        .unwrap();
    let url = media
        .register_remote(hires.urls, hires.mime_type)
        .expect("proxy url");
    let response = reqwest::Client::new()
        .get(url)
        .header("Range", "bytes=0-1023")
        .send()
        .await
        .unwrap();
    assert_eq!(response.status(), reqwest::StatusCode::PARTIAL_CONTENT);
    assert_eq!(response.bytes().await.unwrap().len(), 1024);

    let _ = fs::remove_file(&cookie_file);
    let _ = fs::remove_file(cookie_file.with_extension("bin"));
}

#[test]
fn selects_avc1_video_capped_at_1080p() {
    let play: PlayData = serde_json::from_value(serde_json::json!({
        "dash": {
            "video": [
                {"id": 120, "baseUrl": "https://cdn/4k", "codecs": "avc1.640033", "width": 3840, "height": 2160},
                {"id": 80, "baseUrl": "https://cdn/1080", "codecs": "avc1.640032", "width": 1920, "height": 1080},
                {"id": 64, "baseUrl": "https://cdn/720", "codecs": "avc1.640028", "width": 1280, "height": 720},
                {"id": 80, "baseUrl": "https://cdn/hevc", "codecs": "hev1.1.6.L120.90", "width": 1920, "height": 1080}
            ]
        }
    }))
    .unwrap();
    let video = select_video(&play).unwrap();
    assert_eq!(video.urls[0], "https://cdn/1080");
    assert!(video.codecs.starts_with("avc1"));
    assert_eq!(video.height, 1080);
}

#[test]
fn subtitle_language_keys_normalize_ai_and_region_tags() {
    assert_eq!(language_key("ai-zh"), "zh");
    assert_eq!(language_key("zh-CN"), "zh");
    assert_eq!(language_key("ai-cmn-Hans"), "zh");
    assert_eq!(language_key("AI-jpn"), "ja");
    assert_eq!(language_key("en"), "en");
    assert_eq!(language_key("chi-yue"), "yue");
    assert_eq!(language_key("kr"), "ko");
    assert_eq!(language_key("zh_TW"), "zh");
}

#[test]
fn falls_back_to_other_codecs_when_no_avc1_video_exists() {
    let play: PlayData = serde_json::from_value(serde_json::json!({
        "dash": {
            "video": [
                {"id": 80, "baseUrl": "https://cdn/hevc", "codecs": "hev1.1.6.L120.90", "width": 1920, "height": 1080}
            ]
        }
    }))
    .unwrap();
    let video = select_video(&play).unwrap();
    assert_eq!(video.urls[0], "https://cdn/hevc");
    assert_eq!(video.codecs, "hev1.1.6.L120.90");
}

#[test]
fn falls_back_to_durl_when_dash_has_no_video() {
    let play: PlayData = serde_json::from_value(serde_json::json!({
        "dash": {"audio": []},
        "durl": [{"url": "https://cdn/progressive.mp4"}]
    }))
    .unwrap();
    let video = select_video(&play).unwrap();
    assert_eq!(video.urls[0], "https://cdn/progressive.mp4");
    assert_eq!(video.height, 0);
    assert!(select_video(&serde_json::from_value::<PlayData>(serde_json::json!({})).unwrap()).is_none());
}
