use crate::commands::{refresh_and_emit_dashboard, AppState};
use crate::icon_extractor::resolve_app_icon_data_url;
use crate::models::{AppSourceKind, ManagedApp, ServiceProbeConfig};
use crate::oss_github::{
    build_github_client, compute_oss_update_state, fetch_github_release_info,
    fetch_github_repo_info, preview_github_repo_for_install, rank_windows_assets,
    release_cache_key, search_github_repo_suggestions, AssetRankMode, GitHubAuthManager,
};
use crate::oss_installer::{
    download_asset_to_staging, execute_installer_and_wait, execute_uninstall_string_and_wait,
    export_manifest_to_file, inspect_manifest_file, install_or_replace_portable_dir,
    install_or_replace_portable_single, move_path_to_recycle_bin, run_winget_command_streaming,
    staging_downloads_dir,
};
use crate::oss_models::{
    ClaimCandidateInput, OssApp, OssAppView, OssCache, OssCandidateView, OssConfig,
    OssDashboardSnapshot, OssIgnoredEntry, OssImportPreview, OssInstallKind, OssInstallPreview,
    OssRepoSuggestion, OssSettingsView, OssTaskEvent, OssTaskKind, OssTaskStage, OssTaskSummary,
    OssUpdateState, StartBatchImportInput, StartOssInstallInput, StartOssUpdateInput,
    UpdateOssAppInput, UpdateOssSettingsInput,
};
use crate::oss_scanner::{
    make_ignore_key, make_oss_app_id, merge_full_scan_into_config, parse_user_repo_input,
    perform_full_oss_scan, pick_main_exe_in_dir, read_exe_pe_metadata, refresh_local_app_states,
    scan_uninstall_registry,
};
use crate::oss_storage::{
    encrypt_secret, load_oss_cache, load_oss_config, save_oss_cache, save_oss_config,
};
use crate::paths::normalize_path_key;
use crate::process_mgr::{
    close_app_smart, focus_or_restore_app, force_kill_pids, wake_tauri_tray_icon,
};
use chrono::Utc;
use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, RwLock};
use sysinfo::{ProcessRefreshKind, ProcessesToUpdate, System, UpdateKind};
use tauri::{AppHandle, Emitter, Manager, State};
use tokio::sync::{watch, Semaphore};
use uuid::Uuid;

pub const EVENT_OSS_DASHBOARD_UPDATED: &str = "oss-dashboard-updated";
pub const EVENT_OSS_TASK_EVENT: &str = "oss-task-event";
pub const OSS_AUTO_CHECK_INTERVAL_MS: i64 = 6 * 3600 * 1000;

pub struct OssManager {
    pub config: RwLock<OssConfig>,
    pub cache: RwLock<OssCache>,
    pub auth: Arc<GitHubAuthManager>,
    pub icon_cache: RwLock<HashMap<String, Option<String>>>,
    pub tasks: RwLock<Vec<OssTaskSummary>>,
    pub cancel_senders: Mutex<HashMap<String, watch::Sender<bool>>>,
    pub scanning: AtomicBool,
    pub checking_updates: AtomicBool,
    pub data_dir: PathBuf,
}

impl OssManager {
    pub fn new(data_dir: PathBuf) -> Self {
        let config = load_oss_config(&data_dir).unwrap_or_default();
        let cache = load_oss_cache(&data_dir);
        Self {
            config: RwLock::new(config),
            cache: RwLock::new(cache),
            auth: Arc::new(GitHubAuthManager::new()),
            icon_cache: RwLock::new(HashMap::new()),
            tasks: RwLock::new(Vec::new()),
            cancel_senders: Mutex::new(HashMap::new()),
            scanning: AtomicBool::new(false),
            checking_updates: AtomicBool::new(false),
            data_dir,
        }
    }

    pub fn persist_config(&self) -> Result<(), String> {
        let cfg = self.config.read().unwrap().clone();
        save_oss_config(&self.data_dir, &cfg)
    }

    pub fn persist_cache(&self) {
        let cache = self.cache.read().unwrap().clone();
        let _ = save_oss_cache(&self.data_dir, &cache);
    }

    fn register_task(&self, task: OssTaskSummary, cancel_tx: Option<watch::Sender<bool>>) {
        if let Some(tx) = cancel_tx {
            self.cancel_senders
                .lock()
                .unwrap()
                .insert(task.task_id.clone(), tx);
        }
        let mut tasks = self.tasks.write().unwrap();
        tasks.insert(0, task);
        if tasks.len() > 25 {
            tasks.truncate(25);
        }
    }

    fn update_task<F>(&self, app: &AppHandle, task_id: &str, f: F)
    where
        F: FnOnce(&mut OssTaskSummary),
    {
        let updated = {
            let mut tasks = self.tasks.write().unwrap();
            if let Some(t) = tasks.iter_mut().find(|t| t.task_id == task_id) {
                f(t);
                Some(t.clone())
            } else {
                None
            }
        };
        if let Some(task) = updated {
            let _ = app.emit(EVENT_OSS_TASK_EVENT, OssTaskEvent { task });
        }
    }

    fn finish_task_cleanup(&self, task_id: &str) {
        self.cancel_senders.lock().unwrap().remove(task_id);
    }

    pub fn build_snapshot(&self, app_state: &AppState) -> OssDashboardSnapshot {
        let cfg = self.config.read().unwrap().clone();
        let cache = self.cache.read().unwrap().clone();
        let tasks = self.tasks.read().unwrap().clone();

        let running_map = {
            let mut sys = app_state.sys.lock().unwrap();
            inspect_oss_running_pids(&mut sys, &cfg.apps)
        };

        let mut icon_map = self.icon_cache.write().unwrap();
        let mut app_views = Vec::with_capacity(cfg.apps.len());
        let mut updatable_count = 0usize;

        for app in &cfg.apps {
            let exe_exists = app
                .exe_path
                .as_deref()
                .map(|p| Path::new(p).is_file())
                .unwrap_or(false);
            let has_install_dir = app
                .install_dir
                .as_deref()
                .map(|d| Path::new(d).is_dir())
                .unwrap_or(false);

            let icon_key = app
                .exe_path
                .as_deref()
                .map(normalize_path_key)
                .unwrap_or_else(|| app.id.clone());
            let icon_data_url = if let Some(cached) = icon_map.get(&icon_key) {
                cached.clone()
            } else {
                let resolved =
                    resolve_app_icon_data_url(&self.data_dir, app.exe_path.as_deref(), None);
                icon_map.insert(icon_key, resolved.clone());
                resolved
            };

            let pids = running_map.get(&app.id).cloned().unwrap_or_default();
            let running = !pids.is_empty();

            let repo_key = app.repo_full_name.to_ascii_lowercase();
            let repo_info = cache.github_repos.get(&repo_key).cloned();

            let rel_key = release_cache_key(&app.repo_full_name, app.include_prerelease);
            let mut latest_release = cache
                .github_releases
                .get(&rel_key)
                .and_then(|r| r.release.clone());

            // Re-rank assets to match THIS app's current install kind
            if let Some(ref mut rel) = latest_release {
                rel.assets = rank_windows_assets(
                    &rel.assets,
                    AssetRankMode::UpdateMatching(app.install_kind),
                );
            }

            let update_state = compute_oss_update_state(
                app.installed_version.as_deref(),
                exe_exists,
                has_install_dir,
                latest_release.as_ref(),
                app.skipped_version.as_deref(),
            );
            if update_state == OssUpdateState::UpdateAvailable {
                updatable_count += 1;
            }

            let active_task = tasks
                .iter()
                .find(|t| {
                    t.app_id.as_deref() == Some(app.id.as_str()) && is_oss_task_active(t.stage)
                })
                .cloned();

            let can_winget_update = app
                .winget_id
                .as_deref()
                .map(|s| !s.trim().is_empty())
                .unwrap_or(false);

            app_views.push(OssAppView {
                app: app.clone(),
                icon_data_url,
                running,
                pids,
                exe_exists,
                repo_info,
                latest_release,
                update_state,
                can_winget_update,
                active_task,
            });
        }

        app_views.sort_by_key(|v| v.app.order);

        let mut cand_views = Vec::with_capacity(cfg.candidates.len());
        for cand in &cfg.candidates {
            let icon_key = cand
                .exe_path
                .as_deref()
                .map(normalize_path_key)
                .unwrap_or_else(|| cand.id.clone());
            let icon_data_url = if let Some(cached) = icon_map.get(&icon_key) {
                cached.clone()
            } else {
                let resolved =
                    resolve_app_icon_data_url(&self.data_dir, cand.exe_path.as_deref(), None);
                icon_map.insert(icon_key, resolved.clone());
                resolved
            };
            cand_views.push(OssCandidateView {
                candidate: cand.clone(),
                icon_data_url,
            });
        }
        drop(icon_map);

        let auth = self.auth.auth_status(&cfg.settings.github_pat_encrypted);
        let settings_view = OssSettingsView::from(&cfg.settings);

        OssDashboardSnapshot {
            settings: settings_view,
            auth,
            apps: app_views,
            candidates: cand_views,
            ignored: cfg.ignored,
            active_tasks: tasks,
            updatable_count,
            scanning: self.scanning.load(Ordering::Relaxed),
            checking_updates: self.checking_updates.load(Ordering::Relaxed),
            last_full_scan_at: cfg.settings.last_full_scan_at,
            last_auto_check_at: cfg.settings.last_auto_check_at,
        }
    }
}

fn is_oss_task_active(stage: OssTaskStage) -> bool {
    !matches!(
        stage,
        OssTaskStage::Succeeded | OssTaskStage::Failed | OssTaskStage::Cancelled
    )
}

fn inspect_oss_running_pids(sys: &mut System, apps: &[OssApp]) -> HashMap<String, Vec<u32>> {
    let mut result = HashMap::new();
    if apps.is_empty() {
        return result;
    }
    sys.refresh_processes_specifics(
        ProcessesToUpdate::All,
        true,
        ProcessRefreshKind::nothing().with_exe(UpdateKind::OnlyIfNotSet),
    );
    let self_pid = std::process::id();

    let mut procs: Vec<(u32, String, String)> = Vec::new();
    for (pid, p) in sys.processes() {
        let pid_u32 = pid.as_u32();
        if pid_u32 == self_pid {
            continue;
        }
        let exe_key = p
            .exe()
            .map(|e| normalize_path_key(&e.to_string_lossy()))
            .unwrap_or_default();
        let name = p.name().to_string_lossy().to_ascii_lowercase();
        procs.push((pid_u32, exe_key, name));
    }

    for app in apps {
        let exe_key = app
            .exe_path
            .as_deref()
            .filter(|s| !s.trim().is_empty())
            .map(normalize_path_key);
        let dir_prefix = app
            .install_dir
            .as_deref()
            .filter(|s| !s.trim().is_empty())
            .map(|d| format!("{}\\", normalize_path_key(d)));

        let mut pids: Vec<u32> = Vec::new();
        if let Some(ref ek) = exe_key {
            for (pid, p_exe, _) in &procs {
                if !p_exe.is_empty() && p_exe == ek {
                    pids.push(*pid);
                }
            }
        }
        if pids.is_empty() {
            if let Some(ref dp) = dir_prefix {
                for (pid, p_exe, p_name) in &procs {
                    if !p_exe.is_empty()
                        && p_exe.starts_with(dp)
                        && !p_name.contains("unins")
                        && !p_name.contains("crashpad")
                    {
                        pids.push(*pid);
                    }
                }
            }
        }
        if !pids.is_empty() {
            result.insert(app.id.clone(), pids);
        }
    }
    result
}

fn find_running_pids_in_dir_or_exe(
    sys: &mut System,
    exe_path: Option<&str>,
    install_dir: Option<&str>,
) -> Vec<u32> {
    sys.refresh_processes_specifics(
        ProcessesToUpdate::All,
        true,
        ProcessRefreshKind::nothing().with_exe(UpdateKind::OnlyIfNotSet),
    );
    let self_pid = std::process::id();
    let exe_key = exe_path
        .filter(|s| !s.trim().is_empty())
        .map(normalize_path_key);
    let dir_prefix = install_dir
        .filter(|s| !s.trim().is_empty())
        .map(|d| format!("{}\\", normalize_path_key(d)));

    let mut pids = Vec::new();
    for (pid, p) in sys.processes() {
        let pid_u32 = pid.as_u32();
        if pid_u32 == self_pid {
            continue;
        }
        let Some(p_exe) = p.exe().map(|e| normalize_path_key(&e.to_string_lossy())) else {
            continue;
        };
        let hit_exe = exe_key.as_deref().map(|k| k == p_exe).unwrap_or(false);
        let hit_dir = dir_prefix
            .as_deref()
            .map(|dp| p_exe.starts_with(dp))
            .unwrap_or(false);
        if hit_exe || hit_dir {
            pids.push(pid_u32);
        }
    }
    pids
}

fn sync_linked_managed_apps(app_state: &AppState, oss_apps: &[OssApp]) -> bool {
    let mut changed = false;
    {
        let mut cfg = app_state.config.write().unwrap();
        for oss in oss_apps {
            let Some(ref managed_id) = oss.linked_managed_app_id else {
                continue;
            };
            let Some(new_exe) = oss.exe_path.as_deref().filter(|s| !s.trim().is_empty()) else {
                continue;
            };
            if let Some(m) = cfg.apps.iter_mut().find(|a| a.id == *managed_id) {
                if m.custom_exe.as_deref().map(normalize_path_key)
                    != Some(normalize_path_key(new_exe))
                {
                    m.custom_exe = Some(new_exe.to_string());
                    changed = true;
                }
                if m.oss_app_id.as_deref() != Some(oss.id.as_str()) {
                    m.oss_app_id = Some(oss.id.clone());
                    changed = true;
                }
            }
        }
    }
    if changed {
        let _ = app_state.persist_config_public();
        app_state.icon_cache.write().unwrap().clear();
    }
    changed
}

fn emit_oss_snapshot(app: &AppHandle) -> OssDashboardSnapshot {
    let oss = app.state::<OssManager>();
    let app_state = app.state::<AppState>();
    let snap = oss.build_snapshot(&app_state);
    let _ = app.emit(EVENT_OSS_DASHBOARD_UPDATED, &snap);
    snap
}

fn collect_self_repo_dirs(app_state: &AppState) -> HashSet<String> {
    let cfg = app_state.config.read().unwrap();
    let mut set = HashSet::new();
    for a in &cfg.apps {
        if let Some(ref r) = a.repo_dir {
            set.insert(normalize_path_key(r));
        }
    }
    for a in &cfg.android_apps {
        if let Some(ref r) = a.repo_dir {
            set.insert(normalize_path_key(r));
        }
    }
    set
}

async fn run_full_scan_internal(app: &AppHandle) -> Result<OssDashboardSnapshot, String> {
    let oss = app.state::<OssManager>();
    if oss.scanning.swap(true, Ordering::SeqCst) {
        return Ok(emit_oss_snapshot(app));
    }
    let _ = emit_oss_snapshot(app);

    let handle = app.clone();
    let res = tokio::task::spawn_blocking(move || -> Result<(), String> {
        let oss_mgr = handle.state::<OssManager>();
        let app_state = handle.state::<AppState>();
        let (ws_root, deploy_root) = {
            let cfg = app_state.config.read().unwrap();
            (
                PathBuf::from(&cfg.settings.workspace_root),
                PathBuf::from(&cfg.settings.deploy_root),
            )
        };
        let self_repos = collect_self_repo_dirs(&app_state);
        let cfg_snapshot = oss_mgr.config.read().unwrap().clone();
        let mut cache_snapshot = oss_mgr.cache.read().unwrap().clone();

        let outcome = perform_full_oss_scan(
            &cfg_snapshot,
            &mut cache_snapshot,
            &ws_root,
            &deploy_root,
            &self_repos,
        );
        let cache_dirty = outcome.cache_dirty;

        {
            let mut cfg_w = oss_mgr.config.write().unwrap();
            merge_full_scan_into_config(&mut cfg_w, outcome);
        }
        if cache_dirty {
            *oss_mgr.cache.write().unwrap() = cache_snapshot;
            oss_mgr.persist_cache();
        }
        oss_mgr.persist_config()?;
        oss_mgr.icon_cache.write().unwrap().clear();

        let apps_now = oss_mgr.config.read().unwrap().apps.clone();
        sync_linked_managed_apps(&app_state, &apps_now);
        Ok(())
    })
    .await;

    oss.scanning.store(false, Ordering::SeqCst);
    match res {
        Ok(Ok(())) => {
            let snap = emit_oss_snapshot(app);
            let _ = refresh_and_emit_dashboard(app).await;
            Ok(snap)
        }
        Ok(Err(e)) => {
            let _ = emit_oss_snapshot(app);
            Err(e)
        }
        Err(e) => {
            let _ = emit_oss_snapshot(app);
            Err(format!("扫描任务异常退出: {e}"))
        }
    }
}

async fn run_check_updates_internal(
    app: &AppHandle,
    target_app_id: Option<String>,
) -> Result<OssDashboardSnapshot, String> {
    let oss = app.state::<OssManager>();
    if oss.checking_updates.swap(true, Ordering::SeqCst) {
        return Ok(emit_oss_snapshot(app));
    }
    let _ = emit_oss_snapshot(app);

    struct ResetGuard<'a>(&'a AtomicBool);
    impl Drop for ResetGuard<'_> {
        fn drop(&mut self) {
            self.0.store(false, Ordering::SeqCst);
        }
    }
    let _guard = ResetGuard(&oss.checking_updates);

    let proxy_cfg = app.state::<AppState>().config.read().unwrap().settings.proxy.clone();
    let (manual_pat_enc, apps_to_check) = {
        let cfg = oss.config.read().unwrap();
        let list: Vec<OssApp> = match target_app_id {
            Some(ref id) => cfg.apps.iter().filter(|a| a.id == *id).cloned().collect(),
            None => cfg.apps.clone(),
        };
        (cfg.settings.github_pat_encrypted.clone(), list)
    };

    if apps_to_check.is_empty() {
        return Ok(emit_oss_snapshot(app));
    }

    let client = build_github_client(&proxy_cfg)?;
    let (token, _) = oss.auth.resolve_token(&manual_pat_enc);
    let sem = Arc::new(Semaphore::new(4));
    let mut join_handles = Vec::new();

    for oss_app in apps_to_check {
        let permit = Arc::clone(&sem);
        let client_c = client.clone();
        let auth_c = Arc::clone(&oss.auth);
        let tok_c = token.clone();
        let repo_key = oss_app.repo_full_name.to_ascii_lowercase();
        let rel_key = release_cache_key(&oss_app.repo_full_name, oss_app.include_prerelease);
        let (cached_repo, cached_rel) = {
            let c = oss.cache.read().unwrap();
            (
                c.github_repos.get(&repo_key).cloned(),
                c.github_releases.get(&rel_key).cloned(),
            )
        };

        join_handles.push(tokio::spawn(async move {
            let _p = permit.acquire_owned().await.ok()?;
            let now_ms = Utc::now().timestamp_millis();
            let need_repo = cached_repo
                .as_ref()
                .map(|r| now_ms.saturating_sub(r.fetched_at) > 24 * 3600 * 1000)
                .unwrap_or(true);
            let repo_res = if need_repo {
                fetch_github_repo_info(
                    &client_c,
                    &auth_c,
                    tok_c.as_deref(),
                    &oss_app.repo_full_name,
                    cached_repo.as_ref(),
                )
                .await
                .ok()
            } else {
                None
            };
            let rel_res = fetch_github_release_info(
                &client_c,
                &auth_c,
                tok_c.as_deref(),
                &oss_app.repo_full_name,
                oss_app.include_prerelease,
                cached_rel.as_ref(),
            )
            .await
            .ok();
            Some((repo_key, rel_key, repo_res, rel_res))
        }));
    }

    let mut cache_changed = false;
    for h in join_handles {
        if let Ok(Some((repo_key, rel_key, repo_res, rel_res))) = h.await {
            let mut c = oss.cache.write().unwrap();
            if let Some(r) = repo_res {
                c.github_repos.insert(repo_key, r);
                cache_changed = true;
            }
            if let Some(rel) = rel_res {
                c.github_releases.insert(rel_key, rel);
                cache_changed = true;
            }
        }
    }

    if cache_changed {
        oss.persist_cache();
    }

    if target_app_id.is_none() {
        oss.config.write().unwrap().settings.last_auto_check_at = Utc::now().timestamp_millis();
        let _ = oss.persist_config();
    }

    drop(_guard);
    Ok(emit_oss_snapshot(app))
}

pub async fn maybe_auto_check_oss_updates_on_startup(app: AppHandle) {
    let should_run = {
        let oss = app.state::<OssManager>();
        let cfg = oss.config.read().unwrap();
        let now = Utc::now().timestamp_millis();
        cfg.settings.auto_check_updates
            && !cfg.apps.is_empty()
            && now.saturating_sub(cfg.settings.last_auto_check_at) >= OSS_AUTO_CHECK_INTERVAL_MS
    };
    if should_run {
        let _ = run_check_updates_internal(&app, None).await;
    }
}

// ===== Tauri Commands =====

#[tauri::command]
pub async fn get_oss_dashboard(
    app: AppHandle,
    refresh_local: Option<bool>,
) -> Result<OssDashboardSnapshot, String> {
    let do_refresh = refresh_local.unwrap_or(true);
    let need_first_scan = if do_refresh {
        let oss = app.state::<OssManager>();
        let cfg = oss.config.read().unwrap();
        cfg.apps.is_empty() && cfg.candidates.is_empty() && cfg.settings.last_full_scan_at == 0
    } else {
        false
    };
    if need_first_scan {
        return run_full_scan_internal(&app).await;
    }

    if do_refresh {
        let handle = app.clone();
        let linked_changed = tokio::task::spawn_blocking(move || {
            let oss = handle.state::<OssManager>();
            let app_state = handle.state::<AppState>();
            let changed = {
                let mut cfg = oss.config.write().unwrap();
                refresh_local_app_states(&mut cfg.apps)
            };
            if changed {
                let _ = oss.persist_config();
                let apps_now = oss.config.read().unwrap().apps.clone();
                sync_linked_managed_apps(&app_state, &apps_now)
            } else {
                false
            }
        })
        .await
        .unwrap_or(false);
        if linked_changed {
            let _ = refresh_and_emit_dashboard(&app).await;
        }
    }

    let handle = app.clone();
    let snap = tokio::task::spawn_blocking(move || {
        let oss = handle.state::<OssManager>();
        let app_state = handle.state::<AppState>();
        oss.build_snapshot(&app_state)
    })
    .await
    .map_err(|e| format!("读取开源软件状态失败: {e}"))?;
    Ok(snap)
}

#[tauri::command]
pub async fn scan_oss_apps(app: AppHandle) -> Result<OssDashboardSnapshot, String> {
    run_full_scan_internal(&app).await
}

#[tauri::command]
pub async fn check_oss_updates(
    app: AppHandle,
    app_id: Option<String>,
) -> Result<OssDashboardSnapshot, String> {
    run_check_updates_internal(&app, app_id).await
}

#[tauri::command]
pub async fn search_oss_repo_suggestions(
    app: AppHandle,
    query: String,
) -> Result<Vec<OssRepoSuggestion>, String> {
    let proxy_cfg = app.state::<AppState>().config.read().unwrap().settings.proxy.clone();
    let oss = app.state::<OssManager>();
    let pat = oss.config.read().unwrap().settings.github_pat_encrypted.clone();
    search_github_repo_suggestions(&proxy_cfg, &oss.auth, &pat, &query, 3).await
}

#[tauri::command]
pub async fn claim_oss_candidate(
    app: AppHandle,
    input: ClaimCandidateInput,
) -> Result<OssDashboardSnapshot, String> {
    let repo = parse_user_repo_input(&input.repo_input).ok_or_else(|| {
        "请输入有效的 GitHub 仓库地址（如 https://github.com/owner/repo 或 owner/repo）".to_string()
    })?;
    let app_id = make_oss_app_id(&repo);

    {
        let oss = app.state::<OssManager>();
        let mut cfg = oss.config.write().unwrap();
        let Some(pos) = cfg.candidates.iter().position(|c| c.id == input.candidate_id) else {
            return Err("未找到对应的待确认软件".to_string());
        };
        let cand = cfg.candidates.remove(pos);
        let name = input
            .name
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_string)
            .unwrap_or(cand.name);

        if let Some(existing) = cfg
            .apps
            .iter_mut()
            .find(|a| a.id.eq_ignore_ascii_case(&app_id))
        {
            if cand.install_dir.is_some() {
                existing.install_dir = cand.install_dir;
            }
            if cand.exe_path.is_some() {
                existing.exe_path = cand.exe_path;
            }
            if cand.installed_version.is_some() {
                existing.installed_version = cand.installed_version;
            }
            if cand.uninstall_string.is_some() {
                existing.uninstall_string = cand.uninstall_string;
            }
            if cand.winget_id.is_some() {
                existing.winget_id = cand.winget_id;
            }
        } else {
            let next_order = cfg.apps.iter().map(|a| a.order).max().unwrap_or(-1) + 1;
            cfg.apps.push(OssApp {
                id: app_id.clone(),
                name,
                repo_full_name: repo,
                install_kind: cand.install_kind,
                install_kind_manual: false,
                install_dir: cand.install_dir,
                exe_path: cand.exe_path,
                installed_version: cand.installed_version,
                uninstall_string: cand.uninstall_string,
                quiet_uninstall_string: cand.quiet_uninstall_string,
                registry_key: cand.registry_key,
                winget_id: cand.winget_id,
                local_repo_dir: None,
                linked_managed_app_id: None,
                include_prerelease: false,
                allow_silent_update: false,
                skipped_version: None,
                tags: Vec::new(),
                note: String::new(),
                order: next_order,
                added_at: Utc::now().timestamp_millis(),
            });
        }
    }

    app.state::<OssManager>().persist_config()?;
    // Immediately check GitHub repo & release for the newly claimed app
    let _ = run_check_updates_internal(&app, Some(app_id)).await;
    Ok(emit_oss_snapshot(&app))
}

#[tauri::command]
pub fn ignore_oss_candidate(
    app: AppHandle,
    candidate_id: String,
    reason: Option<String>,
) -> Result<OssDashboardSnapshot, String> {
    let oss = app.state::<OssManager>();
    {
        let mut cfg = oss.config.write().unwrap();
        let Some(pos) = cfg.candidates.iter().position(|c| c.id == candidate_id) else {
            return Err("未找到对应的候选项".to_string());
        };
        let cand = cfg.candidates.remove(pos);
        let key = make_ignore_key(
            cand.install_dir.as_deref(),
            cand.registry_key.as_deref(),
            cand.winget_id.as_deref(),
            &cand.name,
        );
        if !cfg
            .ignored
            .iter()
            .any(|i| i.key.eq_ignore_ascii_case(&key))
        {
            cfg.ignored.push(OssIgnoredEntry {
                key,
                display_name: cand.name,
                reason: reason.unwrap_or_else(|| "标记忽略".to_string()),
                ignored_at: Utc::now().timestamp_millis(),
            });
        }
    }
    oss.persist_config()?;
    Ok(emit_oss_snapshot(&app))
}

#[tauri::command]
pub fn restore_ignored_oss(
    app: AppHandle,
    key: String,
) -> Result<OssDashboardSnapshot, String> {
    let oss = app.state::<OssManager>();
    {
        let mut cfg = oss.config.write().unwrap();
        cfg.ignored.retain(|i| !i.key.eq_ignore_ascii_case(&key));
    }
    oss.persist_config()?;
    Ok(emit_oss_snapshot(&app))
}

#[tauri::command]
pub async fn preview_oss_install(
    app: AppHandle,
    repo_input: String,
    include_prerelease: Option<bool>,
) -> Result<OssInstallPreview, String> {
    let proxy_cfg = app.state::<AppState>().config.read().unwrap().settings.proxy.clone();
    let oss = app.state::<OssManager>();
    let (pat, install_root, existing_apps) = {
        let cfg = oss.config.read().unwrap();
        (
            cfg.settings.github_pat_encrypted.clone(),
            cfg.settings.default_install_root.clone(),
            cfg.apps.clone(),
        )
    };
    let cache_snapshot = oss.cache.read().unwrap().clone();
    let (preview, repo_info, rel_cached) = preview_github_repo_for_install(
        &proxy_cfg,
        &oss.auth,
        &pat,
        &cache_snapshot,
        &repo_input,
        include_prerelease.unwrap_or(false),
        &install_root,
        &existing_apps,
    )
    .await?;

    {
        let mut c = oss.cache.write().unwrap();
        c.github_repos
            .insert(repo_info.repo_full_name.to_ascii_lowercase(), repo_info);
        c.github_releases.insert(
            release_cache_key(&rel_cached.repo_full_name, rel_cached.include_prerelease),
            rel_cached,
        );
    }
    oss.persist_cache();
    Ok(preview)
}

#[tauri::command]
pub async fn start_oss_install(
    app: AppHandle,
    input: StartOssInstallInput,
) -> Result<OssTaskSummary, String> {
    let repo = parse_user_repo_input(&input.repo_full_name)
        .ok_or_else(|| "GitHub 仓库地址无效".to_string())?;
    let app_id = make_oss_app_id(&repo);
    let display_name = input
        .app_name
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
        .unwrap_or_else(|| repo.split('/').nth(1).unwrap_or(&repo).to_string());

    let task_id = Uuid::new_v4().to_string();
    let summary = OssTaskSummary {
        task_id: task_id.clone(),
        app_id: Some(app_id.clone()),
        app_name: display_name.clone(),
        repo_full_name: Some(repo.clone()),
        kind: OssTaskKind::Install,
        stage: OssTaskStage::Queued,
        downloaded_bytes: 0,
        total_bytes: input.asset_size,
        speed_bps: 0,
        percent: 0,
        started_at: Utc::now().timestamp_millis(),
        finished_at: None,
        message: Some(format!("准备下载 {}", input.asset_name)),
        error: None,
        logs: vec![format!(
            "开始安装 {display_name} ({repo} {})",
            input.release_tag
        )],
    };

    let (cancel_tx, cancel_rx) = watch::channel(false);
    {
        let oss = app.state::<OssManager>();
        oss.register_task(summary.clone(), Some(cancel_tx));
    }
    let _ = app.emit(
        EVENT_OSS_TASK_EVENT,
        OssTaskEvent {
            task: summary.clone(),
        },
    );

    let handle = app.clone();
    let tid = task_id.clone();
    tokio::spawn(async move {
        let res = execute_install_pipeline(&handle, &tid, &app_id, &display_name, &repo, input, cancel_rx).await;
        let oss = handle.state::<OssManager>();
        match res {
            Ok(msg) => {
                oss.update_task(&handle, &tid, |t| {
                    t.stage = OssTaskStage::Succeeded;
                    t.percent = 100;
                    t.finished_at = Some(Utc::now().timestamp_millis());
                    t.message = Some(msg.clone());
                    t.logs.push(msg);
                });
            }
            Err(err) => {
                let cancelled = err.contains("已取消");
                oss.update_task(&handle, &tid, |t| {
                    t.stage = if cancelled {
                        OssTaskStage::Cancelled
                    } else {
                        OssTaskStage::Failed
                    };
                    t.finished_at = Some(Utc::now().timestamp_millis());
                    t.error = Some(err.clone());
                    t.logs.push(format!("失败: {err}"));
                });
            }
        }
        oss.finish_task_cleanup(&tid);
        let _ = emit_oss_snapshot(&handle);
    });

    Ok(summary)
}

async fn execute_install_pipeline(
    app: &AppHandle,
    task_id: &str,
    app_id: &str,
    display_name: &str,
    repo: &str,
    input: StartOssInstallInput,
    cancel_rx: watch::Receiver<bool>,
) -> Result<String, String> {
    let oss = app.state::<OssManager>();
    let proxy_cfg = app.state::<AppState>().config.read().unwrap().settings.proxy.clone();
    let install_root = oss.config.read().unwrap().settings.default_install_root.clone();
    let staging = staging_downloads_dir(&install_root);

    oss.update_task(app, task_id, |t| {
        t.stage = OssTaskStage::Downloading;
        t.message = Some(format!("正在下载 {}…", input.asset_name));
    });

    let app_for_prog = app.clone();
    let tid_for_prog = task_id.to_string();
    let downloaded_path = download_asset_to_staging(
        &proxy_cfg,
        &input.asset_url,
        &staging,
        &input.asset_name,
        input.asset_size,
        cancel_rx,
        move |dl, total, speed, pct| {
            let o = app_for_prog.state::<OssManager>();
            o.update_task(&app_for_prog, &tid_for_prog, |t| {
                t.downloaded_bytes = dl;
                t.total_bytes = total;
                t.speed_bps = speed;
                t.percent = pct;
            });
        },
    )
    .await?;

    let target_dir = PathBuf::from(input.target_dir.trim());
    let mut final_kind = input.asset_kind;
    let mut final_dir: Option<String> = Some(target_dir.to_string_lossy().to_string());
    let mut final_exe: Option<String> = None;
    let mut final_uninstall: Option<String> = None;
    let mut final_reg_key: Option<String> = None;
    let mut final_version = Some(input.release_version.clone());

    if input.asset_kind == OssInstallKind::PortableDir {
        oss.update_task(app, task_id, |t| {
            t.stage = OssTaskStage::Extracting;
            t.message = Some(format!("正在解压到 {}…", target_dir.display()));
            t.logs.push(format!("解压资产到 {}", target_dir.display()));
        });
        let dl_c = downloaded_path.clone();
        let td_c = target_dir.clone();
        tokio::task::spawn_blocking(move || install_or_replace_portable_dir(&dl_c, &td_c, true))
            .await
            .map_err(|e| format!("解压任务异常: {e}"))??;
        if let Some(exe) = pick_main_exe_in_dir(&target_dir, display_name) {
            final_exe = Some(exe.to_string_lossy().to_string());
        }
    } else if input.asset_kind == OssInstallKind::PortableSingle {
        oss.update_task(app, task_id, |t| {
            t.stage = OssTaskStage::Installing;
            t.message = Some(format!("正在部署单文件到 {}…", target_dir.display()));
        });
        let target_exe = target_dir.join(&input.asset_name);
        let dl_c = downloaded_path.clone();
        let te_c = target_exe.clone();
        tokio::task::spawn_blocking(move || install_or_replace_portable_single(&dl_c, &te_c))
            .await
            .map_err(|e| format!("部署单文件异常: {e}"))??;
        final_exe = Some(target_exe.to_string_lossy().to_string());
    } else {
        // Installer (.exe setup / .msi): snapshot registry before running so we can catch the new entry cleanly!
        let before_keys: HashSet<String> = tokio::task::spawn_blocking(scan_uninstall_registry)
            .await
            .unwrap_or_default()
            .into_iter()
            .map(|r| r.registry_key.to_ascii_lowercase())
            .collect();

        oss.update_task(app, task_id, |t| {
            t.stage = OssTaskStage::Installing;
            t.message = Some("已拉起安装向导，请按提示完成安装…".to_string());
            t.logs
                .push(format!("启动安装程序: {}", downloaded_path.display()));
        });

        let dl_c = downloaded_path.clone();
        let td_str = target_dir.to_string_lossy().to_string();
        let kind_c = input.asset_kind;
        let exit_code = tokio::task::spawn_blocking(move || {
            execute_installer_and_wait(&dl_c, kind_c, Some(&td_str), false)
        })
        .await
        .map_err(|e| format!("安装任务异常: {e}"))??;

        oss.update_task(app, task_id, |t| {
            t.stage = OssTaskStage::Verifying;
            t.message = Some("正在核对安装结果…".to_string());
            t.logs.push(format!("安装程序已退出 (exit={exit_code})，正在核对安装位置"));
        });

        let after_reg = tokio::task::spawn_blocking(scan_uninstall_registry)
            .await
            .unwrap_or_default();

        // Find newly created registry entry or matching target_dir / display_name
        let td_key = normalize_path_key(&target_dir.to_string_lossy());
        let matched = after_reg
            .iter()
            .find(|r| !before_keys.contains(&r.registry_key.to_ascii_lowercase()))
            .or_else(|| {
                after_reg.iter().find(|r| {
                    r.inferred_dir
                        .as_deref()
                        .map(normalize_path_key)
                        .map(|k| k == td_key)
                        .unwrap_or(false)
                        || r.github_repo
                            .as_deref()
                            .map(|g| g.eq_ignore_ascii_case(repo))
                            .unwrap_or(false)
                })
            });

        if let Some(reg) = matched {
            if let Some(ref d) = reg.inferred_dir {
                final_dir = Some(d.clone());
            }
            if let Some(ref e) = reg.inferred_exe {
                final_exe = Some(e.clone());
            } else if let Some(ref d) = final_dir {
                final_exe = pick_main_exe_in_dir(Path::new(d), display_name)
                    .map(|p| p.to_string_lossy().to_string());
            }
            if reg.install_kind != OssInstallKind::Unknown {
                final_kind = reg.install_kind;
            }
            if let Some(ref v) = reg.display_version {
                final_version = Some(v.clone());
            }
            final_uninstall = reg.uninstall_string.clone();
            final_reg_key = Some(reg.registry_key.clone());
        } else if target_dir.is_dir() {
            final_exe = pick_main_exe_in_dir(&target_dir, display_name)
                .map(|p| p.to_string_lossy().to_string());
        }
    }

    // Always clean staging installer file after completion
    let _ = fs::remove_file(&downloaded_path);

    // Register or update OssApp record
    {
        let mut cfg = oss.config.write().unwrap();
        // Remove matching candidate if it was sitting in candidates
        if let Some(ref fd) = final_dir {
            let fdk = normalize_path_key(fd);
            cfg.candidates.retain(|c| {
                c.install_dir
                    .as_deref()
                    .map(normalize_path_key)
                    .map(|k| k != fdk)
                    .unwrap_or(true)
            });
        }
        if let Some(existing) = cfg
            .apps
            .iter_mut()
            .find(|a| a.id.eq_ignore_ascii_case(app_id))
        {
            existing.install_kind = final_kind;
            if final_dir.is_some() {
                existing.install_dir = final_dir;
            }
            if final_exe.is_some() {
                existing.exe_path = final_exe;
            }
            if final_version.is_some() {
                existing.installed_version = final_version;
            }
            if final_uninstall.is_some() {
                existing.uninstall_string = final_uninstall;
            }
            if final_reg_key.is_some() {
                existing.registry_key = final_reg_key;
            }
            existing.skipped_version = None;
        } else {
            let next_order = cfg.apps.iter().map(|a| a.order).max().unwrap_or(-1) + 1;
            cfg.apps.push(OssApp {
                id: app_id.to_string(),
                name: display_name.to_string(),
                repo_full_name: repo.to_string(),
                install_kind: final_kind,
                install_kind_manual: false,
                install_dir: final_dir,
                exe_path: final_exe,
                installed_version: final_version,
                uninstall_string: final_uninstall,
                quiet_uninstall_string: None,
                registry_key: final_reg_key,
                winget_id: None,
                local_repo_dir: None,
                linked_managed_app_id: None,
                include_prerelease: input.include_prerelease,
                allow_silent_update: false,
                skipped_version: None,
                tags: input.tags,
                note: input.note,
                order: next_order,
                added_at: Utc::now().timestamp_millis(),
            });
        }
    }
    oss.persist_config()?;
    oss.icon_cache.write().unwrap().clear();

    let apps_now = oss.config.read().unwrap().apps.clone();
    if sync_linked_managed_apps(&app.state::<AppState>(), &apps_now) {
        let _ = refresh_and_emit_dashboard(app).await;
    }

    Ok(format!("已完成 {display_name} 的安装并自动纳管"))
}

#[tauri::command]
pub async fn start_oss_update(
    app: AppHandle,
    input: StartOssUpdateInput,
) -> Result<OssTaskSummary, String> {
    let oss = app.state::<OssManager>();
    let target_app = oss
        .config
        .read()
        .unwrap()
        .apps
        .iter()
        .find(|a| a.id == input.app_id)
        .cloned()
        .ok_or_else(|| "未找到对应的开源软件".to_string())?;

    let task_id = Uuid::new_v4().to_string();
    let kind = if input.use_winget {
        OssTaskKind::WingetUpdate
    } else {
        OssTaskKind::Update
    };

    let summary = OssTaskSummary {
        task_id: task_id.clone(),
        app_id: Some(target_app.id.clone()),
        app_name: target_app.name.clone(),
        repo_full_name: Some(target_app.repo_full_name.clone()),
        kind,
        stage: OssTaskStage::Queued,
        downloaded_bytes: 0,
        total_bytes: input.asset_size.unwrap_or(0),
        speed_bps: 0,
        percent: 0,
        started_at: Utc::now().timestamp_millis(),
        finished_at: None,
        message: Some(format!("准备更新 {}", target_app.name)),
        error: None,
        logs: vec![format!("开始更新 {}", target_app.name)],
    };

    let (cancel_tx, cancel_rx) = watch::channel(false);
    oss.register_task(summary.clone(), Some(cancel_tx));
    let _ = app.emit(
        EVENT_OSS_TASK_EVENT,
        OssTaskEvent {
            task: summary.clone(),
        },
    );

    let handle = app.clone();
    let tid = task_id.clone();
    tokio::spawn(async move {
        let res = execute_update_pipeline(&handle, &tid, target_app, input, cancel_rx).await;
        let oss = handle.state::<OssManager>();
        match res {
            Ok(msg) => {
                oss.update_task(&handle, &tid, |t| {
                    t.stage = OssTaskStage::Succeeded;
                    t.percent = 100;
                    t.finished_at = Some(Utc::now().timestamp_millis());
                    t.message = Some(msg.clone());
                    t.logs.push(msg);
                });
            }
            Err(err) => {
                let cancelled = err.contains("已取消");
                oss.update_task(&handle, &tid, |t| {
                    t.stage = if cancelled {
                        OssTaskStage::Cancelled
                    } else {
                        OssTaskStage::Failed
                    };
                    t.finished_at = Some(Utc::now().timestamp_millis());
                    t.error = Some(err.clone());
                    t.logs.push(format!("更新失败: {err}"));
                });
            }
        }
        oss.finish_task_cleanup(&tid);
        let _ = emit_oss_snapshot(&handle);
    });

    Ok(summary)
}

async fn execute_update_pipeline(
    app: &AppHandle,
    task_id: &str,
    target_app: OssApp,
    input: StartOssUpdateInput,
    cancel_rx: watch::Receiver<bool>,
) -> Result<String, String> {
    let oss = app.state::<OssManager>();

    if input.use_winget {
        let wid = target_app
            .winget_id
            .as_deref()
            .filter(|s| !s.trim().is_empty())
            .ok_or_else(|| "该软件未关联 winget ID".to_string())?
            .to_string();
        oss.update_task(app, task_id, |t| {
            t.stage = OssTaskStage::Installing;
            t.message = Some(format!("正在通过 winget 更新 {wid}…"));
            t.logs.push(format!("执行 winget upgrade --id {wid}"));
        });
        let app_c = app.clone();
        let tid_c = task_id.to_string();
        run_winget_command_streaming("upgrade", &wid, move |line| {
            let o = app_c.state::<OssManager>();
            o.update_task(&app_c, &tid_c, |t| {
                t.logs.push(line);
                if t.logs.len() > 200 {
                    let drop_n = t.logs.len() - 200;
                    t.logs.drain(0..drop_n);
                }
            });
        })
        .await?;

        refresh_single_app_after_change(app, &target_app.id, None).await;
        return Ok(format!("已通过 winget 完成 {} 更新", target_app.name));
    }

    // Resolve release & asset
    let rel_key = release_cache_key(&target_app.repo_full_name, target_app.include_prerelease);
    let cached_rel = oss
        .cache
        .read()
        .unwrap()
        .github_releases
        .get(&rel_key)
        .and_then(|r| r.release.clone());

    let (asset_name, asset_url, asset_size, asset_kind, release_ver) =
        if let (Some(name), Some(url)) = (input.asset_name.clone(), input.asset_url.clone()) {
            (
                name,
                url,
                input.asset_size.unwrap_or(0),
                input.asset_kind.unwrap_or(target_app.install_kind),
                cached_rel.as_ref().map(|r| r.version.clone()),
            )
        } else {
            let rel = cached_rel
                .ok_or_else(|| "尚未拉取到最新 Release 信息，请先点击「检查更新」".to_string())?;
            let ranked = rank_windows_assets(
                &rel.assets,
                AssetRankMode::UpdateMatching(target_app.install_kind),
            );
            let best = ranked
                .into_iter()
                .next()
                .ok_or_else(|| "最新 Release 中未找到适配 Windows 的安装包或压缩包".to_string())?;
            (
                best.name,
                best.download_url,
                best.size_bytes,
                best.inferred_kind,
                Some(rel.version),
            )
        };

    let proxy_cfg = app.state::<AppState>().config.read().unwrap().settings.proxy.clone();
    let install_root = oss.config.read().unwrap().settings.default_install_root.clone();
    let staging = staging_downloads_dir(&install_root);

    oss.update_task(app, task_id, |t| {
        t.stage = OssTaskStage::Downloading;
        t.message = Some(format!("正在下载 {asset_name}…"));
        t.logs.push(format!("下载更新包: {asset_name}"));
    });

    let app_for_prog = app.clone();
    let tid_for_prog = task_id.to_string();
    let downloaded_path = download_asset_to_staging(
        &proxy_cfg,
        &asset_url,
        &staging,
        &asset_name,
        asset_size,
        cancel_rx,
        move |dl, total, speed, pct| {
            let o = app_for_prog.state::<OssManager>();
            o.update_task(&app_for_prog, &tid_for_prog, |t| {
                t.downloaded_bytes = dl;
                t.total_bytes = total;
                t.speed_bps = speed;
                t.percent = pct;
            });
        },
    )
    .await?;

    // Check if target app is currently running
    let running_pids = {
        let app_state = app.state::<AppState>();
        let mut sys = app_state.sys.lock().unwrap();
        find_running_pids_in_dir_or_exe(
            &mut sys,
            target_app.exe_path.as_deref(),
            target_app.install_dir.as_deref(),
        )
    };
    let was_running = !running_pids.is_empty();

    if asset_kind.is_portable() || target_app.install_kind.is_portable() && !asset_kind.is_installer()
    {
        if was_running {
            oss.update_task(app, task_id, |t| {
                t.stage = OssTaskStage::Stopping;
                t.message = Some(format!("正在停止运行中的 {}…", target_app.name));
                t.logs.push(format!("检测到运行进程 {:?}，先温和关闭", running_pids));
            });
            let _ = close_app_smart(&running_pids, true).await;
            tokio::time::sleep(std::time::Duration::from_millis(400)).await;
            let leftover = {
                let app_state = app.state::<AppState>();
                let mut sys = app_state.sys.lock().unwrap();
                find_running_pids_in_dir_or_exe(
                    &mut sys,
                    target_app.exe_path.as_deref(),
                    target_app.install_dir.as_deref(),
                )
            };
            if !leftover.is_empty() {
                let _ = force_kill_pids(&leftover);
                tokio::time::sleep(std::time::Duration::from_millis(300)).await;
            }
        }

        oss.update_task(app, task_id, |t| {
            t.stage = OssTaskStage::Replacing;
            t.message = Some("正在原地替换便携版文件（保留现有配置）…".to_string());
        });

        let lower_name = asset_name.to_ascii_lowercase();
        if lower_name.ends_with(".zip") || lower_name.ends_with(".7z") {
            let target_dir = target_app
                .install_dir
                .as_deref()
                .map(PathBuf::from)
                .or_else(|| {
                    target_app
                        .exe_path
                        .as_deref()
                        .and_then(|e| Path::new(e).parent())
                        .map(Path::to_path_buf)
                })
                .ok_or_else(|| "无法确定便携版目标目录".to_string())?;

            let dl_c = downloaded_path.clone();
            let td_c = target_dir.clone();
            let preserve = input.preserve_configs;
            tokio::task::spawn_blocking(move || {
                install_or_replace_portable_dir(&dl_c, &td_c, preserve)
            })
            .await
            .map_err(|e| format!("便携替换任务异常: {e}"))??;
        } else {
            let target_exe = target_app
                .exe_path
                .as_deref()
                .map(PathBuf::from)
                .or_else(|| {
                    target_app
                        .install_dir
                        .as_deref()
                        .map(|d| Path::new(d).join(&asset_name))
                })
                .ok_or_else(|| "无法确定单文件目标路径".to_string())?;
            let dl_c = downloaded_path.clone();
            let te_c = target_exe.clone();
            tokio::task::spawn_blocking(move || install_or_replace_portable_single(&dl_c, &te_c))
                .await
                .map_err(|e| format!("单文件替换异常: {e}"))??;
        }

        let _ = fs::remove_file(&downloaded_path);
        refresh_single_app_after_change(app, &target_app.id, release_ver.clone()).await;

        if was_running {
            if let Some(exe) = oss
                .config
                .read()
                .unwrap()
                .apps
                .iter()
                .find(|a| a.id == target_app.id)
                .and_then(|a| a.exe_path.clone())
            {
                if Path::new(&exe).is_file() {
                    let mut cmd = Command::new(&exe);
                    if let Some(p) = Path::new(&exe).parent() {
                        cmd.current_dir(p);
                    }
                    let _ = cmd.spawn();
                }
            }
        }
        return Ok(format!("已原地更新便携版 {}", target_app.name));
    }

    // Installer update flow
    if was_running && target_app.allow_silent_update {
        oss.update_task(app, task_id, |t| {
            t.stage = OssTaskStage::Stopping;
            t.message = Some(format!("静默更新前停止 {}…", target_app.name));
        });
        let _ = close_app_smart(&running_pids, true).await;
    }

    oss.update_task(app, task_id, |t| {
        t.stage = OssTaskStage::Installing;
        t.message = Some(if target_app.allow_silent_update {
            "正在静默运行安装程序…".to_string()
        } else {
            "已拉起更新安装向导，请按提示完成更新…".to_string()
        });
        t.logs
            .push(format!("启动安装程序: {}", downloaded_path.display()));
    });

    let dl_c = downloaded_path.clone();
    let dir_c = target_app.install_dir.clone();
    let effective_kind = if target_app.install_kind.is_installer() {
        target_app.install_kind
    } else {
        asset_kind
    };
    let silent = target_app.allow_silent_update;
    let exit_code = tokio::task::spawn_blocking(move || {
        execute_installer_and_wait(&dl_c, effective_kind, dir_c.as_deref(), silent)
    })
    .await
    .map_err(|e| format!("安装程序执行异常: {e}"))??;

    let _ = fs::remove_file(&downloaded_path);
    oss.update_task(app, task_id, |t| {
        t.stage = OssTaskStage::Verifying;
        t.message = Some("正在核对更新后的本地版本…".to_string());
        t.logs.push(format!("安装程序已退出 (exit={exit_code})"));
    });

    refresh_single_app_after_change(app, &target_app.id, None).await;
    Ok(format!("已完成 {} 的更新流程", target_app.name))
}

async fn refresh_single_app_after_change(
    app: &AppHandle,
    app_id: &str,
    fallback_version: Option<String>,
) {
    let handle = app.clone();
    let aid = app_id.to_string();
    let linked_changed = tokio::task::spawn_blocking(move || {
        let oss = handle.state::<OssManager>();
        let app_state = handle.state::<AppState>();
        {
            let mut cfg = oss.config.write().unwrap();
            refresh_local_app_states(&mut cfg.apps);
            if let Some(item) = cfg.apps.iter_mut().find(|a| a.id == aid) {
                if let Some(fv) = fallback_version {
                    // For portable apps without PE version info, stamp the installed release version.
                    let has_pe = item
                        .exe_path
                        .as_deref()
                        .map(|p| read_exe_pe_metadata(Path::new(p)).file_version.is_some())
                        .unwrap_or(false);
                    if !has_pe || item.installed_version.is_none() {
                        item.installed_version = Some(fv);
                    }
                }
                item.skipped_version = None;
            }
        }
        let _ = oss.persist_config();
        oss.icon_cache.write().unwrap().clear();
        let apps_now = oss.config.read().unwrap().apps.clone();
        sync_linked_managed_apps(&app_state, &apps_now)
    })
    .await
    .unwrap_or(false);

    if linked_changed {
        let _ = refresh_and_emit_dashboard(app).await;
    }
}

#[tauri::command]
pub fn cancel_oss_task(oss: State<'_, OssManager>, task_id: String) -> Result<(), String> {
    if let Some(tx) = oss.cancel_senders.lock().unwrap().get(&task_id) {
        let _ = tx.send(true);
        Ok(())
    } else {
        Err("当前任务无法取消或已结束".to_string())
    }
}

#[tauri::command]
pub async fn uninstall_oss_app(
    app: AppHandle,
    app_id: String,
    also_remove_linked_windows_app: bool,
) -> Result<OssTaskSummary, String> {
    let oss = app.state::<OssManager>();
    let target = oss
        .config
        .read()
        .unwrap()
        .apps
        .iter()
        .find(|a| a.id == app_id)
        .cloned()
        .ok_or_else(|| "未找到对应的开源软件".to_string())?;

    let task_id = Uuid::new_v4().to_string();
    let summary = OssTaskSummary {
        task_id: task_id.clone(),
        app_id: Some(target.id.clone()),
        app_name: target.name.clone(),
        repo_full_name: Some(target.repo_full_name.clone()),
        kind: OssTaskKind::Uninstall,
        stage: OssTaskStage::Uninstalling,
        downloaded_bytes: 0,
        total_bytes: 0,
        speed_bps: 0,
        percent: 0,
        started_at: Utc::now().timestamp_millis(),
        finished_at: None,
        message: Some(format!("正在卸载 {}…", target.name)),
        error: None,
        logs: vec![format!("开始卸载 {}", target.name)],
    };
    oss.register_task(summary.clone(), None);
    let _ = app.emit(
        EVENT_OSS_TASK_EVENT,
        OssTaskEvent {
            task: summary.clone(),
        },
    );

    let handle = app.clone();
    let tid = task_id.clone();
    tokio::spawn(async move {
        let res =
            execute_uninstall_pipeline(&handle, &tid, target, also_remove_linked_windows_app).await;
        let oss = handle.state::<OssManager>();
        match res {
            Ok(msg) => {
                oss.update_task(&handle, &tid, |t| {
                    t.stage = OssTaskStage::Succeeded;
                    t.percent = 100;
                    t.finished_at = Some(Utc::now().timestamp_millis());
                    t.message = Some(msg.clone());
                    t.logs.push(msg);
                });
            }
            Err(err) => {
                oss.update_task(&handle, &tid, |t| {
                    t.stage = OssTaskStage::Failed;
                    t.finished_at = Some(Utc::now().timestamp_millis());
                    t.error = Some(err.clone());
                    t.logs.push(format!("卸载失败: {err}"));
                });
            }
        }
        oss.finish_task_cleanup(&tid);
        let _ = emit_oss_snapshot(&handle);
    });

    Ok(summary)
}

async fn execute_uninstall_pipeline(
    app: &AppHandle,
    task_id: &str,
    target: OssApp,
    also_remove_linked_windows_app: bool,
) -> Result<String, String> {
    let oss = app.state::<OssManager>();
    let app_state = app.state::<AppState>();

    // Stop running processes first for portable apps
    if target.install_kind.is_portable() {
        let pids = {
            let mut sys = app_state.sys.lock().unwrap();
            find_running_pids_in_dir_or_exe(
                &mut sys,
                target.exe_path.as_deref(),
                target.install_dir.as_deref(),
            )
        };
        if !pids.is_empty() {
            oss.update_task(app, task_id, |t| {
                t.stage = OssTaskStage::Stopping;
                t.message = Some(format!("正在关闭运行中的 {}…", target.name));
            });
            let _ = close_app_smart(&pids, true).await;
            tokio::time::sleep(std::time::Duration::from_millis(300)).await;
        }

        let target_path = if target.install_kind == OssInstallKind::PortableSingle {
            target
                .install_dir
                .as_deref()
                .map(PathBuf::from)
                .or_else(|| target.exe_path.as_deref().map(PathBuf::from))
        } else {
            target.install_dir.as_deref().map(PathBuf::from)
        }
        .ok_or_else(|| "未记录该便携软件的目录路径".to_string())?;

        oss.update_task(app, task_id, |t| {
            t.stage = OssTaskStage::Uninstalling;
            t.message = Some(format!("正在移入 Windows 回收站: {}", target_path.display()));
            t.logs
                .push(format!("移入回收站: {}", target_path.display()));
        });
        let p_c = target_path.clone();
        tokio::task::spawn_blocking(move || move_path_to_recycle_bin(&p_c))
            .await
            .map_err(|e| format!("回收站操作异常: {e}"))??;
    } else if let Some(ref uninst) = target
        .uninstall_string
        .as_deref()
        .filter(|s| !s.trim().is_empty())
    {
        let u = uninst.to_string();
        oss.update_task(app, task_id, |t| {
            t.logs.push(format!("调用卸载程序: {u}"));
        });
        tokio::task::spawn_blocking(move || execute_uninstall_string_and_wait(&u))
            .await
            .map_err(|e| format!("卸载程序任务异常: {e}"))??;
    } else if let Some(ref wid) = target.winget_id.as_deref().filter(|s| !s.trim().is_empty()) {
        let app_c = app.clone();
        let tid_c = task_id.to_string();
        run_winget_command_streaming("uninstall", wid, move |line| {
            let o = app_c.state::<OssManager>();
            o.update_task(&app_c, &tid_c, |t| t.logs.push(line));
        })
        .await?;
    } else {
        return Err("未检测到可用的卸载命令，且软件并非便携版目录".to_string());
    }

    // Verify whether uninstalled (for installers, user might have cancelled the wizard!)
    let still_exists = if target.install_kind.is_portable() {
        target
            .install_dir
            .as_deref()
            .map(|d| Path::new(d).exists())
            .unwrap_or(false)
    } else {
        let reg_after = tokio::task::spawn_blocking(scan_uninstall_registry)
            .await
            .unwrap_or_default();
        let reg_still = target.registry_key.as_deref().map(|rk| {
            reg_after
                .iter()
                .any(|r| r.registry_key.eq_ignore_ascii_case(rk))
        });
        let exe_still = target
            .exe_path
            .as_deref()
            .map(|e| Path::new(e).is_file())
            .unwrap_or(false);
        reg_still.unwrap_or(false) && exe_still
    };

    if still_exists {
        return Err("检测到程序仍在系统中（可能已取消卸载向导），已保留纳管记录".to_string());
    }

    {
        let mut cfg = oss.config.write().unwrap();
        cfg.apps.retain(|a| a.id != target.id);
    }
    oss.persist_config()?;

    if also_remove_linked_windows_app {
        if let Some(ref mid) = target.linked_managed_app_id {
            {
                let mut wcfg = app_state.config.write().unwrap();
                wcfg.apps.retain(|a| a.id != *mid);
                for g in &mut wcfg.groups {
                    g.app_ids.retain(|id| id != mid);
                }
            }
            let _ = app_state.persist_config_public();
            let _ = refresh_and_emit_dashboard(app).await;
        }
    }

    Ok(format!("已卸载并移除 {}", target.name))
}

#[tauri::command]
pub fn remove_oss_app_record(
    app: AppHandle,
    app_id: String,
) -> Result<OssDashboardSnapshot, String> {
    let oss = app.state::<OssManager>();
    {
        let mut cfg = oss.config.write().unwrap();
        cfg.apps.retain(|a| a.id != app_id);
    }
    oss.persist_config()?;
    Ok(emit_oss_snapshot(&app))
}

#[tauri::command]
pub fn reorder_oss_apps(
    app: AppHandle,
    app_ids: Vec<String>,
) -> Result<OssDashboardSnapshot, String> {
    let oss = app.state::<OssManager>();
    {
        let mut cfg = oss.config.write().unwrap();
        let rank: HashMap<&str, i32> = app_ids
            .iter()
            .enumerate()
            .map(|(idx, id)| (id.as_str(), idx as i32))
            .collect();
        let fallback_base = app_ids.len() as i32;
        for (i, item) in cfg.apps.iter_mut().enumerate() {
            item.order = rank
                .get(item.id.as_str())
                .copied()
                .unwrap_or(fallback_base + i as i32);
        }
        cfg.apps.sort_by_key(|a| a.order);
        for (idx, item) in cfg.apps.iter_mut().enumerate() {
            item.order = idx as i32;
        }
    }
    oss.persist_config()?;
    Ok(emit_oss_snapshot(&app))
}

#[tauri::command]
pub async fn update_oss_app(
    app: AppHandle,
    input: UpdateOssAppInput,
) -> Result<OssDashboardSnapshot, String> {
    let repo = parse_user_repo_input(&input.repo_full_name)
        .ok_or_else(|| "GitHub 仓库格式无效，应为 owner/repo".to_string())?;
    let oss = app.state::<OssManager>();
    let mut prerelease_changed = false;
    {
        let mut cfg = oss.config.write().unwrap();
        let Some(item) = cfg.apps.iter_mut().find(|a| a.id == input.id) else {
            return Err("未找到对应的开源软件".to_string());
        };
        if item.install_kind != input.install_kind {
            item.install_kind = input.install_kind;
            item.install_kind_manual = true;
        }
        if item.include_prerelease != input.include_prerelease {
            prerelease_changed = true;
        }
        item.name = input.name.trim().to_string();
        item.repo_full_name = repo;
        item.install_dir = input.install_dir.filter(|s| !s.trim().is_empty());
        item.exe_path = input.exe_path.filter(|s| !s.trim().is_empty());
        item.installed_version = input.installed_version.filter(|s| !s.trim().is_empty());
        item.winget_id = input.winget_id.filter(|s| !s.trim().is_empty());
        item.include_prerelease = input.include_prerelease;
        item.allow_silent_update = input.allow_silent_update;
        item.skipped_version = input.skipped_version.filter(|s| !s.trim().is_empty());
        item.tags = input
            .tags
            .into_iter()
            .map(|t| t.trim().to_string())
            .filter(|t| !t.is_empty())
            .collect();
        item.note = input.note.trim().to_string();
    }
    oss.persist_config()?;
    oss.icon_cache.write().unwrap().clear();

    let apps_now = oss.config.read().unwrap().apps.clone();
    if sync_linked_managed_apps(&app.state::<AppState>(), &apps_now) {
        let _ = refresh_and_emit_dashboard(&app).await;
    }

    if prerelease_changed {
        let _ = run_check_updates_internal(&app, Some(input.id)).await;
    }

    Ok(emit_oss_snapshot(&app))
}

#[tauri::command]
pub fn skip_oss_app_version(
    app: AppHandle,
    app_id: String,
    version: Option<String>,
) -> Result<OssDashboardSnapshot, String> {
    let oss = app.state::<OssManager>();
    {
        let mut cfg = oss.config.write().unwrap();
        let Some(item) = cfg.apps.iter_mut().find(|a| a.id == app_id) else {
            return Err("未找到对应的开源软件".to_string());
        };
        item.skipped_version = version.filter(|s| !s.trim().is_empty());
    }
    oss.persist_config()?;
    Ok(emit_oss_snapshot(&app))
}

#[tauri::command]
pub async fn launch_or_focus_oss_app(app: AppHandle, app_id: String) -> Result<String, String> {
    let oss = app.state::<OssManager>();
    let target = oss
        .config
        .read()
        .unwrap()
        .apps
        .iter()
        .find(|a| a.id == app_id)
        .cloned()
        .ok_or_else(|| "未找到对应的开源软件".to_string())?;

    let pids = {
        let app_state = app.state::<AppState>();
        let mut sys = app_state.sys.lock().unwrap();
        find_running_pids_in_dir_or_exe(
            &mut sys,
            target.exe_path.as_deref(),
            target.install_dir.as_deref(),
        )
    };

    if !pids.is_empty() {
        let woke_tray = wake_tauri_tray_icon(&pids);
        if woke_tray {
            return Ok("focused".to_string());
        }
        if focus_or_restore_app(&pids).unwrap_or(false) {
            return Ok("focused".to_string());
        }
        return Ok("already_running".to_string());
    }

    let exe_str = target
        .exe_path
        .as_deref()
        .filter(|s| !s.trim().is_empty())
        .ok_or_else(|| format!("{} 未记录主可执行文件路径，请在详情页指定", target.name))?;
    let exe_path = Path::new(exe_str);
    if !exe_path.is_file() {
        return Err(format!("可执行文件不存在: {}", exe_path.display()));
    }
    let mut cmd = Command::new(exe_path);
    if let Some(parent) = exe_path.parent() {
        cmd.current_dir(parent);
    }
    cmd.spawn()
        .map_err(|e| format!("启动 {} 失败: {e}", target.name))?;

    let handle = app.clone();
    tokio::spawn(async move {
        tokio::time::sleep(std::time::Duration::from_millis(800)).await;
        let _ = emit_oss_snapshot(&handle);
    });

    Ok("launched".to_string())
}

#[tauri::command]
pub async fn link_oss_to_windows_app(
    app: AppHandle,
    app_id: String,
) -> Result<OssDashboardSnapshot, String> {
    let oss = app.state::<OssManager>();
    let app_state = app.state::<AppState>();

    let target = oss
        .config
        .read()
        .unwrap()
        .apps
        .iter()
        .find(|a| a.id == app_id)
        .cloned()
        .ok_or_else(|| "未找到对应的开源软件".to_string())?;

    let exe_path = target
        .exe_path
        .as_deref()
        .filter(|s| !s.trim().is_empty() && Path::new(s).is_file())
        .ok_or_else(|| "请先确保该开源软件已定位有效的主 .exe 文件".to_string())?
        .to_string();

    let exe_key = normalize_path_key(&exe_path);
    let managed_id = {
        let mut wcfg = app_state.config.write().unwrap();
        // Reuse existing Windows app if already linked or pointing to the same exe
        if let Some(existing) = wcfg.apps.iter_mut().find(|a| {
            a.oss_app_id.as_deref() == Some(target.id.as_str())
                || a.custom_exe
                    .as_deref()
                    .map(normalize_path_key)
                    .map(|k| k == exe_key)
                    .unwrap_or(false)
        }) {
            existing.hidden = false;
            existing.oss_app_id = Some(target.id.clone());
            existing.id.clone()
        } else {
            let next_order = wcfg.apps.iter().map(|a| a.order).max().unwrap_or(-1) + 1;
            let new_id = format!("manual:{}", Uuid::new_v4());
            wcfg.apps.push(ManagedApp {
                id: new_id.clone(),
                name: target.name.clone(),
                source_kind: AppSourceKind::Manual,
                repo_dir: target.local_repo_dir.clone(),
                build_dir: None,
                build_output_exe: None,
                deployed_exe: None,
                deployed_commit: None,
                custom_exe: Some(exe_path),
                build_command: None,
                launch_args: Vec::new(),
                silent_args: Vec::new(),
                working_dir: target.install_dir.clone(),
                tray_resident: false,
                heng_doc_dir_name: None,
                source_icon_path: None,
                probe: ServiceProbeConfig::default(),
                oss_app_id: Some(target.id.clone()),
                hidden: false,
                order: next_order,
            });
            new_id
        }
    };

    app_state.persist_config_public()?;

    {
        let mut cfg = oss.config.write().unwrap();
        if let Some(item) = cfg.apps.iter_mut().find(|a| a.id == target.id) {
            item.linked_managed_app_id = Some(managed_id);
        }
    }
    oss.persist_config()?;
    let _ = refresh_and_emit_dashboard(&app).await;
    Ok(emit_oss_snapshot(&app))
}

#[tauri::command]
pub fn update_oss_settings(
    app: AppHandle,
    input: UpdateOssSettingsInput,
) -> Result<OssDashboardSnapshot, String> {
    let oss = app.state::<OssManager>();
    {
        let mut cfg = oss.config.write().unwrap();
        let cleaned_dirs: Vec<String> = input
            .scan_dirs
            .into_iter()
            .map(|d| d.trim().to_string())
            .filter(|d| !d.is_empty())
            .collect();
        cfg.settings.scan_dirs = if cleaned_dirs.is_empty() {
            vec![r"D:\Tools".to_string()]
        } else {
            cleaned_dirs
        };
        let root = input.default_install_root.trim();
        cfg.settings.default_install_root = if root.is_empty() {
            r"D:\Tools".to_string()
        } else {
            root.to_string()
        };
        cfg.settings.exclude_dev_toolchains = input.exclude_dev_toolchains;
        cfg.settings.auto_check_updates = input.auto_check_updates;

        if let Some(raw_pat) = input.manual_pat {
            let trimmed = raw_pat.trim();
            if trimmed.is_empty() {
                cfg.settings.github_pat_encrypted.clear();
            } else {
                cfg.settings.github_pat_encrypted = encrypt_secret(trimmed)?;
            }
        }
    }
    oss.persist_config()?;
    Ok(emit_oss_snapshot(&app))
}

#[tauri::command]
pub fn export_oss_manifest(oss: State<'_, OssManager>, dest_path: String) -> Result<usize, String> {
    let apps = oss.config.read().unwrap().apps.clone();
    export_manifest_to_file(&apps, Path::new(&dest_path))
}

#[tauri::command]
pub fn inspect_oss_manifest(
    oss: State<'_, OssManager>,
    file_path: String,
) -> Result<OssImportPreview, String> {
    let apps = oss.config.read().unwrap().apps.clone();
    inspect_manifest_file(Path::new(&file_path), &apps)
}

#[tauri::command]
pub async fn start_batch_oss_import(
    app: AppHandle,
    input: StartBatchImportInput,
) -> Result<OssTaskSummary, String> {
    if input.items.is_empty() {
        return Err("请至少选择一项要安装的开源软件".to_string());
    }
    let oss = app.state::<OssManager>();
    let task_id = Uuid::new_v4().to_string();
    let total_items = input.items.len();

    let summary = OssTaskSummary {
        task_id: task_id.clone(),
        app_id: None,
        app_name: format!("批量恢复 {total_items} 款开源软件"),
        repo_full_name: None,
        kind: OssTaskKind::BatchInstall,
        stage: OssTaskStage::Queued,
        downloaded_bytes: 0,
        total_bytes: 0,
        speed_bps: 0,
        percent: 0,
        started_at: Utc::now().timestamp_millis(),
        finished_at: None,
        message: Some(format!("准备批量安装 {total_items} 款软件…")),
        error: None,
        logs: vec![format!("开始批量安装队列（共 {total_items} 项）")],
    };

    let (cancel_tx, cancel_rx) = watch::channel(false);
    oss.register_task(summary.clone(), Some(cancel_tx));
    let _ = app.emit(
        EVENT_OSS_TASK_EVENT,
        OssTaskEvent {
            task: summary.clone(),
        },
    );

    let handle = app.clone();
    let tid = task_id.clone();
    tokio::spawn(async move {
        let mut succeeded = 0usize;
        let mut failed = 0usize;
        let install_root = if input.install_root.trim().is_empty() {
            handle
                .state::<OssManager>()
                .config
                .read()
                .unwrap()
                .settings
                .default_install_root
                .clone()
        } else {
            input.install_root.trim().to_string()
        };

        for (idx, item) in input.items.into_iter().enumerate() {
            if *cancel_rx.borrow() {
                break;
            }
            let o = handle.state::<OssManager>();
            let step_label = format!("[{}/{}] {}", idx + 1, total_items, item.name);
            o.update_task(&handle, &tid, |t| {
                t.stage = OssTaskStage::Downloading;
                t.message = Some(format!("正在解析 {step_label}…"));
                t.logs.push(format!("--- {step_label} ({}) ---", item.repo_full_name));
            });

            let proxy_cfg = handle
                .state::<AppState>()
                .config
                .read()
                .unwrap()
                .settings
                .proxy
                .clone();
            let (pat, existing_apps) = {
                let cfg = o.config.read().unwrap();
                (cfg.settings.github_pat_encrypted.clone(), cfg.apps.clone())
            };
            let cache_snap = o.cache.read().unwrap().clone();

            let preview_res = preview_github_repo_for_install(
                &proxy_cfg,
                &o.auth,
                &pat,
                &cache_snap,
                &item.repo_full_name,
                item.include_prerelease,
                &install_root,
                &existing_apps,
            )
            .await;

            match preview_res {
                Ok((preview, repo_info, rel_cached)) => {
                    {
                        let mut c = o.cache.write().unwrap();
                        c.github_repos
                            .insert(repo_info.repo_full_name.to_ascii_lowercase(), repo_info);
                        c.github_releases.insert(
                            release_cache_key(&rel_cached.repo_full_name, rel_cached.include_prerelease),
                            rel_cached,
                        );
                    }
                    o.persist_cache();

                    let Some(release) = preview.release else {
                        failed += 1;
                        o.update_task(&handle, &tid, |t| {
                            t.logs.push(format!("{step_label}: 仓库暂无 Release，已跳过"));
                        });
                        continue;
                    };
                    let ranked = if item.preferred_install_kind != OssInstallKind::Unknown {
                        rank_windows_assets(
                            &release.assets,
                            AssetRankMode::UpdateMatching(item.preferred_install_kind),
                        )
                    } else {
                        preview.assets
                    };
                    let Some(asset) = ranked.into_iter().next() else {
                        failed += 1;
                        o.update_task(&handle, &tid, |t| {
                            t.logs.push(format!("{step_label}: 未找到适配 Windows 资产，已跳过"));
                        });
                        continue;
                    };

                    let folder = if item.folder_name.trim().is_empty() {
                        item.repo_full_name
                            .split('/')
                            .nth(1)
                            .unwrap_or(&item.name)
                            .to_string()
                    } else {
                        item.folder_name.clone()
                    };
                    let target_dir = Path::new(&install_root)
                        .join(folder)
                        .to_string_lossy()
                        .to_string();

                    let app_id = make_oss_app_id(&item.repo_full_name);
                    let single_input = StartOssInstallInput {
                        repo_full_name: item.repo_full_name.clone(),
                        app_name: Some(item.name.clone()),
                        release_tag: release.tag_name,
                        release_version: release.version,
                        asset_name: asset.name,
                        asset_url: asset.download_url,
                        asset_size: asset.size_bytes,
                        asset_kind: asset.inferred_kind,
                        target_dir,
                        include_prerelease: item.include_prerelease,
                        tags: item.tags,
                        note: item.note,
                    };

                    match execute_install_pipeline(
                        &handle,
                        &tid,
                        &app_id,
                        &item.name,
                        &item.repo_full_name,
                        single_input,
                        cancel_rx.clone(),
                    )
                    .await
                    {
                        Ok(_) => {
                            succeeded += 1;
                            o.update_task(&handle, &tid, |t| {
                                t.logs.push(format!("{step_label}: 安装完成"));
                            });
                        }
                        Err(e) => {
                            failed += 1;
                            o.update_task(&handle, &tid, |t| {
                                t.logs.push(format!("{step_label}: 失败 - {e}"));
                            });
                        }
                    }
                }
                Err(e) => {
                    failed += 1;
                    o.update_task(&handle, &tid, |t| {
                        t.logs.push(format!("{step_label}: 解析失败 - {e}"));
                    });
                }
            }
        }

        let o = handle.state::<OssManager>();
        let cancelled = *cancel_rx.borrow();
        o.update_task(&handle, &tid, |t| {
            t.stage = if cancelled {
                OssTaskStage::Cancelled
            } else if failed > 0 && succeeded == 0 {
                OssTaskStage::Failed
            } else {
                OssTaskStage::Succeeded
            };
            t.percent = 100;
            t.finished_at = Some(Utc::now().timestamp_millis());
            t.message = Some(format!(
                "批量恢复结束：成功 {succeeded} 项，失败/跳过 {failed} 项"
            ));
        });
        o.finish_task_cleanup(&tid);
        let _ = emit_oss_snapshot(&handle);
    });

    Ok(summary)
}
