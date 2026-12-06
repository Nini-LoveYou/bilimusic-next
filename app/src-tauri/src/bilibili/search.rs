// v1.0 ｜ 2026-12-06 ｜ B 站搜索、音乐筛选与相关度重排（从 bilibili.rs 拆出）

use super::models::{BiliSearchItem, BiliSearchPage, SearchData, SearchVideo};
use super::util::{clean_html, normalize_cover_url, parse_duration, valid_bvid};
use super::{
    API_BASE, BilibiliClient, LAST_FALLBACK_PAGE, MUSIC_CANDIDATE_TARGET, SEARCH_PAGE_SIZE,
};
use crate::local_media::LocalMedia;
use reqwest::Url;
use std::collections::HashSet;

impl BilibiliClient {
    pub(super) async fn search(
        &self,
        keyword: &str,
        page: u32,
        music_only: bool,
    ) -> Result<BiliSearchPage, String> {
        let keyword = keyword.trim();
        if keyword.is_empty() {
            return Err("请输入要搜索的歌曲或 UP 主。".into());
        }
        if keyword.chars().count() > 100 {
            return Err("搜索关键词太长了。".into());
        }

        let page = page.max(1);
        let mut data = self.search_page(keyword, page).await?;
        let total = data.total;
        let response_page = data.page.max(1);

        if !music_only {
            let items = data
                .result
                .unwrap_or_default()
                .into_iter()
                .filter(|item| valid_bvid(&item.bvid))
                .map(to_search_item)
                .collect();
            return Ok(BiliSearchPage {
                items,
                page: response_page,
                total,
            });
        }

        let mut candidates = data.result.take().unwrap_or_default();
        if page == 1 {
            let mut next_page = 2;
            while next_page <= LAST_FALLBACK_PAGE {
                let music_count = candidates
                    .iter()
                    .filter(|item| valid_bvid(&item.bvid) && is_music_search_result(item))
                    .count();
                if music_count >= MUSIC_CANDIDATE_TARGET {
                    break;
                }
                let Ok(next) = self.search_page(keyword, next_page).await else {
                    break;
                };
                let next_items = next.result.unwrap_or_default();
                let has_more = !next_items.is_empty();
                candidates.extend(next_items);
                if !has_more {
                    break;
                }
                next_page += 1;
            }
        }

        let mut seen = HashSet::new();
        let items = candidates
            .into_iter()
            .filter(|item| valid_bvid(&item.bvid) && is_music_search_result(item))
            .filter(|item| seen.insert(item.bvid.clone()))
            .map(to_search_item)
            .collect();
        let mut items = rerank_music_results(keyword, items);
        items.truncate(SEARCH_PAGE_SIZE as usize);

        Ok(BiliSearchPage {
            items,
            page: response_page,
            total,
        })
    }

    pub(super) async fn search_page(&self, keyword: &str, page: u32) -> Result<SearchData, String> {
        let mut url = Url::parse(&format!("{API_BASE}/x/web-interface/search/type"))
            .map_err(|_| "搜索地址无效。".to_string())?;
        url.query_pairs_mut()
            .append_pair("search_type", "video")
            .append_pair("keyword", keyword)
            .append_pair("page", &page.max(1).to_string())
            .append_pair("pagesize", &SEARCH_PAGE_SIZE.to_string());
        self.get_data(url).await
    }
}

#[tauri::command]
pub async fn search_bilibili(
    client: tauri::State<'_, BilibiliClient>,
    media: tauri::State<'_, LocalMedia>,
    keyword: String,
    page: Option<u32>,
    music_only: Option<bool>,
) -> Result<BiliSearchPage, String> {
    let mut result = client
        .search(&keyword, page.unwrap_or(1), music_only.unwrap_or(true))
        .await?;
    for item in &mut result.items {
        if item.cover_url.is_empty() {
            continue;
        }
        if let Ok(cover_url) =
            media.register_remote(vec![item.cover_url.clone()], "image/jpeg".into())
        {
            item.cover_url = cover_url;
        }
    }
    Ok(result)
}

pub(super) fn to_search_item(item: SearchVideo) -> BiliSearchItem {
    BiliSearchItem {
        bvid: item.bvid,
        title: clean_html(&item.title),
        artist: item.author,
        cover_url: normalize_cover_url(&item.pic),
        source_cover_url: normalize_cover_url(&item.pic),
        duration_seconds: parse_duration(&item.duration),
        play_count: item.play,
        description: clean_html(&item.description),
        category: item.typename,
    }
}

pub(super) fn is_music_zone(item: &SearchVideo) -> bool {
    let type_id = item.typeid.trim().parse::<u32>().ok();
    matches!(
        type_id,
        Some(3 | 28 | 29 | 30 | 31 | 59 | 130 | 193 | 241 | 242 | 243 | 244)
    ) || ["音乐", "翻唱", "演奏", "VOCALOID", "MV"]
        .iter()
        .any(|category| item.typename.contains(category))
}

pub(super) fn is_music_search_result(item: &SearchVideo) -> bool {
    is_music_zone(item)
        && item.typeid != "244"
        && !item.typename.contains("教学")
        && !is_teaching_title(&clean_html(&item.title))
}

pub(super) fn is_teaching_title(title: &str) -> bool {
    const TEACHING_TERMS: &[&str] = &[
        "教程",
        "教学",
        "鼓谱",
        "乐谱",
        "曲谱",
        "吉他谱",
        "钢琴谱",
        "附谱",
        "简谱",
        "五线谱",
        "识谱",
        "指法",
        "和弦",
        "乐理",
        "速成",
        "零基础",
    ];
    let title = title.to_lowercase();
    TEACHING_TERMS.iter().any(|term| title.contains(term))
}

pub(super) fn is_editorial_title(title: &str) -> bool {
    const EDITORIAL_TERMS: &[&str] = &[
        "乐评",
        "测评",
        "评测",
        "盘点",
        "排行榜",
        "reaction",
        "反应",
        "解析",
        "拆解",
        "分析",
        "科普",
        "音高",
        "测量",
        "采访",
        "访谈",
        "幕后",
        "花絮",
        "预告",
    ];
    let title = title.to_lowercase();
    EDITORIAL_TERMS.iter().any(|term| title.contains(term))
}

pub(super) fn normalize_search_text(value: &str) -> String {
    value
        .chars()
        .filter(|character| character.is_alphanumeric())
        .flat_map(char::to_lowercase)
        .collect()
}

pub(super) fn query_terms(keyword: &str) -> Vec<String> {
    let mut terms = Vec::new();
    for part in keyword
        .split(|character: char| {
            character.is_whitespace()
                || matches!(character, '，' | ',' | '、' | '/' | '|' | '·' | '＋' | '+')
        })
        .filter(|part| !part.trim().is_empty())
    {
        let term = normalize_search_text(part);
        if !term.is_empty() && !terms.iter().any(|existing| existing == &term) {
            terms.push(term);
        }
    }
    terms
}

pub(super) fn rerank_music_results(
    keyword: &str,
    items: Vec<BiliSearchItem>,
) -> Vec<BiliSearchItem> {
    let terms = query_terms(keyword);
    if terms.is_empty() {
        return items;
    }
    let phrase = terms.join("");
    let mut ranked: Vec<_> = items
        .into_iter()
        .enumerate()
        .map(|(original_rank, item)| {
            let score = search_relevance_score(&item, &terms, &phrase);
            (score, original_rank, item)
        })
        .collect();
    ranked.sort_by(|left, right| right.0.cmp(&left.0).then_with(|| left.1.cmp(&right.1)));
    ranked.into_iter().map(|(_, _, item)| item).collect()
}

pub(super) fn search_relevance_score(item: &BiliSearchItem, terms: &[String], phrase: &str) -> i32 {
    let title = normalize_search_text(&item.title);
    let artist = normalize_search_text(&item.artist);
    let description = normalize_search_text(&item.description);
    let mut title_hits = 0;
    let mut artist_hits = 0;
    let mut combined_hits = 0;
    let mut score = 0;

    for (index, term) in terms.iter().enumerate() {
        let in_title = title.contains(term.as_str());
        let in_artist = artist.contains(term.as_str());
        let in_description = description.contains(term.as_str());
        let weight = if index == 0 { 190 } else { 160 };
        if in_title {
            title_hits += 1;
            score += weight;
        }
        if in_artist {
            artist_hits += 1;
            score += weight / 3;
        }
        if in_description {
            score += 8;
        }
        if in_title || in_artist || in_description {
            combined_hits += 1;
        }
    }

    if terms.len() == 1 {
        if title_hits == 1 {
            score += 500;
        } else if artist_hits == 1 {
            score += 220;
        }
    } else {
        if title.contains(phrase) {
            score += 900;
        } else if title_hits == terms.len() {
            score += 600;
        } else if combined_hits == terms.len() {
            score += 260;
        }
        if artist.contains(phrase) {
            score += 160;
        }
    }

    if is_editorial_title(&item.title) {
        score -= 240;
    }
    if item.duration_seconds > 60 * 60 {
        score -= 50;
    } else if item.duration_seconds > 30 * 60 {
        score -= 25;
    }
    score
}
