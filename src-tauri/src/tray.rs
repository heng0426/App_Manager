use crate::commands::{
    close_app_internal, launch_or_focus_app_internal, refresh_and_emit_dashboard, AppState,
};
use crate::models::{DashboardSnapshot, RunState};
use tauri::{
    image::Image,
    menu::{Menu, MenuBuilder, MenuItem, SubmenuBuilder},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    AppHandle, Manager,
};

pub const TRAY_ID: &str = "app-manager-tray";
const MENU_SHOW: &str = "tray_show";
const MENU_REFRESH: &str = "tray_refresh";
const MENU_QUIT: &str = "tray_quit";
const OPEN_PREFIX: &str = "tray_open:";
const CLOSE_PREFIX: &str = "tray_close:";

pub fn show_main_window(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
    }
}

pub fn build_tray_menu(
    app: &AppHandle,
    snapshot: &DashboardSnapshot,
) -> tauri::Result<(Menu<tauri::Wry>, String)> {
    let total = snapshot.apps.len();
    let running = snapshot
        .apps
        .iter()
        .filter(|a| a.runtime.state != RunState::Stopped)
        .count();

    let summary_text = format!("运行中 {running} / 共 {total} 个应用");
    let tooltip = format!("App Manager — {summary_text}");
    let status_item = MenuItem::with_id(app, "tray_status", &summary_text, false, None::<&str>)?;

    let mut open_sub = SubmenuBuilder::new(app, "应用启停 / 唤醒");
    if snapshot.apps.is_empty() {
        let empty = MenuItem::with_id(app, "tray_empty", "暂无纳管应用", false, None::<&str>)?;
        open_sub = open_sub.item(&empty);
    } else {
        for item in &snapshot.apps {
            let dot = match item.runtime.state {
                RunState::RunningForeground => "● ",
                RunState::RunningTray => "◐ ",
                RunState::Stopped => "○ ",
            };
            let suffix = match item.runtime.state {
                RunState::RunningForeground => "（置顶）",
                RunState::RunningTray => "（托盘 · 唤醒）",
                RunState::Stopped => "（启动）",
            };
            let label = format!("{dot}{}{suffix}", item.app.name);
            let mi = MenuItem::with_id(
                app,
                format!("{OPEN_PREFIX}{}", item.app.id),
                label,
                true,
                None::<&str>,
            )?;
            open_sub = open_sub.item(&mi);
        }
    }
    let open_submenu = open_sub.build()?;

    let mut builder = MenuBuilder::new(app)
        .item(&status_item)
        .separator()
        .item(&open_submenu);

    let running_apps: Vec<_> = snapshot
        .apps
        .iter()
        .filter(|a| a.runtime.state != RunState::Stopped)
        .collect();

    if !running_apps.is_empty() {
        let mut close_sub = SubmenuBuilder::new(app, "关闭运行中应用");
        for item in running_apps {
            let mi = MenuItem::with_id(
                app,
                format!("{CLOSE_PREFIX}{}", item.app.id),
                format!("关闭 {}", item.app.name),
                true,
                None::<&str>,
            )?;
            close_sub = close_sub.item(&mi);
        }
        let close_submenu = close_sub.build()?;
        builder = builder.item(&close_submenu);
    }

    let menu = builder
        .text(MENU_REFRESH, "立即刷新状态")
        .separator()
        .text(MENU_SHOW, "显示主窗口")
        .text(MENU_QUIT, "彻底退出")
        .build()?;

    Ok((menu, tooltip))
}

pub fn init_tray(app: &AppHandle, snapshot: &DashboardSnapshot) -> tauri::Result<()> {
    let icon = Image::from_bytes(include_bytes!("../icons/32x32.png"))?;
    let (menu, tooltip) = build_tray_menu(app, snapshot)?;

    TrayIconBuilder::with_id(TRAY_ID)
        .icon(icon)
        .tooltip(&tooltip)
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_tray_icon_event(|tray, event| match event {
            TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            }
            | TrayIconEvent::DoubleClick {
                button: MouseButton::Left,
                ..
            } => {
                show_main_window(tray.app_handle());
            }
            _ => {}
        })
        .on_menu_event(|app, event| {
            let id = event.id().as_ref().to_string();
            if id == MENU_SHOW {
                show_main_window(app);
            } else if id == MENU_QUIT {
                app.exit(0);
            } else if id == MENU_REFRESH {
                let handle = app.clone();
                tauri::async_runtime::spawn(async move {
                    if let Some(state) = handle.try_state::<AppState>() {
                        state.invalidate_git_cache();
                    }
                    refresh_and_emit_dashboard(&handle).await;
                });
            } else if let Some(app_id) = id.strip_prefix(OPEN_PREFIX) {
                let handle = app.clone();
                let target_id = app_id.to_string();
                tauri::async_runtime::spawn(async move {
                    let _ = launch_or_focus_app_internal(&handle, &target_id, false).await;
                });
            } else if let Some(app_id) = id.strip_prefix(CLOSE_PREFIX) {
                let handle = app.clone();
                let target_id = app_id.to_string();
                tauri::async_runtime::spawn(async move {
                    let _ = close_app_internal(&handle, &target_id).await;
                });
            }
        })
        .build(app)?;

    Ok(())
}

pub fn refresh_tray(app: &AppHandle, snapshot: &DashboardSnapshot) {
    if let Some(tray) = app.tray_by_id(TRAY_ID) {
        if let Ok((menu, tooltip)) = build_tray_menu(app, snapshot) {
            let _ = tray.set_menu(Some(menu));
            let _ = tray.set_tooltip(Some(tooltip));
        }
    }
}
