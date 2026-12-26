use crate::models::{
    BackupExportResult, BackupInspectResult, BackupManifest, BackupManifestEntry,
    BackupRunningConflict, HengDocSummary, ManagedApp, RestoreResult, RuntimeInfo,
};
use crate::paths::{normalize_slug, restore_backups_dir};
use chrono::Local;
use std::collections::{BTreeMap, HashMap, HashSet};
use std::fs::{self, File};
use std::io::{self, Read, Write};
use std::path::{Component, Path, PathBuf};
use std::time::UNIX_EPOCH;
use zip::write::SimpleFileOptions;
use zip::{CompressionMethod, ZipArchive, ZipWriter};

const MANIFEST_FILENAME: &str = "manifest.json";
const MAX_SAFETY_SNAPSHOTS: usize = 5;

pub fn summarize_directory(dir: &Path) -> (usize, u64, Option<i64>) {
    if !dir.is_dir() {
        return (0, 0, None);
    }
    let mut stack = vec![dir.to_path_buf()];
    let mut file_count = 0usize;
    let mut total_bytes = 0u64;
    let mut latest_mtime: Option<i64> = None;

    while let Some(curr) = stack.pop() {
        let Ok(rd) = fs::read_dir(&curr) else {
            continue;
        };
        for entry in rd.flatten() {
            let p = entry.path();
            let Ok(meta) = entry.metadata() else {
                continue;
            };
            if meta.is_dir() {
                stack.push(p);
            } else if meta.is_file() {
                file_count += 1;
                total_bytes = total_bytes.saturating_add(meta.len());
                if let Ok(m) = meta.modified() {
                    if let Ok(dur) = m.duration_since(UNIX_EPOCH) {
                        let secs = dur.as_secs() as i64;
                        latest_mtime = Some(latest_mtime.map_or(secs, |prev| prev.max(secs)));
                    }
                }
            }
        }
    }

    (file_count, total_bytes, latest_mtime)
}

pub fn list_heng_doc_summaries(
    heng_doc_root: &Path,
    apps: &[ManagedApp],
) -> Vec<HengDocSummary> {
    if !heng_doc_root.is_dir() {
        return Vec::new();
    }

    let mut dirs: Vec<PathBuf> = fs::read_dir(heng_doc_root)
        .ok()
        .into_iter()
        .flatten()
        .flatten()
        .map(|e| e.path())
        .filter(|p| p.is_dir())
        .collect();
    dirs.sort();

    dirs.into_iter()
        .filter_map(|p| {
            let dir_name = p.file_name()?.to_str()?.to_string();
            let (file_count, total_bytes, modified_at) = summarize_directory(&p);
            let linked = find_linked_app(&dir_name, apps);
            Some(HengDocSummary {
                dir_name,
                full_path: p.to_string_lossy().to_string(),
                exists: true,
                file_count,
                total_bytes,
                modified_at,
                app_id: linked.map(|a| a.id.clone()),
                app_name: linked.map(|a| a.name.clone()),
            })
        })
        .collect()
}

pub fn find_linked_app<'a>(dir_name: &str, apps: &'a [ManagedApp]) -> Option<&'a ManagedApp> {
    let target_slug = normalize_slug(dir_name);
    apps.iter()
        .find(|a| {
            a.heng_doc_dir_name
                .as_deref()
                .map(|d| d.eq_ignore_ascii_case(dir_name))
                .unwrap_or(false)
        })
        .or_else(|| {
            apps.iter().find(|a| {
                normalize_slug(&a.name) == target_slug
                    || a.repo_dir
                        .as_deref()
                        .and_then(|r| Path::new(r).file_name())
                        .and_then(|n| n.to_str())
                        .map(|n| normalize_slug(n) == target_slug)
                        .unwrap_or(false)
            })
        })
}

fn should_skip_relative(rel: &Path, include_internal_backups: bool) -> bool {
    if include_internal_backups {
        return false;
    }
    if let Some(Component::Normal(first)) = rel.components().next() {
        let name = first.to_string_lossy();
        if name.eq_ignore_ascii_case("backups")
            || name.eq_ignore_ascii_case("restore-backups")
            || name.eq_ignore_ascii_case("icons")
            || name.eq_ignore_ascii_case("oss_cache.json")
        {
            return true;
        }
    }
    false
}

fn validate_safe_rel_path(raw_name: &str) -> Result<PathBuf, String> {
    let normalized = raw_name.replace('\\', "/");
    let p = Path::new(&normalized);
    if p.is_absolute() {
        return Err(format!("备份包含非法绝对路径: {raw_name}"));
    }
    let mut clean = PathBuf::new();
    for comp in p.components() {
        match comp {
            Component::Normal(seg) => clean.push(seg),
            Component::CurDir => {}
            Component::ParentDir | Component::RootDir | Component::Prefix(_) => {
                return Err(format!("备份包含非法路径穿越片段: {raw_name}"));
            }
        }
    }
    if clean.as_os_str().is_empty() {
        return Err("备份包含空路径条目".to_string());
    }
    Ok(clean)
}

pub fn export_heng_doc_zip(
    heng_doc_root: &Path,
    dir_names: &[String],
    include_internal_backups: bool,
    dest_zip: &Path,
) -> Result<BackupExportResult, String> {
    if dir_names.is_empty() {
        return Err("请至少勾选一个要备份的配置目录".to_string());
    }
    if let Some(parent) = dest_zip.parent() {
        fs::create_dir_all(parent)
            .map_err(|e| format!("创建备份输出目录失败 ({}): {e}", parent.display()))?;
    }

    let tmp_zip = dest_zip.with_extension("zip.tmp");
    let file = File::create(&tmp_zip)
        .map_err(|e| format!("创建临时压缩包失败 ({}): {e}", tmp_zip.display()))?;
    let mut writer = ZipWriter::new(file);
    let options = SimpleFileOptions::default().compression_method(CompressionMethod::Deflated);

    let mut manifest_entries = Vec::new();
    let mut total_files = 0usize;
    let mut total_bytes = 0u64;

    for dir_name in dir_names {
        let safe_dir = validate_safe_rel_path(dir_name)?;
        if safe_dir.components().count() != 1 {
            let _ = fs::remove_file(&tmp_zip);
            return Err(format!("非法的目录名: {dir_name}"));
        }
        let source_dir = heng_doc_root.join(&safe_dir);
        if !source_dir.is_dir() {
            continue;
        }

        let mut dir_files = 0usize;
        let mut dir_bytes = 0u64;
        let mut stack = vec![source_dir.clone()];

        while let Some(curr) = stack.pop() {
            let Ok(rd) = fs::read_dir(&curr) else {
                continue;
            };
            for entry in rd.flatten() {
                let full = entry.path();
                let Ok(rel_in_dir) = full.strip_prefix(&source_dir) else {
                    continue;
                };
                if should_skip_relative(rel_in_dir, include_internal_backups) {
                    continue;
                }
                let Ok(meta) = entry.metadata() else {
                    continue;
                };
                if meta.is_dir() {
                    stack.push(full);
                } else if meta.is_file() {
                    let archive_rel = safe_dir.join(rel_in_dir);
                    let archive_name = archive_rel.to_string_lossy().replace('\\', "/");
                    writer
                        .start_file(&archive_name, options)
                        .map_err(|e| format!("写入压缩条目失败 ({archive_name}): {e}"))?;
                    let mut src = File::open(&full)
                        .map_err(|e| format!("读取文件失败 ({}): {e}", full.display()))?;
                    io::copy(&mut src, &mut writer)
                        .map_err(|e| format!("压缩文件内容失败 ({archive_name}): {e}"))?;
                    dir_files += 1;
                    dir_bytes = dir_bytes.saturating_add(meta.len());
                }
            }
        }

        total_files += dir_files;
        total_bytes = total_bytes.saturating_add(dir_bytes);
        manifest_entries.push(BackupManifestEntry {
            dir_name: dir_name.clone(),
            file_count: dir_files,
            total_bytes: dir_bytes,
        });
    }

    let manifest = BackupManifest {
        format_version: 1,
        created_at: Local::now().to_rfc3339(),
        include_internal_backups,
        entries: manifest_entries.clone(),
    };
    let manifest_json =
        serde_json::to_string_pretty(&manifest).map_err(|e| format!("序列化清单失败: {e}"))?;
    writer
        .start_file(MANIFEST_FILENAME, options)
        .map_err(|e| format!("写入备份清单失败: {e}"))?;
    writer
        .write_all(manifest_json.as_bytes())
        .map_err(|e| format!("写入备份清单内容失败: {e}"))?;

    writer
        .finish()
        .map_err(|e| format!("完成压缩包写入失败: {e}"))?;

    if dest_zip.exists() {
        if fs::rename(&tmp_zip, dest_zip).is_err() {
            let _ = fs::remove_file(dest_zip);
            fs::rename(&tmp_zip, dest_zip)
                .map_err(|e| format!("替换目标压缩包失败 ({}): {e}", dest_zip.display()))?;
        }
    } else {
        fs::rename(&tmp_zip, dest_zip)
            .map_err(|e| format!("保存目标压缩包失败 ({}): {e}", dest_zip.display()))?;
    }

    Ok(BackupExportResult {
        zip_path: dest_zip.to_string_lossy().to_string(),
        dir_count: manifest_entries.len(),
        file_count: total_files,
        total_bytes,
    })
}

pub fn inspect_backup_zip(
    zip_path: &Path,
    apps: &[ManagedApp],
    runtime_map: &HashMap<String, RuntimeInfo>,
) -> Result<BackupInspectResult, String> {
    let file =
        File::open(zip_path).map_err(|e| format!("无法打开备份文件 ({}): {e}", zip_path.display()))?;
    let mut archive =
        ZipArchive::new(file).map_err(|e| format!("无效的 Zip 备份文件: {e}"))?;

    let mut manifest: Option<BackupManifest> = None;
    let mut discovered_dirs: BTreeMap<String, (usize, u64)> = BTreeMap::new();

    for i in 0..archive.len() {
        let mut entry = archive
            .by_index(i)
            .map_err(|e| format!("读取压缩条目失败: {e}"))?;
        let clean = validate_safe_rel_path(entry.name())?;
        if entry.is_dir() {
            continue;
        }
        if clean == Path::new(MANIFEST_FILENAME) {
            let mut buf = String::new();
            entry
                .read_to_string(&mut buf)
                .map_err(|e| format!("读取清单失败: {e}"))?;
            manifest = serde_json::from_str::<BackupManifest>(&buf).ok();
            continue;
        }
        if let Some(Component::Normal(first)) = clean.components().next() {
            let top = first.to_string_lossy().to_string();
            let stat = discovered_dirs.entry(top).or_insert((0, 0));
            stat.0 += 1;
            stat.1 = stat.1.saturating_add(entry.size());
        }
    }

    let entries: Vec<BackupManifestEntry> = if let Some(ref m) = manifest {
        m.entries.clone()
    } else {
        discovered_dirs
            .into_iter()
            .map(|(dir_name, (file_count, total_bytes))| BackupManifestEntry {
                dir_name,
                file_count,
                total_bytes,
            })
            .collect()
    };

    if entries.is_empty() {
        return Err("备份包中未发现任何可恢复的配置目录".to_string());
    }

    let running_conflicts = collect_running_conflicts(&entries, apps, runtime_map);

    Ok(BackupInspectResult {
        zip_path: zip_path.to_string_lossy().to_string(),
        created_at: manifest.map(|m| m.created_at),
        entries,
        running_conflicts,
    })
}

fn collect_running_conflicts(
    entries: &[BackupManifestEntry],
    apps: &[ManagedApp],
    runtime_map: &HashMap<String, RuntimeInfo>,
) -> Vec<BackupRunningConflict> {
    let mut conflicts = Vec::new();
    for e in entries {
        if let Some(app) = find_linked_app(&e.dir_name, apps) {
            if let Some(rt) = runtime_map.get(&app.id) {
                if !rt.pids.is_empty() {
                    conflicts.push(BackupRunningConflict {
                        dir_name: e.dir_name.clone(),
                        app_id: app.id.clone(),
                        app_name: app.name.clone(),
                        pids: rt.pids.clone(),
                    });
                }
            }
        }
    }
    conflicts
}

pub fn restore_backup_zip(
    heng_doc_root: &Path,
    data_dir: &Path,
    zip_path: &Path,
    selected_dirs: &[String],
    apps: &[ManagedApp],
    runtime_map: &HashMap<String, RuntimeInfo>,
) -> Result<RestoreResult, String> {
    if selected_dirs.is_empty() {
        return Err("请至少勾选一个要恢复的目录".to_string());
    }

    let selected_set: HashSet<String> = selected_dirs.iter().cloned().collect();

    // Backend safety check: refuse overwriting config of a currently running linked app.
    for dir_name in selected_dirs {
        if let Some(app) = find_linked_app(dir_name, apps) {
            if let Some(rt) = runtime_map.get(&app.id) {
                if !rt.pids.is_empty() {
                    return Err(format!(
                        "{} 正在运行中，请先关闭该软件后再恢复其配置",
                        app.name
                    ));
                }
            }
        }
    }

    // Create pre-restore safety snapshot for any existing target directories.
    let existing_targets: Vec<String> = selected_dirs
        .iter()
        .filter(|d| heng_doc_root.join(d).is_dir())
        .cloned()
        .collect();

    let safety_snapshot_path = if !existing_targets.is_empty() {
        let backups_root = restore_backups_dir(data_dir);
        fs::create_dir_all(&backups_root)
            .map_err(|e| format!("创建恢复前快照目录失败: {e}"))?;
        let snap_name = format!("pre-restore-{}.zip", Local::now().format("%Y%m%d-%H%M%S"));
        let snap_path = backups_root.join(snap_name);
        let _ = export_heng_doc_zip(heng_doc_root, &existing_targets, false, &snap_path)?;
        prune_old_snapshots(&backups_root, MAX_SAFETY_SNAPSHOTS);
        Some(snap_path.to_string_lossy().to_string())
    } else {
        None
    };

    let file =
        File::open(zip_path).map_err(|e| format!("无法打开备份文件 ({}): {e}", zip_path.display()))?;
    let mut archive =
        ZipArchive::new(file).map_err(|e| format!("无效的 Zip 备份文件: {e}"))?;

    // Validate all selected paths first before writing anything.
    for i in 0..archive.len() {
        let entry = archive
            .by_index(i)
            .map_err(|e| format!("校验压缩条目失败: {e}"))?;
        let _ = validate_safe_rel_path(entry.name())?;
    }

    let mut restored_files = 0usize;
    let mut touched_dirs: HashSet<String> = HashSet::new();

    for i in 0..archive.len() {
        let mut entry = archive
            .by_index(i)
            .map_err(|e| format!("读取压缩条目失败: {e}"))?;
        if entry.is_dir() {
            continue;
        }
        let clean = validate_safe_rel_path(entry.name())?;
        if clean == Path::new(MANIFEST_FILENAME) {
            continue;
        }
        let Some(Component::Normal(first)) = clean.components().next() else {
            continue;
        };
        let top_dir = first.to_string_lossy().to_string();
        if !selected_set.contains(&top_dir) {
            continue;
        }

        let target_path = heng_doc_root.join(&clean);
        if let Some(parent) = target_path.parent() {
            fs::create_dir_all(parent)
                .map_err(|e| format!("创建目标目录失败 ({}): {e}", parent.display()))?;
        }

        let tmp = target_path.with_extension("restore.tmp");
        {
            let mut out = File::create(&tmp)
                .map_err(|e| format!("创建临时恢复文件失败 ({}): {e}", tmp.display()))?;
            io::copy(&mut entry, &mut out)
                .map_err(|e| format!("解压恢复文件失败 ({}): {e}", target_path.display()))?;
        }
        if target_path.exists() {
            if fs::rename(&tmp, &target_path).is_err() {
                let _ = fs::remove_file(&target_path);
                fs::rename(&tmp, &target_path)
                    .map_err(|e| format!("覆盖恢复文件失败 ({}): {e}", target_path.display()))?;
            }
        } else {
            fs::rename(&tmp, &target_path)
                .map_err(|e| format!("写入恢复文件失败 ({}): {e}", target_path.display()))?;
        }

        touched_dirs.insert(top_dir);
        restored_files += 1;
    }

    let mut restored_dirs: Vec<String> = touched_dirs.into_iter().collect();
    restored_dirs.sort();

    Ok(RestoreResult {
        restored_dirs,
        restored_files,
        safety_snapshot_path,
    })
}

fn prune_old_snapshots(dir: &Path, keep: usize) {
    let mut zips: Vec<(std::time::SystemTime, PathBuf)> = fs::read_dir(dir)
        .ok()
        .into_iter()
        .flatten()
        .flatten()
        .filter_map(|e| {
            let p = e.path();
            if p.extension().and_then(|s| s.to_str()) == Some("zip") {
                let mtime = e.metadata().ok()?.modified().ok()?;
                Some((mtime, p))
            } else {
                None
            }
        })
        .collect();
    zips.sort_by(|a, b| b.0.cmp(&a.0));
    for (_, old) in zips.into_iter().skip(keep) {
        let _ = fs::remove_file(old);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::{AppSourceKind, RunState, ServiceProbeConfig};
    use tempfile::tempdir;

    #[test]
    fn rejects_zip_slip_paths() {
        assert!(validate_safe_rel_path("../evil.txt").is_err());
        assert!(validate_safe_rel_path("GlaRelay/../../outside.txt").is_err());
        assert!(validate_safe_rel_path("/abs/path.json").is_err());
        assert!(validate_safe_rel_path("GlaRelay/data.json").is_ok());
    }

    #[test]
    fn export_inspect_safety_snapshot_and_restore_roundtrip() {
        let heng = tempdir().unwrap();
        let data_dir = tempdir().unwrap();
        let out_dir = tempdir().unwrap();

        fs::create_dir_all(heng.path().join("GlaRelay").join("backups")).unwrap();
        fs::write(heng.path().join("GlaRelay").join("data.json"), r#"{"v":1}"#).unwrap();
        fs::write(
            heng.path().join("GlaRelay").join("backups").join("old.json"),
            r#"{"v":0}"#,
        )
        .unwrap();

        let zip_path = out_dir.path().join("backup.zip");
        let exported =
            export_heng_doc_zip(heng.path(), &["GlaRelay".to_string()], false, &zip_path).unwrap();
        assert_eq!(exported.dir_count, 1);
        assert_eq!(exported.file_count, 1); // internal backups/ excluded

        // Modify live file
        fs::write(heng.path().join("GlaRelay").join("data.json"), r#"{"v":2}"#).unwrap();

        let app = ManagedApp {
            id: "tauri:GlaRelay".into(),
            name: "GlaRelay".into(),
            source_kind: AppSourceKind::DiscoveredTauri,
            repo_dir: None,
            build_dir: None,
            build_output_exe: None,
            deployed_exe: None,
            deployed_commit: None,
            custom_exe: None,
            build_command: None,
            launch_args: vec![],
            silent_args: vec![],
            working_dir: None,
            tray_resident: true,
            heng_doc_dir_name: Some("GlaRelay".into()),
            source_icon_path: None,
            probe: ServiceProbeConfig::default(),
            oss_app_id: None,
            hidden: false,
            order: 0,
        };

        // Running app blocks restore
        let mut running = HashMap::new();
        running.insert(
            app.id.clone(),
            RuntimeInfo {
                state: RunState::RunningTray,
                pids: vec![12345],
                ..Default::default()
            },
        );
        let inspect = inspect_backup_zip(&zip_path, &[app.clone()], &running).unwrap();
        assert_eq!(inspect.running_conflicts.len(), 1);
        assert!(restore_backup_zip(
            heng.path(),
            data_dir.path(),
            &zip_path,
            &["GlaRelay".to_string()],
            &[app.clone()],
            &running
        )
        .is_err());

        // Stopped app succeeds & creates safety snapshot
        let stopped = HashMap::new();
        let res = restore_backup_zip(
            heng.path(),
            data_dir.path(),
            &zip_path,
            &["GlaRelay".to_string()],
            &[app],
            &stopped,
        )
        .unwrap();
        assert_eq!(res.restored_files, 1);
        assert!(res.safety_snapshot_path.is_some());
        let restored_content =
            fs::read_to_string(heng.path().join("GlaRelay").join("data.json")).unwrap();
        assert_eq!(restored_content, r#"{"v":1}"#);
    }
}
