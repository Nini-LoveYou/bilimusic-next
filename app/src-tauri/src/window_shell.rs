// v1.0 ｜ 2026-12-08 ｜ 不透明窗口下的 36px 圆角裁剪，恢复 ClearType 文本渲染
//
// 透明窗口会让 WebView2 以透明表面合成，Windows 因而退化为灰度抗锯齿，
// 小字号中文笔画容易发糊。窗口改为不透明后，用系统区域把窗口裁成与
// `.app-window` 一致的 36px 圆角，兼顾文本清晰度与圆角外观。

use tauri::WebviewWindow;

const WINDOW_CORNER_RADIUS: f64 = 36.0;

#[cfg(windows)]
pub fn install(window: &WebviewWindow) {
    use windows::Win32::Graphics::Dwm::{
        DwmSetWindowAttribute, DWMWA_WINDOW_CORNER_PREFERENCE, DWMWCP_DONOTROUND,
    };
    use windows::Win32::Graphics::Gdi::{CreateRectRgn, CreateRoundRectRgn, SetWindowRgn};

    fn apply(window: &WebviewWindow) {
        let Ok(hwnd) = window.hwnd() else { return };
        let Ok(size) = window.inner_size() else {
            return;
        };
        let (width, height) = (size.width as i32, size.height as i32);
        if width <= 0 || height <= 0 {
            return;
        }
        // 系统自带的 8px 圆角会和自定义区域叠加，明确关闭。
        let preference = DWMWCP_DONOTROUND;
        unsafe {
            let _ = DwmSetWindowAttribute(
                hwnd,
                DWMWA_WINDOW_CORNER_PREFERENCE,
                &preference as *const _ as *const core::ffi::c_void,
                std::mem::size_of_val(&preference) as u32,
            );
        }
        let maximized = window.is_maximized().unwrap_or(false);
        let scale = window.scale_factor().unwrap_or(1.0);
        let region = unsafe {
            if maximized {
                // 最大化时铺满工作区，不保留圆角。
                CreateRectRgn(0, 0, width + 1, height + 1)
            } else {
                let radius = ((WINDOW_CORNER_RADIUS * scale).round() as i32 * 2).max(2);
                CreateRoundRectRgn(0, 0, width + 1, height + 1, radius, radius)
            }
        };
        unsafe {
            SetWindowRgn(hwnd, Some(region), true);
        }
    }

    apply(window);
    let event_window = window.clone();
    window.on_window_event(move |event| {
        if matches!(
            event,
            tauri::WindowEvent::Resized(_) | tauri::WindowEvent::ScaleFactorChanged { .. }
        ) {
            apply(&event_window);
        }
    });
}

#[cfg(not(windows))]
pub fn install(_window: &WebviewWindow) {}
