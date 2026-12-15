// v1.0 ｜ 2026-12-15 ｜ 灵动岛胶囊：窗口管理、任务栏定位、全屏避让、托盘兜底
//
// Windows 不允许把外部内容真正嵌进任务栏（Win11 任务栏是 Explorer 的 XAML），
// 所以胶囊是一个无边框、透明、置顶的小窗口，精确贴在任务栏左侧空白区，
// 视觉上等价于嵌入。播放逻辑不在这里：音频留在主窗口，两窗靠前端事件桥同步。

use std::sync::atomic::{AtomicBool, Ordering};
use tauri::{Emitter, Manager, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

const ISLAND_LABEL: &str = "island";
const ISLAND_WIDTH: f64 = 380.0;
const ISLAND_HEIGHT: f64 = 44.0;
/// 胶囊距任务栏左缘的逻辑像素间距。
const ISLAND_LEFT_GAP: f64 = 12.0;

pub struct IslandState {
    active: AtomicBool,
}

/// 最小化进岛：创建/显示胶囊，隐藏主窗口。
///
/// 必须是 async 命令：同步命令在主线程执行，而 `.build()` 要等主线程
/// 完成窗口创建——同步跑就是自己等自己，主线程死锁，所有窗口操作全卡死。
#[tauri::command]
pub async fn island_enter(app: tauri::AppHandle) -> Result<(), String> {
    eprintln!("[island] enter: begin");
    let window = ensure_island_window(&app)?;
    eprintln!("[island] enter: window ready");
    position(&window);
    eprintln!("[island] enter: positioned");
    window.show().map_err(|error| error.to_string())?;
    eprintln!("[island] enter: island shown");
    if let Some(main) = app.get_webview_window("main") {
        main.hide().map_err(|error| error.to_string())?;
    }
    eprintln!("[island] enter: main hidden");
    app.state::<IslandState>().active.store(true, Ordering::Relaxed);
    Ok(())
}

/// 点胶囊回主窗口：隐藏胶囊，恢复并聚焦主窗口。async 理由同 island_enter。
#[tauri::command]
pub async fn island_leave(app: tauri::AppHandle) -> Result<(), String> {
    app.state::<IslandState>().active.store(false, Ordering::Relaxed);
    if let Some(island) = app.get_webview_window(ISLAND_LABEL) {
        island.hide().map_err(|error| error.to_string())?;
    }
    show_main(&app);
    Ok(())
}

fn show_main(app: &tauri::AppHandle) {
    app.state::<IslandState>().active.store(false, Ordering::Relaxed);
    if let Some(island) = app.get_webview_window(ISLAND_LABEL) {
        let _ = island.hide();
    }
    if let Some(main) = app.get_webview_window("main") {
        let _ = main.show();
        let _ = main.unminimize();
        let _ = main.set_focus();
    }
}

fn ensure_island_window(app: &tauri::AppHandle) -> Result<WebviewWindow, String> {
    if let Some(window) = app.get_webview_window(ISLAND_LABEL) {
        return Ok(window);
    }
    WebviewWindowBuilder::new(app, ISLAND_LABEL, WebviewUrl::App("index.html?island".into()))
        .inner_size(ISLAND_WIDTH, ISLAND_HEIGHT)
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
    app.manage(IslandState { active: AtomicBool::new(false) });
    install_tray(app)?;
    spawn_watcher(app.clone());
    Ok(())
}

fn install_tray(app: &tauri::AppHandle) -> tauri::Result<()> {
    use tauri::menu::{Menu, MenuItem};
    use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};

    let show = MenuItem::with_id(app, "show", "显示主窗口", true, None::<&str>)?;
    let quit = MenuItem::with_id(app, "quit", "退出", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&show, &quit])?;
    let mut builder = TrayIconBuilder::with_id("island-tray")
        .tooltip("BiliMusic Next")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id.as_ref() {
            "show" => show_main(app),
            "quit" => app.exit(0),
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
            let Some(window) = app.get_webview_window(ISLAND_LABEL) else {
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
                eprintln!("[island] watcher: fullscreen detected, hiding");
                let _ = window.hide();
                continue;
            }
            if matches!(window.is_visible(), Ok(false)) {
                let _ = window.show();
            }
            if let Some((x, y, width, height)) = position(&window) {
                if let Some(luminance) = background_luminance(x + width, y + height / 2) {
                    // 迟滞：已在深底要明显变浅才切黑字，反之亦然，避免临界亮度来回跳。
                    let dark = match last_dark {
                        Some(true) => luminance < 0.6,
                        Some(false) => luminance < 0.4,
                        None => luminance < 0.5,
                    };
                    if last_dark != Some(dark) {
                        last_dark = Some(dark);
                        let _ = app.emit_to(
                            ISLAND_LABEL,
                            "island:background",
                            serde_json::json!({ "dark": dark }),
                        );
                    }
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
fn background_luminance(x_right: i32, y_center: i32) -> Option<f64> {
    use windows::Win32::Graphics::Gdi::{GetDC, GetPixel, ReleaseDC};

    unsafe {
        let hdc = GetDC(None);
        if hdc.is_invalid() {
            return None;
        }
        let mut sum = 0.0;
        let mut count = 0;
        for index in 0..6 {
            let color = GetPixel(hdc, x_right + 8 + index * 5, y_center);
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

/// 把胶囊贴到主任务栏左侧空白区，垂直居中。矩形没变时不动窗口。
/// 返回目标矩形（物理像素），供亮度采样定位。
#[cfg(windows)]
fn position(window: &WebviewWindow) -> Option<(i32, i32, i32, i32)> {
    use std::sync::Mutex;
    use windows::core::w;
    use windows::Win32::Foundation::RECT;
    use windows::Win32::UI::WindowsAndMessaging::{
        FindWindowW, GetWindowRect, SetWindowPos, HWND_TOPMOST, SWP_NOACTIVATE,
    };

    static LAST_RECT: Mutex<Option<(i32, i32, i32, i32)>> = Mutex::new(None);

    let Ok(taskbar) = (unsafe { FindWindowW(w!("Shell_TrayWnd"), None) }) else {
        eprintln!("[island] position: Shell_TrayWnd not found");
        return None;
    };
    let mut rect = RECT::default();
    if unsafe { GetWindowRect(taskbar, &mut rect) }.is_err() {
        eprintln!("[island] position: GetWindowRect failed");
        return None;
    }
    let Ok(hwnd) = window.hwnd() else { return None };
    let scale = window.scale_factor().unwrap_or(1.0);
    let width = (ISLAND_WIDTH * scale).round() as i32;
    let height = (ISLAND_HEIGHT * scale).round() as i32;
    let x = rect.left + (ISLAND_LEFT_GAP * scale).round() as i32;
    let y = rect.top + (rect.bottom - rect.top - height) / 2;
    let target = (x, y, width, height);
    if let Ok(mut last) = LAST_RECT.lock() {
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

#[cfg(not(windows))]
fn position(_window: &WebviewWindow) -> Option<(i32, i32, i32, i32)> {
    None
}
