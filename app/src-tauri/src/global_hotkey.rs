// v1.6 ｜ 2026-12-16 ｜ 吞抬起后补发注入抬起复位系统按键态，修复 Alt 卡长按

use std::sync::Mutex;
use std::sync::atomic::{AtomicBool, AtomicI32, AtomicU32, Ordering};

/// 前端换算好的热键：Win32 修饰键位掩码 + 虚拟键码。
#[derive(Clone, Copy, Debug, serde::Deserialize)]
pub struct Hotkey {
    pub modifiers: u32,
    pub vk: u32,
}

struct HotkeyState {
    vk: AtomicU32,
    modifiers: AtomicU32,
    armed: AtomicBool,
    /// 按下并通过修饰键校验后成为候选；期间按了别的键就作废，抬起才执行。
    pending: AtomicBool,
    last_fire_ms: AtomicI32,
    /// 钩内自己记账的修饰键按住位（bit0=Ctrl bit1=Alt bit2=Shift bit3=Win）。
    /// GetAsyncKeyState 在低级钩子回调里常读到滞后值（按下消息到达时
    /// 异步状态还没置位），导致 side_match 永远 false、候选立不起来。
    modifier_bits: AtomicU32,
}

static STATE: HotkeyState = HotkeyState {
    vk: AtomicU32::new(0),
    modifiers: AtomicU32::new(0),
    armed: AtomicBool::new(false),
    pending: AtomicBool::new(false),
    last_fire_ms: AtomicI32::new(0),
    modifier_bits: AtomicU32::new(0),
};

static INSTALLED: AtomicBool = AtomicBool::new(false);

/// 前端在绑定变化时调用；None 表示未绑定，摘掉热键。
#[tauri::command]
pub async fn set_restore_hotkey(
    app: tauri::AppHandle,
    hotkey: Option<Hotkey>,
) -> Result<(), String> {
    match hotkey {
        Some(hotkey) => {
            STATE.modifiers.store(hotkey.modifiers, Ordering::Relaxed);
            STATE.vk.store(hotkey.vk, Ordering::Relaxed);
            STATE.armed.store(true, Ordering::Relaxed);
            install(&app);
        }
        None => {
            STATE.armed.store(false, Ordering::Relaxed);
        }
    }
    Ok(())
}

#[cfg(windows)]
fn install(_app: &tauri::AppHandle) {
    if INSTALLED.swap(true, Ordering::SeqCst) {
        return;
    }
    use windows::Win32::UI::WindowsAndMessaging::{SetWindowsHookExW, WH_KEYBOARD_LL};
    // 钩子回调要求线程有消息循环；tauri 主线程满足，这里放到独立线程并跑消息泵。
    std::thread::spawn(move || unsafe {
        let hook = SetWindowsHookExW(WH_KEYBOARD_LL, Some(keyboard_hook), None, 0);
        if hook.is_err() {
            INSTALLED.store(false, Ordering::SeqCst);
            return;
        }
        use windows::Win32::UI::WindowsAndMessaging::{
            DispatchMessageW, GetMessageW, MSG, TranslateMessage,
        };
        let mut msg = MSG::default();
        while GetMessageW(&mut msg, None, 0, 0).as_bool() {
            let _ = TranslateMessage(&msg);
            DispatchMessageW(&msg);
        }
    });
}

#[cfg(not(windows))]
fn install(_app: &tauri::AppHandle) {}

#[cfg(windows)]
unsafe extern "system" fn keyboard_hook(
    code: i32,
    wparam: windows::Win32::Foundation::WPARAM,
    lparam: windows::Win32::Foundation::LPARAM,
) -> windows::Win32::Foundation::LRESULT {
    use windows::Win32::UI::WindowsAndMessaging::{
        CallNextHookEx, KBDLLHOOKSTRUCT, WM_KEYDOWN, WM_KEYUP, WM_SYSKEYDOWN, WM_SYSKEYUP,
    };

    unsafe {
        if code < 0 || !STATE.armed.load(Ordering::Relaxed) {
            return CallNextHookEx(None, code, wparam, lparam);
        }
        let info = &*(lparam.0 as *const KBDLLHOOKSTRUCT);
        let message = wparam.0 as u32;
        let target_vk = STATE.vk.load(Ordering::Relaxed);
        // 注入位（0x10 INJECTED / 0x02 LOWER_IL_INJECTED）不拦：
        // keybd_event 同完整性注入也带 0x10，拦了会丢工具按键；
        // 0x20 是扩展键位（右 Alt 必带），与注入无关。
        // 自触发防连发由 last_fire_ms 兜底。
        if target_vk == 0 || info.vkCode != target_vk {
            if message == WM_KEYDOWN || message == WM_SYSKEYDOWN {
                // 期间按了别的键：这是组合键，取消候选，也不吞任何键。
                STATE.pending.store(false, Ordering::Relaxed);
            }
            // 记账所有修饰键的按下/抬起（左右都算进通用位）。
            let bit = match info.vkCode {
                0x11 | 0xa2 | 0xa3 => Some(0x1u32),
                0x12 | 0xa4 | 0xa5 => Some(0x2),
                0x10 | 0xa0 | 0xa1 => Some(0x4),
                0x5b | 0x5c => Some(0x8),
                _ => None,
            };
            if let Some(bit) = bit {
                if message == WM_KEYDOWN || message == WM_SYSKEYDOWN {
                    STATE.modifier_bits.fetch_or(bit, Ordering::Relaxed);
                } else if message == WM_KEYUP || message == WM_SYSKEYUP {
                    STATE.modifier_bits.fetch_and(!bit, Ordering::Relaxed);
                }
            }
            return CallNextHookEx(None, code, wparam, lparam);
        }
        let is_down = message == WM_KEYDOWN || message == WM_SYSKEYDOWN;
        let is_up = message == WM_KEYUP || message == WM_SYSKEYUP;
        if !is_down && !is_up {
            return CallNextHookEx(None, code, wparam, lparam);
        }
        // 目标修饰键的抬起先清账，再做候选判定。
        let target_bit = match target_vk {
            0xa2 | 0xa3 => 0x1u32,
            0xa4 | 0xa5 => 0x2,
            0xa0 | 0xa1 => 0x4,
            0x5b | 0x5c => 0x8,
            _ => 0,
        };
        if is_up && target_bit != 0 {
            STATE.modifier_bits.fetch_and(!target_bit, Ordering::Relaxed);
        }
        // 只在主窗口不可见时接管：可见时交给 WebView 的 keyup 判定，避免双触发。
        if MAIN_VISIBLE.load(Ordering::Relaxed) {
            STATE.pending.store(false, Ordering::Relaxed);
            return CallNextHookEx(None, code, wparam, lparam);
        }
        if is_up {
            if !STATE.pending.swap(false, Ordering::Relaxed) {
                return CallNextHookEx(None, code, wparam, lparam);
            }
            // 吞掉真实抬起会让系统按键态停在「按住」（按下已放行、抬起被拦，
            // 之后所有输入都带修饰键）。吞键后立刻注入一个空键 + 本键抬起：
            // 注入抬起把系统状态复位，空键夹在中间取消前台应用的 Alt 菜单激活。
            release_modifier_system_state(target_vk);
            let now = windows::Win32::System::SystemInformation::GetTickCount() as i32;
            let last = STATE.last_fire_ms.load(Ordering::Relaxed);
            if now.wrapping_sub(last) >= 0 && now.wrapping_sub(last) < 350 {
                return windows::Win32::Foundation::LRESULT(1);
            }
            STATE.last_fire_ms.store(now, Ordering::Relaxed);
            if let Some(handle) = APP_HANDLE.lock().unwrap_or_else(|p| p.into_inner()).clone() {
                tauri::async_runtime::spawn(async move {
                    let _ = crate::island::island_leave(handle).await;
                });
            }
            return windows::Win32::Foundation::LRESULT(1);
        }
        let modifiers = STATE.modifiers.load(Ordering::Relaxed);
        // 目标键自身的按下消息先记进账，再比对（此刻它刚按下）。
        let bits = STATE.modifier_bits.load(Ordering::Relaxed) | target_bit;
        let ctrl = bits & 0x1 != 0;
        let alt = bits & 0x2 != 0;
        let shift = bits & 0x4 != 0;
        let win = bits & 0x8 != 0;
        let want_ctrl = modifiers & 0x2 != 0;
        let want_alt = modifiers & 0x1 != 0;
        let want_shift = modifiers & 0x4 != 0;
        let want_win = modifiers & 0x8 != 0;
        // 目标键自身的按住状态不算进修饰键比对（右 Alt 自己就是 Alt）。
        let target_is_ctrl = target_vk == 0xa2 || target_vk == 0xa3;
        let target_is_alt = target_vk == 0xa4 || target_vk == 0xa5;
        let target_is_shift = target_vk == 0xa0 || target_vk == 0xa1;
        let target_is_win = target_vk == 0x5b || target_vk == 0x5c;
        if (ctrl && !target_is_ctrl) != want_ctrl
            || (alt && !target_is_alt) != want_alt
            || (shift && !target_is_shift) != want_shift
            || (win && !target_is_win) != want_win
        {
            STATE.pending.store(false, Ordering::Relaxed);
            return CallNextHookEx(None, code, wparam, lparam);
        }
        // 按住连发不重置候选；首次按下才立候选。
        if info.flags.0 & 0x80 == 0 {
            STATE.pending.store(true, Ordering::Relaxed);
        }
        // 按下不吞：吞了按下，Alt+Tab 等系统组合会失灵；抬起时才吞并补注入。
        CallNextHookEx(None, code, wparam, lparam)
    }
}

/// 注入「空键按下/抬起 + 目标修饰键抬起」，复位被吞抬起留下的系统按住态。
/// 注入事件带 INJECTED 标志，本钩子对它们的处理是直通的（pending 已清）。
#[cfg(windows)]
unsafe fn release_modifier_system_state(vk: u32) {
    use windows::Win32::UI::Input::KeyboardAndMouse::{
        SendInput, INPUT, INPUT_0, INPUT_KEYBOARD, KEYBDINPUT, KEYEVENTF_KEYUP,
        VIRTUAL_KEY,
    };
    let key_input = |code: u16, up: bool| INPUT {
        r#type: INPUT_KEYBOARD,
        Anonymous: INPUT_0 {
            ki: KEYBDINPUT {
                wVk: VIRTUAL_KEY(code),
                wScan: 0,
                dwFlags: if up { KEYEVENTF_KEYUP } else { Default::default() },
                time: 0,
                dwExtraInfo: 0,
            },
        },
    };
    let inputs = [
        key_input(0xff, false),
        key_input(0xff, true),
        key_input(vk as u16, true),
    ];
    unsafe {
        SendInput(&inputs, std::mem::size_of::<INPUT>() as i32);
    }
}

#[cfg(windows)]
static MAIN_VISIBLE: AtomicBool = AtomicBool::new(true);
#[cfg(windows)]
static APP_HANDLE: Mutex<Option<tauri::AppHandle>> = Mutex::new(None);

/// setup 时记录 AppHandle；主窗口显隐巡检更新可见性。
pub fn track_main_window(app: &tauri::AppHandle) {
    #[cfg(windows)]
    {
        use tauri::Manager;
        *APP_HANDLE.lock().unwrap_or_else(|p| p.into_inner()) = Some(app.clone());
        let handle = app.clone();
        std::thread::spawn(move || {
            loop {
                let visible = handle
                    .get_webview_window("main")
                    .and_then(|window| window.is_visible().ok())
                    .unwrap_or(true);
                MAIN_VISIBLE.store(visible, Ordering::Relaxed);
                std::thread::sleep(std::time::Duration::from_millis(200));
            }
        });
    }
    #[cfg(not(windows))]
    {
        let _ = app;
    }
}
