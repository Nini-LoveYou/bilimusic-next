// v1.0 ｜ 2026-12-12 ｜ 展开 B 站分享短链，只允许 bilibili 域名

use super::USER_AGENT;
use reqwest::{Url, redirect::Policy};
use std::time::Duration;

const SHARE_HOP_LIMIT: usize = 5;
const SHARE_TIMEOUT: Duration = Duration::from_secs(15);

fn is_bilibili_host(host: &str) -> bool {
    let host = host.to_ascii_lowercase();
    host == "bilibili.com"
        || host.ends_with(".bilibili.com")
        || host == "b23.tv"
        || host == "bili2233.cn"
}

fn parse_share_url(raw: &str) -> Result<Url, String> {
    let value = raw.trim();
    if value.is_empty() {
        return Err("分享链接为空。".into());
    }
    let candidate = if value.contains("://") {
        value.to_owned()
    } else {
        format!("https://{value}")
    };
    let url = Url::parse(&candidate).map_err(|_| "分享链接格式无效。".to_string())?;
    if url.scheme() != "https" {
        return Err("分享链接必须使用 https。".into());
    }
    if !url.host_str().is_some_and(is_bilibili_host) {
        return Err("这不是 B 站的分享链接。".into());
    }
    Ok(url)
}

#[tauri::command]
pub async fn resolve_bilibili_share_url(url: String) -> Result<String, String> {
    let target = parse_share_url(&url)?;
    let client = reqwest::Client::builder()
        .user_agent(USER_AGENT)
        .connect_timeout(Duration::from_secs(8))
        .timeout(SHARE_TIMEOUT)
        .redirect(Policy::custom(|attempt| {
            if attempt.previous().len() >= SHARE_HOP_LIMIT {
                return attempt.stop();
            }
            match attempt.url().host_str() {
                Some(host) if is_bilibili_host(host) => attempt.follow(),
                _ => attempt.stop(),
            }
        }))
        .build()
        .map_err(|error| format!("无法初始化分享链接解析：{error}"))?;

    let response = client
        .get(target)
        .send()
        .await
        .map_err(|error| format!("分享链接请求失败：{error}"))?;
    Ok(response.url().to_string())
}

#[cfg(test)]
mod tests {
    use super::parse_share_url;

    #[test]
    fn accepts_only_bilibili_share_hosts() {
        assert!(parse_share_url("https://b23.tv/aBc1234").is_ok());
        assert!(parse_share_url("b23.tv/aBc1234").is_ok());
        assert!(parse_share_url("https://www.bilibili.com/video/BV1q4FTeBEMj?p=2").is_ok());
        assert!(parse_share_url("https://m.bilibili.com/video/BV1q4FTeBEMj").is_ok());
    }

    #[test]
    fn rejects_foreign_hosts_and_plain_http() {
        assert!(parse_share_url("").is_err());
        assert!(parse_share_url("http://b23.tv/aBc1234").is_err());
        assert!(parse_share_url("https://example.com/video/BV1q4FTeBEMj").is_err());
        assert!(parse_share_url("https://evilibili.com/video").is_err());
        assert!(parse_share_url("https://www.bilibili.com@example.com/video").is_err());
    }
}
