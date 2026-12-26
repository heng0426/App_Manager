use crate::android_discovery::{
    compute_default_archive_apk_path, discover_android_apps, merge_discovered_android_apps,
    resolve_android_toolchain,
};
use crate::app_update::AppUpdateManager;
use crate::proxy::{self, ProxyMode};
use crate::autostart_mgr::{list_hkcu_run_entries, match_app_autostart, set_app_autostart};
use crate::discovery::{
    deploy_app_binary, detect_quick_import_candidates, discover_tauri_apps, merge_discovered_apps,
    resolve_build_dir, resolve_effective_exe_path,
};
use crate::git_build::{
    commit_and_optionally_push, current_head_commit, inspect_git_build_info_detailed,
    inspect_git_repo_status, resolve_clean_head_for_mark_paths, tauri_watch_paths, BuildRegistry,
    CREATE_NO_WINDOW,
};
use crate::heng_backup::{
    export_heng_doc_zip, inspect_backup_zip, list_heng_doc_summaries, restore_backup_zip,
};
use crate::hotkey::apply_global_hotkey;
use crate::icon_extractor::resolve_app_icon_data_url;
use crate::models::{
    AppConfig, AppGroup, AppSettings, AppSourceKind, BackupExportResult, BackupInspectResult,
    BatchActionReport, BuildLogEvent, BuildStage, BuildTaskSummary, CloseBehavior,
    DashboardSnapshot, GitBuildInfo, GitCommitResult, GitRepoStatus, HengDocSummary, ManagedApp,
    ManagedAppView, ManualAppInput, PairedBuildResult, QuickImportCandidate, RestoreResult,
    RunState, RuntimeInfo, UpdateAppInput,
};
use crate::paths::normalize_path_key;
use crate::probe::probe_app_service;
use crate::process_mgr::{
    close_app_smart, collect_runtime_map, focus_or_restore_app, focus_visible_window,
    force_kill_pids, has_visible_top_window, hide_app_windows, launch_app, wake_tauri_tray_icon,
    CloseOutcome,
};
use crate::storage::save_config;
use crate::tray::refresh_tray;
use crate::apply_window_theme;
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex, RwLock};
use sysinfo::System;
use tauri::{AppHandle, Emitter, Manager, State};
use tauri_plugin_autostart::ManagerExt as AutostartExt;
use tokio::io::{AsyncBufReadExt, BufReader};
use tokio::process::Command as AsyncCommand;
use uuid::Uuid;

pub const EVENT_DASHBOARD_UPDATED: &str = "dashboard-updated";
pub const EVENT_BUILD_LOG: &str = "build-log-event";

pub struct AppState {
    pub config: RwLock<AppConfig>,
    pub data_dir: PathBuf,
    pub heng_doc_root: PathBuf,
    pub minimize_on_close: Arc<AtomicBool>,
    pub hotkey_conflict: RwLock<Option<String>>,
    pub sys: Mutex<System>,
    pub git_cache: RwLock<HashMap<String, GitBuildInfo>>,
    pub icon_cache: RwLock<HashMap<String, Option<String>>>,
    pub android_icon_cache: RwLock<HashMap<String, Option<String>>>,
    pub builds: Arc<BuildRegistry>,
    pub last_tray_sig: Mutex<String>,
    pub android_selection_seq: AtomicU64,
    pub last_git_refresh_epoch_ms: AtomicU64,
    pub app_update: Arc<AppUpdateManager>,
}

impl AppState {
    pub fn new(
        config: AppConfig,
        data_dir: PathBuf,
        heng_doc_root: PathBuf,
        minimize_on_close: Arc<AtomicBool>,
        post_update_notice: Option<String>,
    ) -> Self {
        let last_checked = config.settings.update.last_checked_at;
        Self {
            config: RwLock::new(config),
            data_dir,
            heng_doc_root,
            minimize_on_close,
            hotkey_conflict: RwLock::new(None),
            sys: Mutex::new(System::new()),
            git_cache: RwLock::new(HashMap::new()),
            icon_cache: RwLock::new(HashMap::new()),
            android_icon_cache: RwLock::new(HashMap::new()),
            builds: Arc::new(BuildRegistry::default()),
            last_tray_sig: Mutex::new(String::new()),
            android_selection_seq: AtomicU64::new(0),
            last_git_refresh_epoch_ms: AtomicU64::new(0),
            app_update: Arc::new(AppUpdateManager::new(last_checked, post_update_notice)),
        }
    }

    pub fn next_android_selection_seq(&self) -> u64 {
        self.android_selection_seq.fetch_add(1, Ordering::SeqCst) + 1
    }

    pub fn current_android_selection_seq(&self) -> u64 {
        self.android_selection_seq.load(Ordering::SeqCst)
    }

    pub fn mark_git_refreshed(&self) {
        let now_ms = chrono::Utc::now().timestamp_millis().max(0) as u64;
        self.last_git_refresh_epoch_ms
            .store(now_ms, Ordering::Relaxed);
    }

    pub fn ms_since_last_git_refresh(&self) -> u64 {
        let now_ms = chrono::Utc::now().timestamp_millis().max(0) as u64;
        let prev = self.last_git_refresh_epoch_ms.load(Ordering::Relaxed);
        now_ms.saturating_sub(prev)
    }

    pub fn invalidate_git_cache(&self) {
        self.git_cache.write().unwrap().clear();
    }

    pub fn invalidate_app_caches(&self, app_id: &str) {
        self.git_cache.write().unwrap().remove(app_id);
        self.icon_cache.write().unwrap().remove(app_id);
    }

    pub fn build_snapshot(&self, refresh_git: bool) -> DashboardSnapshot {
        let cfg = self.config.read().unwrap().clone();
        let visible_apps: Vec<ManagedApp> = cfg
            .apps
            .iter()
            .filter(|a| !a.hidden)
            .cloned()
            .collect();

        let runtime_map = {
            let mut sys = self.sys.lock().unwrap();
            collect_runtime_map(&mut sys, &visible_apps)
        };

        let run_entries = list_hkcu_run_entries();
        let heng_docs = list_heng_doc_summaries(&self.heng_doc_root, &visible_apps);
        let heng_by_dir: HashMap<String, HengDocSummary> = heng_docs
            .into_iter()
            .map(|h| (h.dir_name.to_lowercase(), h))
            .collect();

        let mut git_map = self.git_cache.write().unwrap();
        let mut icon_map = self.icon_cache.write().unwrap();
        let mut verified_commits: Vec<(String, String)> = Vec::new();
        let mut inspected_any_git = false;

        let mut views = Vec::with_capacity(visible_apps.len());
        for mut app in visible_apps {
            let effective_exe_path = resolve_effective_exe_path(&app);
            let runtime = runtime_map.get(&app.id).cloned().unwrap_or_default();
            let is_running = runtime.state != RunState::Stopped;

            let git_build = if refresh_git || !git_map.contains_key(&app.id) {
                inspected_any_git = true;
                let (info, verified_commit) = inspect_git_build_info_detailed(&app);
                if let Some(commit) = verified_commit {
                    app.deployed_commit = Some(commit.clone());
                    verified_commits.push((app.id.clone(), commit));
                }
                git_map.insert(app.id.clone(), info.clone());
                info
            } else {
                git_map.get(&app.id).cloned().unwrap_or_default()
            };

            let icon_data_url = if let Some(cached) = icon_map.get(&app.id) {
                cached.clone()
            } else {
                let resolved = resolve_app_icon_data_url(
                    &self.data_dir,
                    effective_exe_path.as_deref(),
                    app.source_icon_path.as_deref(),
                );
                icon_map.insert(app.id.clone(), resolved.clone());
                resolved
            };

            let probe_status = probe_app_service(&app, &self.heng_doc_root, is_running);
            let autostart_entry_name = match_app_autostart(&app, &run_entries);
            let autostart_enabled = autostart_entry_name.is_some();

            let heng_doc = app
                .heng_doc_dir_name
                .as_deref()
                .and_then(|d| heng_by_dir.get(&d.to_lowercase()).cloned());

            let is_building = self.builds.is_app_building(&app.id);

            views.push(ManagedAppView {
                app,
                effective_exe_path,
                icon_data_url,
                runtime,
                git_build,
                probe_status,
                autostart_enabled,
                autostart_entry_name,
                heng_doc,
                is_building,
            });
        }

        drop(icon_map);
        drop(git_map);

        if inspected_any_git {
            self.mark_git_refreshed();
        }

        if !verified_commits.is_empty() {
            let mut changed = false;
            {
                let mut cfg_w = self.config.write().unwrap();
                for (id, commit) in &verified_commits {
                    if let Some(item) = cfg_w.apps.iter_mut().find(|a| a.id == *id) {
                        if item.deployed_commit.as_deref() != Some(commit.as_str()) {
                            item.deployed_commit = Some(commit.clone());
                            changed = true;
                        }
                    }
                }
            }
            if changed {
                let _ = self.persist_current_config();
            }
        }

        views.sort_by_key(|v| v.app.order);

        let android_app_count = cfg.android_apps.iter().filter(|a| !a.hidden).count();
        let android_toolchain = resolve_android_toolchain(&cfg.settings.android);

        DashboardSnapshot {
            app_version: env!("CARGO_PKG_VERSION").to_string(),
            settings: cfg.settings,
            apps: views,
            groups: cfg.groups,
            hotkey_conflict: self.hotkey_conflict.read().unwrap().clone(),
            active_builds: self.builds.list_tasks(),
            self_data_dir: self.data_dir.to_string_lossy().to_string(),
            heng_doc_root: self.heng_doc_root.to_string_lossy().to_string(),
            android_app_count,
            android_toolchain,
        }
    }

    pub fn runtime_map_now(&self) -> HashMap<String, RuntimeInfo> {
        let apps: Vec<ManagedApp> = self
            .config
            .read()
            .unwrap()
            .apps
            .iter()
            .filter(|a| !a.hidden)
            .cloned()
            .collect();
        let mut sys = self.sys.lock().unwrap();
        collect_runtime_map(&mut sys, &apps)
    }

    fn persist_current_config(&self) -> Result<(), String> {
        let cfg = self.config.read().unwrap().clone();
        save_config(&self.data_dir, &cfg)
    }

    pub fn persist_config_public(&self) -> Result<(), String> {
        self.persist_current_config()
    }

    pub fn sync_discovered_apps(&self) -> Result<bool, String> {
        let (ws_root, deploy_root) = {
            let cfg = self.config.read().unwrap();
            (
                PathBuf::from(&cfg.settings.workspace_root),
                PathBuf::from(&cfg.settings.deploy_root),
            )
        };
        let discovered = discover_tauri_apps(&ws_root, &deploy_root, &self.heng_doc_root);
        let discovered_android = discover_android_apps(&ws_root, &deploy_root);
        let changed = {
            let mut cfg = self.config.write().unwrap();
            let c1 = merge_discovered_apps(&mut cfg, discovered);
            let c2 = merge_discovered_android_apps(&mut cfg, discovered_android);
            c1 || c2
        };
        if changed {
            self.persist_current_config()?;
            self.invalidate_git_cache();
            self.icon_cache.write().unwrap().clear();
            self.android_icon_cache.write().unwrap().clear();
        }
        Ok(changed)
    }
}

fn tray_signature(snapshot: &DashboardSnapshot) -> String {
    snapshot
        .apps
        .iter()
        .map(|a| format!("{}:{:?}", a.app.id, a.runtime.state))
        .collect::<Vec<_>>()
        .join("|")
}

pub async fn refresh_and_emit_dashboard(app: &AppHandle) -> Option<DashboardSnapshot> {
    let state = app.try_state::<AppState>()?;
    let snapshot = {
        let handle = app.clone();
        tokio::task::spawn_blocking(move || {
            let st = handle.state::<AppState>();
            st.build_snapshot(false)
        })
        .await
        .ok()?
    };

    let sig = tray_signature(&snapshot);
    let tray_changed = {
        let mut last = state.last_tray_sig.lock().unwrap();
        if *last != sig {
            *last = sig;
            true
        } else {
            false
        }
    };
    if tray_changed {
        refresh_tray(app, &snapshot);
    }

    let _ = app.emit(EVENT_DASHBOARD_UPDATED, &snapshot);
    Some(snapshot)
}

#[tauri::command]
pub async fn get_dashboard(
    app: AppHandle,
    refresh_git: Option<bool>,
) -> Result<DashboardSnapshot, String> {
    let do_git = refresh_git.unwrap_or(false);
    let handle = app.clone();
    let snap = tokio::task::spawn_blocking(move || {
        let st = handle.state::<AppState>();
        if do_git {
            let _ = st.sync_discovered_apps();
        }
        st.build_snapshot(do_git)
    })
    .await
    .map_err(|e| format!("获取面板状态失败: {e}"))?;

    let state = app.state::<AppState>();
    let sig = tray_signature(&snap);
    {
        let mut last = state.last_tray_sig.lock().unwrap();
        if *last != sig {
            *last = sig;
            refresh_tray(&app, &snap);
        }
    }
    Ok(snap)
}

#[tauri::command]
pub async fn rescan_workspace(app: AppHandle) -> Result<DashboardSnapshot, String> {
    let handle = app.clone();
    let snap = tokio::task::spawn_blocking(move || -> Result<DashboardSnapshot, String> {
        let st = handle.state::<AppState>();
        st.sync_discovered_apps()?;
        st.invalidate_git_cache();
        st.icon_cache.write().unwrap().clear();
        Ok(st.build_snapshot(true))
    })
    .await
    .map_err(|e| format!("扫描工作区失败: {e}"))??;

    refresh_tray(&app, &snap);
    let _ = app.emit(EVENT_DASHBOARD_UPDATED, &snap);
    Ok(snap)
}

#[tauri::command]
pub fn get_quick_import_candidates(state: State<'_, AppState>) -> Vec<QuickImportCandidate> {
    let cfg = state.config.read().unwrap();
    detect_quick_import_candidates(Path::new(&cfg.settings.workspace_root), &cfg.apps)
}

#[tauri::command]
pub async fn add_manual_app(
    app: AppHandle,
    input: ManualAppInput,
) -> Result<DashboardSnapshot, String> {
    if input.name.trim().is_empty() {
        return Err("应用名称不能为空".to_string());
    }
    if input.exe_path.trim().is_empty() {
        return Err("可执行文件路径不能为空".to_string());
    }
    if !Path::new(input.exe_path.trim()).is_file() {
        return Err(format!("所选可执行文件不存在: {}", input.exe_path));
    }

    {
        let state = app.state::<AppState>();
        let mut cfg = state.config.write().unwrap();
        let next_order = cfg.apps.iter().map(|a| a.order).max().unwrap_or(-1) + 1;
        let new_app = ManagedApp {
            id: format!("manual:{}", Uuid::new_v4()),
            name: input.name.trim().to_string(),
            source_kind: AppSourceKind::Manual,
            repo_dir: input.repo_dir.filter(|s| !s.trim().is_empty()),
            build_dir: None,
            build_output_exe: None,
            deployed_exe: None,
            deployed_commit: None,
            custom_exe: Some(input.exe_path.trim().to_string()),
            build_command: None,
            launch_args: input.launch_args,
            silent_args: input.silent_args,
            working_dir: input.working_dir.filter(|s| !s.trim().is_empty()),
            tray_resident: input.tray_resident,
            heng_doc_dir_name: input.heng_doc_dir_name.filter(|s| !s.trim().is_empty()),
            source_icon_path: None,
            probe: input.probe,
            oss_app_id: None,
            hidden: false,
            order: next_order,
        };
        cfg.apps.push(new_app);
    }

    let state = app.state::<AppState>();
    state.persist_current_config()?;
    let snap = refresh_and_emit_dashboard(&app)
        .await
        .ok_or_else(|| "刷新面板失败".to_string())?;
    Ok(snap)
}

#[tauri::command]
pub async fn update_app(
    app: AppHandle,
    input: UpdateAppInput,
) -> Result<DashboardSnapshot, String> {
    {
        let state = app.state::<AppState>();
        let mut cfg = state.config.write().unwrap();
        let target = cfg
            .apps
            .iter_mut()
            .find(|a| a.id == input.id)
            .ok_or_else(|| "未找到目标应用".to_string())?;

        if input.name.trim().is_empty() {
            return Err("应用名称不能为空".to_string());
        }
        target.name = input.name.trim().to_string();
        target.custom_exe = input.custom_exe.filter(|s| !s.trim().is_empty());
        target.deployed_exe = input.deployed_exe.filter(|s| !s.trim().is_empty());
        target.repo_dir = input.repo_dir.filter(|s| !s.trim().is_empty());
        target.build_command = input.build_command.filter(|s| !s.trim().is_empty());
        target.launch_args = input.launch_args;
        target.silent_args = input.silent_args;
        target.working_dir = input.working_dir.filter(|s| !s.trim().is_empty());
        target.tray_resident = input.tray_resident;
        target.heng_doc_dir_name = input.heng_doc_dir_name.filter(|s| !s.trim().is_empty());
        target.probe = input.probe;
    }

    let state = app.state::<AppState>();
    state.invalidate_app_caches(&input.id);
    state.persist_current_config()?;
    refresh_and_emit_dashboard(&app)
        .await
        .ok_or_else(|| "刷新面板失败".to_string())
}

#[tauri::command]
pub async fn remove_app(app: AppHandle, app_id: String) -> Result<DashboardSnapshot, String> {
    {
        let state = app.state::<AppState>();
        let mut cfg = state.config.write().unwrap();
        if let Some(pos) = cfg.apps.iter().position(|a| a.id == app_id) {
            if cfg.apps[pos].source_kind == AppSourceKind::DiscoveredTauri {
                cfg.apps[pos].hidden = true;
            } else {
                cfg.apps.remove(pos);
            }
        }
        for group in &mut cfg.groups {
            group.app_ids.retain(|id| id != &app_id);
        }
    }
    let state = app.state::<AppState>();
    state.persist_current_config()?;
    refresh_and_emit_dashboard(&app)
        .await
        .ok_or_else(|| "刷新面板失败".to_string())
}

#[tauri::command]
pub async fn restore_hidden_apps(app: AppHandle) -> Result<DashboardSnapshot, String> {
    {
        let state = app.state::<AppState>();
        let mut cfg = state.config.write().unwrap();
        for item in &mut cfg.apps {
            item.hidden = false;
        }
        for item in &mut cfg.android_apps {
            item.hidden = false;
        }
    }
    let state = app.state::<AppState>();
    state.persist_current_config()?;
    let _ = crate::android_commands::emit_android_snapshot(&app, None).await;
    refresh_and_emit_dashboard(&app)
        .await
        .ok_or_else(|| "刷新面板失败".to_string())
}

#[tauri::command]
pub async fn reorder_apps(
    app: AppHandle,
    app_ids: Vec<String>,
) -> Result<DashboardSnapshot, String> {
    {
        let state = app.state::<AppState>();
        let mut cfg = state.config.write().unwrap();
        let mut rank: HashMap<&str, i32> = HashMap::with_capacity(app_ids.len());
        for (idx, id) in app_ids.iter().enumerate() {
            rank.insert(id.as_str(), idx as i32);
        }
        let tail_start = app_ids.len() as i32;
        let mut extra = 0i32;
        for item in &mut cfg.apps {
            if let Some(&pos) = rank.get(item.id.as_str()) {
                item.order = pos;
            } else {
                item.order = tail_start + extra;
                extra += 1;
            }
        }
        cfg.apps.sort_by_key(|a| a.order);
    }
    let state = app.state::<AppState>();
    state.persist_current_config()?;
    let snap = refresh_and_emit_dashboard(&app)
        .await
        .ok_or_else(|| "刷新面板失败".to_string())?;
    refresh_tray(&app, &snap);
    Ok(snap)
}

pub async fn launch_or_focus_app_internal(
    app: &AppHandle,
    app_id: &str,
    silent: bool,
) -> Result<String, String> {
    let target = {
        let state = app.state::<AppState>();
        let cfg = state.config.read().unwrap();
        cfg.apps
            .iter()
            .find(|a| a.id == app_id)
            .cloned()
            .ok_or_else(|| "未找到目标应用".to_string())?
    };

    let runtime = {
        let state = app.state::<AppState>();
        state
            .runtime_map_now()
            .remove(app_id)
            .unwrap_or_default()
    };

    if !runtime.pids.is_empty() {
        if silent {
            return Ok("already_running".to_string());
        }

        // 1. Already visible (or minimized to taskbar): restore/focus directly without desyncing tao VISIBLE flag.
        if has_visible_top_window(&runtime.pids) {
            let _ = focus_visible_window(&runtime.pids);
            let _ = refresh_and_emit_dashboard(app).await;
            return Ok("focused".to_string());
        }

        // 2. Hidden in tray: signal Tauri's native `tray_icon_app` left-click so the app calls its own `window.show()`.
        if wake_tauri_tray_icon(&runtime.pids) {
            for _ in 0..20 {
                tokio::time::sleep(std::time::Duration::from_millis(25)).await;
                if has_visible_top_window(&runtime.pids) {
                    let _ = focus_visible_window(&runtime.pids);
                    let _ = refresh_and_emit_dashboard(app).await;
                    return Ok("focused".to_string());
                }
            }
        }

        // 3. Fallback for non-Tauri tray apps (WPF/Win32) whose hidden window is managed natively.
        let focused = focus_or_restore_app(&runtime.pids)?;
        if focused {
            let _ = refresh_and_emit_dashboard(app).await;
            return Ok("focused".to_string());
        }

        // 4. Last resort (e.g. single-instance app without an open HWND): re-launch to trigger activation.
        launch_app(&target, false)?;
        tokio::time::sleep(std::time::Duration::from_millis(250)).await;
        let _ = refresh_and_emit_dashboard(app).await;
        return Ok("focused".to_string());
    }

    launch_app(&target, silent)?;
    tokio::time::sleep(std::time::Duration::from_millis(350)).await;
    let _ = refresh_and_emit_dashboard(app).await;
    Ok(if silent { "launched_silent" } else { "launched" }.to_string())
}

#[tauri::command]
pub async fn launch_or_focus_app(
    app: AppHandle,
    app_id: String,
    silent: Option<bool>,
) -> Result<String, String> {
    launch_or_focus_app_internal(&app, &app_id, silent.unwrap_or(false)).await
}

#[tauri::command]
pub async fn hide_app_window(app: AppHandle, app_id: String) -> Result<bool, String> {
    let (tray_resident, pids) = {
        let state = app.state::<AppState>();
        let tray = state
            .config
            .read()
            .unwrap()
            .apps
            .iter()
            .find(|a| a.id == app_id)
            .map(|a| a.tray_resident)
            .unwrap_or(false);
        let pids = state
            .runtime_map_now()
            .remove(&app_id)
            .map(|r| r.pids)
            .unwrap_or_default();
        (tray, pids)
    };
    let acted = hide_app_windows(&pids, tray_resident)?;
    tokio::time::sleep(std::time::Duration::from_millis(200)).await;
    let _ = refresh_and_emit_dashboard(&app).await;
    Ok(acted)
}

pub async fn close_app_internal(app: &AppHandle, app_id: &str) -> Result<String, String> {
    let (tray_resident, pids) = {
        let state = app.state::<AppState>();
        let tray = state
            .config
            .read()
            .unwrap()
            .apps
            .iter()
            .find(|a| a.id == app_id)
            .map(|a| a.tray_resident)
            .unwrap_or(false);
        let pids = state
            .runtime_map_now()
            .remove(app_id)
            .map(|r| r.pids)
            .unwrap_or_default();
        (tray, pids)
    };

    let outcome = close_app_smart(&pids, tray_resident).await?;
    let _ = refresh_and_emit_dashboard(app).await;

    let label = match outcome {
        CloseOutcome::AlreadyStopped => "already_stopped",
        CloseOutcome::GracefulExited => "graceful",
        CloseOutcome::TrayTerminated => "tray_terminated",
        CloseOutcome::StillRunning => "still_running",
    };
    Ok(label.to_string())
}

#[tauri::command]
pub async fn close_app(app: AppHandle, app_id: String) -> Result<String, String> {
    close_app_internal(&app, &app_id).await
}

#[tauri::command]
pub async fn force_kill_app(app: AppHandle, app_id: String) -> Result<(), String> {
    let pids = {
        let state = app.state::<AppState>();
        state
            .runtime_map_now()
            .remove(&app_id)
            .map(|r| r.pids)
            .unwrap_or_default()
    };
    force_kill_pids(&pids)?;
    tokio::time::sleep(std::time::Duration::from_millis(200)).await;
    let _ = refresh_and_emit_dashboard(&app).await;
    Ok(())
}

#[tauri::command]
pub async fn close_apps_batch(
    app: AppHandle,
    app_ids: Vec<String>,
) -> Result<BatchActionReport, String> {
    let mut succeeded = Vec::new();
    let mut failed = Vec::new();
    for id in app_ids {
        match close_app_internal(&app, &id).await {
            Ok(ref status) if status == "still_running" => {
                // In batch close (e.g. pre-restore), fallback force kill to unblock user.
                if force_kill_app(app.clone(), id.clone()).await.is_ok() {
                    succeeded.push(id);
                } else {
                    failed.push(id);
                }
            }
            Ok(_) => succeeded.push(id),
            Err(e) => failed.push(format!("{id}: {e}")),
        }
    }
    Ok(BatchActionReport { succeeded, failed })
}

#[tauri::command]
pub async fn deploy_app_now(app: AppHandle, app_id: String) -> Result<DashboardSnapshot, String> {
    let (target, deploy_root) = {
        let state = app.state::<AppState>();
        let cfg = state.config.read().unwrap();
        let target = cfg
            .apps
            .iter()
            .find(|a| a.id == app_id)
            .cloned()
            .ok_or_else(|| "未找到目标应用".to_string())?;
        (target, PathBuf::from(&cfg.settings.deploy_root))
    };

    // If running from deployed path, gracefully stop first then restart after copying.
    let runtime = {
        let state = app.state::<AppState>();
        state.runtime_map_now().remove(&app_id).unwrap_or_default()
    };
    let was_running = !runtime.pids.is_empty();
    let was_tray = runtime.state == RunState::RunningTray;

    if was_running {
        let _ = close_app_smart(&runtime.pids, true).await;
    }

    let dest = deploy_app_binary(&target, &deploy_root)?;
    let head_commit = target
        .repo_dir
        .as_deref()
        .and_then(|r| current_head_commit(Path::new(r)));
    {
        let state = app.state::<AppState>();
        let mut cfg = state.config.write().unwrap();
        if let Some(a) = cfg.apps.iter_mut().find(|a| a.id == app_id) {
            a.deployed_exe = Some(dest.to_string_lossy().to_string());
            if head_commit.is_some() {
                a.deployed_commit = head_commit;
            }
        }
    }
    {
        let state = app.state::<AppState>();
        state.invalidate_app_caches(&app_id);
        state.persist_current_config()?;
    }

    if was_running {
        let updated_target = {
            let state = app.state::<AppState>();
            let cfg = state.config.read().unwrap();
            cfg.apps.iter().find(|a| a.id == app_id).cloned()
        };
        if let Some(t) = updated_target {
            let _ = launch_app(&t, was_tray);
            tokio::time::sleep(std::time::Duration::from_millis(300)).await;
        }
    }

    refresh_and_emit_dashboard(&app)
        .await
        .ok_or_else(|| "刷新面板失败".to_string())
}

#[tauri::command]
pub async fn mark_app_up_to_date(
    app: AppHandle,
    app_id: String,
) -> Result<DashboardSnapshot, String> {
    let target = {
        let state = app.state::<AppState>();
        let cfg = state.config.read().unwrap();
        cfg.apps
            .iter()
            .find(|a| a.id == app_id)
            .cloned()
            .ok_or_else(|| "未找到目标应用".to_string())?
    };

    let has_binary = target
        .deployed_exe
        .as_deref()
        .map(|p| Path::new(p).is_file())
        .unwrap_or(false)
        || target
            .build_output_exe
            .as_deref()
            .map(|p| Path::new(p).is_file())
            .unwrap_or(false);
    if !has_binary {
        return Err("尚未找到已编译产物，无法标记为最新".to_string());
    }

    let repo_dir = target
        .repo_dir
        .clone()
        .filter(|s| Path::new(s).is_dir())
        .ok_or_else(|| "未关联有效的本地源码仓库".to_string())?;

    let scope_dir = resolve_build_dir(&target).map(|p| p.to_path_buf());
    let head_commit = tokio::task::spawn_blocking(move || {
        let repo_path = Path::new(&repo_dir);
        let project_path = scope_dir.as_deref().unwrap_or(repo_path);
        let watch_paths = tauri_watch_paths(project_path);
        resolve_clean_head_for_mark_paths(repo_path, scope_dir.as_deref(), &watch_paths)
    })
    .await
    .map_err(|e| format!("读取 Git 状态失败: {e}"))??;

    {
        let state = app.state::<AppState>();
        let mut cfg = state.config.write().unwrap();
        if let Some(a) = cfg.apps.iter_mut().find(|a| a.id == app_id) {
            a.deployed_commit = Some(head_commit);
        }
    }
    {
        let state = app.state::<AppState>();
        state.invalidate_app_caches(&app_id);
        state.persist_current_config()?;
    }

    refresh_and_emit_dashboard(&app)
        .await
        .ok_or_else(|| "刷新面板失败".to_string())
}

#[tauri::command]
pub async fn deploy_all_built(app: AppHandle) -> Result<BatchActionReport, String> {
    let candidates: Vec<String> = {
        let state = app.state::<AppState>();
        let cfg = state.config.read().unwrap();
        cfg.apps
            .iter()
            .filter(|a| {
                !a.hidden
                    && a.build_output_exe
                        .as_deref()
                        .map(|p| Path::new(p).is_file())
                        .unwrap_or(false)
            })
            .map(|a| a.id.clone())
            .collect()
    };

    let mut succeeded = Vec::new();
    let mut failed = Vec::new();
    for id in candidates {
        match deploy_app_now(app.clone(), id.clone()).await {
            Ok(_) => succeeded.push(id),
            Err(e) => failed.push(format!("{id}: {e}")),
        }
    }
    Ok(BatchActionReport { succeeded, failed })
}

#[tauri::command]
pub async fn start_build_and_deploy(
    app: AppHandle,
    app_id: String,
) -> Result<BuildTaskSummary, String> {
    let (target, deploy_root) = {
        let state = app.state::<AppState>();
        if state.builds.is_app_building(&app_id) {
            return Err("该应用正在构建中，请等待当前任务完成".to_string());
        }
        let cfg = state.config.read().unwrap();
        let target = cfg
            .apps
            .iter()
            .find(|a| a.id == app_id)
            .cloned()
            .ok_or_else(|| "未找到目标应用".to_string())?;
        (target, PathBuf::from(&cfg.settings.deploy_root))
    };

    let repo_dir = target
        .repo_dir
        .clone()
        .filter(|s| Path::new(s).is_dir())
        .ok_or_else(|| format!("{} 未关联有效的本地源码目录", target.name))?;

    let build_dir = resolve_build_dir(&target)
        .filter(|p| p.is_dir())
        .map(|p| p.to_string_lossy().to_string())
        .unwrap_or_else(|| repo_dir.clone());

    let build_cmd = target
        .build_command
        .clone()
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| "npm.cmd run tauri -- build --no-bundle".to_string());

    let runtime_before = {
        let state = app.state::<AppState>();
        state.runtime_map_now().remove(&app_id).unwrap_or_default()
    };
    let was_running = !runtime_before.pids.is_empty();
    let was_tray = runtime_before.state == RunState::RunningTray;

    let task = BuildTaskSummary {
        task_id: Uuid::new_v4().to_string(),
        app_id: target.id.clone(),
        app_name: target.name.clone(),
        stage: BuildStage::Queued,
        started_at: chrono::Utc::now().timestamp(),
        finished_at: None,
        was_running,
        error: None,
        logs: vec![format!("[App Manager] 准备构建 {} ({build_cmd})", target.name)],
    };

    {
        let state = app.state::<AppState>();
        state.builds.insert_task(task.clone());
    }

    let handle = app.clone();
    let task_id = task.task_id.clone();
    tauri::async_runtime::spawn(async move {
        run_build_pipeline(
            handle,
            task_id,
            target,
            repo_dir,
            build_dir,
            build_cmd,
            deploy_root,
            runtime_before.pids,
            was_running,
            was_tray,
        )
        .await;
    });

    let _ = refresh_and_emit_dashboard(&app).await;
    Ok(task)
}

#[allow(clippy::too_many_arguments)]
async fn run_build_pipeline(
    app: AppHandle,
    task_id: String,
    target: ManagedApp,
    repo_dir: String,
    build_dir: String,
    build_cmd: String,
    deploy_root: PathBuf,
    initial_pids: Vec<u32>,
    was_running: bool,
    was_tray: bool,
) {
    let emit = |stage: BuildStage, line: Option<String>, error: Option<String>| {
        let st = app.state::<AppState>();
        if let Some(ref l) = line {
            st.builds.append_log(&task_id, l.clone());
        }
        st.builds.update_stage(&task_id, stage, error.clone());
        let _ = app.emit(
            EVENT_BUILD_LOG,
            BuildLogEvent {
                task_id: task_id.clone(),
                app_id: target.id.clone(),
                stage,
                line,
                error,
            },
        );
    };

    // 1. Stop running instance to avoid Windows file lock (os error 5)
    if was_running && !initial_pids.is_empty() {
        emit(
            BuildStage::Stopping,
            Some(format!(
                "[Stage 1/4] 正在停止运行中的 {} (PID: {:?}) 以释放文件锁...",
                target.name, initial_pids
            )),
            None,
        );
        let _ = close_app_smart(&initial_pids, true).await;
    }

    if app.state::<AppState>().builds.is_cancelled(&task_id) {
        emit(
            BuildStage::Cancelled,
            Some("[App Manager] 构建已取消".to_string()),
            None,
        );
        let _ = refresh_and_emit_dashboard(&app).await;
        return;
    }

    // 2. Spawn build command and stream stdout + stderr
    emit(
        BuildStage::Building,
        Some(format!("[Stage 2/4] 执行构建命令: {build_cmd} (cwd: {build_dir})")),
        None,
    );

    let mut cmd = AsyncCommand::new("cmd");
    cmd.args(["/C", &build_cmd])
        .current_dir(&build_dir)
        .stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::piped());
    #[cfg(windows)]
    cmd.creation_flags(CREATE_NO_WINDOW);

    let mut child = match cmd.spawn() {
        Ok(c) => c,
        Err(e) => {
            emit(
                BuildStage::Failed,
                Some(format!("[ERROR] 启动构建进程失败: {e}")),
                Some(format!("启动构建进程失败: {e}")),
            );
            let _ = refresh_and_emit_dashboard(&app).await;
            return;
        }
    };

    if let Some(pid) = child.id() {
        app.state::<AppState>()
            .builds
            .set_child_pid(&task_id, Some(pid));
    }

    let stdout = child.stdout.take();
    let stderr = child.stderr.take();

    let (tx, mut rx) = tokio::sync::mpsc::unbounded_channel::<String>();

    if let Some(out) = stdout {
        let tx_out = tx.clone();
        tokio::spawn(async move {
            let mut reader = BufReader::new(out).lines();
            while let Ok(Some(line)) = reader.next_line().await {
                let _ = tx_out.send(line);
            }
        });
    }
    if let Some(err) = stderr {
        let tx_err = tx.clone();
        tokio::spawn(async move {
            let mut reader = BufReader::new(err).lines();
            while let Ok(Some(line)) = reader.next_line().await {
                let _ = tx_err.send(line);
            }
        });
    }
    drop(tx);

    while let Some(line) = rx.recv().await {
        emit(BuildStage::Building, Some(line), None);
    }

    let exit_status = child.wait().await;
    app.state::<AppState>().builds.set_child_pid(&task_id, None);

    if app.state::<AppState>().builds.is_cancelled(&task_id) {
        emit(
            BuildStage::Cancelled,
            Some("[App Manager] 构建已被用户取消".to_string()),
            None,
        );
        let _ = refresh_and_emit_dashboard(&app).await;
        return;
    }

    match exit_status {
        Ok(status) if status.success() => {}
        Ok(status) => {
            let msg = format!("构建失败，退出码: {}", status.code().unwrap_or(-1));
            emit(BuildStage::Failed, Some(format!("[ERROR] {msg}")), Some(msg));
            let _ = refresh_and_emit_dashboard(&app).await;
            return;
        }
        Err(e) => {
            let msg = format!("等待构建退出异常: {e}");
            emit(BuildStage::Failed, Some(format!("[ERROR] {msg}")), Some(msg));
            let _ = refresh_and_emit_dashboard(&app).await;
            return;
        }
    }

    // 3. Deploy updated exe to independent folder
    emit(
        BuildStage::Deploying,
        Some("[Stage 3/4] 正在部署最新 Release 可执行文件到独立运行目录...".to_string()),
        None,
    );

    let deployed_path = match deploy_app_binary(&target, &deploy_root) {
        Ok(dest) => {
            emit(
                BuildStage::Deploying,
                Some(format!("[OK] 已部署至 {}", dest.display())),
                None,
            );
            dest
        }
        Err(e) => {
            emit(BuildStage::Failed, Some(format!("[ERROR] {e}")), Some(e));
            let _ = refresh_and_emit_dashboard(&app).await;
            return;
        }
    };

    let head_commit = current_head_commit(Path::new(&repo_dir));
    let updated_app = {
        let st = app.state::<AppState>();
        let mut cfg = st.config.write().unwrap();
        if let Some(item) = cfg.apps.iter_mut().find(|a| a.id == target.id) {
            item.deployed_exe = Some(deployed_path.to_string_lossy().to_string());
            if head_commit.is_some() {
                item.deployed_commit = head_commit;
            }
        }
        let cloned = cfg.apps.iter().find(|a| a.id == target.id).cloned();
        drop(cfg);
        st.invalidate_app_caches(&target.id);
        let _ = st.persist_current_config();
        cloned
    };

    // 4. Restart if it was running before the build
    if was_running {
        emit(
            BuildStage::Restarting,
            Some(format!("[Stage 4/4] 构建前处于运行状态，正在自动重新拉起 {}...", target.name)),
            None,
        );
        if let Some(ref item) = updated_app {
            if let Err(e) = launch_app(item, was_tray) {
                emit(
                    BuildStage::Succeeded,
                    Some(format!("[WARN] 部署成功但自动重启失败: {e}")),
                    None,
                );
                let _ = refresh_and_emit_dashboard(&app).await;
                return;
            }
            tokio::time::sleep(std::time::Duration::from_millis(400)).await;
        }
    }

    emit(
        BuildStage::Succeeded,
        Some(format!("[DONE] {} 构建与部署全部完成", target.name)),
        None,
    );
    let _ = refresh_and_emit_dashboard(&app).await;
}

#[tauri::command]
pub fn cancel_build(state: State<'_, AppState>, task_id: String) -> Result<(), String> {
    state.builds.cancel_task(&task_id)
}

#[tauri::command]
pub async fn launch_paired_apps(
    app: AppHandle,
    windows_app_id: String,
    android_app_id: String,
    device_serial: Option<String>,
) -> Result<String, String> {
    let serial = crate::android_commands::resolve_online_adb_serial(&app, device_serial).await?;
    launch_or_focus_app_internal(&app, &windows_app_id, false).await?;
    crate::android_commands::launch_android_app_cmd(app.clone(), android_app_id, serial).await?;
    Ok("ok".to_string())
}

#[tauri::command]
pub async fn close_paired_apps(
    app: AppHandle,
    windows_app_id: String,
    android_app_id: String,
    device_serial: Option<String>,
) -> Result<String, String> {
    let win_res = close_app_internal(&app, &windows_app_id).await;
    let android_res = match crate::android_commands::resolve_online_adb_serial(&app, device_serial).await {
        Ok(serial) => {
            crate::android_commands::force_stop_android_app_cmd(app.clone(), android_app_id, serial)
                .await
        }
        Err(e) => Err(e),
    };

    match (win_res, android_res) {
        (Ok(ref status), Ok(())) if status == "still_running" => Ok("windows_still_running".to_string()),
        (Ok(_), Ok(())) => Ok("ok".to_string()),
        (Ok(ref status), Err(ae)) if status == "still_running" => {
            Err(format!("Windows 端未退出；Android 端停止失败: {ae}"))
        }
        (Ok(_), Err(_)) => Ok("windows_only".to_string()),
        (Err(we), Ok(())) => Err(format!("Android 端已停止，但 Windows 端关闭失败: {we}")),
        (Err(we), Err(ae)) => Err(format!("双端关闭失败：Windows ({we})；Android ({ae})")),
    }
}

#[tauri::command]
pub async fn start_paired_build(
    app: AppHandle,
    windows_app_id: String,
    android_app_id: String,
    install_android_after: bool,
    device_serial: Option<String>,
) -> Result<PairedBuildResult, String> {
    let mut tasks = Vec::new();
    let mut warnings = Vec::new();

    match start_build_and_deploy(app.clone(), windows_app_id).await {
        Ok(t) => tasks.push(t),
        Err(e) => warnings.push(format!("Windows 端: {e}")),
    }

    match crate::android_commands::start_android_build(
        app.clone(),
        android_app_id,
        install_android_after,
        device_serial,
    )
    .await
    {
        Ok(t) => tasks.push(t),
        Err(e) => warnings.push(format!("Android 端: {e}")),
    }

    if tasks.is_empty() {
        return Err(warnings.join("；"));
    }

    Ok(PairedBuildResult { tasks, warnings })
}

#[tauri::command]
pub async fn save_group(app: AppHandle, group: AppGroup) -> Result<DashboardSnapshot, String> {
    if group.name.trim().is_empty() {
        return Err("分组名称不能为空".to_string());
    }
    {
        let state = app.state::<AppState>();
        let mut cfg = state.config.write().unwrap();
        if let Some(existing) = cfg.groups.iter_mut().find(|g| g.id == group.id) {
            *existing = group;
        } else {
            let mut g = group;
            if g.id.trim().is_empty() {
                g.id = format!("group-{}", Uuid::new_v4());
            }
            cfg.groups.push(g);
        }
    }
    let state = app.state::<AppState>();
    state.persist_current_config()?;
    refresh_and_emit_dashboard(&app)
        .await
        .ok_or_else(|| "刷新面板失败".to_string())
}

#[tauri::command]
pub async fn delete_group(app: AppHandle, group_id: String) -> Result<DashboardSnapshot, String> {
    {
        let state = app.state::<AppState>();
        let mut cfg = state.config.write().unwrap();
        cfg.groups.retain(|g| g.id != group_id);
    }
    let state = app.state::<AppState>();
    state.persist_current_config()?;
    refresh_and_emit_dashboard(&app)
        .await
        .ok_or_else(|| "刷新面板失败".to_string())
}

#[tauri::command]
pub async fn launch_group(
    app: AppHandle,
    group_id: String,
) -> Result<BatchActionReport, String> {
    let (app_ids, launch_silent) = {
        let state = app.state::<AppState>();
        let cfg = state.config.read().unwrap();
        let g = cfg
            .groups
            .iter()
            .find(|g| g.id == group_id)
            .ok_or_else(|| "未找到指定分组".to_string())?;
        (g.app_ids.clone(), g.launch_silent)
    };

    let mut succeeded = Vec::new();
    let mut failed = Vec::new();
    for id in app_ids {
        match launch_or_focus_app_internal(&app, &id, launch_silent).await {
            Ok(_) => succeeded.push(id),
            Err(e) => failed.push(format!("{id}: {e}")),
        }
    }
    Ok(BatchActionReport { succeeded, failed })
}

#[tauri::command]
pub async fn close_group(app: AppHandle, group_id: String) -> Result<BatchActionReport, String> {
    let app_ids = {
        let state = app.state::<AppState>();
        let cfg = state.config.read().unwrap();
        let g = cfg
            .groups
            .iter()
            .find(|g| g.id == group_id)
            .ok_or_else(|| "未找到指定分组".to_string())?;
        g.app_ids.clone()
    };
    close_apps_batch(app, app_ids).await
}

#[tauri::command]
pub async fn toggle_app_autostart(
    app: AppHandle,
    app_id: String,
    enabled: bool,
) -> Result<DashboardSnapshot, String> {
    let target = {
        let state = app.state::<AppState>();
        let cfg = state.config.read().unwrap();
        cfg.apps
            .iter()
            .find(|a| a.id == app_id)
            .cloned()
            .ok_or_else(|| "未找到目标应用".to_string())?
    };

    set_app_autostart(&target, enabled)?;
    refresh_and_emit_dashboard(&app)
        .await
        .ok_or_else(|| "刷新面板失败".to_string())
}

#[tauri::command]
pub async fn update_settings(
    app: AppHandle,
    mut settings: AppSettings,
) -> Result<DashboardSnapshot, String> {
    if settings.proxy.mode == ProxyMode::Custom {
        let trimmed = settings.proxy.url.trim().to_string();
        if trimmed.is_empty() {
            return Err("请输入代理地址，或切换为系统代理 / 直连".to_string());
        }
        settings.proxy.url = proxy::validate_proxy_url(&trimmed)?;
    } else {
        settings.proxy.url = settings.proxy.url.trim().to_string();
    }
    let (ws_changed, deploy_changed, hotkey_changed, autostart_changed) = {
        let state = app.state::<AppState>();
        let mut cfg = state.config.write().unwrap();
        let ws_changed =
            normalize_path_key(&cfg.settings.workspace_root) != normalize_path_key(&settings.workspace_root);
        let deploy_changed =
            normalize_path_key(&cfg.settings.deploy_root) != normalize_path_key(&settings.deploy_root);
        let hotkey_changed = cfg.settings.global_hotkey != settings.global_hotkey;
        let autostart_changed = cfg.settings.autostart_enabled != settings.autostart_enabled;

        // Preserve backend-managed update metadata and Android wireless device state
        settings.update.skipped_version = cfg.settings.update.skipped_version.clone();
        settings.update.last_checked_at = cfg.settings.update.last_checked_at;
        settings.android.selected_device_serial = cfg.settings.android.selected_device_serial.clone();
        settings.android.recent_wifi_devices = cfg.settings.android.recent_wifi_devices.clone();
        cfg.settings = settings.clone();
        (ws_changed, deploy_changed, hotkey_changed, autostart_changed)
    };

    let state = app.state::<AppState>();
    state.minimize_on_close.store(
        settings.close_behavior == CloseBehavior::MinimizeToTray,
        Ordering::SeqCst,
    );
    apply_window_theme(&app, settings.theme);

    if hotkey_changed {
        let conflict = apply_global_hotkey(&app, &settings.global_hotkey);
        *state.hotkey_conflict.write().unwrap() = conflict;
    }

    if autostart_changed {
        let manager = app.autolaunch();
        let res = if settings.autostart_enabled {
            manager.enable()
        } else {
            manager.disable()
        };
        if let Err(e) = res {
            return Err(format!("更新 App Manager 开机自启失败: {e}"));
        }
    }

    if deploy_changed {
        let mut cfg = state.config.write().unwrap();
        let deploy_root = PathBuf::from(&settings.deploy_root);
        for item in &mut cfg.apps {
            if item.source_kind == AppSourceKind::DiscoveredTauri {
                if let Some(ref built) = item.build_output_exe {
                    if let Some(exe_name) = Path::new(built).file_name() {
                        let folder = item
                            .repo_dir
                            .as_deref()
                            .and_then(|r| Path::new(r).file_name())
                            .and_then(|n| n.to_str())
                            .unwrap_or(&item.name);
                        item.deployed_exe = Some(
                            deploy_root
                                .join(folder)
                                .join(exe_name)
                                .to_string_lossy()
                                .to_string(),
                        );
                    }
                }
            }
        }
        for item in &mut cfg.android_apps {
            if item.source_kind == crate::models::AndroidSourceKind::DiscoveredGradle {
                let folder = item
                    .repo_dir
                    .as_deref()
                    .and_then(|r| Path::new(r).file_name())
                    .and_then(|n| n.to_str())
                    .unwrap_or(&item.name);
                item.archived_apk_path =
                    compute_default_archive_apk_path(&deploy_root, folder, item.build_variant);
            }
        }
        state.invalidate_git_cache();
    }

    state.persist_current_config()?;

    if ws_changed {
        return rescan_workspace(app).await;
    }

    refresh_and_emit_dashboard(&app)
        .await
        .ok_or_else(|| "刷新面板失败".to_string())
}

#[tauri::command]
pub fn list_heng_docs(state: State<'_, AppState>) -> Vec<HengDocSummary> {
    let cfg = state.config.read().unwrap();
    list_heng_doc_summaries(&state.heng_doc_root, &cfg.apps)
}

#[tauri::command]
pub async fn export_heng_docs(
    app: AppHandle,
    dir_names: Vec<String>,
    include_internal_backups: bool,
    dest_zip: String,
) -> Result<BackupExportResult, String> {
    let heng_root = app.state::<AppState>().heng_doc_root.clone();
    tokio::task::spawn_blocking(move || {
        export_heng_doc_zip(
            &heng_root,
            &dir_names,
            include_internal_backups,
            Path::new(&dest_zip),
        )
    })
    .await
    .map_err(|e| format!("导出备份失败: {e}"))?
}

#[tauri::command]
pub async fn inspect_heng_backup(
    app: AppHandle,
    zip_path: String,
) -> Result<BackupInspectResult, String> {
    let handle = app.clone();
    tokio::task::spawn_blocking(move || {
        let state = handle.state::<AppState>();
        let apps = state.config.read().unwrap().apps.clone();
        let runtime_map = state.runtime_map_now();
        inspect_backup_zip(Path::new(&zip_path), &apps, &runtime_map)
    })
    .await
    .map_err(|e| format!("检查备份失败: {e}"))?
}

#[tauri::command]
pub async fn restore_heng_backup(
    app: AppHandle,
    zip_path: String,
    selected_dirs: Vec<String>,
) -> Result<RestoreResult, String> {
    let handle = app.clone();
    let res = tokio::task::spawn_blocking(move || {
        let state = handle.state::<AppState>();
        let apps = state.config.read().unwrap().apps.clone();
        let runtime_map = state.runtime_map_now();
        restore_backup_zip(
            &state.heng_doc_root,
            &state.data_dir,
            Path::new(&zip_path),
            &selected_dirs,
            &apps,
            &runtime_map,
        )
    })
    .await
    .map_err(|e| format!("恢复配置失败: {e}"))??;

    let _ = refresh_and_emit_dashboard(&app).await;
    Ok(res)
}

#[tauri::command]
pub async fn inspect_git_changes(
    state: State<'_, AppState>,
    app_id: String,
) -> Result<GitRepoStatus, String> {
    let repo_dir = {
        let cfg = state.config.read().unwrap();
        cfg.apps
            .iter()
            .find(|a| a.id == app_id)
            .and_then(|a| a.repo_dir.clone())
            .or_else(|| {
                cfg.android_apps
                    .iter()
                    .find(|a| a.id == app_id)
                    .and_then(|a| a.repo_dir.clone())
            })
            .filter(|s| !s.trim().is_empty())
            .ok_or_else(|| "该应用未配置源码仓库目录".to_string())?
    };

    tokio::task::spawn_blocking(move || inspect_git_repo_status(Path::new(&repo_dir)))
        .await
        .map_err(|e| format!("读取 Git 状态失败: {e}"))?
}

#[tauri::command]
pub async fn commit_git_changes(
    app: AppHandle,
    app_id: String,
    message: String,
    files: Option<Vec<String>>,
    push: bool,
) -> Result<GitCommitResult, String> {
    let (repo_dir, refresh_android) = {
        let state = app.state::<AppState>();
        let cfg = state.config.read().unwrap();
        if let Some(dir) = cfg
            .apps
            .iter()
            .find(|a| a.id == app_id)
            .and_then(|a| a.repo_dir.clone())
            .filter(|s| !s.trim().is_empty())
        {
            let repo_key = normalize_path_key(&dir);
            let has_paired_android = cfg.android_apps.iter().any(|a| {
                a.repo_dir
                    .as_deref()
                    .map(|r| normalize_path_key(r) == repo_key)
                    .unwrap_or(false)
            });
            (dir, has_paired_android)
        } else if let Some(dir) = cfg
            .android_apps
            .iter()
            .find(|a| a.id == app_id)
            .and_then(|a| a.repo_dir.clone())
            .filter(|s| !s.trim().is_empty())
        {
            (dir, true)
        } else {
            return Err("该应用未配置源码仓库目录".to_string());
        }
    };

    let (commit_short, pushed, push_error) = tokio::task::spawn_blocking(move || {
        commit_and_optionally_push(Path::new(&repo_dir), &message, files.as_deref(), push)
    })
    .await
    .map_err(|e| format!("提交改动失败: {e}"))??;

    {
        let state = app.state::<AppState>();
        state.invalidate_app_caches(&app_id);
        state.invalidate_git_cache();
    }

    if refresh_android {
        let _ = crate::android_commands::emit_android_snapshot(&app, None).await;
    }

    let snapshot = refresh_and_emit_dashboard(&app)
        .await
        .ok_or_else(|| "刷新面板失败".to_string())?;

    Ok(GitCommitResult {
        commit_short,
        pushed,
        push_error,
        snapshot,
    })
}

#[tauri::command]
pub fn open_path_in_explorer(path: String) -> Result<(), String> {
    let trimmed = path.trim();
    if trimmed.is_empty() {
        return Err("路径为空".to_string());
    }
    let p = Path::new(trimmed);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        let mut cmd = std::process::Command::new("explorer.exe");
        if p.is_file() {
            cmd.arg(format!("/select,{}", p.display()));
        } else if p.is_dir() {
            cmd.arg(p);
        } else {
            return Err(format!("路径不存在: {}", p.display()));
        }
        cmd.creation_flags(CREATE_NO_WINDOW);
        cmd.spawn()
            .map_err(|e| format!("打开资源管理器失败: {e}"))?;
        Ok(())
    }
    #[cfg(not(windows))]
    {
        let _ = p;
        Err("仅支持 Windows 资源管理器".to_string())
    }
}

#[tauri::command]
pub fn open_external_url(app: AppHandle, url: String) -> Result<(), String> {
    use tauri_plugin_opener::OpenerExt;
    app.opener()
        .open_url(url, None::<&str>)
        .map_err(|e| format!("打开链接失败: {e}"))
}
