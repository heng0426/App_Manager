pub mod android_adb;
pub mod android_commands;
pub mod android_discovery;
pub mod autostart_mgr;
pub mod commands;
pub mod discovery;
pub mod git_build;
pub mod heng_backup;
pub mod hotkey;
pub mod icon_extractor;
pub mod models;
pub mod paths;
pub mod probe;
pub mod process_mgr;
pub mod storage;
pub mod tray;

use crate::android_discovery::{discover_android_apps, merge_discovered_android_apps};
use crate::commands::{refresh_and_emit_dashboard, AppState};
use crate::discovery::{discover_tauri_apps, merge_discovered_apps};
use crate::hotkey::apply_global_hotkey;
use crate::models::{CloseBehavior, ThemeMode};
use crate::paths::{resolve_data_dir, resolve_heng_doc_root};
use crate::storage::{load_config, save_config};
use crate::tray::{init_tray, show_main_window};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};
use tauri::{Manager, WindowEvent};
use tauri_plugin_autostart::MacosLauncher;

#[cfg(target_os = "windows")]
fn refresh_windows_non_client_frame(window: &tauri::WebviewWindow) {
    use std::ffi::c_void;

    const SWP_NOSIZE: u32 = 0x0001;
    const SWP_NOMOVE: u32 = 0x0002;
    const SWP_NOZORDER: u32 = 0x0004;
    const SWP_NOACTIVATE: u32 = 0x0010;
    const SWP_FRAMECHANGED: u32 = 0x0020;

    const RDW_INVALIDATE: u32 = 0x0001;
    const RDW_UPDATENOW: u32 = 0x0100;
    const RDW_FRAME: u32 = 0x0400;

    #[link(name = "user32")]
    extern "system" {
        fn SetWindowPos(
            hwnd: *mut c_void,
            hwnd_insert_after: *mut c_void,
            x: i32,
            y: i32,
            cx: i32,
            cy: i32,
            uflags: u32,
        ) -> i32;
        fn RedrawWindow(
            hwnd: *mut c_void,
            lprc_update: *const c_void,
            hrgn_update: *mut c_void,
            flags: u32,
        ) -> i32;
    }

    if let Ok(hwnd) = window.hwnd() {
        unsafe {
            let raw = hwnd.0 as *mut c_void;
            SetWindowPos(
                raw,
                std::ptr::null_mut(),
                0,
                0,
                0,
                0,
                SWP_FRAMECHANGED | SWP_NOMOVE | SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE,
            );
            RedrawWindow(
                raw,
                std::ptr::null(),
                std::ptr::null_mut(),
                RDW_FRAME | RDW_INVALIDATE | RDW_UPDATENOW,
            );
        }
    }
}

#[cfg(not(target_os = "windows"))]
fn refresh_windows_non_client_frame(_window: &tauri::WebviewWindow) {}

pub fn apply_window_theme(app: &tauri::AppHandle, theme: ThemeMode) {
    if let Some(window) = app.get_webview_window("main") {
        let native_theme = match theme {
            ThemeMode::Light => Some(tauri::Theme::Light),
            ThemeMode::Dark => Some(tauri::Theme::Dark),
            ThemeMode::System => None,
        };
        let _ = window.set_theme(native_theme);
        refresh_windows_non_client_frame(&window);
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let heng_doc_root = resolve_heng_doc_root().expect("无法获取系统文档目录");
    let data_dir = resolve_data_dir().expect("无法解析 App Manager 数据目录");
    let mut initial_config = load_config(&data_dir).unwrap_or_default();

    // Auto-discover sibling Tauri & Android apps on startup without clobbering user customizations.
    let ws_root = PathBuf::from(&initial_config.settings.workspace_root);
    let deploy_root = PathBuf::from(&initial_config.settings.deploy_root);
    let discovered = discover_tauri_apps(&ws_root, &deploy_root, &heng_doc_root);
    let discovered_android = discover_android_apps(&ws_root, &deploy_root);
    let merged_tauri = merge_discovered_apps(&mut initial_config, discovered);
    let merged_android = merge_discovered_android_apps(&mut initial_config, discovered_android);
    if merged_tauri || merged_android || !paths::config_file_path(&data_dir).is_file() {
        let _ = save_config(&data_dir, &initial_config);
    }

    let initial_theme = initial_config.settings.theme;
    let initial_hotkey = initial_config.settings.global_hotkey.clone();
    let minimize_on_close = Arc::new(AtomicBool::new(
        initial_config.settings.close_behavior == CloseBehavior::MinimizeToTray,
    ));
    let start_minimized = std::env::args().any(|a| a == "--minimized" || a == "--silent");

    let app_state = AppState::new(
        initial_config,
        data_dir,
        heng_doc_root,
        minimize_on_close.clone(),
    );

    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            show_main_window(app);
        }))
        .plugin(tauri_plugin_autostart::init(
            MacosLauncher::LaunchAgent,
            Some(vec!["--minimized"]),
        ))
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .manage(app_state)
        .setup(move |app| {
            let handle = app.handle().clone();
            apply_window_theme(&handle, initial_theme);

            // Register global shortcut gracefully (never panic on Alt+Space conflict).
            let conflict = apply_global_hotkey(&handle, &initial_hotkey);
            {
                let state = handle.state::<AppState>();
                *state.hotkey_conflict.write().unwrap() = conflict;
            }

            // Initialize system tray with initial snapshot.
            let init_snap = handle.state::<AppState>().build_snapshot(true);
            let _ = init_tray(&handle, &init_snap);

            if !start_minimized {
                if let Some(window) = app.get_webview_window("main") {
                    let _ = window.show();
                    let _ = window.set_focus();
                }
            }

            // Adaptive background poller: 1.5s when main window is visible, 5s when hidden in tray.
            let poll_handle = handle.clone();
            tauri::async_runtime::spawn(async move {
                let mut tick_count: u64 = 0;
                let mut last_workspace_scan = Instant::now();
                let mut was_visible = !start_minimized;
                loop {
                    let visible = poll_handle
                        .get_webview_window("main")
                        .and_then(|w| w.is_visible().ok())
                        .unwrap_or(false);
                    let delay = if visible {
                        Duration::from_millis(1500)
                    } else {
                        Duration::from_secs(5)
                    };
                    tokio::time::sleep(delay).await;
                    tick_count = tick_count.wrapping_add(1);

                    // Auto-discover newly created Tauri projects while running:
                    // every ~15s while visible, ~60s in tray, or immediately upon waking from tray (>=5s since last scan).
                    let elapsed = last_workspace_scan.elapsed();
                    let should_scan_workspace = (visible && elapsed >= Duration::from_secs(15))
                        || (!was_visible && visible && elapsed >= Duration::from_secs(5))
                        || (!visible && elapsed >= Duration::from_secs(60));
                    was_visible = visible;

                    if should_scan_workspace {
                        last_workspace_scan = Instant::now();
                        let scan_handle = poll_handle.clone();
                        let _ = tokio::task::spawn_blocking(move || {
                            if let Some(st) = scan_handle.try_state::<AppState>() {
                                let _ = st.sync_discovered_apps();
                            }
                        })
                        .await;
                    }

                    // Refresh Git/mtime cache roughly every ~30s while visible so external commits show up automatically.
                    if visible && tick_count % 20 == 0 {
                        if let Some(st) = poll_handle.try_state::<AppState>() {
                            st.invalidate_git_cache();
                        }
                    }
                    let _ = refresh_and_emit_dashboard(&poll_handle).await;
                }
            });

            Ok(())
        })
        .on_window_event(move |window, event| {
            if let WindowEvent::CloseRequested { api, .. } = event {
                if minimize_on_close.load(Ordering::SeqCst) {
                    api.prevent_close();
                    let _ = window.hide();
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            commands::get_dashboard,
            commands::rescan_workspace,
            commands::get_quick_import_candidates,
            commands::add_manual_app,
            commands::update_app,
            commands::remove_app,
            commands::restore_hidden_apps,
            commands::reorder_apps,
            commands::launch_or_focus_app,
            commands::hide_app_window,
            commands::close_app,
            commands::force_kill_app,
            commands::close_apps_batch,
            commands::deploy_app_now,
            commands::mark_app_up_to_date,
            commands::deploy_all_built,
            commands::start_build_and_deploy,
            commands::cancel_build,
            commands::launch_paired_apps,
            commands::close_paired_apps,
            commands::start_paired_build,
            commands::inspect_git_changes,
            commands::commit_git_changes,
            commands::save_group,
            commands::delete_group,
            commands::launch_group,
            commands::close_group,
            commands::toggle_app_autostart,
            commands::update_settings,
            commands::list_heng_docs,
            commands::export_heng_docs,
            commands::inspect_heng_backup,
            commands::restore_heng_backup,
            commands::open_path_in_explorer,
            commands::open_external_url,
            android_commands::get_android_dashboard,
            android_commands::select_android_device,
            android_commands::adb_connect_wifi,
            android_commands::adb_pair_wifi,
            android_commands::adb_disconnect_wifi,
            android_commands::adb_enable_usb_wifi,
            android_commands::inspect_android_apk,
            android_commands::add_android_project,
            android_commands::add_android_apk,
            android_commands::update_android_app,
            android_commands::remove_android_app,
            android_commands::reorder_android_apps,
            android_commands::mark_android_app_up_to_date,
            android_commands::start_android_build,
            android_commands::install_android_app,
            android_commands::install_adhoc_apk,
            android_commands::launch_android_app_cmd,
            android_commands::force_stop_android_app_cmd,
            android_commands::uninstall_android_app_cmd,
            android_commands::clear_android_app_data_cmd,
            android_commands::capture_android_crash_log_cmd,
        ])
        .run(tauri::generate_context!())
        .expect("error while running App Manager");
}
