// v1.1 ｜ 2026-12-15 ｜ B 站字幕（CC/AI）作为歌词源：访客身份播放接口 + 字幕 CDN 取行

use super::{API_BASE, BilibiliClient};
use reqwest::Url;
use serde::Serialize;

const SUBTITLE_MAX_BYTES: usize = 16 * 1024 * 1024;
const CUE_MAX_BYTES: usize = 4096;

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BiliSubtitleChoice {
    pub language: String,
    pub label: String,
    pub ai: bool,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BiliSubtitleLine {
    pub from: f64,
    pub to: f64,
    pub text: String,
}

#[derive(Debug, serde::Deserialize)]
struct PlayerData {
    #[serde(default)]
    subtitle: Option<SubtitleList>,
}

#[derive(Debug, serde::Deserialize)]
struct SubtitleList {
    #[serde(default)]
    subtitles: Vec<SubtitleEntry>,
}

#[derive(Debug, serde::Deserialize)]
struct SubtitleEntry {
    #[serde(default)]
    lan: String,
    #[serde(default)]
    lan_doc: String,
    #[serde(default)]
    subtitle_url: String,
    #[serde(default)]
    ai_type: u64,
}

#[derive(Debug, serde::Deserialize)]
struct SubtitleBody {
    #[serde(default)]
    body: Vec<SubtitleCue>,
}

#[derive(Debug, serde::Deserialize)]
struct SubtitleCue {
    #[serde(default)]
    from: f64,
    #[serde(default)]
    to: f64,
    #[serde(default)]
    content: String,
}

/// 语言标签归一：ai-zh / zh-CN / ai-cmn-Hans 都归到 zh，供偏好与去重使用。
pub(super) fn language_key(lan: &str) -> String {
    let lower = lan.trim().to_ascii_lowercase();
    let stripped = lower.strip_prefix("ai-").unwrap_or(&lower);
    if stripped == "chi-yue" {
        return "yue".into();
    }
    let first = stripped.split(['-', '_']).next().unwrap_or(stripped);
    match first {
        "cn" | "cmn" | "zho" | "chi" | "chs" | "cht" => "zh".into(),
        "jp" | "jpn" => "ja".into(),
        "kr" | "kor" => "ko".into(),
        "eng" => "en".into(),
        "iw" => "he".into(),
        "in" => "id".into(),
        other => other.to_string(),
    }
}

// ai_type 可能为 0 或缺失，lan 前缀才是可靠信号。
fn is_ai(entry: &SubtitleEntry) -> bool {
    entry.ai_type == 1 || entry.lan.to_ascii_lowercase().starts_with("ai-")
}

fn subtitle_host_allowed(url: &Url) -> bool {
    if url.scheme() != "https" {
        return false;
    }
    let Some(host) = url.host_str() else {
        return false;
    };
    host.ends_with(".hdslb.com") || host.ends_with(".bilibili.com")
}

impl BilibiliClient {
    // 实测访客 cookie 即可读字幕列表，无需 WBI 签名（与 licpp/BiliMusic-Desktop 一致）。
    async fn player_subtitle_list(&self, bvid: &str, cid: i64) -> Result<Vec<SubtitleEntry>, String> {
        if !super::util::valid_bvid(bvid) || cid <= 0 {
            return Err("字幕来源参数无效。".into());
        }
        let mut url = Url::parse(&format!("{API_BASE}/x/player/wbi/v2"))
            .map_err(|_| "播放接口地址无效。".to_string())?;
        url.query_pairs_mut()
            .append_pair("bvid", bvid)
            .append_pair("cid", &cid.to_string());
        let data: PlayerData = self.get_data(url).await?;
        Ok(data.subtitle.map(|list| list.subtitles).unwrap_or_default())
    }

    pub(super) async fn subtitle_choices(
        &self,
        bvid: &str,
        cid: i64,
    ) -> Result<Vec<BiliSubtitleChoice>, String> {
        let entries = self.player_subtitle_list(bvid, cid).await?;
        let mut choices: Vec<BiliSubtitleChoice> = Vec::new();
        for entry in entries {
            if entry.lan.trim().is_empty() || entry.subtitle_url.trim().is_empty() {
                continue;
            }
            let language = language_key(&entry.lan);
            if choices.iter().any(|choice| choice.language == language) {
                continue;
            }
            choices.push(BiliSubtitleChoice {
                label: if entry.lan_doc.trim().is_empty() {
                    entry.lan.clone()
                } else {
                    entry.lan_doc.clone()
                },
                ai: is_ai(&entry),
                language,
            });
        }
        Ok(choices)
    }

    pub(super) async fn subtitle_lines(
        &self,
        bvid: &str,
        cid: i64,
        language: &str,
    ) -> Result<Vec<BiliSubtitleLine>, String> {
        let entries = self.player_subtitle_list(bvid, cid).await?;
        let entry = entries
            .into_iter()
            .find(|entry| language_key(&entry.lan) == language);
        let Some(entry) = entry else {
            return Err("这个视频没有该语言的字幕。".into());
        };
        let mut subtitle_url = entry.subtitle_url.clone();
        if subtitle_url.starts_with("//") {
            subtitle_url = format!("https:{subtitle_url}");
        }
        if subtitle_url.starts_with("http://") {
            subtitle_url = format!("https://{}", &subtitle_url[7..]);
        }
        let parsed = Url::parse(&subtitle_url).map_err(|_| "字幕地址无效。".to_string())?;
        if !subtitle_host_allowed(&parsed) {
            return Err("不支持的字幕来源。".into());
        }
        // 字幕 CDN 不附带账号 cookie：字幕是公开内容，没必要暴露会话。
        let client = reqwest::Client::builder()
            .user_agent(super::USER_AGENT)
            .connect_timeout(std::time::Duration::from_secs(10))
            .build()
            .map_err(|_| "字幕请求客户端创建失败。".to_string())?;
        let response = client
            .get(parsed)
            .send()
            .await
            .map_err(super::util::network_error)?;
        if !response.status().is_success() {
            return Err(format!("字幕请求失败（HTTP {}）。", response.status()));
        }
        let bytes = response.bytes().await.map_err(super::util::network_error)?;
        if bytes.len() > SUBTITLE_MAX_BYTES {
            return Err("字幕内容超出大小上限。".into());
        }
        let body: SubtitleBody =
            serde_json::from_slice(&bytes).map_err(|_| "字幕内容解析失败。".to_string())?;
        let mut lines: Vec<BiliSubtitleLine> = body
            .body
            .into_iter()
            .filter(|cue| {
                cue.from.is_finite()
                    && cue.to.is_finite()
                    && cue.from >= 0.0
                    && cue.to >= cue.from
                    && !cue.content.trim().is_empty()
                    && cue.content.len() <= CUE_MAX_BYTES
            })
            .map(|cue| BiliSubtitleLine {
                from: cue.from,
                to: cue.to,
                text: cue.content.trim().to_string(),
            })
            .collect();
        lines.sort_by(|left, right| left.from.total_cmp(&right.from));
        Ok(lines)
    }
}

#[tauri::command]
pub async fn get_bilibili_subtitles(
    client: tauri::State<'_, BilibiliClient>,
    bvid: String,
    cid: i64,
) -> Result<Vec<BiliSubtitleChoice>, String> {
    client.subtitle_choices(&bvid, cid).await
}

#[tauri::command]
pub async fn get_bilibili_subtitle_lines(
    client: tauri::State<'_, BilibiliClient>,
    bvid: String,
    cid: i64,
    language: String,
) -> Result<Vec<BiliSubtitleLine>, String> {
    client.subtitle_lines(&bvid, cid, &language).await
}