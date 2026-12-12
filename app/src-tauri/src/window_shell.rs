// v1.2 ｜ 2026-12-12 ｜ 标题栏拖动改由自己发送系统消息，避免窗口永久拖不动

use tauri::WebviewWindow;

/// 开始拖动窗口（标题栏拖动区域调用）。
///
/// 不用 `WebviewWindow::start_dragging`，原因在 tao 的实现里：它用一个 `dragging`
/// 布尔量防重入，而这个布尔量只在收到 `WM_EXITSIZEMOVE` 时复位。在最大化/还原
/// 前后调用时，系统可能根本没进入移动循环，那条消息就不会来，布尔量永久停在
/// true —— 此后窗口再也拖不动，而最小化、放大缩小、关闭都还正常。
///
/// 这里发送的是同一条 `HTCAPTION` 消息（所以系统吸附、拖到顶部最大化等原生行为
/// 不变），但防重入只用一个会过期的时间窗：即使某次拖动被系统吞掉，下一次按下
/// 依然能拖。
#[tauri::command]
pub fn start_window_drag(window: WebviewWindow) -> Result<(), String> {
    drag(window).map_err(|error| error.to_string())
}

#[cfg(windows)]
fn drag(window: WebviewWindow) -> Result<(), String> {
    use std::sync::Mutex;
    use std::time::{Duration, Instant};
    use windows::Win32::Foundation::{LPARAM, POINTS, WPARAM};
    use windows::Win32::UI::Input::KeyboardAndMouse::ReleaseCapture;
    use windows::Win32::UI::WindowsAndMessaging::{
        PostMessageW, HTCAPTION, WM_NCLBUTTONDOWN,
    };

    /// 同一次按下可能触发多次请求；超过这个间隔才认为是新的拖动。
    /// 取小值即可：快速连按的第二下会被界面当成双击走最大化，不会走到这里。
    const REENTRY_GUARD: Duration = Duration::from_millis(150);

    static LAST_DRAG: Mutex<Option<Instant>> = Mutex::new(None);

    let now = Instant::now();
    // 锁中毒只会丢掉防重入，不应连带让拖动失效。
    if let Ok(mut last) = LAST_DRAG.lock() {
        if last.is_some_and(|previous| now.duration_since(previous) < REENTRY_GUARD) {
            return Ok(());
        }
        *last = Some(now);
    }

    let hwnd = window.hwnd().map_err(|error| error.to_string())?;
    let cursor = window.cursor_position().map_err(|error| error.to_string())?;
    let points = POINTS {
        x: cursor.x.round() as i32 as i16,
        y: cursor.y.round() as i32 as i16,
    };

    unsafe {
        // WebView2 在按下时持有鼠标捕获，先释放，系统才认这次标题栏拖动。
        let _ = ReleaseCapture();
        PostMessageW(
            Some(hwnd),
            WM_NCLBUTTONDOWN,
            WPARAM(HTCAPTION as usize),
            LPARAM(&points as *const _ as isize),
        )
        .map_err(|error| error.to_string())?;
    }

    Ok(())
}

#[cfg(not(windows))]
fn drag(window: WebviewWindow) -> Result<(), String> {
    window.start_dragging().map_err(|error| error.to_string())
}

// v1.1 ｜ 2026-12-08 ｜ 不透明窗口使用系统圆角，保留 ClearType 文本渲染
//
// 透明窗口会让 WebView2 以透明表面合成，Windows 因而退化为灰度抗锯齿，
// 小字号中文笔画容易发糊。窗口改为不透明后，用 DWM 系统圆角保证边缘平滑。
#[cfg(windows)]
pub fn install(window: &WebviewWindow) {
    use windows::Win32::Graphics::Dwm::{
        DwmSetWindowAttribute, DWMWA_WINDOW_CORNER_PREFERENCE, DWMWCP_ROUND,
    };

    let Ok(hwnd) = window.hwnd() else { return };
    let preference = DWMWCP_ROUND;
    unsafe {
        let _ = DwmSetWindowAttribute(
            hwnd,
            DWMWA_WINDOW_CORNER_PREFERENCE,
            &preference as *const _ as *const core::ffi::c_void,
            std::mem::size_of_val(&preference) as u32,
        );
    }
}

#[cfg(not(windows))]
pub fn install(_window: &WebviewWindow) {}
