mod audio_convert;
mod bilibili;
mod clipboard;
mod desktop_lyrics;
mod diagnostics;
mod downloads;
mod global_hotkey;
mod island;
mod local_media;
mod online_lyrics;
mod session_crypto;
mod storage;
mod updater;
mod user_data;
mod window_shell;

use tauri::Manager;

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct AppMeta {
    name: String,
    version: String,
}

fn window_state_flags() -> tauri_plugin_window_state::StateFlags {
    use tauri_plugin_window_state::StateFlags;
    StateFlags::POSITION | StateFlags::SIZE | StateFlags::MAXIMIZED
}

#[tauri::command]
fn app_meta(app: tauri::AppHandle) -> AppMeta {
    let package = app.package_info();
    AppMeta {
        name: package.name.clone(),
        version: package.version.to_string(),
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let mut context = tauri::generate_context!();
    storage::configure_install_directories(&mut context);
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _argv, _cwd| {
            island::show_main(app);
        }))
        .plugin(
            tauri_plugin_window_state::Builder::default()
                .with_filter(|label| label == "main")
                .with_state_flags(window_state_flags())
                .skip_initial_state("main")
                .build(),
        )
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .on_window_event(|window, event| {
            if window.label() == "main"
                && let tauri::WindowEvent::CloseRequested { api, .. } = event
            {
                // 最小化会创建并保留两个隐藏的灵动岛窗口；恢复后关闭主窗时，
                // 不能让它们继续撑着事件循环，否则窗口消失但后台进程还在。
                api.prevent_close();
                window.app_handle().exit(0);
            }
        })
        .setup(|app| {
            let cover_cache_dir = app.path().app_cache_dir()?.join("covers");
            let media =
                tauri::async_runtime::block_on(local_media::LocalMedia::start(cover_cache_dir))?;
            app.manage(media);
            let data_dir = app.path().app_data_dir()?;
            std::fs::create_dir_all(&data_dir)?;
            let bilibili = bilibili::BilibiliClient::new(data_dir.join("account-session.json"))
                .map_err(std::io::Error::other)?;
            app.manage(bilibili);
            app.manage(downloads::DownloadControl::default());
            downloads::cleanup_legacy_temporary_downloads(app.handle());
            if let Some(window) = app.get_webview_window("main") {
                window_shell::install(&window);
            }
            desktop_lyrics::install(app.handle());
            island::install(app.handle())?;
            global_hotkey::track_main_window(app.handle());
            // 主窗配置为先隐藏，window-state 在窗口就绪时恢复上次的位置、尺寸和最大化状态，
            // 随后再显示并聚焦，避免恢复前在默认居中位置闪一下。
            if let Some(window) = app.get_webview_window("main") {
                app.run_on_main_thread(move || {
                    use tauri_plugin_window_state::WindowExt;
                    // 窗口创建回调里显示器列表可能尚未就绪，这一步要等事件循环启动后再做，
                    // 否则位置恢复会落空；恢复完再显示/聚焦，避免在默认居中处闪一下。
                    let _ = window.restore_state(window_state_flags());
                    let _ = window.show();
                    let _ = window.set_focus();
                })?;
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            app_meta,
            window_shell::start_window_drag,
            island::island_enter,
            island::island_leave,
            island::island_hover_enter,
            island::island_hover_leave,
            island::island_set_side,
            desktop_lyrics::desktop_lyrics_set_enabled,
            desktop_lyrics::desktop_lyrics_set_locked,
            desktop_lyrics::desktop_lyrics_set_position,
            desktop_lyrics::desktop_lyrics_set_size,
            desktop_lyrics::desktop_lyrics_status,
            global_hotkey::set_restore_hotkey,
            diagnostics::log_frontend_error,
            diagnostics::read_frontend_errors,
            diagnostics::get_log_location,
            diagnostics::export_diagnostics,
            diagnostics::open_log_folder,
            diagnostics::open_data_folder,
            user_data::read_user_data_file,
            user_data::write_user_data_file,
            user_data::write_user_data_auto_backup,
            local_media::covers::get_cover_cache_info,
            local_media::covers::clear_cover_cache,
            local_media::tracks::register_local_tracks,
            local_media::tracks::register_local_folder,
            local_media::tracks::register_dropped_local_paths,
            local_media::covers::cache_remote_image,
            local_media::covers::resolve_cached_cover,
            local_media::tracks::update_local_track_metadata,
            local_media::lyrics::read_local_lyrics,
            local_media::tracks::download_local_track,
            local_media::tracks::list_downloaded_tracks,
            downloads::open_download_folder,
            downloads::get_download_settings,
            downloads::set_download_directory,
            downloads::set_download_file_name_rule,
            downloads::set_download_delete_local_file,
            downloads::reveal_downloaded_track,
            downloads::remove_downloaded_track,
            downloads::clear_downloaded_tracks,
            downloads::remove_download_temporary,
            downloads::pause_download,
            downloads::cancel_download,
            downloads::find_downloaded_bilibili_track,
            bilibili::search::search_bilibili,
            bilibili::share::resolve_bilibili_share_url,
            clipboard::read_clipboard_text,
            bilibili::auth::get_bilibili_login_qr,
            bilibili::auth::poll_bilibili_login,
            bilibili::auth::get_bilibili_account,
            bilibili::auth::logout_bilibili,
            bilibili::playback::get_bilibili_parts,
            bilibili::playback::get_bilibili_playback,
            bilibili::playback::get_bilibili_video_source,
            bilibili::subtitles::get_bilibili_subtitles,
            bilibili::subtitles::get_bilibili_subtitle_lines,
            online_lyrics::search_online_lyrics,
            online_lyrics::fetch_online_lyrics,
            bilibili::download::download_bilibili_audio,
            bilibili::favorites::get_cached_bilibili_favorite_folders,
            bilibili::favorites::get_cached_bilibili_favorite_items,
            bilibili::favorites::get_bilibili_favorite_folders,
            bilibili::favorites::get_bilibili_favorite_items,
            bilibili::favorites::add_bilibili_favorite,
            bilibili::favorites::create_bilibili_favorite_folder,
            bilibili::favorites::delete_bilibili_favorite_folder,
            bilibili::favorites::remove_bilibili_favorite_items,
            updater::check_for_update,
            updater::install_update
        ])
        .run(context)
        .expect("error while running tauri application");
}
