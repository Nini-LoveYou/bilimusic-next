// v1.0 ｜ 2026-12-06 ｜ B 站通用校验、文本处理与错误映射（从 bilibili.rs 拆出）

pub(super) fn valid_bvid(value: &str) -> bool {
    (10..=16).contains(&value.len())
        && value.starts_with("BV")
        && value.bytes().all(|byte| byte.is_ascii_alphanumeric())
}

pub(super) fn normalize_cover_url(value: &str) -> String {
    if let Some(path) = value.strip_prefix("//") {
        format!("https://{path}")
    } else if let Some(path) = value.strip_prefix("http://") {
        format!("https://{path}")
    } else {
        value.to_owned()
    }
}

pub(super) fn parse_duration(value: &str) -> u64 {
    value.split(':').fold(0_u64, |total, part| {
        total
            .saturating_mul(60)
            .saturating_add(part.trim().parse().unwrap_or(0))
    })
}

pub(super) fn clean_html(value: &str) -> String {
    let mut result = String::with_capacity(value.len());
    let mut inside_tag = false;
    for character in value.chars() {
        match character {
            '<' => inside_tag = true,
            '>' => inside_tag = false,
            _ if !inside_tag => result.push(character),
            _ => {}
        }
    }
    result
        .replace("&amp;", "&")
        .replace("&quot;", "\"")
        .replace("&#39;", "'")
        .replace("&#x27;", "'")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&nbsp;", " ")
}

pub(super) fn network_error(error: reqwest::Error) -> String {
    if error.is_timeout() {
        "连接 B站超时，请检查网络后重试。".into()
    } else if error.is_connect() {
        "无法连接 B站，请检查网络或代理设置。".into()
    } else {
        format!("B站网络请求失败：{error}")
    }
}

pub(super) fn favorite_order(value: &str) -> &'static str {
    match value {
        "view" => "view",
        "pubtime" => "pubtime",
        _ => "mtime",
    }
}

pub(super) fn api_error_message(code: i64, message: &str) -> String {
    match code {
        -101 => "需要登录 B站后才能使用这个功能。".into(),
        -111 => "B站登录校验已失效，请重新登录后再试。".into(),
        -400 => format!("B站不接受这个请求：{message}"),
        -403 => "当前账号没有执行这个操作的权限。".into(),
        -404 => "视频不存在或已经被删除。".into(),
        -412 => "B站触发了风控验证，请稍后再试。".into(),
        -509 => "请求过于频繁，请稍后再试。".into(),
        _ => format!("B站接口错误 {code}：{message}"),
    }
}
