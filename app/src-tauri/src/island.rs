//
// Windows 不允许把外部内容真正嵌进任务栏（Win11 任务栏是 Explorer 的 XAML），
// 所以胶囊是一个无边框透明置顶小窗，贴在任务栏空白区（默认右侧锚托盘簇左缘，
// 可选左侧空白区），视觉等价嵌入。
// 悬停卡片是第二个独立窗口：透明窗 resize 会闪白（WebView2 合成背景），
// 单窗撑大/缩小的方案绕不开，改双窗后只 show/hide、永不 resize。
// 播放逻辑不在这里：音频留在主窗口，两窗靠前端事件桥同步。

use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use tauri::{Emitter, Manager, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

const ISLAND_LABEL: &str = "island";
const CARD_LABEL: &str = "island-card";
/// 胶囊窗口上限宽度：内容按歌词自然长短渲染（右模式右对齐贴托盘），
/// 歌词 15px 下只有约 21 字以上的超长句才截断；窗口不 resize，杜绝闪白。
const ISLAND_WIDTH: f64 = 380.0;
/// 卡片居中的参考均衡长度（约 11 字）：卡片中心锚在它算出的中心，
/// 不随当前歌词长短抖动。
const ISLAND_BALANCED: f64 = 200.0;
/// 卡片比胶囊宽，以胶囊中心居中对齐。
const CARD_WIDTH: f64 = 380.0;
const ISLAND_HEIGHT: f64 = 44.0;
/// 卡片窗高度：卡片 92 + 封面探出 40 + 上下内边距 4。
const CARD_HEIGHT: f64 = 136.0;
/// 胶囊距任务栏左缘的逻辑像素间距。
const ISLAND_LEFT_GAP: f64 = 12.0;
/// 卡片底边相对任务栏顶的间隙：负值=压进胶囊窗顶 2px，消灭两窗之间的
/// 死区——鼠标离胶囊的瞬间已在卡片窗内，leave/enter 同帧互消，不会误收。
const CARD_GAP: f64 = -2.0;
/// 鼠标离开后宽限多久才收卡片（边界抖动保险）。
const HOVER_GRACE_MS: u64 = 220;
/// 退场动画时长：先发退场事件，等动画播完再 hide 窗口。
const EXIT_ANIM_MS: u64 = 210;

#[derive(Clone, Copy)]
enum Kind {
    Pill,
    Card,
}

pub struct IslandState {
    active: AtomicBool,
    /// 悬停宽限计时用的代数：enter/leave 都自增，过期线程发现代数变了就放弃。
    hover_gen: AtomicU64,
    /// 贴边偏好：false=任务栏左侧空白区，true=托盘簇左缘让位（默认）。
    right: AtomicBool,
    /// 卡片横向校准值（物理像素）：每次悬停进入按可见胶囊中心算一次，
    /// 展开期间不变；i32::MIN = 未校准，退回均衡参考中心。
    card_x: std::sync::atomic::AtomicI32,
}

/// 最小化进岛：创建/显示胶囊，隐藏主窗口。
///
/// 必须是 async 命令：同步命令在主线程执行，而 `.build()` 要等主线程
/// 完成窗口创建——同步跑就是自己等自己，主线程死锁，所有窗口操作全卡死。
#[tauri::command]
pub async fn island_enter(app: tauri::AppHandle) -> Result<(), String> {
    let window = ensure_window(&app, Kind::Pill)?;
    let _card = ensure_window(&app, Kind::Card)?;
    let state = app.state::<IslandState>();
    state.hover_gen.fetch_add(1, Ordering::SeqCst);
    state.card_x.store(i32::MIN, Ordering::Relaxed);
    let _ = app.emit_to(ISLAND_LABEL, "island:reset", serde_json::json!({}));
    let _ = app.emit_to(CARD_LABEL, "island:reset", serde_json::json!({}));
    position(&window, Kind::Pill);
    if let Some(card) = app.get_webview_window(CARD_LABEL) {
        position(&card, Kind::Card);
    }
    hide_card(&app);
    window.show().map_err(|error| error.to_string())?;
    assert_topmost(&window);
    if let Some(main) = app.get_webview_window("main") {
        main.hide().map_err(|error| error.to_string())?;
    }
    state.active.store(true, Ordering::Relaxed);
    Ok(())
}

/// 点胶囊回主窗口：隐藏两窗，恢复并聚焦主窗口。async 理由同 island_enter。
#[tauri::command]
pub async fn island_leave(app: tauri::AppHandle) -> Result<(), String> {
    let state = app.state::<IslandState>();
    state.active.store(false, Ordering::Relaxed);
    state.hover_gen.fetch_add(1, Ordering::SeqCst);
    state.card_x.store(i32::MIN, Ordering::Relaxed);
    let _ = app.emit_to(ISLAND_LABEL, "island:reset", serde_json::json!({}));
    let _ = app.emit_to(CARD_LABEL, "island:reset", serde_json::json!({}));
    if let Some(island) = app.get_webview_window(ISLAND_LABEL) {
        island.hide().map_err(|error| error.to_string())?;
    }
    hide_card(&app);
    show_main(&app);
    Ok(())
}

/// 悬停进入（胶囊或卡片任一窗）：取消收起计时，显示卡片窗。
/// 带 pill_left/pill_width（胶囊窗内逻辑坐标）时按可见胶囊中心校准卡片横向位置；
/// 卡片窗自己的 enter 不带参数，沿用上次校准。
#[tauri::command]
pub async fn island_hover_enter(
    app: tauri::AppHandle,
    pill_left: Option<f64>,
    pill_width: Option<f64>,
) -> Result<(), String> {
    app.state::<IslandState>().hover_gen.fetch_add(1, Ordering::SeqCst);
    if let (Some(left), Some(width), Some(pill)) = (
        pill_left,
        pill_width,
        app.get_webview_window(ISLAND_LABEL),
    ) {
        if let Some((px, _, _, _)) = position(&pill, Kind::Pill) {
            let scale = pill.scale_factor().unwrap_or(1.0);
            let card_width = (CARD_WIDTH * scale).round() as i32;
            let center = px + ((left + width / 2.0) * scale).round() as i32;
            app.state::<IslandState>()
                .card_x
                .store(center - card_width / 2, Ordering::Relaxed);
        }
    }
    if let Some(card) = app.get_webview_window(CARD_LABEL) {
        position(&card, Kind::Card);
        let _ = card.show();
        assert_topmost(&card);
        let _ = app.emit_to(CARD_LABEL, "island:card-enter", serde_json::json!({}));
    }
    Ok(())
}

/// 悬停离开：宽限 HOVER_GRACE_MS 再收卡片，期间任一窗 enter 都取消。
#[tauri::command]
pub async fn island_hover_leave(app: tauri::AppHandle) -> Result<(), String> {
    let generation = app.state::<IslandState>().hover_gen.fetch_add(1, Ordering::SeqCst) + 1;
    let handle = app.clone();
    std::thread::spawn(move || {
        std::thread::sleep(std::time::Duration::from_millis(HOVER_GRACE_MS));
        if handle.state::<IslandState>().hover_gen.load(Ordering::SeqCst) != generation {
            return;
        }
        // 先播退场动画再 hide；期间鼠标回来（代数变）就放弃收起。
        let _ = handle.emit_to(CARD_LABEL, "island:card-exit", serde_json::json!({}));
        std::thread::sleep(std::time::Duration::from_millis(EXIT_ANIM_MS));
        if handle.state::<IslandState>().hover_gen.load(Ordering::SeqCst) != generation {
            return;
        }
        hide_card(&handle);
    });
    Ok(())
}

/// 设置贴边：立即重算两窗位置；右侧锚托盘簇左缘，图标增减由巡检每秒跟随。
#[tauri::command]
pub async fn island_set_side(app: tauri::AppHandle, right: bool) -> Result<(), String> {
    app.state::<IslandState>().right.store(right, Ordering::Relaxed);
    if let Some(pill) = app.get_webview_window(ISLAND_LABEL) {
        position(&pill, Kind::Pill);
    }
    if let Some(card) = app.get_webview_window(CARD_LABEL) {
        if matches!(card.is_visible(), Ok(true)) {
            position(&card, Kind::Card);
        }
    }
    Ok(())
}

/// 收卡片窗并通知前端「已隐藏」：前端据此决定下次 enter 要不要重放入场。
fn hide_card(app: &tauri::AppHandle) {
    if let Some(card) = app.get_webview_window(CARD_LABEL) {
        let _ = card.hide();
        let _ = app.emit_to(CARD_LABEL, "island:card-hidden", serde_json::json!({}));
    }
}

pub(crate) fn show_main(app: &tauri::AppHandle) {
    app.state::<IslandState>().active.store(false, Ordering::Relaxed);
    if let Some(island) = app.get_webview_window(ISLAND_LABEL) {
        let _ = island.hide();
    }
    hide_card(app);
    if let Some(main) = app.get_webview_window("main") {
        let _ = main.show();
        let _ = main.unminimize();
        let _ = main.set_focus();
        // tao 的 show() 走异步事件队列，从钩子线程的命令路径调用时可能
        // 还没执行到就返回 Ok；这里直接同步 ShowWindow 兜底，确保窗口
        // 真的可见（重复 SW_SHOW 对已可见窗口无副作用）。
        #[cfg(windows)]
        if let Ok(hwnd) = main.hwnd() {
            use windows::Win32::UI::WindowsAndMessaging::{
                ShowWindow, SW_SHOW,
            };
            unsafe {
                let _ = ShowWindow(hwnd, SW_SHOW);
            }
        }
    }
}

fn ensure_window(app: &tauri::AppHandle, kind: Kind) -> Result<WebviewWindow, String> {
    let (label, url, height) = match kind {
        Kind::Pill => (ISLAND_LABEL, "index.html?island", ISLAND_HEIGHT),
        Kind::Card => (CARD_LABEL, "index.html?islandcard", CARD_HEIGHT),
    };
    if let Some(window) = app.get_webview_window(label) {
        return Ok(window);
    }
    let width = match kind {
        Kind::Pill => ISLAND_WIDTH,
        Kind::Card => CARD_WIDTH,
    };
    WebviewWindowBuilder::new(app, label, WebviewUrl::App(url.into()))
        .inner_size(width, height)
        .decorations(false)
        .transparent(true)
        .shadow(false)
        .resizable(false)
        .maximizable(false)
        .minimizable(false)
        .skip_taskbar(true)
        .always_on_top(true)
        .visible(false)
        .build()
        .map_err(|error| error.to_string())
}

/// 注册托盘、启动定位/避让巡检。在 setup 里调用一次。
pub fn install(app: &tauri::AppHandle) -> tauri::Result<()> {
    app.manage(IslandState {
        active: AtomicBool::new(false),
        hover_gen: AtomicU64::new(0),
        right: AtomicBool::new(true),
        card_x: std::sync::atomic::AtomicI32::new(i32::MIN),
    });
    install_tray(app)?;
    spawn_watcher(app.clone());
    Ok(())
}

fn install_tray(app: &tauri::AppHandle) -> tauri::Result<()> {
    use tauri::menu::{CheckMenuItem, Menu, MenuItem, PredefinedMenuItem};
    use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};

    let show = MenuItem::with_id(app, "show", "显示主窗口", true, None::<&str>)?;
    let lyrics_separator = PredefinedMenuItem::separator(app)?;
    let lyrics_enabled = crate::desktop_lyrics::is_enabled(app);
    let lyrics_show = CheckMenuItem::with_id(
        app,
        "desktop-lyrics-show",
        "显示桌面歌词",
        true,
        lyrics_enabled,
        None::<&str>,
    )?;
    let lyrics_lock = CheckMenuItem::with_id(
        app,
        "desktop-lyrics-lock",
        "锁定桌面歌词",
        lyrics_enabled,
        crate::desktop_lyrics::is_locked(app),
        None::<&str>,
    )?;
    let lyrics_reset = MenuItem::with_id(
        app,
        "desktop-lyrics-reset",
        "重置歌词位置",
        true,
        None::<&str>,
    )?;
    let quit_separator = PredefinedMenuItem::separator(app)?;
    let quit = MenuItem::with_id(app, "quit", "退出", true, None::<&str>)?;
    crate::desktop_lyrics::bind_tray_items(
        app,
        lyrics_show.clone(),
        lyrics_lock.clone(),
    );
    let menu = Menu::with_items(
        app,
        &[
            &show,
            &lyrics_separator,
            &lyrics_show,
            &lyrics_lock,
            &lyrics_reset,
            &quit_separator,
            &quit,
        ],
    )?;
    let mut builder = TrayIconBuilder::with_id("island-tray")
        .tooltip("BiliMusic Next")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id.as_ref() {
            "show" => {
                show_main(app);
            }
            "desktop-lyrics-show" => {
                let app = app.clone();
                let next = !crate::desktop_lyrics::is_enabled(&app);
                tauri::async_runtime::spawn(async move {
                    let _ = crate::desktop_lyrics::apply_enabled(&app, next).await;
                });
            }
            "desktop-lyrics-lock" => {
                let app = app.clone();
                let next = !crate::desktop_lyrics::is_locked(&app);
                tauri::async_runtime::spawn(async move {
                    let _ = crate::desktop_lyrics::apply_locked(&app, next).await;
                });
            }
            "desktop-lyrics-reset" => {
                let app = app.clone();
                tauri::async_runtime::spawn(async move {
                    let _ = crate::desktop_lyrics::reset_position(&app).await;
                });
            }
            "quit" => {
                app.exit(0);
            }
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                show_main(tray.app_handle());
            }
        });
    if let Some(icon) = app.default_window_icon() {
        builder = builder.icon(icon.clone());
    }
    builder.build(app)?;
    Ok(())
}

/// 每秒巡检：岛激活时跟随任务栏矩形（分辨率变化、Explorer 重启），
/// 全屏应用/演示模式期间自动隐藏，退出后恢复；顺带采样胶囊右侧的
/// 任务栏真实亮度，深底白字、浅底黑字（带迟滞防抖），变了才通知前端。
#[cfg(windows)]
fn spawn_watcher(app: tauri::AppHandle) {
    use std::time::Duration;
    use windows::Win32::UI::Shell::{
        SHQueryUserNotificationState, QUNS_BUSY, QUNS_PRESENTATION_MODE,
        QUNS_RUNNING_D3D_FULL_SCREEN,
    };

    std::thread::spawn(move || {
        let mut last_dark: Option<bool> = None;
        loop {
            std::thread::sleep(Duration::from_millis(1000));
            if !app.state::<IslandState>().active.load(Ordering::Relaxed) {
                continue;
            }
            let Some(pill) = app.get_webview_window(ISLAND_LABEL) else {
                continue;
            };
            let fullscreen = unsafe { SHQueryUserNotificationState() }
                .map(|state| {
                    state == QUNS_BUSY
                        || state == QUNS_RUNNING_D3D_FULL_SCREEN
                        || state == QUNS_PRESENTATION_MODE
                })
                .unwrap_or(false);
            if fullscreen {
                let _ = pill.hide();
                hide_card(&app);
                continue;
            }
            if matches!(pill.is_visible(), Ok(false)) {
                let _ = pill.show();
            }
            // Explorer 会不定期把任务栏重新抬到顶层 band 最前，把胶囊压到
            // 半透明任务栏下面（看着还在、点击全落空）。每秒重新声明置顶。
            assert_topmost(&pill);
            if let Some((x, y, width, height)) = position(&pill, Kind::Pill) {
                // 右侧贴边时胶囊右边是托盘图标，改采左缘外的任务栏空白。
                let right = app.state::<IslandState>().right.load(Ordering::Relaxed);
                let (edge, direction) = if right { (x, -1) } else { (x + width, 1) };
                if let Some(luminance) = background_luminance(edge, y + height / 2, direction) {
                    // 迟滞：已在深底要明显变浅才切黑字，反之亦然，避免临界亮度来回跳。
                    let dark = match last_dark {
                        Some(true) => luminance < 0.6,
                        Some(false) => luminance < 0.4,
                        None => luminance < 0.5,
                    };
                    if last_dark != Some(dark) {
                        last_dark = Some(dark);
                        let payload = serde_json::json!({ "dark": dark });
                        let _ = app.emit_to(ISLAND_LABEL, "island:background", payload.clone());
                        let _ = app.emit_to(CARD_LABEL, "island:background", payload);
                    }
                }
            }
            // 卡片窗只在可见时跟随/置顶，不主动显示（显示归悬停管）。
            if let Some(card) = app.get_webview_window(CARD_LABEL) {
                if matches!(card.is_visible(), Ok(true)) {
                    position(&card, Kind::Card);
                    assert_topmost(&card);
                }
            }
        }
    });
}

#[cfg(not(windows))]
fn spawn_watcher(_app: tauri::AppHandle) {}

/// 采样胶囊右缘外一条任务栏区域的平均亮度（0=纯黑，1=纯白）。
/// 取胶囊外面而不是正下方，避免采到自己的文字造成反馈震荡。
#[cfg(windows)]
fn background_luminance(x_edge: i32, y_center: i32, direction: i32) -> Option<f64> {
    use windows::Win32::Graphics::Gdi::{GetDC, GetPixel, ReleaseDC};

    unsafe {
        let hdc = GetDC(None);
        if hdc.is_invalid() {
            return None;
        }
        let mut sum = 0.0;
        let mut count = 0;
        for index in 0..6 {
            let color = GetPixel(hdc, x_edge + direction * (8 + index * 5), y_center);
            if color.0 == u32::MAX {
                continue;
            }
            let r = (color.0 & 0xFF) as f64;
            let g = ((color.0 >> 8) & 0xFF) as f64;
            let b = ((color.0 >> 16) & 0xFF) as f64;
            sum += (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255.0;
            count += 1;
        }
        ReleaseDC(None, hdc);
        if count == 0 {
            return None;
        }
        Some(sum / count as f64)
    }
}

/// 把窗口贴到主任务栏：胶囊垂直居中于任务栏，卡片底边悬在任务栏上方
/// CARD_GAP。矩形没变时不动窗口。返回目标矩形（物理像素）供亮度采样。
#[cfg(windows)]
fn position(window: &WebviewWindow, kind: Kind) -> Option<(i32, i32, i32, i32)> {
    use std::sync::Mutex;
    use windows::core::w;
    use windows::Win32::Foundation::RECT;
    use windows::Win32::UI::WindowsAndMessaging::{
        FindWindowW, GetWindowRect, SetWindowPos, HWND_TOPMOST, SWP_NOACTIVATE,
    };

    static LAST_PILL: Mutex<Option<(i32, i32, i32, i32)>> = Mutex::new(None);
    static LAST_CARD: Mutex<Option<(i32, i32, i32, i32)>> = Mutex::new(None);

    let Ok(taskbar) = (unsafe { FindWindowW(w!("Shell_TrayWnd"), None) }) else {
        return None;
    };
    let mut rect = RECT::default();
    if unsafe { GetWindowRect(taskbar, &mut rect) }.is_err() {
        return None;
    }
    let Ok(hwnd) = window.hwnd() else { return None };
    let scale = window.scale_factor().unwrap_or(1.0);
    let pill_width = (ISLAND_WIDTH * scale).round() as i32;
    let card_width = (CARD_WIDTH * scale).round() as i32;
    let pill_height = (ISLAND_HEIGHT * scale).round() as i32;
    let gap = (ISLAND_LEFT_GAP * scale).round() as i32;
    let right = window
        .app_handle()
        .state::<IslandState>()
        .right
        .load(Ordering::Relaxed);
    // 锚托盘簇（TrayNotifyWnd）左缘：图标增减时它的矩形会变，
    // 巡检每秒重算即自动让位。找不到子窗时退回右缘估一个时钟宽度。
    let tray_left = if right {
        let fallback = rect.right - (160.0 * scale).round() as i32;
        Some(tray_cluster_left(taskbar, fallback))
    } else {
        None
    };
    let pill_x = match tray_left {
        Some(t) => (t - gap - pill_width).max(rect.left + gap),
        None => rect.left + gap,
    };
    // 卡片中心锚在均衡参考长度的中心，不随歌词长短抖动。
    let balanced = (ISLAND_BALANCED * scale).round() as i32;
    let ref_center = match tray_left {
        Some(t) => t - gap - balanced / 2,
        None => rect.left + gap + balanced / 2,
    };
    // 卡片横向：优先用悬停进入时的可见胶囊中心校准值（展开期间不变），
    // 未校准退回均衡参考中心；纵向始终跟任务栏。
    let calibrated = window
        .app_handle()
        .state::<IslandState>()
        .card_x
        .load(Ordering::Relaxed);
    let (width, x) = match kind {
        Kind::Pill => (pill_width, pill_x),
        Kind::Card => {
            let x = if calibrated == i32::MIN {
                ref_center - card_width / 2
            } else {
                calibrated
            };
            (card_width, x.clamp(rect.left, rect.right - card_width))
        }
    };
    let (height, y) = match kind {
        Kind::Pill => (
            pill_height,
            rect.top + (rect.bottom - rect.top - pill_height) / 2,
        ),
        Kind::Card => {
            let height = (CARD_HEIGHT * scale).round() as i32;
            let gap = (CARD_GAP * scale).round() as i32;
            (height, rect.top - gap - height)
        }
    };
    let target = (x, y, width, height);
    let cache = match kind {
        Kind::Pill => &LAST_PILL,
        Kind::Card => &LAST_CARD,
    };
    if let Ok(mut last) = cache.lock() {
        if *last == Some(target) {
            return Some(target);
        }
        *last = Some(target);
    }
    unsafe {
        let _ = SetWindowPos(hwnd, Some(HWND_TOPMOST), x, y, width, height, SWP_NOACTIVATE);
    }
    Some(target)
}

/// 托盘簇左缘：Win11 的 Shell_TrayWnd 仍保留 TrayNotifyWnd 子窗，
/// 其矩形随可见托盘图标增减实时变化。
#[cfg(windows)]
fn tray_cluster_left(taskbar: windows::Win32::Foundation::HWND, fallback: i32) -> i32 {
    use windows::core::w;
    use windows::Win32::Foundation::RECT;
    use windows::Win32::UI::WindowsAndMessaging::{FindWindowExW, GetWindowRect};

    let Ok(child) = (unsafe { FindWindowExW(Some(taskbar), None, w!("TrayNotifyWnd"), None) })
    else {
        return fallback;
    };
    let mut rect = RECT::default();
    if unsafe { GetWindowRect(child, &mut rect) }.is_err() {
        return fallback;
    }
    rect.left
}

#[cfg(not(windows))]
fn position(_window: &WebviewWindow, _kind: Kind) -> Option<(i32, i32, i32, i32)> {
    None
}

/// 重新声明置顶：hide/show 循环或 Explorer 刷新后，任务栏可能抢回
/// 顶层 Z 序，把胶囊压在下面（半透明任务栏下看着还在，点击全落空）。
#[cfg(windows)]
fn assert_topmost(window: &WebviewWindow) {
    use windows::Win32::UI::WindowsAndMessaging::{
        SetWindowPos, HWND_TOPMOST, SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE,
    };
    let Ok(hwnd) = window.hwnd() else { return };
    unsafe {
        let _ = SetWindowPos(
            hwnd,
            Some(HWND_TOPMOST),
            0,
            0,
            0,
            0,
            SWP_NOACTIVATE | SWP_NOMOVE | SWP_NOSIZE,
        );
    }
}

#[cfg(not(windows))]
fn assert_topmost(_window: &WebviewWindow) {}
