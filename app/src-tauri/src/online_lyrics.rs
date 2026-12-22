// 接口规格参照 licpp/BiliMusic-Desktop 实测：网易云匿名搜索/歌词、QQ musics.fcg zzc 签名、
// QQ 歌词 qrc=0 取 base64 明文 LRC（不移植自定义 DES 的 QRC 解密）。

use base64::Engine;
use serde::Serialize;
use sha1::{Digest, Sha1};
use std::time::Duration;

const LRCLIB_ORIGIN: &str = "https://lrclib.net";
const NETEASE_ORIGIN: &str = "https://music.163.com";
const QQ_ORIGIN: &str = "https://u.y.qq.com";
const SEARCH_DEADLINE: Duration = Duration::from_secs(5);
/// 首个非空结果到达后再等一小窗，让其余源有机会补充候选；不让慢源拖死整次搜索。
const GRACE: Duration = Duration::from_millis(700);
const SEARCH_LIMIT: u32 = 8;
const LYRIC_MAX_CHARS: usize = 2_000_000;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OnlineLyricCandidate {
    pub provider: String,
    pub id: String,
    pub title: String,
    pub artist: String,
    pub album: String,
    pub duration_seconds: f64,
    pub synced: bool,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OnlineLyricText {
    pub text: String,
}

fn http_client() -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .user_agent("Mozilla/5.0 BiliMusicNext/0.1")
        .connect_timeout(Duration::from_secs(3))
        .timeout(Duration::from_secs(6))
        .build()
        .map_err(|_| "歌词请求客户端创建失败。".to_string())
}

/// 是否带 LRC 时间戳：纯文本不能当滚动歌词（前端 parseLrc 也会再判一次）。
pub(crate) fn has_lrc_timing(text: &str) -> bool {
    let bytes = text.as_bytes();
    for (index, byte) in bytes.iter().enumerate() {
        if *byte != b'[' {
            continue;
        }
        let mut cursor = index + 1;
        let mut digits = 0;
        while cursor < bytes.len() && bytes[cursor].is_ascii_digit() && digits < 3 {
            cursor += 1;
            digits += 1;
        }
        if digits == 0 || cursor >= bytes.len() || bytes[cursor] != b':' {
            continue;
        }
        cursor += 1;
        let mut seconds = 0;
        while cursor < bytes.len() && bytes[cursor].is_ascii_digit() && seconds < 2 {
            cursor += 1;
            seconds += 1;
        }
        if seconds > 0 && cursor < bytes.len() && matches!(bytes[cursor], b']' | b'.' | b':') {
            return true;
        }
    }
    false
}

fn usable_text(text: &str) -> Option<String> {
    let trimmed = text.trim();
    if trimmed.is_empty() || trimmed.chars().count() > LYRIC_MAX_CHARS {
        return None;
    }
    // 最终闸门：至少一行以 '[' 开头或存在时间戳，否则不把任意响应体当歌词。
    if !trimmed.lines().any(|line| line.trim_start().starts_with('[')) {
        return None;
    }
    Some(trimmed.to_string())
}

// ── lrclib ────────────────────────────────────────────────────────────────

#[derive(Debug, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct LrclibRow {
    id: i64,
    #[serde(default)]
    track_name: String,
    #[serde(default)]
    artist_name: String,
    #[serde(default)]
    album_name: String,
    #[serde(default)]
    duration: f64,
    #[serde(default)]
    instrumental: bool,
    #[serde(default)]
    plain_lyrics: Option<String>,
    #[serde(default)]
    synced_lyrics: Option<String>,
}

impl LrclibRow {
    fn text(&self) -> Option<String> {
        self.synced_lyrics
            .as_deref()
            .and_then(usable_text)
            .or_else(|| self.plain_lyrics.as_deref().and_then(usable_text))
    }
    fn candidate(&self) -> OnlineLyricCandidate {
        OnlineLyricCandidate {
            provider: "lrclib".into(),
            id: self.id.to_string(),
            title: self.track_name.clone(),
            artist: self.artist_name.clone(),
            album: self.album_name.clone(),
            duration_seconds: self.duration,
            synced: self.synced_lyrics.as_deref().is_some_and(has_lrc_timing),
        }
    }
}

async fn search_lrclib(title: &str, artist: &str) -> Result<Vec<OnlineLyricCandidate>, String> {
    let client = http_client()?;
    let mut url = reqwest::Url::parse(&format!("{LRCLIB_ORIGIN}/api/search"))
        .map_err(|_| "lrclib 地址无效。".to_string())?;
    {
        let mut pairs = url.query_pairs_mut();
        if artist.trim().is_empty() {
            pairs.append_pair("q", title);
        } else {
            pairs.append_pair("track_name", title);
            pairs.append_pair("artist_name", artist);
        }
    }
    // 超时/连接失败/429/5xx 重试两次（400ms 退避），解析失败不重试。
    let mut attempt = 0;
    let rows: Vec<LrclibRow> = loop {
        match client.get(url.clone()).send().await {
            Ok(response) => {
                let status = response.status();
                if status.is_success() {
                    break response
                        .json()
                        .await
                        .map_err(|_| "LRCLIB 返回了无法读取的数据。".to_string())?;
                }
                if attempt < 2 && (status.as_u16() == 429 || status.is_server_error()) {
                    attempt += 1;
                    tokio::time::sleep(Duration::from_millis(400 * (attempt + 1))).await;
                    continue;
                }
                return Err("LRCLIB 歌词请求失败，请稍后重新搜索".into());
            }
            Err(_) if attempt < 2 => {
                attempt += 1;
                tokio::time::sleep(Duration::from_millis(400 * (attempt + 1))).await;
            }
            Err(_) => return Err("LRCLIB 歌词请求失败，请稍后重新搜索".into()),
        }
    };
    Ok(rows
        .into_iter()
        .filter(|row| !row.instrumental && row.text().is_some())
        .map(|row| row.candidate())
        .collect())
}

async fn fetch_lrclib(id: &str) -> Result<OnlineLyricText, String> {
    let client = http_client()?;
    let row: LrclibRow = client
        .get(format!("{LRCLIB_ORIGIN}/api/get/{id}"))
        .send()
        .await
        .map_err(|_| "LRCLIB 歌词请求失败，请稍后重新搜索".to_string())?
        .error_for_status()
        .map_err(|_| "这条歌词在 LRCLIB 上已不可用。".to_string())?
        .json()
        .await
        .map_err(|_| "LRCLIB 返回了无法读取的数据。".to_string())?;
    row.text()
        .map(|text| OnlineLyricText { text })
        .ok_or_else(|| "这条候选没有歌词文本。".into())
}

// ── 网易云（匿名，绝不复用 B 站 client）─────────────────────────────────────

async fn netease_get(url: reqwest::Url) -> Result<serde_json::Value, String> {
    let client = http_client()?;
    let value: serde_json::Value = client
        .get(url)
        .header(reqwest::header::REFERER, "https://music.163.com/")
        .send()
        .await
        .map_err(|_| "网易云歌词请求失败，请稍后重新搜索".to_string())?
        .json()
        .await
        .map_err(|_| "网易云返回了无法读取的数据。".to_string())?;
    if value["code"].as_i64() != Some(200) {
        return Err("网易云歌词请求失败，请稍后重新搜索".into());
    }
    Ok(value)
}

async fn search_netease(title: &str, artist: &str) -> Result<Vec<OnlineLyricCandidate>, String> {
    let keyword = format!("{} {}", title.trim(), artist.trim());
    let mut url = reqwest::Url::parse(&format!("{NETEASE_ORIGIN}/api/search/get/web"))
        .map_err(|_| "网易云地址无效。".to_string())?;
    url.query_pairs_mut()
        .append_pair("s", &keyword)
        .append_pair("type", "1")
        .append_pair("limit", &SEARCH_LIMIT.to_string());
    let value = netease_get(url).await?;
    let songs = value["result"]["songs"]
        .as_array()
        .cloned()
        .unwrap_or_default();
    // 搜索不预取歌词（延迟大头）：synced 待选中实取时再判，lrclib 搜索响应自带 synced。
    Ok(songs.iter().filter_map(parse_netease_song).collect())
}

fn parse_netease_song(song: &serde_json::Value) -> Option<OnlineLyricCandidate> {
    let id = song["id"].as_i64()?;
    let title = song["name"].as_str()?.to_string();
    // /api/search/get/web 当前返回 artists / duration（毫秒）/ album，
    // 另一套响应是 ar / dt / al；两种都给新响应留兼容，别让空字段混进匹配证据。
    let artist = ["ar", "artists"]
        .into_iter()
        .filter_map(|field| song[field].as_array())
        .map(|credits| {
            credits
                .iter()
                .filter_map(|credit| credit["name"].as_str())
                .collect::<Vec<_>>()
                .join(" / ")
        })
        .find(|name| !name.is_empty())
        .unwrap_or_default();
    let album = song["al"]["name"]
        .as_str()
        .or_else(|| song["album"]["name"].as_str())
        .unwrap_or_default()
        .to_string();
    let duration = song["dt"]
        .as_f64()
        .or_else(|| song["duration"].as_f64())
        .unwrap_or(0.0)
        / 1000.0;
    Some(OnlineLyricCandidate {
        provider: "netease".into(),
        id: id.to_string(),
        title,
        artist,
        album,
        duration_seconds: duration,
        synced: false,
    })
}

async fn netease_lyric_text(id: i64) -> Result<String, String> {
    let mut url = reqwest::Url::parse(&format!("{NETEASE_ORIGIN}/api/song/lyric"))
        .map_err(|_| "网易云地址无效。".to_string())?;
    url.query_pairs_mut()
        .append_pair("id", &id.to_string())
        .append_pair("lv", "-1")
        .append_pair("kv", "-1")
        .append_pair("tv", "-1")
        .append_pair("rv", "-1");
    let value = netease_get(url).await?;
    let original = value["lrc"]["lyric"].as_str().unwrap_or_default();
    if let Some(text) = usable_text(original) {
        return Ok(text);
    }
    // 原词为空但有翻译时，翻译也比空面板强。
    usable_text(value["tlyric"]["lyric"].as_str().unwrap_or_default())
        .ok_or_else(|| "这条候选没有歌词文本。".into())
}

// ── QQ 音乐 ───────────────────────────────────────────────────────────────

const QQ_SIGN_MASK: [u8; 20] = [
    89, 39, 179, 150, 218, 82, 58, 252, 177, 52, 186, 123, 120, 64, 242, 133, 143, 161, 121, 179,
];

fn pick(hex: &str, indices: &[usize]) -> String {
    indices
        .iter()
        .filter_map(|index| hex.chars().nth(*index))
        .collect()
}

/// zzc 签名：对实际发送的 body 字节做 SHA1，XOR mask 后 base64 去特殊字符再拼接。
pub(crate) fn qq_search_signature(body: &str) -> String {
    let digest = Sha1::digest(body.as_bytes());
    let hex = format!("{:x}", digest);
    let mixed: Vec<u8> = digest
        .iter()
        .zip(QQ_SIGN_MASK.iter())
        .map(|(byte, mask)| byte ^ mask)
        .collect();
    let middle: String = base64::engine::general_purpose::STANDARD
        .encode(mixed)
        .chars()
        .filter(|ch| !matches!(ch, '/' | '+' | '=' | '\\'))
        .collect();
    format!(
        "zzc{}{}{}",
        pick(&hex, &[23, 14, 6, 36, 16, 40, 7, 19]),
        middle,
        pick(&hex, &[16, 1, 32, 12, 19, 27, 8, 5])
    )
    .to_lowercase()
}

async fn search_qq(title: &str, artist: &str) -> Result<Vec<OnlineLyricCandidate>, String> {
    let keyword = format!("{} {}", title.trim(), artist.trim());
    let body = serde_json::json!({
        "comm": {"ct": "19", "cv": "2151", "uin": "0"},
        "music.search.SearchCgiService": {
            "module": "music.search.SearchCgiService",
            "method": "DoSearchForQQMusicDesktop",
            "param": {
                "grp": 1,
                "num_per_page": SEARCH_LIMIT,
                "page_num": 1,
                "query": keyword,
                "search_type": 0,
                "remoteplace": "txt.newclient.top"
            }
        }
    })
    .to_string();
    let sign = qq_search_signature(&body);
    let client = http_client()?;
    let value: serde_json::Value = client
        .post(format!("{QQ_ORIGIN}/cgi-bin/musics.fcg?sign={sign}"))
        .header(reqwest::header::REFERER, "https://y.qq.com/")
        .header(reqwest::header::USER_AGENT, "QQMusic 14090508(android 12)")
        .header(reqwest::header::CONTENT_TYPE, "application/json")
        .body(body)
        .send()
        .await
        .map_err(|_| "QQ音乐歌词请求失败，请稍后重新搜索".to_string())?
        .json()
        .await
        .map_err(|_| "QQ音乐返回了无法读取的数据。".to_string())?;
    // 模块节点在响应顶层，不在 data 下（licpp 实测路径）。
    let service = &value["music.search.SearchCgiService"];
    if value["code"].as_i64() != Some(0) || service["code"].as_i64() != Some(0) {
        return Err("QQ音乐歌词请求失败，请稍后重新搜索".into());
    }
    let songs = service["data"]["body"]["song"]["list"]
        .as_array()
        .cloned()
        .unwrap_or_default();
    // 同网易：搜索不预取歌词，选中实取时再判时间轴。
    Ok(songs
        .into_iter()
        .filter_map(|song| {
            let id = song["songid"]
                .as_i64()
                .or_else(|| song["id"].as_i64())
                .filter(|id| *id > 0)?;
            let title = song["songname"]
                .as_str()
                .or_else(|| song["name"].as_str())?
                .to_string();
            let artist = song["singer"]
                .as_array()
                .map(|singers| {
                    singers
                        .iter()
                        .filter_map(|singer| singer["name"].as_str())
                        .collect::<Vec<_>>()
                        .join(" / ")
                })
                .unwrap_or_default();
            let album = song["albumname"]
                .as_str()
                .or_else(|| song["album"]["name"].as_str())
                .unwrap_or_default()
                .to_string();
            // interval 是秒，不是毫秒。
            let duration = song["interval"].as_f64().unwrap_or(0.0);
            Some(OnlineLyricCandidate {
                provider: "qq".into(),
                id: id.to_string(),
                title,
                artist,
                album,
                duration_seconds: duration,
                synced: false,
            })
        })
        .collect())
}

async fn qq_lyric_text(id: i64) -> Result<String, String> {
    // qrc=0：取 base64 明文 LRC，避开自定义置换 DES 的 QRC 密文。
    let data = serde_json::json!({
        "comm": {"ct": 19, "cv": 1859, "uin": 0},
        "req": {
            "module": "music.musichallSong.PlayLyricInfo",
            "method": "GetPlayLyricInfo",
            "param": {"songID": id, "crypt": 0, "qrc": 0, "roma": 0, "trans": 0, "type": -1, "ct": 19, "cv": 1873}
        }
    })
    .to_string();
    let mut url = reqwest::Url::parse(&format!("{QQ_ORIGIN}/cgi-bin/musicu.fcg"))
        .map_err(|_| "QQ音乐地址无效。".to_string())?;
    url.query_pairs_mut().append_pair("data", &data);
    let client = http_client()?;
    let value: serde_json::Value = client
        .get(url)
        .header(reqwest::header::REFERER, "https://y.qq.com/")
        .send()
        .await
        .map_err(|_| "QQ音乐歌词请求失败，请稍后重新搜索".to_string())?
        .json()
        .await
        .map_err(|_| "QQ音乐返回了无法读取的数据。".to_string())?;
    if value["code"].as_i64() != Some(0) || value["req"]["code"].as_i64() != Some(0) {
        return Err("这条候选没有歌词文本。".into());
    }
    let raw = value["req"]["data"]["lyric"].as_str().unwrap_or_default();
    let decoded = base64::engine::general_purpose::STANDARD
        .decode(raw.trim())
        .map_err(|_| "这条候选没有歌词文本。".to_string())?;
    let text = String::from_utf8(decoded).map_err(|_| "这条候选没有歌词文本。".to_string())?;
    usable_text(&text).ok_or_else(|| "这条候选没有歌词文本。".into())
}

// ── 聚合与命令 ────────────────────────────────────────────────────────────

fn warn_source_once(label: &str, error: &str) {
    // 每源每进程只报一次，避免控制台被重复失败刷屏。
    static WARNED: std::sync::OnceLock<std::sync::Mutex<std::collections::HashSet<String>>> =
        std::sync::OnceLock::new();
    let warned = WARNED.get_or_init(Default::default);
    let first = warned
        .lock()
        .map(|mut set| set.insert(label.to_string()))
        .unwrap_or(true);
    if first {
        eprintln!("online lyrics source failed: {label}: {error}");
    }
}

#[tauri::command]
pub async fn search_online_lyrics(
    title: String,
    artist: String,
    duration_seconds: f64,
) -> Result<Vec<OnlineLyricCandidate>, String> {
    let _ = duration_seconds;
    let started = std::time::Instant::now();
    let (t1, a1) = (title.clone(), artist.clone());
    let (t2, a2) = (title.clone(), artist.clone());
    let mut pending: Vec<
        futures_util::future::BoxFuture<
            'static,
            (&'static str, Result<Vec<OnlineLyricCandidate>, String>),
        >,
    > = vec![
        Box::pin(async move { ("LRCLIB", search_lrclib(&t1, &a1).await) }),
        Box::pin(async move { ("网易云", search_netease(&t2, &a2).await) }),
        Box::pin(async move { ("QQ音乐", search_qq(&title, &artist).await) }),
    ];
    let mut candidates = Vec::new();
    let mut failures = 0;
    let mut grace_deadline: Option<std::time::Instant> = None;
    // 先到先用：谁先回非空候选就开 700ms 宽限窗收其余源，窗到即返回；总上限 5s。
    while !pending.is_empty() {
        let now = std::time::Instant::now();
        let overall_left = SEARCH_DEADLINE.saturating_sub(now.duration_since(started));
        let wait = match grace_deadline {
            Some(grace) => overall_left.min(grace.checked_duration_since(now).unwrap_or_default()),
            None => overall_left,
        };
        if wait.is_zero() {
            break;
        }
        match tokio::time::timeout(wait, futures_util::future::select_all(pending)).await {
            Err(_) => break,
            Ok(((label, result), _index, rest)) => {
                pending = rest;
                match result {
                    Ok(found) => {
                        if !found.is_empty() && grace_deadline.is_none() {
                            grace_deadline = Some(std::time::Instant::now() + GRACE);
                        }
                        candidates.extend(found);
                    }
                    Err(error) => {
                        failures += 1;
                        warn_source_once(label, &error);
                    }
                }
            }
        }
    }
    // 某源失败≠空结果：三源全挂才报不可用，不完整结果不当完整缓存。
    if candidates.is_empty() && failures == 3 {
        return Err("在线歌词服务暂时不可用，请稍后再试。".into());
    }
    Ok(candidates)
}

#[tauri::command]
pub async fn fetch_online_lyrics(provider: String, id: String) -> Result<OnlineLyricText, String> {
    match provider.as_str() {
        "lrclib" => fetch_lrclib(&id).await,
        "netease" => {
            let id = id.parse::<i64>().map_err(|_| "歌词标识无效。".to_string())?;
            netease_lyric_text(id)
                .await
                .map(|text| OnlineLyricText { text })
        }
        "qq" => qq_lyric_text(id.parse::<i64>().map_err(|_| "歌词标识无效。".to_string())?)
            .await
            .map(|text| OnlineLyricText { text }),
        _ => Err("未知歌词来源。".into()),
    }
}

#[cfg(test)]
mod tests {
    use super::{has_lrc_timing, parse_netease_song, qq_search_signature, usable_text};

    #[test]
    fn detects_lrc_timing_and_rejects_plain_text() {
        assert!(has_lrc_timing("[00:12.34]第一行"));
        assert!(has_lrc_timing("[1:02]行"));
        assert!(!has_lrc_timing("纯文本歌词\n第二行"));
        assert!(!has_lrc_timing("[ti:标题]\n[ar:歌手]"));
    }

    #[test]
    fn usable_text_requires_bracket_line_and_bounds() {
        assert!(usable_text("[00:01.00]词").is_some());
        assert!(usable_text("没有括号的行").is_none());
        assert!(usable_text("   ").is_none());
    }

    #[test]
    fn parses_netease_search_candidates_in_both_response_shapes() {
        let current = serde_json::json!({
            "id": 1444879856,
            "name": "泡泡",
            "artists": [{"name": "牛佳钰"}],
            "duration": 217333,
            "album": {"name": "泡泡"}
        });
        let candidate = parse_netease_song(&current).expect("current shape should parse");
        assert_eq!(candidate.title, "泡泡");
        assert_eq!(candidate.artist, "牛佳钰");
        assert_eq!(candidate.album, "泡泡");
        assert!((candidate.duration_seconds - 217.333).abs() < 0.001);

        let legacy = serde_json::json!({
            "id": 42,
            "name": "夜曲",
            "ar": [{"name": "周杰伦"}],
            "dt": 225500,
            "al": {"name": "十一月的萧邦"}
        });
        let candidate = parse_netease_song(&legacy).expect("legacy shape should parse");
        assert_eq!(candidate.title, "夜曲");
        assert_eq!(candidate.artist, "周杰伦");
        assert_eq!(candidate.album, "十一月的萧邦");
        assert!((candidate.duration_seconds - 225.5).abs() < 0.001);
    }

    #[test]
    fn qq_signature_is_stable_lowercase_and_prefixed() {
        let body = "{\"comm\":{\"ct\":\"19\"}}";
        let first = qq_search_signature(body);
        let second = qq_search_signature(body);
        assert_eq!(first, second);
        assert!(first.starts_with("zzc"));
        assert_eq!(first, first.to_lowercase());
        assert!(!first.contains('+'));
        assert!(!first.contains('/'));
        assert!(!first.contains('='));
    }

    #[tokio::test]
    #[ignore = "requires network to QQ music"]
    async fn live_qq_search_returns_songs() {
        let found = super::search_qq("夜曲", "周杰伦")
            .await
            .expect("qq search should succeed");
        assert!(!found.is_empty(), "qq search returned no songs");
        assert!(found.iter().all(|c| c.provider == "qq"));
    }

    #[tokio::test]
    #[ignore = "requires network to lrclib"]
    async fn live_lrclib_search_returns_candidates() {
        let found = super::search_lrclib("夜曲", "周杰伦")
            .await
            .expect("lrclib search should succeed");
        assert!(!found.is_empty(), "lrclib search returned no candidates");
    }

    #[tokio::test]
    #[ignore = "requires network to lyric sources"]
    async fn live_aggregated_search_returns_fast() {
        let started = std::time::Instant::now();
        let found = super::search_online_lyrics("夜曲".into(), "周杰伦".into(), 225.0)
            .await
            .expect("aggregated search should succeed");
        assert!(!found.is_empty(), "aggregated search returned no candidates");
        assert!(
            started.elapsed() < std::time::Duration::from_secs(4),
            "aggregated search took {:?}",
            started.elapsed()
        );
    }

}
