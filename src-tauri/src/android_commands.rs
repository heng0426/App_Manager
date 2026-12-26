use crate::android_adb::{
    capture_android_crash_log, clear_android_app_data, connect_wifi_device,
    disconnect_wifi_device, enable_usb_wifi_debugging, force_stop_android_app,
    inspect_device_apps, install_apk_on_device, launch_android_app, list_adb_devices,
    normalize_wifi_endpoint, pair_wifi_device, probe_adb_device_identity, uninstall_android_app,
    InstallOutcome,
};
use crate::android_discovery::{
    android_watch_paths, archive_android_apk, build_gradle_env_vars,
    compute_default_archive_apk_path, inspect_android_git_build_info_detailed, inspect_apk_metadata,
    parse_manual_android_project, resolve_android_toolchain, resolve_effective_apk_path,
    resolve_gradle_task,
};
use crate::commands::{refresh_and_emit_dashboard, AppState, EVENT_BUILD_LOG};
use crate::git_build::{current_head_commit, resolve_clean_head_for_mark_paths, CREATE_NO_WINDOW};
use crate::icon_extractor::resolve_android_icon_data_url;
use crate::models::{
    AdbDevice, AddAndroidApkInput, AddAndroidProjectInput, AndroidApkMetadata, AndroidApp,
    AndroidAppView, AndroidBuildVariant, AndroidDashboardSnapshot, AndroidInstallResult,
    AndroidLogcatSnapshot, AndroidSourceKind, BuildLogEvent, BuildStage, BuildTaskSummary,
    RecentWifiDevice, UpdateAndroidAppInput,
};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use tauri::{AppHandle, Emitter, Manager, State};
use tokio::io::{AsyncBufReadExt, BufReader};
use tokio::process::Command as AsyncCommand;
use uuid::Uuid;

pub const EVENT_ANDROID_UPDATED: &str = "android-updated";

fn require_adb_path(state: &AppState) -> Result<String, String> {
    let settings = state.config.read().unwrap().settings.android.clone();
    let toolchain = resolve_android_toolchain(&settings);
    toolchain
        .adb_path
        .filter(|p| Path::new(p).is_file())
        .ok_or_else(|| "未检测到 adb.exe，请在「设置 → Android 工具链」检查 SDK 路径".to_string())
}

pub async fn resolve_online_adb_serial(
    app: &AppHandle,
    preferred: Option<String>,
) -> Result<String, String> {
    let (adb, saved_serial) = {
        let st = app.state::<AppState>();
        let adb = require_adb_path(&st)?;
        let saved = st.config.read().unwrap().settings.android.selected_device_serial.clone();
        (adb, saved)
    };
    let pref = preferred.filter(|s| !s.trim().is_empty()).or(saved_serial);
    let serial = tokio::task::spawn_blocking(move || {
        let devs = list_adb_devices(&adb).unwrap_or_default();
        pref.filter(|s| devs.iter().any(|d| d.serial == *s && d.state == "device"))
            .or_else(|| {
                devs.into_iter()
                    .find(|d| d.state == "device")
                    .map(|d| d.serial)
            })
    })
    .await
    .map_err(|e| format!("查询 ADB 设备异常: {e}"))?;

    serial.ok_or_else(|| "未检测到在线的 Android 真机".to_string())
}

const MAX_RECENT_WIFI_DEVICES: usize = 6;

fn upsert_recent_wifi_device(
    list: &mut Vec<RecentWifiDevice>,
    endpoint: &str,
    device_id: Option<String>,
    device_name: Option<String>,
    model: Option<String>,
    now_ts: i64,
) -> bool {
    let ep = normalize_wifi_endpoint(endpoint);
    if ep.is_empty() {
        return false;
    }
    let norm_id = device_id
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());
    let norm_name = device_name
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());
    let norm_model = model
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());

    let prev_match = list.iter().find(|item| {
        item.endpoint.eq_ignore_ascii_case(&ep)
            || norm_id.as_deref().is_some_and(|id| {
                item.device_id
                    .as_deref()
                    .is_some_and(|old| old.eq_ignore_ascii_case(id))
            })
    });

    let merged = RecentWifiDevice {
        endpoint: ep.clone(),
        device_id: norm_id.or_else(|| prev_match.and_then(|m| m.device_id.clone())),
        device_name: norm_name.or_else(|| prev_match.and_then(|m| m.device_name.clone())),
        model: norm_model.or_else(|| prev_match.and_then(|m| m.model.clone())),
        last_connected_at: now_ts,
    };

    let dedup_id = merged.device_id.clone();
    let mut next = Vec::with_capacity(list.len() + 1);
    next.push(merged);
    for item in list.iter() {
        if item.endpoint.eq_ignore_ascii_case(&ep) {
            continue;
        }
        if let (Some(new_id), Some(old_id)) = (dedup_id.as_deref(), item.device_id.as_deref()) {
            if new_id.eq_ignore_ascii_case(old_id) {
                continue;
            }
        }
        next.push(item.clone());
    }
    if next.len() > MAX_RECENT_WIFI_DEVICES {
        next.truncate(MAX_RECENT_WIFI_DEVICES);
    }
    if *list == next {
        return false;
    }
    *list = next;
    true
}

fn reconcile_online_wifi_devices(
    list: &mut Vec<RecentWifiDevice>,
    devices: &[AdbDevice],
    now_ts: i64,
) -> bool {
    let mut changed = false;
    for dev in devices {
        if dev.transport != "wifi" || dev.state != "device" || !dev.serial.contains(':') {
            continue;
        }
        let ep = normalize_wifi_endpoint(&dev.serial);
        if ep.is_empty() {
            continue;
        }
        let dev_id = dev
            .hardware_serial
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty());
        let dev_name = dev
            .device_name
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty());
        let dev_model = dev
            .model
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty());

        let exact_idx = list
            .iter()
            .position(|item| item.endpoint.eq_ignore_ascii_case(&ep));
        let has_dup_id = dev_id.is_some_and(|id| {
            list.iter().enumerate().any(|(idx, item)| {
                Some(idx) != exact_idx
                    && item
                        .device_id
                        .as_deref()
                        .is_some_and(|old| old.eq_ignore_ascii_case(id))
            })
        });

        if let Some(idx) = exact_idx {
            let existing = &list[idx];
            let id_same = dev_id.is_none() || existing.device_id.as_deref() == dev_id;
            let name_same = dev_name.is_none() || existing.device_name.as_deref() == dev_name;
            let model_same = dev_model.is_none() || existing.model.as_deref() == dev_model;
            if id_same && name_same && model_same && !has_dup_id {
                continue;
            }
            let keep_ts = if existing.last_connected_at > 0 {
                existing.last_connected_at
            } else {
                now_ts
            };
            let merged_id = dev_id
                .map(str::to_string)
                .or_else(|| existing.device_id.clone());
            let merged_name = dev_name
                .map(str::to_string)
                .or_else(|| existing.device_name.clone());
            let merged_model = dev_model
                .map(str::to_string)
                .or_else(|| existing.model.clone());
            list[idx] = RecentWifiDevice {
                endpoint: ep.clone(),
                device_id: merged_id.clone(),
                device_name: merged_name,
                model: merged_model,
                last_connected_at: keep_ts,
            };
            if let Some(ref id) = merged_id {
                let keep_ep = ep.clone();
                list.retain(|item| {
                    item.endpoint.eq_ignore_ascii_case(&keep_ep)
                        || item
                            .device_id
                            .as_deref()
                            .map(|old| !old.eq_ignore_ascii_case(id))
                            .unwrap_or(true)
                });
            }
            changed = true;
        } else if upsert_recent_wifi_device(
            list,
            &ep,
            dev_id.map(str::to_string),
            dev_name.map(str::to_string),
            dev_model.map(str::to_string),
            now_ts,
        ) {
            changed = true;
        }
    }
    changed
}

pub fn build_android_snapshot_blocking(
    state: &AppState,
    requested_serial: Option<String>,
) -> AndroidDashboardSnapshot {
    let cfg = state.config.read().unwrap().clone();
    let toolchain = resolve_android_toolchain(&cfg.settings.android);
    let visible_apps: Vec<AndroidApp> = cfg
        .android_apps
        .iter()
        .filter(|a| !a.hidden)
        .cloned()
        .collect();

    let preferred = requested_serial
        .filter(|s| !s.trim().is_empty())
        .or_else(|| cfg.settings.android.selected_device_serial.clone());

    let pkgs: Vec<String> = visible_apps
        .iter()
        .map(|a| a.package_name.clone())
        .collect();

    // Overlap `list_adb_devices` and `inspect_device_apps(preferred)` into a single parallel Wi-Fi wave.
    let (devices, prefetched_states) = if let Some(adb) = toolchain.adb_path.as_deref() {
        if let Some(pref_serial) = preferred.as_deref() {
            std::thread::scope(|scope| {
                let dev_handle = scope.spawn(move || list_adb_devices(adb).unwrap_or_default());
                let app_handle = scope.spawn(move || inspect_device_apps(adb, pref_serial, &pkgs));
                let devs = dev_handle.join().unwrap_or_default();
                let states = app_handle.join().unwrap_or_default();
                (devs, Some((pref_serial.to_string(), states)))
            })
        } else {
            (list_adb_devices(adb).unwrap_or_default(), None)
        }
    } else {
        (Vec::new(), None)
    };

    let selected_serial = preferred
        .filter(|s| devices.iter().any(|d| d.serial == *s && d.state == "device"))
        .or_else(|| {
            devices
                .iter()
                .find(|d| d.state == "device")
                .map(|d| d.serial.clone())
        })
        .or_else(|| devices.first().map(|d| d.serial.clone()));

    let active_online_serial = selected_serial.as_deref().filter(|serial| {
        devices
            .iter()
            .any(|d| d.serial == *serial && d.state == "device")
    });

    let device_app_states = if let (Some(adb), Some(serial)) =
        (toolchain.adb_path.as_deref(), active_online_serial)
    {
        match prefetched_states {
            Some((pref_s, states)) if pref_s == serial => states,
            _ => {
                let fallback_pkgs: Vec<String> = visible_apps
                    .iter()
                    .map(|a| a.package_name.clone())
                    .collect();
                inspect_device_apps(adb, serial, &fallback_pkgs)
            }
        }
    } else {
        HashMap::new()
    };

    let mut icon_map = state.android_icon_cache.write().unwrap();
    let mut verified_commits: Vec<(String, String)> = Vec::new();
    let mut views = Vec::with_capacity(visible_apps.len());
    for mut app in visible_apps {
        let dev_state = device_app_states.get(&app.package_name).cloned();
        let (git_build, verified_commit) =
            inspect_android_git_build_info_detailed(&app, &toolchain, dev_state.as_ref());
        if let Some(commit) = verified_commit {
            app.archived_commit = Some(commit.clone());
            verified_commits.push((app.id.clone(), commit));
        }
        let icon_data_url = if let Some(cached) = icon_map.get(&app.id) {
            cached.clone()
        } else {
            let resolved = resolve_android_icon_data_url(
                &state.data_dir,
                app.source_icon_path.as_deref(),
                git_build.effective_apk_path.as_deref(),
            );
            icon_map.insert(app.id.clone(), resolved.clone());
            resolved
        };
        let is_building = state.builds.is_app_building(&app.id);
        views.push(AndroidAppView {
            app,
            icon_data_url,
            git_build,
            device_state: dev_state,
            is_building,
        });
    }
    drop(icon_map);
    views.sort_by_key(|v| v.app.order);

    let (recent_wifi_devices, need_persist_cfg) = {
        let mut cfg_w = state.config.write().unwrap();
        let mut changed = reconcile_online_wifi_devices(
            &mut cfg_w.settings.android.recent_wifi_devices,
            &devices,
            chrono::Utc::now().timestamp(),
        );
        for (id, commit) in &verified_commits {
            if let Some(item) = cfg_w.android_apps.iter_mut().find(|a| a.id == *id) {
                if item.archived_commit.as_deref() != Some(commit.as_str()) {
                    item.archived_commit = Some(commit.clone());
                    changed = true;
                }
            }
        }
        (cfg_w.settings.android.recent_wifi_devices.clone(), changed)
    };
    if need_persist_cfg {
        let _ = state.persist_config_public();
    }

    AndroidDashboardSnapshot {
        devices,
        selected_serial,
        toolchain,
        apps: views,
        recent_wifi_devices,
    }
}

pub async fn emit_android_snapshot(
    app: &AppHandle,
    requested_serial: Option<String>,
) -> Option<AndroidDashboardSnapshot> {
    let start_seq = app.state::<AppState>().current_android_selection_seq();
    let handle = app.clone();
    let snap = tokio::task::spawn_blocking(move || {
        let st = handle.state::<AppState>();
        build_android_snapshot_blocking(&st, requested_serial)
    })
    .await
    .ok()?;
    // Guard against emitting a stale snapshot after the user already switched to another device.
    if app.state::<AppState>().current_android_selection_seq() == start_seq {
        let _ = app.emit(EVENT_ANDROID_UPDATED, &snap);
    }
    Some(snap)
}

#[tauri::command]
pub async fn get_android_dashboard(
    app: AppHandle,
    device_serial: Option<String>,
    rescan: Option<bool>,
) -> Result<AndroidDashboardSnapshot, String> {
    let do_rescan = rescan.unwrap_or(false);
    let handle = app.clone();
    tokio::task::spawn_blocking(move || {
        let st = handle.state::<AppState>();
        if do_rescan {
            let _ = st.sync_discovered_apps();
        }
        build_android_snapshot_blocking(&st, device_serial)
    })
    .await
    .map_err(|e| format!("读取 Android 面板失败: {e}"))
}

#[tauri::command]
pub async fn select_android_device(
    app: AppHandle,
    serial: Option<String>,
) -> Result<AndroidDashboardSnapshot, String> {
    let next_serial = serial.clone().filter(|s| !s.trim().is_empty());
    let my_seq = {
        let st = app.state::<AppState>();
        let mut cfg = st.config.write().unwrap();
        cfg.settings.android.selected_device_serial = next_serial.clone();
        st.next_android_selection_seq()
    };
    app.state::<AppState>().persist_config_public()?;
    let handle = app.clone();
    let snap = tokio::task::spawn_blocking(move || {
        let st = handle.state::<AppState>();
        build_android_snapshot_blocking(&st, next_serial)
    })
    .await
    .map_err(|e| format!("刷新 Android 状态失败: {e}"))?;
    if app.state::<AppState>().current_android_selection_seq() == my_seq {
        let _ = app.emit(EVENT_ANDROID_UPDATED, &snap);
    }
    Ok(snap)
}

#[tauri::command]
pub async fn adb_connect_wifi(
    app: AppHandle,
    endpoint: String,
) -> Result<AndroidDashboardSnapshot, String> {
    let adb = require_adb_path(&app.state::<AppState>())?;
    let ep = normalize_wifi_endpoint(&endpoint);
    if ep.is_empty() {
        return Err("请输入无线调试地址（如 192.168.1.100:5555）".to_string());
    }
    let ep_run = ep.clone();
    let identity = tokio::task::spawn_blocking(move || {
        connect_wifi_device(&adb, &ep_run)?;
        Ok::<_, String>(probe_adb_device_identity(&adb, &ep_run))
    })
    .await
    .map_err(|e| format!("无线连接异常: {e}"))??;

    {
        let st = app.state::<AppState>();
        let mut cfg = st.config.write().unwrap();
        upsert_recent_wifi_device(
            &mut cfg.settings.android.recent_wifi_devices,
            &ep,
            identity.hardware_serial,
            identity.device_name,
            identity.model,
            chrono::Utc::now().timestamp(),
        );
        cfg.settings.android.selected_device_serial = Some(ep.clone());
        st.next_android_selection_seq();
    }
    app.state::<AppState>().persist_config_public()?;
    emit_android_snapshot(&app, Some(ep))
        .await
        .ok_or_else(|| "刷新设备列表失败".to_string())
}

#[tauri::command]
pub fn remove_recent_wifi_devices(
    state: State<'_, AppState>,
    endpoints: Vec<String>,
) -> Result<Vec<RecentWifiDevice>, String> {
    let targets: Vec<String> = endpoints
        .into_iter()
        .flat_map(|ep| {
            let raw = ep.trim().to_string();
            let norm = normalize_wifi_endpoint(&raw);
            [raw, norm]
        })
        .filter(|s| !s.is_empty())
        .collect();
    let updated = {
        let mut cfg = state.config.write().unwrap();
        if !targets.is_empty() {
            cfg.settings.android.recent_wifi_devices.retain(|item| {
                !targets
                    .iter()
                    .any(|t| item.endpoint.eq_ignore_ascii_case(t))
            });
        }
        cfg.settings.android.recent_wifi_devices.clone()
    };
    state.persist_config_public()?;
    Ok(updated)
}

#[tauri::command]
pub async fn adb_pair_wifi(
    state: State<'_, AppState>,
    endpoint: String,
    pairing_code: String,
) -> Result<String, String> {
    let adb = require_adb_path(&state)?;
    tokio::task::spawn_blocking(move || pair_wifi_device(&adb, &endpoint, &pairing_code))
        .await
        .map_err(|e| format!("配对任务异常: {e}"))?
}

#[tauri::command]
pub async fn adb_disconnect_wifi(
    app: AppHandle,
    endpoint: String,
) -> Result<AndroidDashboardSnapshot, String> {
    let adb = require_adb_path(&app.state::<AppState>())?;
    let ep = endpoint.trim().to_string();
    let ep_run = ep.clone();
    tokio::task::spawn_blocking(move || disconnect_wifi_device(&adb, &ep_run))
        .await
        .map_err(|e| format!("断开无线设备异常: {e}"))??;

    {
        let st = app.state::<AppState>();
        let mut cfg = st.config.write().unwrap();
        if cfg.settings.android.selected_device_serial.as_deref() == Some(ep.as_str()) {
            cfg.settings.android.selected_device_serial = None;
        }
        st.next_android_selection_seq();
    }
    let _ = app.state::<AppState>().persist_config_public();

    emit_android_snapshot(&app, None)
        .await
        .ok_or_else(|| "刷新设备列表失败".to_string())
}

#[tauri::command]
pub async fn adb_enable_usb_wifi(
    app: AppHandle,
    usb_serial: String,
) -> Result<AndroidDashboardSnapshot, String> {
    let adb = require_adb_path(&app.state::<AppState>())?;
    let (endpoint, identity) =
        tokio::task::spawn_blocking(move || enable_usb_wifi_debugging(&adb, &usb_serial))
            .await
            .map_err(|e| format!("USB 转无线调试异常: {e}"))??;

    {
        let st = app.state::<AppState>();
        let mut cfg = st.config.write().unwrap();
        upsert_recent_wifi_device(
            &mut cfg.settings.android.recent_wifi_devices,
            &endpoint,
            identity.hardware_serial,
            identity.device_name,
            identity.model,
            chrono::Utc::now().timestamp(),
        );
        cfg.settings.android.selected_device_serial = Some(endpoint.clone());
        st.next_android_selection_seq();
    }
    app.state::<AppState>().persist_config_public()?;
    emit_android_snapshot(&app, Some(endpoint))
        .await
        .ok_or_else(|| "刷新设备列表失败".to_string())
}

#[tauri::command]
pub async fn inspect_android_apk(
    state: State<'_, AppState>,
    apk_path: String,
) -> Result<AndroidApkMetadata, String> {
    let settings = state.config.read().unwrap().settings.android.clone();
    let toolchain = resolve_android_toolchain(&settings);
    tokio::task::spawn_blocking(move || inspect_apk_metadata(Path::new(&apk_path), &toolchain))
        .await
        .map_err(|e| format!("解析 APK 异常: {e}"))?
}

#[tauri::command]
pub async fn add_android_project(
    app: AppHandle,
    input: AddAndroidProjectInput,
) -> Result<AndroidDashboardSnapshot, String> {
    let (deploy_root, next_order) = {
        let st = app.state::<AppState>();
        let cfg = st.config.read().unwrap();
        let next = cfg
            .android_apps
            .iter()
            .map(|a| a.order)
            .max()
            .unwrap_or(-1)
            + 1;
        (PathBuf::from(&cfg.settings.deploy_root), next)
    };

    let app_id = format!("android-proj:{}", Uuid::new_v4());
    let parsed = parse_manual_android_project(
        Path::new(input.project_dir.trim()),
        input.name.as_deref(),
        &deploy_root,
        &app_id,
        next_order,
    )?;

    {
        let st = app.state::<AppState>();
        let mut cfg = st.config.write().unwrap();
        if let Some(existing) = cfg
            .android_apps
            .iter_mut()
            .find(|a| a.project_dir == parsed.project_dir && a.package_name == parsed.package_name)
        {
            existing.hidden = false;
        } else {
            cfg.android_apps.push(parsed);
        }
    }
    app.state::<AppState>().persist_config_public()?;
    let _ = refresh_and_emit_dashboard(&app).await;
    emit_android_snapshot(&app, None)
        .await
        .ok_or_else(|| "刷新 Android 列表失败".to_string())
}

#[tauri::command]
pub async fn add_android_apk(
    app: AppHandle,
    input: AddAndroidApkInput,
) -> Result<AndroidDashboardSnapshot, String> {
    let apk_path = input.apk_path.trim().to_string();
    if apk_path.is_empty() || !Path::new(&apk_path).is_file() {
        return Err(format!("所选 APK 文件不存在: {apk_path}"));
    }

    let toolchain = {
        let st = app.state::<AppState>();
        let cfg = st.config.read().unwrap();
        resolve_android_toolchain(&cfg.settings.android)
    };

    let apk_clone = apk_path.clone();
    let meta = tokio::task::spawn_blocking(move || inspect_apk_metadata(Path::new(&apk_clone), &toolchain))
        .await
        .ok()
        .and_then(Result::ok);

    let package_name = input
        .package_name
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
        .or_else(|| meta.as_ref().map(|m| m.package_name.clone()))
        .ok_or_else(|| "无法解析包名，请手动填写 applicationId".to_string())?;

    let fallback_name = Path::new(&apk_path)
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("Android APK")
        .to_string();
    let display_name = input
        .name
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
        .or_else(|| meta.as_ref().and_then(|m| m.app_name.clone()))
        .unwrap_or(fallback_name);

    {
        let st = app.state::<AppState>();
        let mut cfg = st.config.write().unwrap();
        let next_order = cfg
            .android_apps
            .iter()
            .map(|a| a.order)
            .max()
            .unwrap_or(-1)
            + 1;
        cfg.android_apps.push(AndroidApp {
            id: format!("android-apk:{}", Uuid::new_v4()),
            name: display_name,
            source_kind: AndroidSourceKind::ManualApk,
            package_name,
            launch_activity: meta.and_then(|m| m.launch_activity),
            repo_dir: None,
            project_dir: None,
            module_dir: "app".to_string(),
            build_variant: AndroidBuildVariant::Release,
            build_variant_manual: false,
            custom_gradle_task: None,
            custom_apk_path: Some(apk_path),
            archived_apk_path: None,
            archived_commit: None,
            source_icon_path: None,
            hidden: false,
            order: next_order,
        });
    }

    app.state::<AppState>().persist_config_public()?;
    let _ = refresh_and_emit_dashboard(&app).await;
    emit_android_snapshot(&app, None)
        .await
        .ok_or_else(|| "刷新 Android 列表失败".to_string())
}

#[tauri::command]
pub async fn update_android_app(
    app: AppHandle,
    input: UpdateAndroidAppInput,
) -> Result<AndroidDashboardSnapshot, String> {
    if input.name.trim().is_empty() {
        return Err("应用名称不能为空".to_string());
    }
    if input.package_name.trim().is_empty() {
        return Err("包名 (applicationId) 不能为空".to_string());
    }

    {
        let st = app.state::<AppState>();
        let mut cfg = st.config.write().unwrap();
        let deploy_root = PathBuf::from(&cfg.settings.deploy_root);
        let target = cfg
            .android_apps
            .iter_mut()
            .find(|a| a.id == input.id)
            .ok_or_else(|| "未找到目标 Android 应用".to_string())?;

        let variant_changed = target.build_variant != input.build_variant;
        target.name = input.name.trim().to_string();
        target.package_name = input.package_name.trim().to_string();
        target.launch_activity = input
            .launch_activity
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty());
        target.build_variant = input.build_variant;
        if variant_changed {
            target.build_variant_manual = true;
        }
        target.custom_gradle_task = input
            .custom_gradle_task
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty());
        target.custom_apk_path = input
            .custom_apk_path
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty());

        let next_archived = input
            .archived_apk_path
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty());

        if variant_changed && target.source_kind != AndroidSourceKind::ManualApk {
            let folder = target
                .repo_dir
                .as_deref()
                .and_then(|r| Path::new(r).file_name())
                .and_then(|n| n.to_str())
                .unwrap_or(&target.name);
            target.archived_apk_path =
                compute_default_archive_apk_path(&deploy_root, folder, target.build_variant);
        } else {
            target.archived_apk_path = next_archived;
        }
    }

    {
        let st = app.state::<AppState>();
        st.android_icon_cache.write().unwrap().remove(&input.id);
        st.persist_config_public()?;
    }

    emit_android_snapshot(&app, None)
        .await
        .ok_or_else(|| "刷新 Android 列表失败".to_string())
}

#[tauri::command]
pub async fn mark_android_app_up_to_date(
    app: AppHandle,
    app_id: String,
) -> Result<AndroidDashboardSnapshot, String> {
    let target = {
        let st = app.state::<AppState>();
        let cfg = st.config.read().unwrap();
        cfg.android_apps
            .iter()
            .find(|a| a.id == app_id)
            .cloned()
            .ok_or_else(|| "未找到目标 Android 应用".to_string())?
    };

    let has_apk = resolve_effective_apk_path(&target)
        .map(|p| p.is_file())
        .unwrap_or(false);
    if !has_apk {
        return Err("尚未找到已构建的 APK，无法标记为最新".to_string());
    }

    let repo_dir = target
        .repo_dir
        .clone()
        .filter(|s| Path::new(s).is_dir())
        .ok_or_else(|| "未关联有效的本地源码仓库".to_string())?;

    let scope_dir = target.project_dir.clone();
    let module_dir = target.module_dir.clone();
    let head_commit = tokio::task::spawn_blocking(move || {
        let repo_path = Path::new(&repo_dir);
        let watch_paths = scope_dir
            .as_deref()
            .map(|p| android_watch_paths(Path::new(p), &module_dir))
            .unwrap_or_default();
        resolve_clean_head_for_mark_paths(
            repo_path,
            scope_dir.as_deref().map(Path::new),
            &watch_paths,
        )
    })
    .await
    .map_err(|e| format!("读取 Git 状态失败: {e}"))??;

    {
        let st = app.state::<AppState>();
        let mut cfg = st.config.write().unwrap();
        if let Some(item) = cfg.android_apps.iter_mut().find(|a| a.id == app_id) {
            item.archived_commit = Some(head_commit);
        }
        drop(cfg);
        st.persist_config_public()?;
    }

    emit_android_snapshot(&app, None)
        .await
        .ok_or_else(|| "刷新 Android 列表失败".to_string())
}

#[tauri::command]
pub async fn remove_android_app(
    app: AppHandle,
    app_id: String,
) -> Result<AndroidDashboardSnapshot, String> {
    {
        let st = app.state::<AppState>();
        let mut cfg = st.config.write().unwrap();
        if let Some(pos) = cfg.android_apps.iter().position(|a| a.id == app_id) {
            if cfg.android_apps[pos].source_kind == AndroidSourceKind::DiscoveredGradle {
                cfg.android_apps[pos].hidden = true;
            } else {
                cfg.android_apps.remove(pos);
            }
        }
    }
    app.state::<AppState>().persist_config_public()?;
    let _ = refresh_and_emit_dashboard(&app).await;
    emit_android_snapshot(&app, None)
        .await
        .ok_or_else(|| "刷新 Android 列表失败".to_string())
}

#[tauri::command]
pub async fn reorder_android_apps(
    app: AppHandle,
    app_ids: Vec<String>,
) -> Result<AndroidDashboardSnapshot, String> {
    {
        let st = app.state::<AppState>();
        let mut cfg = st.config.write().unwrap();
        let mut rank: HashMap<&str, i32> = HashMap::with_capacity(app_ids.len());
        for (idx, id) in app_ids.iter().enumerate() {
            rank.insert(id.as_str(), idx as i32);
        }
        let tail_start = app_ids.len() as i32;
        let mut extra = 0i32;
        for item in &mut cfg.android_apps {
            if let Some(&pos) = rank.get(item.id.as_str()) {
                item.order = pos;
            } else {
                item.order = tail_start + extra;
                extra += 1;
            }
        }
        cfg.android_apps.sort_by_key(|a| a.order);
    }
    app.state::<AppState>().persist_config_public()?;
    emit_android_snapshot(&app, None)
        .await
        .ok_or_else(|| "保存排序失败".to_string())
}

#[tauri::command]
pub async fn start_android_build(
    app: AppHandle,
    app_id: String,
    install_after: bool,
    device_serial: Option<String>,
) -> Result<BuildTaskSummary, String> {
    let (target, deploy_root, android_settings) = {
        let st = app.state::<AppState>();
        if st.builds.is_app_building(&app_id) {
            return Err("该 Android 应用正在构建中，请等待当前任务完成".to_string());
        }
        let cfg = st.config.read().unwrap();
        let target = cfg
            .android_apps
            .iter()
            .find(|a| a.id == app_id)
            .cloned()
            .ok_or_else(|| "未找到目标 Android 应用".to_string())?;
        (
            target,
            PathBuf::from(&cfg.settings.deploy_root),
            cfg.settings.android.clone(),
        )
    };

    let project_dir = target
        .project_dir
        .clone()
        .filter(|s| Path::new(s).is_dir())
        .ok_or_else(|| format!("{} 未关联本地 Android Gradle 源码目录，无法编译", target.name))?;

    let gradlew = Path::new(&project_dir).join("gradlew.bat");
    if !gradlew.is_file() {
        return Err(format!("找不到 Gradle Wrapper: {}", gradlew.display()));
    }

    let toolchain = resolve_android_toolchain(&android_settings);
    if !toolchain.java_ok {
        return Err("未找到有效 JDK（JAVA_HOME），请在设置中检查 Android 工具链".to_string());
    }
    if install_after && !toolchain.adb_ok {
        return Err("未找到 adb.exe，无法在编译后自动安装到真机".to_string());
    }

    let gradle_task = resolve_gradle_task(&target);
    let task = BuildTaskSummary {
        task_id: Uuid::new_v4().to_string(),
        app_id: target.id.clone(),
        app_name: format!("{} (Android)", target.name),
        stage: BuildStage::Queued,
        started_at: chrono::Utc::now().timestamp(),
        finished_at: None,
        was_running: false,
        error: None,
        logs: vec![format!(
            "[App Manager] 准备构建 {} (gradlew.bat {gradle_task})",
            target.name
        )],
    };

    {
        let st = app.state::<AppState>();
        st.builds.insert_task(task.clone());
    }

    let handle = app.clone();
    let task_id = task.task_id.clone();
    let auto_launch = android_settings.auto_launch_after_install;
    let target_serial = device_serial
        .filter(|s| !s.trim().is_empty())
        .or(android_settings.selected_device_serial);

    tauri::async_runtime::spawn(async move {
        run_android_build_pipeline(
            handle,
            task_id,
            target,
            project_dir,
            gradle_task,
            deploy_root,
            toolchain,
            install_after,
            auto_launch,
            target_serial,
        )
        .await;
    });

    let _ = refresh_and_emit_dashboard(&app).await;
    let _ = emit_android_snapshot(&app, None).await;
    Ok(task)
}

#[allow(clippy::too_many_arguments)]
async fn run_android_build_pipeline(
    app: AppHandle,
    task_id: String,
    target: AndroidApp,
    project_dir: String,
    gradle_task: String,
    deploy_root: PathBuf,
    toolchain: crate::models::AndroidToolchainStatus,
    install_after: bool,
    auto_launch: bool,
    target_serial: Option<String>,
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

    let total_steps = if install_after { 3 } else { 2 };
    let env_vars = build_gradle_env_vars(&toolchain);
    emit(
        BuildStage::Building,
        Some(format!(
            "[Stage 1/{total_steps}] 执行 Gradle 构建: .\\gradlew.bat {gradle_task} --console=plain (cwd: {project_dir})"
        )),
        None,
    );
    if let Some(ref gh) = toolchain.gradle_user_home {
        emit(
            BuildStage::Building,
            Some(format!(
                "[ENV] JAVA_HOME={} | GRADLE_USER_HOME={gh}",
                toolchain.java_home.as_deref().unwrap_or("")
            )),
            None,
        );
    }

    let mut cmd = AsyncCommand::new("cmd");
    let full_cmd = format!("gradlew.bat {gradle_task} --console=plain");
    cmd.args(["/C", &full_cmd])
        .current_dir(&project_dir)
        .stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::piped());
    for (k, v) in &env_vars {
        cmd.env(k, v);
    }
    #[cfg(windows)]
    cmd.creation_flags(CREATE_NO_WINDOW);

    let mut child = match cmd.spawn() {
        Ok(c) => c,
        Err(e) => {
            emit(
                BuildStage::Failed,
                Some(format!("[ERROR] 启动 Gradle 进程失败: {e}")),
                Some(format!("启动 Gradle 进程失败: {e}")),
            );
            let _ = refresh_and_emit_dashboard(&app).await;
            let _ = emit_android_snapshot(&app, None).await;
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
            Some("[App Manager] Gradle 构建已被用户取消".to_string()),
            None,
        );
        let _ = refresh_and_emit_dashboard(&app).await;
        let _ = emit_android_snapshot(&app, None).await;
        return;
    }

    match exit_status {
        Ok(s) if s.success() => {}
        Ok(s) => {
            let msg = format!("Gradle 构建失败，退出码: {}", s.code().unwrap_or(-1));
            emit(BuildStage::Failed, Some(format!("[ERROR] {msg}")), Some(msg));
            let _ = refresh_and_emit_dashboard(&app).await;
            let _ = emit_android_snapshot(&app, None).await;
            return;
        }
        Err(e) => {
            let msg = format!("等待 Gradle 退出异常: {e}");
            emit(BuildStage::Failed, Some(format!("[ERROR] {msg}")), Some(msg));
            let _ = refresh_and_emit_dashboard(&app).await;
            let _ = emit_android_snapshot(&app, None).await;
            return;
        }
    }

    // Stage 2: Archive APK to independent folder
    emit(
        BuildStage::Deploying,
        Some(format!(
            "[Stage 2/{total_steps}] 正在归档 APK 到独立目录..."
        )),
        None,
    );

    let archived_path = match archive_android_apk(&target, &deploy_root) {
        Ok(dest) => {
            emit(
                BuildStage::Deploying,
                Some(format!("[OK] APK 已归档至 {}", dest.display())),
                None,
            );
            dest
        }
        Err(e) => {
            emit(BuildStage::Failed, Some(format!("[ERROR] {e}")), Some(e));
            let _ = refresh_and_emit_dashboard(&app).await;
            let _ = emit_android_snapshot(&app, None).await;
            return;
        }
    };

    let head_commit = target
        .repo_dir
        .as_deref()
        .and_then(|r| current_head_commit(Path::new(r)));
    {
        let st = app.state::<AppState>();
        let mut cfg = st.config.write().unwrap();
        if let Some(item) = cfg.android_apps.iter_mut().find(|a| a.id == target.id) {
            item.archived_apk_path = Some(archived_path.to_string_lossy().to_string());
            if head_commit.is_some() {
                item.archived_commit = head_commit;
            }
        }
        drop(cfg);
        let _ = st.persist_config_public();
    }

    // Stage 3 (optional): Install to active ADB device and optionally auto-launch
    if install_after {
        let Some(adb_path) = toolchain.adb_path.clone() else {
            let msg = "编译与归档已完成，但未找到 adb.exe，跳过装机".to_string();
            emit(BuildStage::Failed, Some(format!("[ERROR] {msg}")), Some(msg));
            let _ = refresh_and_emit_dashboard(&app).await;
            let _ = emit_android_snapshot(&app, None).await;
            return;
        };

        let resolved_serial = {
            let adb_c = adb_path.clone();
            let pref = target_serial.clone();
            tokio::task::spawn_blocking(move || {
                let devs = list_adb_devices(&adb_c).unwrap_or_default();
                pref.filter(|s| devs.iter().any(|d| d.serial == *s && d.state == "device"))
                    .or_else(|| {
                        devs.into_iter()
                            .find(|d| d.state == "device")
                            .map(|d| d.serial)
                    })
            })
            .await
            .ok()
            .flatten()
        };

        let Some(serial) = resolved_serial else {
            let msg = "APK 已编译归档，但当前没有在线的 ADB 真机".to_string();
            emit(BuildStage::Failed, Some(format!("[ERROR] {msg}")), Some(msg));
            let _ = refresh_and_emit_dashboard(&app).await;
            let _ = emit_android_snapshot(&app, None).await;
            return;
        };

        emit(
            BuildStage::Installing,
            Some(format!(
                "[Stage 3/{total_steps}] 正在安装到真机 {serial} ({})...",
                archived_path.display()
            )),
            None,
        );

        let adb_c = adb_path.clone();
        let serial_c = serial.clone();
        let apk_c = archived_path.clone();
        let install_res = tokio::task::spawn_blocking(move || {
            install_apk_on_device(&adb_c, &serial_c, &apk_c, None)
        })
        .await
        .map_err(|e| format!("装机线程异常: {e}"));

        match install_res {
            Ok(Ok(InstallOutcome::Installed)) => {
                emit(
                    BuildStage::Installing,
                    Some(format!("[OK] 已覆盖安装到真机 {serial}")),
                    None,
                );
                if auto_launch {
                    emit(
                        BuildStage::Restarting,
                        Some(format!("正在真机上启动 {}...", target.name)),
                        None,
                    );
                    let adb_l = adb_path.clone();
                    let serial_l = serial.clone();
                    let pkg_l = target.package_name.clone();
                    let act_l = target.launch_activity.clone();
                    if let Ok(Err(e)) = tokio::task::spawn_blocking(move || {
                        launch_android_app(&adb_l, &serial_l, &pkg_l, act_l.as_deref())
                    })
                    .await
                    {
                        emit(
                            BuildStage::Succeeded,
                            Some(format!("[WARN] 安装成功但自动启动失败: {e}")),
                            None,
                        );
                        let _ = refresh_and_emit_dashboard(&app).await;
                        let _ = emit_android_snapshot(&app, Some(serial)).await;
                        return;
                    }
                }
            }
            Ok(Ok(InstallOutcome::SignatureConflict(detail))) => {
                let msg = format!(
                    "APK 已编译归档，但安装时签名冲突（请在卡片点击「安装」确认卸载旧版重装）: {detail}"
                );
                emit(BuildStage::Failed, Some(format!("[ERROR] {msg}")), Some(msg));
                let _ = refresh_and_emit_dashboard(&app).await;
                let _ = emit_android_snapshot(&app, Some(serial)).await;
                return;
            }
            Ok(Err(e)) | Err(e) => {
                emit(BuildStage::Failed, Some(format!("[ERROR] {e}")), Some(e));
                let _ = refresh_and_emit_dashboard(&app).await;
                let _ = emit_android_snapshot(&app, Some(serial)).await;
                return;
            }
        }
    }

    emit(
        BuildStage::Succeeded,
        Some(format!(
            "[DONE] {} {}",
            target.name,
            if install_after {
                "编译、归档并安装完成"
            } else {
                "编译与归档完成"
            }
        )),
        None,
    );
    let _ = refresh_and_emit_dashboard(&app).await;
    let _ = emit_android_snapshot(&app, None).await;
}

#[tauri::command]
pub async fn install_android_app(
    app: AppHandle,
    app_id: String,
    device_serial: String,
    force_reinstall: Option<bool>,
) -> Result<AndroidInstallResult, String> {
    let (target, adb_path, auto_launch) = {
        let st = app.state::<AppState>();
        let adb = require_adb_path(&st)?;
        let cfg = st.config.read().unwrap();
        let target = cfg
            .android_apps
            .iter()
            .find(|a| a.id == app_id)
            .cloned()
            .ok_or_else(|| "未找到目标 Android 应用".to_string())?;
        (target, adb, cfg.settings.android.auto_launch_after_install)
    };

    let apk_path = resolve_effective_apk_path(&target)
        .filter(|p| p.is_file())
        .ok_or_else(|| format!("{} 尚未生成可用 APK，请先编译", target.name))?;

    let force_pkg = if force_reinstall.unwrap_or(false) {
        Some(target.package_name.clone())
    } else {
        None
    };

    let adb_c = adb_path.clone();
    let serial_c = device_serial.clone();
    let outcome = tokio::task::spawn_blocking(move || {
        install_apk_on_device(&adb_c, &serial_c, &apk_path, force_pkg.as_deref())
    })
    .await
    .map_err(|e| format!("安装任务异常: {e}"))??;

    match outcome {
        InstallOutcome::SignatureConflict(detail) => Ok(AndroidInstallResult {
            status: "signature_conflict".to_string(),
            launched: false,
            message: detail,
        }),
        InstallOutcome::Installed => {
            let mut launched = false;
            if auto_launch {
                let adb_l = adb_path.clone();
                let serial_l = device_serial.clone();
                let pkg_l = target.package_name.clone();
                let act_l = target.launch_activity.clone();
                if let Ok(Ok(())) = tokio::task::spawn_blocking(move || {
                    launch_android_app(&adb_l, &serial_l, &pkg_l, act_l.as_deref())
                })
                .await
                {
                    launched = true;
                }
            }
            let _ = emit_android_snapshot(&app, Some(device_serial)).await;
            Ok(AndroidInstallResult {
                status: "installed".to_string(),
                launched,
                message: format!("已安装 {}", target.name),
            })
        }
    }
}

#[tauri::command]
pub async fn install_adhoc_apk(
    app: AppHandle,
    apk_path: String,
    device_serial: String,
    force_reinstall: Option<bool>,
) -> Result<AndroidInstallResult, String> {
    let (adb_path, toolchain, auto_launch) = {
        let st = app.state::<AppState>();
        let adb = require_adb_path(&st)?;
        let cfg = st.config.read().unwrap();
        let tc = resolve_android_toolchain(&cfg.settings.android);
        (adb, tc, cfg.settings.android.auto_launch_after_install)
    };

    let apk_pb = PathBuf::from(apk_path.trim());
    if !apk_pb.is_file() {
        return Err(format!("APK 文件不存在: {}", apk_pb.display()));
    }

    let apk_for_meta = apk_pb.clone();
    let meta = tokio::task::spawn_blocking(move || inspect_apk_metadata(&apk_for_meta, &toolchain))
        .await
        .ok()
        .and_then(Result::ok);

    let force_pkg = if force_reinstall.unwrap_or(false) {
        meta.as_ref().map(|m| m.package_name.clone())
    } else {
        None
    };

    let adb_c = adb_path.clone();
    let serial_c = device_serial.clone();
    let outcome = tokio::task::spawn_blocking(move || {
        install_apk_on_device(&adb_c, &serial_c, &apk_pb, force_pkg.as_deref())
    })
    .await
    .map_err(|e| format!("安装 APK 异常: {e}"))??;

    match outcome {
        InstallOutcome::SignatureConflict(detail) => Ok(AndroidInstallResult {
            status: "signature_conflict".to_string(),
            launched: false,
            message: detail,
        }),
        InstallOutcome::Installed => {
            let mut launched = false;
            if auto_launch {
                if let Some(ref m) = meta {
                    let adb_l = adb_path.clone();
                    let serial_l = device_serial.clone();
                    let pkg_l = m.package_name.clone();
                    let act_l = m.launch_activity.clone();
                    if let Ok(Ok(())) = tokio::task::spawn_blocking(move || {
                        launch_android_app(&adb_l, &serial_l, &pkg_l, act_l.as_deref())
                    })
                    .await
                    {
                        launched = true;
                    }
                }
            }
            let _ = emit_android_snapshot(&app, Some(device_serial)).await;
            let label = meta
                .as_ref()
                .and_then(|m| m.app_name.clone())
                .or_else(|| meta.as_ref().map(|m| m.package_name.clone()))
                .unwrap_or_else(|| "APK".to_string());
            Ok(AndroidInstallResult {
                status: "installed".to_string(),
                launched,
                message: format!("已临时安装 {label}"),
            })
        }
    }
}

#[tauri::command]
pub async fn launch_android_app_cmd(
    app: AppHandle,
    app_id: String,
    device_serial: String,
) -> Result<(), String> {
    let (adb, pkg, act) = {
        let st = app.state::<AppState>();
        let adb = require_adb_path(&st)?;
        let cfg = st.config.read().unwrap();
        let target = cfg
            .android_apps
            .iter()
            .find(|a| a.id == app_id)
            .ok_or_else(|| "未找到目标 Android 应用".to_string())?;
        (adb, target.package_name.clone(), target.launch_activity.clone())
    };

    let serial_c = device_serial.clone();
    tokio::task::spawn_blocking(move || launch_android_app(&adb, &serial_c, &pkg, act.as_deref()))
        .await
        .map_err(|e| format!("启动应用异常: {e}"))??;
    let _ = emit_android_snapshot(&app, Some(device_serial)).await;
    Ok(())
}

#[tauri::command]
pub async fn force_stop_android_app_cmd(
    app: AppHandle,
    app_id: String,
    device_serial: String,
) -> Result<(), String> {
    let (adb, pkg) = {
        let st = app.state::<AppState>();
        let adb = require_adb_path(&st)?;
        let cfg = st.config.read().unwrap();
        let target = cfg
            .android_apps
            .iter()
            .find(|a| a.id == app_id)
            .ok_or_else(|| "未找到目标 Android 应用".to_string())?;
        (adb, target.package_name.clone())
    };

    let serial_c = device_serial.clone();
    tokio::task::spawn_blocking(move || force_stop_android_app(&adb, &serial_c, &pkg))
        .await
        .map_err(|e| format!("强停应用异常: {e}"))??;
    let _ = emit_android_snapshot(&app, Some(device_serial)).await;
    Ok(())
}

#[tauri::command]
pub async fn uninstall_android_app_cmd(
    app: AppHandle,
    app_id: String,
    device_serial: String,
) -> Result<(), String> {
    let (adb, pkg) = {
        let st = app.state::<AppState>();
        let adb = require_adb_path(&st)?;
        let cfg = st.config.read().unwrap();
        let target = cfg
            .android_apps
            .iter()
            .find(|a| a.id == app_id)
            .ok_or_else(|| "未找到目标 Android 应用".to_string())?;
        (adb, target.package_name.clone())
    };

    let serial_c = device_serial.clone();
    tokio::task::spawn_blocking(move || uninstall_android_app(&adb, &serial_c, &pkg))
        .await
        .map_err(|e| format!("卸载应用异常: {e}"))??;
    let _ = emit_android_snapshot(&app, Some(device_serial)).await;
    Ok(())
}

#[tauri::command]
pub async fn clear_android_app_data_cmd(
    app: AppHandle,
    app_id: String,
    device_serial: String,
) -> Result<(), String> {
    let (adb, pkg) = {
        let st = app.state::<AppState>();
        let adb = require_adb_path(&st)?;
        let cfg = st.config.read().unwrap();
        let target = cfg
            .android_apps
            .iter()
            .find(|a| a.id == app_id)
            .ok_or_else(|| "未找到目标 Android 应用".to_string())?;
        (adb, target.package_name.clone())
    };

    let serial_c = device_serial.clone();
    tokio::task::spawn_blocking(move || clear_android_app_data(&adb, &serial_c, &pkg))
        .await
        .map_err(|e| format!("清除数据异常: {e}"))??;
    let _ = emit_android_snapshot(&app, Some(device_serial)).await;
    Ok(())
}

#[tauri::command]
pub async fn capture_android_crash_log_cmd(
    state: State<'_, AppState>,
    app_id: String,
    device_serial: String,
) -> Result<AndroidLogcatSnapshot, String> {
    let (adb, pkg) = {
        let adb = require_adb_path(&state)?;
        let cfg = state.config.read().unwrap();
        let target = cfg
            .android_apps
            .iter()
            .find(|a| a.id == app_id)
            .ok_or_else(|| "未找到目标 Android 应用".to_string())?;
        (adb, target.package_name.clone())
    };

    tokio::task::spawn_blocking(move || capture_android_crash_log(&adb, &device_serial, &pkg))
        .await
        .map_err(|e| format!("抓取崩溃日志异常: {e}"))?
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample_wifi_dev(
        serial: &str,
        state: &str,
        hw_serial: Option<&str>,
        name: Option<&str>,
        model: Option<&str>,
    ) -> AdbDevice {
        AdbDevice {
            serial: serial.to_string(),
            state: state.to_string(),
            model: model.map(str::to_string),
            product: None,
            transport: "wifi".to_string(),
            android_version: Some("15".to_string()),
            battery_level: Some(80),
            hardware_serial: hw_serial.map(str::to_string),
            device_name: name.map(str::to_string),
        }
    }

    #[test]
    fn upsert_deduplicates_same_device_when_ip_changes() {
        let mut list = Vec::new();
        assert!(upsert_recent_wifi_device(
            &mut list,
            "192.168.5.20:5555",
            Some("6fb39951".to_string()),
            Some("踏雪。的Mi 11".to_string()),
            Some("M2011K2C".to_string()),
            100,
        ));
        assert!(upsert_recent_wifi_device(
            &mut list,
            "192.168.5.88:5555",
            Some("pixel-001".to_string()),
            Some("Pixel 8".to_string()),
            Some("Pixel 8".to_string()),
            110,
        ));
        // Same Mi 11 reconnects with a new DHCP IP
        assert!(upsert_recent_wifi_device(
            &mut list,
            "192.168.5.65",
            Some("6fb39951".to_string()),
            Some("踏雪。的Mi 11".to_string()),
            Some("M2011K2C".to_string()),
            120,
        ));

        assert_eq!(list.len(), 2);
        assert_eq!(list[0].endpoint, "192.168.5.65:5555");
        assert_eq!(list[0].device_id.as_deref(), Some("6fb39951"));
        assert_eq!(list[1].endpoint, "192.168.5.88:5555");
        assert_eq!(list[1].device_id.as_deref(), Some("pixel-001"));
    }

    #[test]
    fn reconcile_updates_ip_is_idempotent_and_skips_mdns() {
        let mut list = vec![RecentWifiDevice {
            endpoint: "192.168.5.20:5555".to_string(),
            device_id: Some("6fb39951".to_string()),
            device_name: Some("踏雪。的Mi 11".to_string()),
            model: Some("M2011K2C".to_string()),
            last_connected_at: 100,
        }];
        let online = vec![
            sample_wifi_dev(
                "192.168.5.65:5555",
                "device",
                Some("6fb39951"),
                Some("踏雪。的Mi 11"),
                Some("M2011K2C"),
            ),
            sample_wifi_dev(
                "adb-6fb39951-xyz._adb-tls-connect._tcp",
                "device",
                Some("6fb39951"),
                Some("踏雪。的Mi 11"),
                Some("M2011K2C"),
            ),
        ];

        assert!(reconcile_online_wifi_devices(&mut list, &online, 200));
        assert_eq!(list.len(), 1);
        assert_eq!(list[0].endpoint, "192.168.5.65:5555");

        // Second poll with identical state must not report changes
        assert!(!reconcile_online_wifi_devices(&mut list, &online, 205));
    }
}
