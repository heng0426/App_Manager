use crate::discovery::resolve_effective_exe_path;
use crate::models::{ManagedApp, RunState, RuntimeInfo};
use crate::paths::normalize_path_key;
use std::collections::HashMap;
use std::path::Path;
use std::process::Command;
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use sysinfo::{ProcessRefreshKind, ProcessesToUpdate, System, UpdateKind};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum CloseOutcome {
    AlreadyStopped,
    GracefulExited,
    TrayTerminated,
    StillRunning,
}

pub fn candidate_exe_keys(app: &ManagedApp) -> (Vec<String>, Option<String>) {
    let mut path_keys = Vec::new();
    for p in [
        app.custom_exe.as_deref(),
        app.deployed_exe.as_deref(),
        app.build_output_exe.as_deref(),
    ]
    .into_iter()
    .flatten()
    {
        let trimmed = p.trim();
        if !trimmed.is_empty() {
            let key = normalize_path_key(trimmed);
            if !path_keys.contains(&key) {
                path_keys.push(key);
            }
        }
    }

    let file_name = path_keys
        .first()
        .and_then(|k| Path::new(k).file_name())
        .and_then(|n| n.to_str())
        .map(|s| s.to_lowercase());

    (path_keys, file_name)
}

pub fn collect_runtime_map(sys: &mut System, apps: &[ManagedApp]) -> HashMap<String, RuntimeInfo> {
    sys.refresh_processes_specifics(
        ProcessesToUpdate::All,
        true,
        ProcessRefreshKind::nothing()
            .with_memory()
            .with_exe(UpdateKind::OnlyIfNotSet),
    );

    let now_secs = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);

    let self_pid = std::process::id();

    // Snapshot minimal process records once for fast matching across all managed apps.
    struct ProcRec {
        pid: u32,
        exe_key: String,
        exe_raw: String,
        file_name: String,
        memory: u64,
        start_time: u64,
    }

    let mut procs = Vec::new();
    for (pid, proc_info) in sys.processes() {
        let pid_u32 = pid.as_u32();
        if pid_u32 == self_pid {
            continue;
        }
        let exe_raw = proc_info
            .exe()
            .map(|p| p.to_string_lossy().to_string())
            .unwrap_or_default();
        let exe_key = normalize_path_key(&exe_raw);
        let file_name = proc_info.name().to_string_lossy().to_lowercase();
        procs.push(ProcRec {
            pid: pid_u32,
            exe_key,
            exe_raw,
            file_name,
            memory: proc_info.memory(),
            start_time: proc_info.start_time(),
        });
    }

    let mut result = HashMap::with_capacity(apps.len());
    for app in apps {
        let (keys, expected_file_name) = candidate_exe_keys(app);
        let deployed_key = app
            .deployed_exe
            .as_deref()
            .filter(|s| !s.trim().is_empty())
            .map(normalize_path_key);

        let mut matched: Vec<&ProcRec> = procs
            .iter()
            .filter(|p| !p.exe_key.is_empty() && keys.contains(&p.exe_key))
            .collect();

        // Fallback to exact executable filename only when full path match found nothing.
        if matched.is_empty() {
            if let Some(ref fname) = expected_file_name {
                if fname != "appmanager.exe" {
                    matched = procs.iter().filter(|p| p.file_name == *fname).collect();
                }
            }
        }

        if matched.is_empty() {
            result.insert(app.id.clone(), RuntimeInfo::default());
            continue;
        }

        let pids: Vec<u32> = matched.iter().map(|p| p.pid).collect();
        let memory_bytes: u64 = matched.iter().map(|p| p.memory).sum();
        let earliest_start = matched
            .iter()
            .map(|p| p.start_time)
            .filter(|&t| t > 0)
            .min();
        let uptime_secs = earliest_start.map(|t| now_secs.saturating_sub(t));
        let running_exe_path = matched
            .iter()
            .find(|p| !p.exe_raw.is_empty())
            .map(|p| p.exe_raw.clone());

        let running_from_non_deployed = match (&deployed_key, &running_exe_path) {
            (Some(dk), Some(actual)) => {
                app.custom_exe.as_deref().unwrap_or("").trim().is_empty()
                    && Path::new(app.deployed_exe.as_deref().unwrap_or("")).is_file()
                    && normalize_path_key(actual) != *dk
            }
            _ => false,
        };

        let has_visible = has_visible_top_window(&pids);
        let state = if has_visible {
            RunState::RunningForeground
        } else {
            RunState::RunningTray
        };

        result.insert(
            app.id.clone(),
            RuntimeInfo {
                state,
                pids,
                memory_bytes,
                uptime_secs,
                running_exe_path,
                running_from_non_deployed,
            },
        );
    }

    result
}

pub fn launch_app(app: &ManagedApp, silent: bool) -> Result<(), String> {
    let exe_str = resolve_effective_exe_path(app)
        .ok_or_else(|| format!("{} 尚未配置可执行文件路径", app.name))?;
    let exe_path = Path::new(&exe_str);
    if !exe_path.is_file() {
        return Err(format!(
            "可执行文件不存在: {}（请先构建或检查路径）",
            exe_path.display()
        ));
    }

    let mut cmd = Command::new(exe_path);
    if silent {
        if !app.silent_args.is_empty() {
            cmd.args(&app.silent_args);
        } else if !app.launch_args.is_empty() {
            cmd.args(&app.launch_args);
        }
    } else if !app.launch_args.is_empty() {
        cmd.args(&app.launch_args);
    }

    if let Some(wd) = app
        .working_dir
        .as_deref()
        .filter(|s| !s.trim().is_empty())
        .map(Path::new)
        .filter(|p| p.is_dir())
    {
        cmd.current_dir(wd);
    } else if let Some(parent) = exe_path.parent() {
        cmd.current_dir(parent);
    }

    cmd.spawn()
        .map_err(|e| format!("启动 {} 失败: {e}", app.name))?;
    Ok(())
}

pub async fn close_app_smart(pids: &[u32], tray_resident: bool) -> Result<CloseOutcome, String> {
    if pids.is_empty() {
        return Ok(CloseOutcome::AlreadyStopped);
    }

    let _ = send_wm_close_to_pids(pids);

    // Wait up to 2000ms for graceful exit.
    for _ in 0..20 {
        tokio::time::sleep(Duration::from_millis(100)).await;
        if pids.iter().all(|&pid| !is_pid_alive(pid)) {
            return Ok(CloseOutcome::GracefulExited);
        }
    }

    if tray_resident {
        let remaining: Vec<u32> = pids.iter().copied().filter(|&p| is_pid_alive(p)).collect();
        if remaining.is_empty() {
            return Ok(CloseOutcome::GracefulExited);
        }
        force_kill_pids(&remaining)?;
        for _ in 0..10 {
            tokio::time::sleep(Duration::from_millis(50)).await;
            if remaining.iter().all(|&pid| !is_pid_alive(pid)) {
                break;
            }
        }
        return Ok(CloseOutcome::TrayTerminated);
    }

    Ok(CloseOutcome::StillRunning)
}

pub fn wait_until_exited(pids: &[u32], timeout_ms: u64) -> bool {
    let steps = (timeout_ms / 50).max(1);
    for _ in 0..steps {
        if pids.iter().all(|&pid| !is_pid_alive(pid)) {
            return true;
        }
        std::thread::sleep(Duration::from_millis(50));
    }
    pids.iter().all(|&pid| !is_pid_alive(pid))
}

#[cfg(windows)]
mod win {
    use windows::core::BOOL;
    use windows::Win32::Foundation::{CloseHandle, HWND, LPARAM, RECT, WPARAM};
    use windows::Win32::System::Threading::{
        GetExitCodeProcess, OpenProcess, TerminateProcess, PROCESS_QUERY_LIMITED_INFORMATION,
        PROCESS_TERMINATE,
    };
    use windows::Win32::UI::WindowsAndMessaging::{
        EnumWindows, GetClassNameW, GetWindow, GetWindowLongPtrW, GetWindowRect,
        GetWindowTextLengthW, GetWindowThreadProcessId, IsIconic, IsWindowVisible, PostMessageW,
        SetForegroundWindow, SetWindowPos, ShowWindow, GWL_EXSTYLE, GWL_STYLE, GW_OWNER,
        HWND_NOTOPMOST, HWND_TOPMOST, SWP_NOMOVE, SWP_NOSIZE, SWP_SHOWWINDOW, SW_MINIMIZE,
        SW_RESTORE, SW_SHOW, WM_CLOSE, WM_LBUTTONUP, WS_CHILD, WS_EX_TOOLWINDOW,
        WS_OVERLAPPEDWINDOW, WS_POPUP,
    };

    const STILL_ACTIVE: u32 = 259;
    /// Callback message ID used by Tauri's `tray-icon` crate on Windows (`tray_icon_app`).
    const WM_USER_TRAYICON: u32 = 6002;

    #[derive(Clone, Copy)]
    struct WindowHit {
        hwnd: HWND,
        visible: bool,
        has_title: bool,
        has_area: bool,
        is_app_style: bool,
    }

    struct EnumCtx<'a> {
        pids: &'a [u32],
        hits: Vec<WindowHit>,
    }

    unsafe extern "system" fn enum_cb(hwnd: HWND, lparam: LPARAM) -> BOOL {
        let ctx = &mut *(lparam.0 as *mut EnumCtx);
        let mut pid = 0u32;
        GetWindowThreadProcessId(hwnd, Some(&mut pid));
        if !ctx.pids.contains(&pid) {
            return BOOL(1);
        }

        // Skip owned/child windows and tiny tool windows.
        let owner = GetWindow(hwnd, GW_OWNER).unwrap_or_default();
        if !owner.0.is_null() {
            return BOOL(1);
        }
        let style = GetWindowLongPtrW(hwnd, GWL_STYLE) as u32;
        if (style & WS_CHILD.0) != 0 {
            return BOOL(1);
        }
        let ex_style = GetWindowLongPtrW(hwnd, GWL_EXSTYLE) as u32;
        if (ex_style & WS_EX_TOOLWINDOW.0) != 0 {
            return BOOL(1);
        }

        let visible = IsWindowVisible(hwnd).as_bool();
        let title_len = GetWindowTextLengthW(hwnd);
        let mut rect = RECT::default();
        let has_area = GetWindowRect(hwnd, &mut rect).is_ok()
            && (rect.right - rect.left) > 40
            && (rect.bottom - rect.top) > 40;
        let is_app_style = (style & WS_OVERLAPPEDWINDOW.0) != 0 || (style & WS_POPUP.0) != 0;

        ctx.hits.push(WindowHit {
            hwnd,
            visible,
            has_title: title_len > 0,
            has_area,
            is_app_style,
        });
        BOOL(1)
    }

    fn find_windows(pids: &[u32]) -> Vec<WindowHit> {
        if pids.is_empty() {
            return Vec::new();
        }
        let mut ctx = EnumCtx {
            pids,
            hits: Vec::new(),
        };
        unsafe {
            let _ = EnumWindows(Some(enum_cb), LPARAM(&mut ctx as *mut EnumCtx as isize));
        }
        ctx.hits
    }

    pub fn has_visible_top_window(pids: &[u32]) -> bool {
        find_windows(pids)
            .iter()
            .any(|h| h.visible && (h.has_area || h.has_title))
    }

    struct TrayEnumCtx<'a> {
        pids: &'a [u32],
        tray_hwnds: Vec<HWND>,
    }

    unsafe extern "system" fn enum_tray_cb(hwnd: HWND, lparam: LPARAM) -> BOOL {
        let ctx = &mut *(lparam.0 as *mut TrayEnumCtx);
        let mut pid = 0u32;
        GetWindowThreadProcessId(hwnd, Some(&mut pid));
        if !ctx.pids.contains(&pid) {
            return BOOL(1);
        }
        let mut buf = [0u16; 64];
        let len = GetClassNameW(hwnd, &mut buf);
        if len > 0 {
            let cls = String::from_utf16_lossy(&buf[..len as usize]);
            if cls == "tray_icon_app" {
                ctx.tray_hwnds.push(hwnd);
            }
        }
        BOOL(1)
    }

    /// Triggers Tauri's native tray left-click callback (`tray_icon_app` + `WM_USER_TRAYICON` / `WM_LBUTTONUP`)
    /// so the target app calls its own `window.show()`, keeping `tao`'s internal `WindowFlags::VISIBLE` in sync
    /// (preventing external `ShowWindow(SW_SHOW)` from making the target's `×` hide button a no-op).
    pub fn wake_tauri_tray_icon(pids: &[u32]) -> bool {
        if pids.is_empty() {
            return false;
        }
        let mut ctx = TrayEnumCtx {
            pids,
            tray_hwnds: Vec::new(),
        };
        unsafe {
            let _ = EnumWindows(
                Some(enum_tray_cb),
                LPARAM(&mut ctx as *mut TrayEnumCtx as isize),
            );
            let mut posted = false;
            for hwnd in ctx.tray_hwnds {
                if PostMessageW(
                    Some(hwnd),
                    WM_USER_TRAYICON,
                    WPARAM(0),
                    LPARAM(WM_LBUTTONUP as isize),
                )
                .is_ok()
                {
                    posted = true;
                }
            }
            posted
        }
    }

    fn bring_hwnd_to_front(hwnd: HWND) {
        unsafe {
            if IsIconic(hwnd).as_bool() {
                let _ = ShowWindow(hwnd, SW_RESTORE);
            }
            let _ = SetWindowPos(
                hwnd,
                Some(HWND_TOPMOST),
                0,
                0,
                0,
                0,
                SWP_NOMOVE | SWP_NOSIZE | SWP_SHOWWINDOW,
            );
            let _ = SetWindowPos(
                hwnd,
                Some(HWND_NOTOPMOST),
                0,
                0,
                0,
                0,
                SWP_NOMOVE | SWP_NOSIZE | SWP_SHOWWINDOW,
            );
            let _ = SetForegroundWindow(hwnd);
        }
    }

    pub fn focus_visible_window(pids: &[u32]) -> Result<bool, String> {
        let hits = find_windows(pids);
        let Some(hit) = hits
            .iter()
            .find(|h| h.visible && h.has_area)
            .or_else(|| hits.iter().find(|h| h.visible && h.has_title))
        else {
            return Ok(false);
        };
        bring_hwnd_to_front(hit.hwnd);
        Ok(true)
    }

    pub fn focus_or_restore_app(pids: &[u32]) -> Result<bool, String> {
        if focus_visible_window(pids)? {
            return Ok(true);
        }
        let hits = find_windows(pids);
        let target = hits
            .iter()
            .find(|h| h.has_title && h.has_area)
            .or_else(|| hits.iter().find(|h| h.has_title && h.is_app_style))
            .or_else(|| hits.iter().find(|h| h.has_area));

        let Some(hit) = target else {
            return Ok(false);
        };

        unsafe {
            let _ = ShowWindow(hit.hwnd, SW_SHOW);
        }
        bring_hwnd_to_front(hit.hwnd);
        Ok(true)
    }

    pub fn hide_app_windows(pids: &[u32], tray_resident: bool) -> Result<bool, String> {
        let hits = find_windows(pids);
        let mut acted = false;
        unsafe {
            for hit in hits {
                if !hit.visible {
                    continue;
                }
                if tray_resident {
                    let _ = PostMessageW(Some(hit.hwnd), WM_CLOSE, WPARAM(0), LPARAM(0));
                } else {
                    let _ = ShowWindow(hit.hwnd, SW_MINIMIZE);
                }
                acted = true;
            }
        }
        Ok(acted)
    }

    pub fn send_wm_close_to_pids(pids: &[u32]) -> Result<bool, String> {
        let hits = find_windows(pids);
        let mut sent = false;
        unsafe {
            for hit in hits {
                if hit.has_area || hit.has_title {
                    let _ = PostMessageW(Some(hit.hwnd), WM_CLOSE, WPARAM(0), LPARAM(0));
                    sent = true;
                }
            }
        }
        Ok(sent)
    }

    pub fn is_pid_alive(pid: u32) -> bool {
        unsafe {
            let Ok(handle) = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid) else {
                return false;
            };
            let mut code = 0u32;
            let ok = GetExitCodeProcess(handle, &mut code).is_ok();
            let _ = CloseHandle(handle);
            ok && code == STILL_ACTIVE
        }
    }

    pub fn force_kill_pids(pids: &[u32]) -> Result<(), String> {
        let mut last_err = None;
        for &pid in pids {
            if !is_pid_alive(pid) {
                continue;
            }
            unsafe {
                match OpenProcess(PROCESS_TERMINATE, false, pid) {
                    Ok(handle) => {
                        let res = TerminateProcess(handle, 0);
                        let _ = CloseHandle(handle);
                        if let Err(e) = res {
                            last_err = Some(format!("终止进程 {pid} 失败: {e}"));
                        }
                    }
                    Err(e) => {
                        if is_pid_alive(pid) {
                            last_err = Some(format!("打开进程 {pid} 失败: {e}"));
                        }
                    }
                }
            }
        }
        if let Some(err) = last_err {
            Err(err)
        } else {
            Ok(())
        }
    }
}

#[cfg(not(windows))]
mod win {
    pub fn has_visible_top_window(_pids: &[u32]) -> bool {
        false
    }
    pub fn wake_tauri_tray_icon(_pids: &[u32]) -> bool {
        false
    }
    pub fn focus_visible_window(_pids: &[u32]) -> Result<bool, String> {
        Ok(false)
    }
    pub fn focus_or_restore_app(_pids: &[u32]) -> Result<bool, String> {
        Ok(false)
    }
    pub fn hide_app_windows(_pids: &[u32], _tray_resident: bool) -> Result<bool, String> {
        Ok(false)
    }
    pub fn send_wm_close_to_pids(_pids: &[u32]) -> Result<bool, String> {
        Ok(false)
    }
    pub fn is_pid_alive(_pid: u32) -> bool {
        false
    }
    pub fn force_kill_pids(_pids: &[u32]) -> Result<(), String> {
        Ok(())
    }
}

pub use win::{
    focus_or_restore_app, focus_visible_window, force_kill_pids, has_visible_top_window,
    hide_app_windows, is_pid_alive, send_wm_close_to_pids, wake_tauri_tray_icon,
};

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::{AppSourceKind, ServiceProbeConfig};

    #[test]
    fn collects_candidate_keys_deduped() {
        let app = ManagedApp {
            id: "tauri:GlaRelay".into(),
            name: "GlaRelay".into(),
            source_kind: AppSourceKind::DiscoveredTauri,
            repo_dir: None,
            build_dir: None,
            build_output_exe: Some(r"D:\Develop\Build\cargo-target\glarelay\release\GlaRelay.exe".into()),
            deployed_exe: Some(r"D:\Tools\HengApps\GlaRelay\GlaRelay.exe".into()),
            deployed_commit: None,
            custom_exe: None,
            build_command: None,
            launch_args: vec![],
            silent_args: vec!["--minimized".into()],
            working_dir: None,
            tray_resident: true,
            heng_doc_dir_name: Some("GlaRelay".into()),
            source_icon_path: None,
            probe: ServiceProbeConfig::default(),
            oss_app_id: None,
            hidden: false,
            order: 0,
        };
        let (keys, fname) = candidate_exe_keys(&app);
        assert_eq!(keys.len(), 2);
        assert_eq!(fname.as_deref(), Some("glarelay.exe"));
    }

    #[test]
    #[ignore]
    fn live_tray_wake_and_close_preserves_tao_hide_state() {
        let cases = [
            (
                "GlaRelay",
                r"D:\Develop\Build\cargo-target\glarelay\release\GlaRelay.exe",
                "--minimized",
            ),
            (
                "GameSave Manager",
                r"D:\Develop\Build\cargo-target\GameSave_Manager\release\gamesave-manager.exe",
                "--silent",
            ),
        ];

        for (label, exe, arg) in cases {
            if !Path::new(exe).is_file() {
                continue;
            }
            let mut child = Command::new(exe).arg(arg).spawn().expect("spawn app");
            let pid = child.id();

            // Wait for tray icon window to initialize (up to 4s)
            let mut tray_woke = false;
            for _ in 0..40 {
                std::thread::sleep(Duration::from_millis(100));
                if !has_visible_top_window(&[pid]) && wake_tauri_tray_icon(&[pid]) {
                    // Check if window became visible after tray click
                    for _ in 0..20 {
                        std::thread::sleep(Duration::from_millis(50));
                        if has_visible_top_window(&[pid]) {
                            tray_woke = true;
                            break;
                        }
                    }
                    if tray_woke {
                        break;
                    }
                }
            }

            println!("[{label}] pid={pid} tray_woke={tray_woke} visible_now={}", has_visible_top_window(&[pid]));

            // Now simulate clicking top-right × (WM_CLOSE -> Tauri CloseRequested -> window.hide())
            let _ = send_wm_close_to_pids(&[pid]);
            let mut hid_cleanly = false;
            for _ in 0..25 {
                std::thread::sleep(Duration::from_millis(80));
                if !has_visible_top_window(&[pid]) {
                    hid_cleanly = true;
                    break;
                }
            }
            println!("[{label}] after WM_CLOSE: hid_cleanly={hid_cleanly} alive={}", is_pid_alive(pid));

            let _ = force_kill_pids(&[pid]);
            let _ = child.wait();

            assert!(tray_woke, "{label} should wake cleanly via native tray_icon_app");
            assert!(hid_cleanly, "{label} should hide cleanly on WM_CLOSE after waking");
        }
    }
}
