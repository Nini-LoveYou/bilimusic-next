// v1.1 ｜ 2026-12-08 ｜ 不透明窗口使用系统圆角，保留 ClearType 文本渲染
//
// 透明窗口会让 WebView2 以透明表面合成，Windows 因而退化为灰度抗锯齿，
// 小字号中文笔画容易发糊。窗口改为不透明后，用 DWM 系统圆角保证边缘平滑。

use tauri::WebviewWindow;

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
