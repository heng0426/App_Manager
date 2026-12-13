use tauri::{AppHandle, Manager};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, ShortcutState};

pub fn toggle_main_window(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let visible = window.is_visible().unwrap_or(false);
        let minimized = window.is_minimized().unwrap_or(false);
        let focused = window.is_focused().unwrap_or(false);
        if visible && !minimized && focused {
            let _ = window.hide();
        } else {
            let _ = window.unminimize();
            let _ = window.show();
            let _ = window.set_focus();
        }
    }
}

/// Applies the configured global shortcut, returning `Some(conflict_message)` if OS registration fails
/// (never crashes when another launcher owns Alt+Space).
pub fn apply_global_hotkey(app: &AppHandle, shortcut: &str) -> Option<String> {
    let gs = app.global_shortcut();
    let _ = gs.unregister_all();

    let trimmed = shortcut.trim();
    if trimmed.is_empty() {
        return None;
    }

    match gs.on_shortcut(trimmed, |app_handle, _shortcut, event| {
        if event.state() == ShortcutState::Pressed {
            toggle_main_window(app_handle);
        }
    }) {
        Ok(()) => None,
        Err(err) => Some(format!("快捷键 {trimmed} 注册失败（可能已被其他程序占用）: {err}")),
    }
}
