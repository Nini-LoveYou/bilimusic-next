// v1.0 ｜ 2026-12-12 ｜ 读取剪贴板文本与序列号，供前端识别 B 站分享内容

use serde::Serialize;

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ClipboardSnapshot {
    text: String,
    sequence: u32,
}

#[tauri::command]
pub fn read_clipboard_text() -> Option<ClipboardSnapshot> {
    let snapshot = read_snapshot()?;
    (!snapshot.text.trim().is_empty()).then_some(snapshot)
}

#[cfg(windows)]
fn read_snapshot() -> Option<ClipboardSnapshot> {
    use windows::Win32::System::DataExchange::{CloseClipboard, GetClipboardSequenceNumber};

    let sequence = unsafe { GetClipboardSequenceNumber() };
    if !open_clipboard() {
        return None;
    }
    let text = read_unicode_text();
    unsafe {
        let _ = CloseClipboard();
    }
    Some(ClipboardSnapshot {
        text: text?,
        sequence,
    })
}

#[cfg(not(windows))]
fn read_snapshot() -> Option<ClipboardSnapshot> {
    None
}

#[cfg(windows)]
fn open_clipboard() -> bool {
    use windows::Win32::System::DataExchange::OpenClipboard;

    // 其他进程复制时会短暂占用剪贴板，重试几次再放弃。
    for _ in 0..8 {
        if unsafe { OpenClipboard(None) }.is_ok() {
            return true;
        }
        std::thread::sleep(std::time::Duration::from_millis(8));
    }
    false
}

#[cfg(windows)]
fn read_unicode_text() -> Option<String> {
    use windows::Win32::Foundation::HGLOBAL;
    use windows::Win32::System::DataExchange::{GetClipboardData, IsClipboardFormatAvailable};
    use windows::Win32::System::Memory::{GlobalLock, GlobalSize, GlobalUnlock};
    use windows::Win32::System::Ole::CF_UNICODETEXT;

    let format = u32::from(CF_UNICODETEXT.0);
    unsafe {
        if IsClipboardFormatAvailable(format).is_err() {
            return None;
        }
        let handle = GetClipboardData(format).ok()?;
        let memory = HGLOBAL(handle.0);
        let pointer = GlobalLock(memory) as *const u16;
        if pointer.is_null() {
            return None;
        }
        let units = GlobalSize(memory) / size_of::<u16>();
        let slice = std::slice::from_raw_parts(pointer, units);
        let length = slice.iter().position(|&unit| unit == 0).unwrap_or(units);
        let text = String::from_utf16_lossy(&slice[..length]);
        let _ = GlobalUnlock(memory);
        Some(text)
    }
}
