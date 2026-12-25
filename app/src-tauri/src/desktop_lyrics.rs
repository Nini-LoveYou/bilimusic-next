//
// 桌面歌词：独立无边框透明置顶小窗，浮在桌面/其他窗口之上显示当前歌词。
// 窗口由这里按需创建，惰性复用；播放逻辑留在主窗口，歌词快照通过前端事件桥同步。
// 「锁定」= 鼠标穿透（WS_EX_TRANSPARENT），锁定后无法点窗口，需从托盘菜单解锁；
// 每次启动默认回到未锁定，避免用户被自己锁住找不到入口。

use std::sync::Mutex;
use std::sync::atomic::{AtomicBool, Ordering};
use tauri::menu::CheckMenuItem;
use tauri::{
    AppHandle, Emitter, LogicalSize, Manager, PhysicalPosition, WebviewUrl, WebviewWindow,
    WebviewWindowBuilder,
};

pub const WINDOW_LABEL: &str = "desktop-lyrics";
const PREFERENCE_EVENT: &str = "desktop-lyrics:preference";
const LOCKED_EVENT: &str = "desktop-lyrics:locked";
const POSITION_RESET_EVENT: &str = "desktop-lyrics:position-reset";

/// 默认逻辑尺寸：卡片 1200×340 + 四周 20px 留给投影，给顶部调色盘留出空间；
/// 用户可拖拽窗口边缘/右下角调整并记住尺寸。
const WINDOW_WIDTH: f64 = 1240.0;
const WINDOW_HEIGHT: f64 = 380.0;
const MIN_WINDOW_WIDTH: f64 = 640.0;
const MIN_WINDOW_HEIGHT: f64 = 360.0;
/// 默认位置距屏幕底边（含任务栏）的高度。
const BOTTOM_OFFSET: f64 = 104.0;
/// 恢复位置时至少留在屏幕内的横向 / 纵向像素。
const KEEP_VISIBLE_X: f64 = 120.0;
const KEEP_VISIBLE_Y: f64 = 64.0;

pub struct DesktopLyricsState {
    enabled: AtomicBool,
    locked: AtomicBool,
    /// 点击穿透是否由我们补上了 WS_EX_LAYERED（原本没有时），解锁时只撤掉自己加的位。
    added_layered: AtomicBool,
    tray_enabled: Mutex<Option<CheckMenuItem<tauri::Wry>>>,
    tray_locked: Mutex<Option<CheckMenuItem<tauri::Wry>>>,
}

pub fn install(app: &AppHandle) {
    app.manage(DesktopLyricsState {
        enabled: AtomicBool::new(false),
        locked: AtomicBool::new(false),
        added_layered: AtomicBool::new(false),
        tray_enabled: Mutex::new(None),
        tray_locked: Mutex::new(None),
    });
}

/// 托盘菜单建好后把两个勾选项交给状态保存，便于命令路径同步勾选态。
pub fn bind_tray_items(
    app: &AppHandle,
    enabled_item: CheckMenuItem<tauri::Wry>,
    locked_item: CheckMenuItem<tauri::Wry>,
) {
    let state = app.state::<DesktopLyricsState>();
    if let Ok(mut slot) = state.tray_enabled.lock() {
        *slot = Some(enabled_item);
    }
    if let Ok(mut slot) = state.tray_locked.lock() {
        *slot = Some(locked_item);
    }
}

pub fn is_enabled(app: &AppHandle) -> bool {
    app.state::<DesktopLyricsState>()
        .enabled
        .load(Ordering::Relaxed)
}

pub fn is_locked(app: &AppHandle) -> bool {
    app.state::<DesktopLyricsState>()
        .locked
        .load(Ordering::Relaxed)
}

#[tauri::command]
pub async fn desktop_lyrics_set_enabled(app: AppHandle, enabled: bool) -> Result<(), String> {
    apply_enabled(&app, enabled).await
}

#[tauri::command]
pub async fn desktop_lyrics_set_locked(app: AppHandle, locked: bool) -> Result<(), String> {
    apply_locked(&app, locked).await
}

#[tauri::command]
pub async fn desktop_lyrics_set_position(
    app: AppHandle,
    x: i32,
    y: i32,
) -> Result<(), String> {
    let Some(window) = app.get_webview_window(WINDOW_LABEL) else {
        return Ok(());
    };
    let (next_x, next_y) = resolved_position(&window, x, y);
    window
        .set_position(PhysicalPosition::new(next_x, next_y))
        .map_err(|error| error.to_string())
}

#[tauri::command]
pub async fn desktop_lyrics_set_size(
    app: AppHandle,
    width: f64,
    height: f64,
) -> Result<(), String> {
    let Some(window) = app.get_webview_window(WINDOW_LABEL) else {
        return Ok(());
    };
    if !width.is_finite() || !height.is_finite() {
        return Ok(());
    }
    let width = width.max(MIN_WINDOW_WIDTH);
    let height = height.max(MIN_WINDOW_HEIGHT);
    window
        .set_size(LogicalSize::new(width, height))
        .map_err(|error| error.to_string())
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DesktopLyricsStatus {
    enabled: bool,
    locked: bool,
}

#[tauri::command]
pub fn desktop_lyrics_status(app: AppHandle) -> DesktopLyricsStatus {
    DesktopLyricsStatus {
        enabled: is_enabled(&app),
        locked: is_locked(&app),
    }
}

/// 显示/隐藏桌面歌词。创建窗口必须在 async 路径执行，否则同步命令在主线程
/// 等自己完成窗口创建会死锁（与 island.rs 同理）。
pub async fn apply_enabled(app: &AppHandle, enabled: bool) -> Result<(), String> {
    let state = app.state::<DesktopLyricsState>();
    state.enabled.store(enabled, Ordering::Relaxed);
    set_tray_checked(app, enabled, None);
    if enabled {
        let window = ensure_window(app)?;
        let locked = state.locked.load(Ordering::Relaxed);
        apply_click_through(&state, &window, locked);
        show_inactive(&window);
    } else {
        // 关闭时一并复位锁定：下次打开必须可操作。
        let was_locked = state.locked.swap(false, Ordering::Relaxed);
        set_tray_checked(app, enabled, Some(false));
        if let Some(window) = app.get_webview_window(WINDOW_LABEL) {
            apply_click_through(&state, &window, false);
            hide_window(&window);
        }
        if was_locked {
            let _ = app.emit_to(
                WINDOW_LABEL,
                LOCKED_EVENT,
                serde_json::json!({ "locked": false }),
            );
        }
    }
    emit_preference(app);
    Ok(())
}

pub async fn apply_locked(app: &AppHandle, locked: bool) -> Result<(), String> {
    let state = app.state::<DesktopLyricsState>();
    // 桌面歌词没显示时不允许进入锁定态，避免用户看不到窗口却处于穿透状态。
    let next = locked && state.enabled.load(Ordering::Relaxed);
    state.locked.store(next, Ordering::Relaxed);
    set_tray_checked(app, state.enabled.load(Ordering::Relaxed), Some(next));
    if let Some(window) = app.get_webview_window(WINDOW_LABEL) {
        apply_click_through(&state, &window, next);
        let _ = app.emit_to(WINDOW_LABEL, LOCKED_EVENT, serde_json::json!({ "locked": next }));
    }
    emit_preference(app);
    Ok(())
}

/// 把歌词窗放回主屏底部居中；同时通知主窗口清掉保存的位置。
pub async fn reset_position(app: &AppHandle) -> Result<(), String> {
    if let Some(window) = app.get_webview_window(WINDOW_LABEL) {
        if let Some((x, y)) = default_position(&window) {
            let _ = window.set_position(PhysicalPosition::new(x, y));
        }
    }
    let _ = app.emit_to("main", POSITION_RESET_EVENT, serde_json::json!({}));
    Ok(())
}

fn set_tray_checked(app: &AppHandle, enabled: bool, locked: Option<bool>) {
    let state = app.state::<DesktopLyricsState>();
    if let Ok(slot) = state.tray_enabled.lock() {
        if let Some(item) = slot.as_ref() {
            let _ = item.set_checked(enabled);
        }
    }
    if let Ok(slot) = state.tray_locked.lock() {
        if let Some(item) = slot.as_ref() {
            let _ = item.set_enabled(enabled);
            if let Some(locked) = locked {
                let _ = item.set_checked(locked);
            }
        }
    }
}

fn emit_preference(app: &AppHandle) {
    let payload = serde_json::json!({
        "enabled": is_enabled(app),
        "locked": is_locked(app),
    });
    let _ = app.emit_to("main", PREFERENCE_EVENT, payload);
}

fn ensure_window(app: &AppHandle) -> Result<WebviewWindow, String> {
    if let Some(window) = app.get_webview_window(WINDOW_LABEL) {
        return Ok(window);
    }
    let window = WebviewWindowBuilder::new(
        app,
        WINDOW_LABEL,
        WebviewUrl::App("index.html?desktoplyrics".into()),
    )
    .title("桌面歌词")
    .inner_size(WINDOW_WIDTH, WINDOW_HEIGHT)
    .decorations(false)
    .transparent(true)
    .shadow(false)
    .resizable(true)
    .min_inner_size(MIN_WINDOW_WIDTH, MIN_WINDOW_HEIGHT)
    .maximizable(false)
    .minimizable(false)
    .skip_taskbar(true)
    .always_on_top(true)
    .visible(false)
    .focused(false)
    .build()
    .map_err(|error| error.to_string())?;
    if let Some((x, y)) = default_position(&window) {
        let _ = window.set_position(PhysicalPosition::new(x, y));
    }
    Ok(window)
}

/// 当前窗口的物理像素尺寸；窗口还没完成初始化时退回默认逻辑尺寸。
fn window_physical_size(window: &WebviewWindow) -> (i32, i32) {
    if let Ok(size) = window.inner_size() {
        if size.width > 0 && size.height > 0 {
            return (size.width as i32, size.height as i32);
        }
    }
    let scale = window.scale_factor().unwrap_or(1.0);
    (
        (WINDOW_WIDTH * scale).round() as i32,
        (WINDOW_HEIGHT * scale).round() as i32,
    )
}

/// 主屏底部居中、悬浮在任务栏上方。
fn default_position(window: &WebviewWindow) -> Option<(i32, i32)> {
    let monitor = window.primary_monitor().ok().flatten()?;
    let scale = monitor.scale_factor();
    let size = monitor.size();
    let origin = monitor.position();
    let (width, height) = window_physical_size(window);
    let x = origin.x + (size.width as i32 - width) / 2;
    let y = origin.y + size.height as i32 - height - (BOTTOM_OFFSET * scale).round() as i32;
    Some((x, y))
}

/// 恢复上次位置：只要仍和某块显示器有足够重叠就夹回可见范围；否则回默认位置。
fn resolved_position(window: &WebviewWindow, x: i32, y: i32) -> (i32, i32) {
    let scale = window.scale_factor().unwrap_or(1.0);
    let (width, height) = window_physical_size(window);
    let keep_x = (KEEP_VISIBLE_X * scale).round() as i32;
    let keep_y = (KEEP_VISIBLE_Y * scale).round() as i32;
    if let Ok(monitors) = window.available_monitors() {
        for monitor in monitors {
            let origin = monitor.position();
            let size = monitor.size();
            let left = origin.x;
            let top = origin.y;
            let right = left + size.width as i32;
            let bottom = top + size.height as i32;
            let overlaps = x + width >= left + keep_x
                && x + keep_x <= right
                && y + height >= top + keep_y
                && y + keep_y <= bottom;
            if overlaps {
                let clamped_x = x.clamp(left - width + keep_x, right - keep_x);
                let clamped_y = y.clamp(top - height + keep_y, bottom - keep_y);
                return (clamped_x, clamped_y);
            }
        }
    }
    default_position(window).unwrap_or((x, y))
}

/// 切换鼠标穿透（锁定套索）。
///
/// 不能用 `window.set_ignore_cursor_events`：它会走 tao 的 `apply_diff` 重算窗口样式，
/// 而本窗口的显示是直接调 Win32 `SW_SHOWNOACTIVATE` 做的，tao 缓存的 VISIBLE 仍是
/// false；`apply_diff` 发现新标志里没有 VISIBLE 就会调用 `ShowWindow(SW_HIDE)`，
/// 表现为“一点锁定歌词窗口直接消失”。这里直接用 Win32 改扩展样式，不经过 tao 缓存。
#[cfg(windows)]
fn apply_click_through(state: &DesktopLyricsState, window: &WebviewWindow, ignore: bool) {
    use windows::Win32::UI::WindowsAndMessaging::{
        GWL_EXSTYLE, GetWindowLongPtrW, SetWindowLongPtrW, SetWindowPos, SWP_FRAMECHANGED,
        SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE, SWP_NOZORDER, WS_EX_LAYERED, WS_EX_TRANSPARENT,
    };
    let Ok(hwnd) = window.hwnd() else {
        return;
    };
    let current = unsafe { GetWindowLongPtrW(hwnd, GWL_EXSTYLE) } as u32;
    let mut next = current;
    if ignore {
        if current & WS_EX_LAYERED.0 == 0 {
            state.added_layered.store(true, Ordering::Relaxed);
            next |= WS_EX_LAYERED.0;
        }
        next |= WS_EX_TRANSPARENT.0;
    } else {
        next &= !WS_EX_TRANSPARENT.0;
        if state.added_layered.swap(false, Ordering::Relaxed) {
            next &= !WS_EX_LAYERED.0;
        }
    }
    if next == current {
        return;
    }
    unsafe {
        SetWindowLongPtrW(hwnd, GWL_EXSTYLE, next as isize);
        let _ = SetWindowPos(
            hwnd,
            None,
            0,
            0,
            0,
            0,
            SWP_NOMOVE | SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE | SWP_FRAMECHANGED,
        );
    }
}

#[cfg(not(windows))]
fn apply_click_through(_state: &DesktopLyricsState, window: &WebviewWindow, ignore: bool) {
    let _ = window.set_ignore_cursor_events(ignore);
}

/// 显示但不激活：桌面歌词不应在启动/开关时把焦点从主窗口或当前应用抢走。
/// 注意：绕过了 tao 缓存的 WindowFlags::VISIBLE，隐藏也必须走配套的 hide_window，
/// 不能改用 window.hide()——tao 发现新旧标志都「不可见」会直接提前返回，窗口关不掉。
#[cfg(windows)]
fn show_inactive(window: &WebviewWindow) {
    use windows::Win32::UI::WindowsAndMessaging::{
        HWND_TOPMOST, SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE, SWP_SHOWWINDOW,
        SW_SHOWNOACTIVATE, SetWindowPos, ShowWindow,
    };
    if let Ok(hwnd) = window.hwnd() {
        unsafe {
            let _ = ShowWindow(hwnd, SW_SHOWNOACTIVATE);
            let _ = SetWindowPos(
                hwnd,
                Some(HWND_TOPMOST),
                0,
                0,
                0,
                0,
                SWP_NOACTIVATE | SWP_NOMOVE | SWP_NOSIZE | SWP_SHOWWINDOW,
            );
        }
    }
}

#[cfg(not(windows))]
fn show_inactive(window: &WebviewWindow) {
    let _ = window.show();
}

/// 与 show_inactive 配套的隐藏：直接调 Win32，不依赖 tao 的可见性缓存。
#[cfg(windows)]
fn hide_window(window: &WebviewWindow) {
    use windows::Win32::UI::WindowsAndMessaging::{SW_HIDE, ShowWindow};
    if let Ok(hwnd) = window.hwnd() {
        unsafe {
            let _ = ShowWindow(hwnd, SW_HIDE);
        }
    }
}

#[cfg(not(windows))]
fn hide_window(window: &WebviewWindow) {
    let _ = window.hide();
}
