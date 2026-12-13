use crate::models::{
    AppConfig, AppGroup, AppSourceKind, ManagedApp, ProbeKind, QuickImportCandidate,
    ServiceProbeConfig,
};
use crate::paths::{normalize_path_key, normalize_slug};
use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};

const SELF_IDENTIFIER: &str = "com.heng.appmanager";

pub fn resolve_effective_exe_path(app: &ManagedApp) -> Option<String> {
    if let Some(custom) = app.custom_exe.as_deref().filter(|s| !s.trim().is_empty()) {
        return Some(custom.to_string());
    }
    if let Some(deployed) = app.deployed_exe.as_deref().filter(|s| !s.trim().is_empty()) {
        if Path::new(deployed).is_file() {
            return Some(deployed.to_string());
        }
    }
    if let Some(built) = app.build_output_exe.as_deref().filter(|s| !s.trim().is_empty()) {
        if Path::new(built).is_file() {
            return Some(built.to_string());
        }
    }
    app.deployed_exe
        .clone()
        .filter(|s| !s.trim().is_empty())
        .or_else(|| app.build_output_exe.clone().filter(|s| !s.trim().is_empty()))
}

pub fn discover_tauri_apps(
    workspace_root: &Path,
    deploy_root: &Path,
    heng_doc_root: &Path,
) -> Vec<ManagedApp> {
    if !workspace_root.is_dir() {
        return Vec::new();
    }

    let heng_subdirs = list_subdir_names(heng_doc_root);
    let mut entries: Vec<PathBuf> = fs::read_dir(workspace_root)
        .ok()
        .into_iter()
        .flatten()
        .flatten()
        .map(|e| e.path())
        .filter(|p| p.is_dir())
        .collect();
    entries.sort();

    let mut discovered = Vec::new();
    for (idx, repo_dir) in entries.into_iter().enumerate() {
        let Some(folder_name) = repo_dir.file_name().and_then(|n| n.to_str()) else {
            continue;
        };
        if folder_name.eq_ignore_ascii_case("App_Manager") || folder_name.starts_with('.') {
            continue;
        }
        let tauri_conf_path = repo_dir.join("src-tauri").join("tauri.conf.json");
        if !tauri_conf_path.is_file() {
            continue;
        }
        let Some(app) = parse_tauri_project(
            &repo_dir,
            folder_name,
            &tauri_conf_path,
            deploy_root,
            &heng_subdirs,
            idx as i32,
        ) else {
            continue;
        };
        discovered.push(app);
    }

    discovered
}

fn list_subdir_names(root: &Path) -> Vec<String> {
    if !root.is_dir() {
        return Vec::new();
    }
    fs::read_dir(root)
        .ok()
        .into_iter()
        .flatten()
        .flatten()
        .filter(|e| e.path().is_dir())
        .filter_map(|e| e.file_name().into_string().ok())
        .collect()
}

fn parse_tauri_project(
    repo_dir: &Path,
    folder_name: &str,
    tauri_conf_path: &Path,
    deploy_root: &Path,
    heng_subdirs: &[String],
    order: i32,
) -> Option<ManagedApp> {
    let conf_raw = fs::read_to_string(tauri_conf_path).ok()?;
    let conf_json: serde_json::Value = serde_json::from_str(&conf_raw).ok()?;

    if conf_json
        .get("identifier")
        .and_then(|v| v.as_str())
        .map(|id| id.eq_ignore_ascii_case(SELF_IDENTIFIER))
        .unwrap_or(false)
    {
        return None;
    }

    let product_name = conf_json
        .get("productName")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or(folder_name)
        .to_string();

    let src_tauri_dir = repo_dir.join("src-tauri");
    let source_icon_path = resolve_source_icon(&src_tauri_dir, &conf_json);

    let cargo_toml_path = src_tauri_dir.join("Cargo.toml");
    let cargo_raw = fs::read_to_string(&cargo_toml_path).unwrap_or_default();
    let bin_name = parse_cargo_bin_name(&cargo_raw).unwrap_or_else(|| folder_name.to_string());
    let exe_filename = if bin_name.to_ascii_lowercase().ends_with(".exe") {
        bin_name
    } else {
        format!("{bin_name}.exe")
    };

    let target_dir = parse_cargo_target_dir(repo_dir);
    let build_output_exe = target_dir.join("release").join(&exe_filename);

    let deployed_exe = if !deploy_root.as_os_str().is_empty() {
        Some(
            deploy_root
                .join(folder_name)
                .join(&exe_filename)
                .to_string_lossy()
                .to_string(),
        )
    } else {
        None
    };

    let build_command = detect_build_command(repo_dir);
    let heng_doc_dir_name = match_heng_doc_dir(folder_name, &product_name, heng_subdirs);

    let slug = normalize_slug(folder_name);
    let has_tray_feature = cargo_raw.contains("tray-icon");

    let (tray_resident, silent_args, probe) = match slug.as_str() {
        "glarelay" => (
            true,
            vec!["--minimized".to_string()],
            ServiceProbeConfig {
                kind: ProbeKind::GlaRelayDynamic,
                host: "127.0.0.1".to_string(),
                port: Some(23456),
                label: Some("Clash 桥接".to_string()),
            },
        ),
        "gamesavemanager" => (
            true,
            vec!["--silent".to_string()],
            ServiceProbeConfig::default(),
        ),
        _ => (has_tray_feature, Vec::new(), ServiceProbeConfig::default()),
    };

    Some(ManagedApp {
        id: format!("tauri:{folder_name}"),
        name: product_name,
        source_kind: AppSourceKind::DiscoveredTauri,
        repo_dir: Some(repo_dir.to_string_lossy().to_string()),
        build_output_exe: Some(build_output_exe.to_string_lossy().to_string()),
        deployed_exe,
        deployed_commit: None,
        custom_exe: None,
        build_command: Some(build_command),
        launch_args: Vec::new(),
        silent_args,
        working_dir: None,
        tray_resident,
        heng_doc_dir_name,
        source_icon_path,
        probe,
        hidden: false,
        order,
    })
}

fn resolve_source_icon(src_tauri_dir: &Path, conf_json: &serde_json::Value) -> Option<String> {
    let preferred = ["128x128.png", "128x128@2x.png", "icon.png", "32x32.png"];
    if let Some(arr) = conf_json
        .get("bundle")
        .and_then(|b| b.get("icon"))
        .and_then(|i| i.as_array())
    {
        for pref in preferred {
            for item in arr {
                if let Some(rel) = item.as_str() {
                    if rel.ends_with(pref) {
                        let p = src_tauri_dir.join(rel);
                        if p.is_file() {
                            return Some(p.to_string_lossy().to_string());
                        }
                    }
                }
            }
        }
        for item in arr {
            if let Some(rel) = item.as_str() {
                if rel.to_ascii_lowercase().ends_with(".png") {
                    let p = src_tauri_dir.join(rel);
                    if p.is_file() {
                        return Some(p.to_string_lossy().to_string());
                    }
                }
            }
        }
    }
    let icons_dir = src_tauri_dir.join("icons");
    for pref in preferred {
        let p = icons_dir.join(pref);
        if p.is_file() {
            return Some(p.to_string_lossy().to_string());
        }
    }
    None
}

pub fn parse_cargo_bin_name(cargo_toml_content: &str) -> Option<String> {
    let parsed: toml::Value = toml::from_str(cargo_toml_content).ok()?;
    if let Some(default_run) = parsed
        .get("package")
        .and_then(|p| p.get("default-run"))
        .and_then(|v| v.as_str())
    {
        return Some(default_run.to_string());
    }
    if let Some(bins) = parsed.get("bin").and_then(|v| v.as_array()) {
        for bin in bins {
            if let Some(name) = bin.get("name").and_then(|v| v.as_str()) {
                return Some(name.to_string());
            }
        }
    }
    parsed
        .get("package")
        .and_then(|p| p.get("name"))
        .and_then(|v| v.as_str())
        .map(str::to_string)
}

pub fn parse_cargo_target_dir(repo_dir: &Path) -> PathBuf {
    let candidates = [
        repo_dir.join(".cargo").join("config.toml"),
        repo_dir.join("src-tauri").join(".cargo").join("config.toml"),
    ];
    for path in candidates {
        if let Ok(raw) = fs::read_to_string(&path) {
            if let Ok(parsed) = toml::from_str::<toml::Value>(&raw) {
                if let Some(td) = parsed
                    .get("build")
                    .and_then(|b| b.get("target-dir"))
                    .and_then(|v| v.as_str())
                {
                    let p = PathBuf::from(td);
                    return if p.is_absolute() {
                        p
                    } else {
                        repo_dir.join(p)
                    };
                }
            }
        }
    }
    repo_dir.join("src-tauri").join("target")
}

pub fn detect_build_command(repo_dir: &Path) -> String {
    let pkg_path = repo_dir.join("package.json");
    if let Ok(raw) = fs::read_to_string(pkg_path) {
        if let Ok(json) = serde_json::from_str::<serde_json::Value>(&raw) {
            if let Some(scripts) = json.get("scripts").and_then(|s| s.as_object()) {
                if scripts.contains_key("tauri:build") {
                    return "npm.cmd run tauri:build".to_string();
                }
            }
        }
    }
    "npm.cmd run tauri -- build --no-bundle".to_string()
}

pub fn match_heng_doc_dir(
    folder_name: &str,
    product_name: &str,
    existing_subdirs: &[String],
) -> Option<String> {
    let folder_slug = normalize_slug(folder_name);
    let product_slug = normalize_slug(product_name);
    for dir in existing_subdirs {
        let dir_slug = normalize_slug(dir);
        if dir_slug == folder_slug || dir_slug == product_slug {
            return Some(dir.clone());
        }
    }
    None
}

/// Merges auto-discovered apps into config while preserving user customizations.
/// Returns `true` if config changed.
pub fn merge_discovered_apps(config: &mut AppConfig, discovered: Vec<ManagedApp>) -> bool {
    let mut changed = false;
    let mut by_id: HashMap<String, usize> = config
        .apps
        .iter()
        .enumerate()
        .map(|(i, a)| (a.id.clone(), i))
        .collect();

    let had_apps = !config.apps.is_empty();

    for fresh in discovered {
        if let Some(&idx) = by_id.get(&fresh.id) {
            let existing = &mut config.apps[idx];
            if existing.repo_dir != fresh.repo_dir {
                existing.repo_dir = fresh.repo_dir;
                changed = true;
            }
            if existing.build_output_exe != fresh.build_output_exe {
                existing.build_output_exe = fresh.build_output_exe;
                changed = true;
            }
            if existing.source_icon_path != fresh.source_icon_path {
                existing.source_icon_path = fresh.source_icon_path;
                changed = true;
            }
            if existing.deployed_exe.is_none() && fresh.deployed_exe.is_some() {
                existing.deployed_exe = fresh.deployed_exe;
                changed = true;
            }
            if existing.heng_doc_dir_name.is_none() && fresh.heng_doc_dir_name.is_some() {
                existing.heng_doc_dir_name = fresh.heng_doc_dir_name;
                changed = true;
            }
            if existing.build_command.is_none() && fresh.build_command.is_some() {
                existing.build_command = fresh.build_command;
                changed = true;
            }
        } else {
            let next_order = config
                .apps
                .iter()
                .map(|a| a.order)
                .max()
                .unwrap_or(-1)
                + 1;
            let mut item = fresh;
            item.order = next_order;
            by_id.insert(item.id.clone(), config.apps.len());
            config.apps.push(item);
            changed = true;
        }
    }

    // Seed an initial "常驻后台" group on first run if tray-resident tools were discovered.
    if !had_apps && config.groups.is_empty() {
        let tray_ids: Vec<String> = config
            .apps
            .iter()
            .filter(|a| !a.hidden && a.tray_resident)
            .map(|a| a.id.clone())
            .collect();
        if !tray_ids.is_empty() {
            config.groups.push(AppGroup {
                id: "group-background".to_string(),
                name: "常驻后台".to_string(),
                app_ids: tray_ids,
                launch_silent: true,
                color: "#34C759".to_string(),
            });
            changed = true;
        }
    }

    changed
}

/// Copies a compiled release `.exe` to the independent deployment folder atomically.
pub fn deploy_app_binary(app: &ManagedApp, deploy_root: &Path) -> Result<PathBuf, String> {
    let src_str = app
        .build_output_exe
        .as_deref()
        .filter(|s| !s.trim().is_empty())
        .ok_or_else(|| format!("{} 未配置构建产物路径", app.name))?;
    let src = Path::new(src_str);
    if !src.is_file() {
        return Err(format!("找不到编译产物: {}", src.display()));
    }

    let dest = if let Some(d) = app.deployed_exe.as_deref().filter(|s| !s.trim().is_empty()) {
        PathBuf::from(d)
    } else {
        let exe_name = src
            .file_name()
            .ok_or_else(|| "无法解析可执行文件名".to_string())?;
        let folder = app
            .repo_dir
            .as_deref()
            .and_then(|r| Path::new(r).file_name())
            .and_then(|n| n.to_str())
            .unwrap_or(&app.name);
        deploy_root.join(folder).join(exe_name)
    };

    if let Some(parent) = dest.parent() {
        fs::create_dir_all(parent)
            .map_err(|e| format!("创建部署目录失败 ({}): {e}", parent.display()))?;
    }

    let tmp = dest.with_extension("exe.tmp");
    fs::copy(src, &tmp).map_err(|e| format!("复制可执行文件失败 ({} -> {}): {e}", src.display(), tmp.display()))?;
    if dest.exists() {
        if fs::rename(&tmp, &dest).is_err() {
            if let Err(rm_err) = fs::remove_file(&dest) {
                let _ = fs::remove_file(&tmp);
                return Err(format!(
                    "目标文件被占用无法覆盖 ({}): {rm_err}",
                    dest.display()
                ));
            }
            fs::rename(&tmp, &dest)
                .map_err(|e| format!("替换部署文件失败 ({}): {e}", dest.display()))?;
        }
    } else {
        fs::rename(&tmp, &dest)
            .map_err(|e| format!("完成部署文件写入失败 ({}): {e}", dest.display()))?;
    }

    Ok(dest)
}

pub fn detect_quick_import_candidates(
    workspace_root: &Path,
    existing_apps: &[ManagedApp],
) -> Vec<QuickImportCandidate> {
    let existing_keys: Vec<String> = existing_apps
        .iter()
        .filter(|a| !a.hidden)
        .flat_map(|a| {
            [
                a.custom_exe.as_deref(),
                a.deployed_exe.as_deref(),
                a.build_output_exe.as_deref(),
            ]
            .into_iter()
            .flatten()
            .map(normalize_path_key)
        })
        .collect();

    let known = [
        (
            "BrimDeck",
            r"D:\Tools\BrimDeck\BrimDeck.exe",
            workspace_root.join("island").join("BrimDeck"),
            true,
            Vec::<String>::new(),
        ),
        (
            "Daozai (岛仔)",
            r"D:\Tools\Daozai\daozai.exe",
            workspace_root.join("island").join("xiaotang-daozai"),
            true,
            Vec::<String>::new(),
        ),
    ];

    let mut out = Vec::new();
    for (name, exe, repo, tray, silent_args) in known {
        if Path::new(exe).is_file() {
            let key = normalize_path_key(exe);
            out.push(QuickImportCandidate {
                name: name.to_string(),
                exe_path: exe.to_string(),
                repo_dir: repo.is_dir().then(|| repo.to_string_lossy().to_string()),
                tray_resident: tray,
                silent_args,
                already_added: existing_keys.contains(&key),
            });
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    #[test]
    fn parses_cargo_bin_and_default_run() {
        let with_default_run = r#"
[package]
name = "agent-rules"
default-run = "AgentRules"

[[bin]]
name = "AgentRules"
path = "src/main.rs"
"#;
        assert_eq!(parse_cargo_bin_name(with_default_run).as_deref(), Some("AgentRules"));

        let pkg_only = r#"
[package]
name = "package-manager"
"#;
        assert_eq!(parse_cargo_bin_name(pkg_only).as_deref(), Some("package-manager"));
    }

    #[test]
    fn matches_heng_doc_dir_ignoring_underscores() {
        let dirs = vec![
            "Agent_Rules".to_string(),
            "PackageManager".to_string(),
            "GlaRelay".to_string(),
        ];
        assert_eq!(
            match_heng_doc_dir("Package_Manager", "PackageManager", &dirs).as_deref(),
            Some("PackageManager")
        );
        assert_eq!(
            match_heng_doc_dir("Agent_Rules", "Agent Rules", &dirs).as_deref(),
            Some("Agent_Rules")
        );
    }

    #[test]
    fn discovers_synthetic_tauri_and_skips_android_and_self() {
        let root = tempdir().unwrap();
        let deploy = tempdir().unwrap();
        let heng_doc = tempdir().unwrap();
        fs::create_dir_all(heng_doc.path().join("DemoTool")).unwrap();

        // Valid Tauri app
        let demo = root.path().join("Demo_Tool");
        fs::create_dir_all(demo.join("src-tauri")).unwrap();
        fs::create_dir_all(demo.join(".cargo")).unwrap();
        fs::write(
            demo.join("src-tauri").join("tauri.conf.json"),
            r#"{"productName":"Demo Tool","identifier":"com.heng.demotool"}"#,
        )
        .unwrap();
        fs::write(
            demo.join("src-tauri").join("Cargo.toml"),
            "[package]\nname = \"demo-tool\"\ndefault-run = \"DemoTool\"\n",
        )
        .unwrap();
        fs::write(
            demo.join(".cargo").join("config.toml"),
            "[build]\ntarget-dir = \"D:/Develop/Build/cargo-target/demo\"\n",
        )
        .unwrap();

        // Android project (no src-tauri)
        let android = root.path().join("FuJi");
        fs::create_dir_all(&android).unwrap();
        fs::write(android.join("build.gradle.kts"), "").unwrap();

        // Self directory
        let self_dir = root.path().join("App_Manager");
        fs::create_dir_all(self_dir.join("src-tauri")).unwrap();
        fs::write(
            self_dir.join("src-tauri").join("tauri.conf.json"),
            r#"{"productName":"App Manager","identifier":"com.heng.appmanager"}"#,
        )
        .unwrap();

        let found = discover_tauri_apps(root.path(), deploy.path(), heng_doc.path());
        assert_eq!(found.len(), 1);
        assert_eq!(found[0].id, "tauri:Demo_Tool");
        assert_eq!(found[0].name, "Demo Tool");
        assert_eq!(found[0].heng_doc_dir_name.as_deref(), Some("DemoTool"));
        assert!(found[0]
            .build_output_exe
            .as_deref()
            .unwrap()
            .ends_with("DemoTool.exe"));
    }

    #[test]
    fn real_workspace_discovers_four_sibling_tauri_apps() {
        let ws = Path::new(r"E:\Code\GitHub");
        if !ws.is_dir() {
            return;
        }
        let heng = crate::paths::resolve_heng_doc_root().unwrap();
        let found = discover_tauri_apps(ws, Path::new(r"D:\Tools\HengApps"), &heng);
        let ids: Vec<&str> = found.iter().map(|a| a.id.as_str()).collect();
        assert!(ids.contains(&"tauri:Agent_Rules"));
        assert!(ids.contains(&"tauri:GlaRelay"));
        assert!(ids.contains(&"tauri:GameSave_Manager"));
        assert!(ids.contains(&"tauri:Package_Manager"));
        assert!(!ids.iter().any(|id| id.contains("FuJi") || id.contains("Nikon")));

        let pm = found.iter().find(|a| a.id == "tauri:Package_Manager").unwrap();
        assert_eq!(pm.heng_doc_dir_name.as_deref(), Some("PackageManager"));
        assert_eq!(pm.build_command.as_deref(), Some("npm.cmd run tauri:build"));

        let gr = found.iter().find(|a| a.id == "tauri:GlaRelay").unwrap();
        assert!(gr.tray_resident);
        assert_eq!(gr.silent_args, vec!["--minimized".to_string()]);
        assert_eq!(gr.probe.kind, ProbeKind::GlaRelayDynamic);
    }
}
