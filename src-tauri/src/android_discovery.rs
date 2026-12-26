use crate::git_build::{
    collect_source_mtime_stats, count_dirty_files, count_dirty_in_paths, current_head_commit,
    is_commit_source_equivalent, is_post_build_git_merge_mtime, normalize_remote_web_url,
    read_git_file_at_commit, CREATE_NO_WINDOW,
};
use crate::models::{
    AndroidApkMetadata, AndroidApp, AndroidBuildVariant, AndroidDeviceAppState,
    AndroidGitBuildInfo, AndroidSettings, AndroidSourceKind, AndroidSyncState,
    AndroidToolchainStatus, AppConfig,
};
use crate::paths::normalize_slug;
use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::time::UNIX_EPOCH;

#[cfg(windows)]
use std::os::windows::process::CommandExt;

const ANDROID_SKIPPED_SUBDIRS: &[&str] = &[
    "node_modules",
    "target",
    "dist",
    "build",
    "bin",
    "obj",
    "gen",
    "out",
    "vendor",
    "docs",
    "doc",
    "ios",
    "venv",
    "windows",
    "web-lite",
    "browser-extension",
    "protocol",
    "design",
    "video",
    "img",
    "lib",
    "tools",
];

fn first_existing_dir(candidates: Vec<Option<PathBuf>>) -> Option<PathBuf> {
    for c in candidates.into_iter().flatten() {
        if c.is_dir() {
            return Some(c);
        }
    }
    None
}

fn non_empty_path(raw: &str) -> Option<PathBuf> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        None
    } else {
        Some(PathBuf::from(trimmed))
    }
}

fn find_on_path(exe_name: &str) -> Option<PathBuf> {
    let path_var = std::env::var_os("PATH")?;
    for dir in std::env::split_paths(&path_var) {
        let candidate = dir.join(exe_name);
        if candidate.is_file() {
            return Some(candidate);
        }
    }
    None
}

fn find_latest_aapt2(sdk_root: &Path) -> Option<PathBuf> {
    let bt_dir = sdk_root.join("build-tools");
    if !bt_dir.is_dir() {
        return None;
    }
    let mut versions: Vec<PathBuf> = fs::read_dir(&bt_dir)
        .ok()?
        .flatten()
        .map(|e| e.path())
        .filter(|p| p.is_dir())
        .collect();
    versions.sort();
    versions.reverse();
    for dir in versions {
        let exe = dir.join("aapt2.exe");
        if exe.is_file() {
            return Some(exe);
        }
    }
    None
}

pub fn resolve_android_toolchain(settings: &AndroidSettings) -> AndroidToolchainStatus {
    let sdk_root = first_existing_dir(vec![
        non_empty_path(&settings.sdk_root),
        std::env::var("ANDROID_HOME").ok().and_then(|s| non_empty_path(&s)),
        std::env::var("ANDROID_SDK_ROOT").ok().and_then(|s| non_empty_path(&s)),
        Some(PathBuf::from(r"D:\Develop\Android\Sdk")),
    ]);

    let java_home = first_existing_dir(vec![
        non_empty_path(&settings.jdk_home),
        std::env::var("JAVA_HOME").ok().and_then(|s| non_empty_path(&s)),
        Some(PathBuf::from(r"D:\Develop\Android\jdk-21")),
    ]);

    let gradle_user_home = first_existing_dir(vec![
        non_empty_path(&settings.gradle_user_home),
        std::env::var("GRADLE_USER_HOME")
            .ok()
            .and_then(|s| non_empty_path(&s)),
        Some(PathBuf::from(r"D:\Develop\Android\gradle-home")),
    ])
    .or_else(|| non_empty_path(&settings.gradle_user_home));

    let android_user_home = first_existing_dir(vec![
        non_empty_path(&settings.android_user_home),
        std::env::var("ANDROID_USER_HOME")
            .ok()
            .and_then(|s| non_empty_path(&s)),
        Some(PathBuf::from(r"D:\Develop\Android\android-home")),
    ])
    .or_else(|| non_empty_path(&settings.android_user_home));

    let adb_path = sdk_root
        .as_ref()
        .map(|s| s.join("platform-tools").join("adb.exe"))
        .filter(|p| p.is_file())
        .or_else(|| find_on_path("adb.exe"));

    let aapt2_path = sdk_root.as_deref().and_then(find_latest_aapt2);

    let java_ok = java_home
        .as_ref()
        .map(|j| j.join("bin").join("java.exe").is_file())
        .unwrap_or(false);
    let adb_ok = adb_path.as_ref().map(|p| p.is_file()).unwrap_or(false);
    let sdk_ok = sdk_root.as_ref().map(|p| p.is_dir()).unwrap_or(false);

    AndroidToolchainStatus {
        adb_path: adb_path.map(|p| p.to_string_lossy().to_string()),
        adb_ok,
        aapt2_path: aapt2_path.map(|p| p.to_string_lossy().to_string()),
        java_home: java_home.map(|p| p.to_string_lossy().to_string()),
        java_ok,
        sdk_root: sdk_root.map(|p| p.to_string_lossy().to_string()),
        sdk_ok,
        gradle_user_home: gradle_user_home.map(|p| p.to_string_lossy().to_string()),
        android_user_home: android_user_home.map(|p| p.to_string_lossy().to_string()),
    }
}

/// Builds environment variables for Gradle invocations so `GRADLE_USER_HOME`, `JAVA_HOME`,
/// `ANDROID_HOME`, and `ANDROID_USER_HOME` always point to the configured D-drive toolchain.
pub fn build_gradle_env_vars(toolchain: &AndroidToolchainStatus) -> Vec<(String, String)> {
    let mut vars = Vec::new();
    let mut path_prefixes: Vec<String> = Vec::new();

    if let Some(ref jh) = toolchain.java_home {
        vars.push(("JAVA_HOME".to_string(), jh.clone()));
        path_prefixes.push(Path::new(jh).join("bin").to_string_lossy().to_string());
    }
    if let Some(ref sdk) = toolchain.sdk_root {
        vars.push(("ANDROID_HOME".to_string(), sdk.clone()));
        vars.push(("ANDROID_SDK_ROOT".to_string(), sdk.clone()));
        path_prefixes.push(
            Path::new(sdk)
                .join("platform-tools")
                .to_string_lossy()
                .to_string(),
        );
    }
    if let Some(ref gh) = toolchain.gradle_user_home {
        vars.push(("GRADLE_USER_HOME".to_string(), gh.clone()));
    }
    if let Some(ref ah) = toolchain.android_user_home {
        vars.push(("ANDROID_USER_HOME".to_string(), ah.clone()));
    }
    if !path_prefixes.is_empty() {
        let existing_path = std::env::var("PATH").unwrap_or_default();
        let merged = if existing_path.is_empty() {
            path_prefixes.join(";")
        } else {
            format!("{};{existing_path}", path_prefixes.join(";"))
        };
        vars.push(("PATH".to_string(), merged));
    }
    vars
}

fn find_gradle_module_file(project_dir: &Path, module_dir: &str) -> Option<PathBuf> {
    let mod_root = project_dir.join(module_dir);
    let kts = mod_root.join("build.gradle.kts");
    if kts.is_file() {
        return Some(kts);
    }
    let groovy = mod_root.join("build.gradle");
    if groovy.is_file() {
        return Some(groovy);
    }
    None
}

pub fn is_android_gradle_project(dir: &Path) -> bool {
    let has_root_marker = dir.join("gradlew.bat").is_file()
        || dir.join("gradlew").is_file()
        || dir.join("settings.gradle.kts").is_file()
        || dir.join("settings.gradle").is_file();
    if !has_root_marker {
        return false;
    }
    let Some(app_gradle) = find_gradle_module_file(dir, "app") else {
        return false;
    };
    let Ok(raw) = fs::read_to_string(app_gradle) else {
        return false;
    };
    raw.contains("android.application")
        || raw.contains("com.android.application")
        || raw.contains("applicationId")
}

pub fn discover_android_apps(workspace_root: &Path, deploy_root: &Path) -> Vec<AndroidApp> {
    if !workspace_root.is_dir() {
        return Vec::new();
    }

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
    let mut order = 0i32;

    for entry_dir in entries {
        let Some(folder_name) = entry_dir.file_name().and_then(|n| n.to_str()) else {
            continue;
        };
        if folder_name.eq_ignore_ascii_case("App_Manager") || folder_name.starts_with('.') {
            continue;
        }

        if is_android_gradle_project(&entry_dir) {
            let app_id = format!("android:{folder_name}");
            if let Some(app) = parse_android_project(
                &entry_dir,
                &entry_dir,
                folder_name,
                &app_id,
                AndroidSourceKind::DiscoveredGradle,
                deploy_root,
                order,
            ) {
                discovered.push(app);
                order += 1;
            }
            continue;
        }

        // Inspect 2nd-level subdirectories for monorepos (e.g. `Muse_Helm/android`,
        // `Nikon_Tranf/nikon_Tranf`) or standalone nested Android repositories.
        let mut subdirs: Vec<PathBuf> = fs::read_dir(&entry_dir)
            .ok()
            .into_iter()
            .flatten()
            .flatten()
            .map(|e| e.path())
            .filter(|p| p.is_dir())
            .collect();
        subdirs.sort();

        let mut nested_hits: Vec<(String, PathBuf, bool)> = Vec::new();
        for sub_dir in subdirs {
            let Some(sub_name) = sub_dir.file_name().and_then(|n| n.to_str()) else {
                continue;
            };
            if sub_name.starts_with('.')
                || ANDROID_SKIPPED_SUBDIRS
                    .iter()
                    .any(|skip| sub_name.eq_ignore_ascii_case(skip))
            {
                continue;
            }
            if is_android_gradle_project(&sub_dir) {
                let is_standalone_repo = sub_dir.join(".git").exists();
                nested_hits.push((sub_name.to_string(), sub_dir, is_standalone_repo));
            }
        }

        let monorepo_sub_count = nested_hits
            .iter()
            .filter(|(_, _, is_standalone)| !*is_standalone)
            .count();

        for (sub_name, sub_dir, is_standalone_repo) in nested_hits {
            if is_standalone_repo {
                let app_id = format!("android:{sub_name}");
                if let Some(app) = parse_android_project(
                    &sub_dir,
                    &sub_dir,
                    &sub_name,
                    &app_id,
                    AndroidSourceKind::DiscoveredGradle,
                    deploy_root,
                    order,
                ) {
                    discovered.push(app);
                    order += 1;
                }
            } else {
                let app_id = if monorepo_sub_count > 1 {
                    format!("android:{folder_name}/{sub_name}")
                } else {
                    format!("android:{folder_name}")
                };
                if let Some(app) = parse_android_project(
                    &entry_dir,
                    &sub_dir,
                    folder_name,
                    &app_id,
                    AndroidSourceKind::DiscoveredGradle,
                    deploy_root,
                    order,
                ) {
                    discovered.push(app);
                    order += 1;
                }
            }
        }
    }

    discovered
}

/// Parses a user-selected directory (either a Gradle root directly or a parent folder
/// containing a single nested Android Gradle subdirectory).
pub fn parse_manual_android_project(
    selected_dir: &Path,
    name_override: Option<&str>,
    deploy_root: &Path,
    app_id: &str,
    order: i32,
) -> Result<AndroidApp, String> {
    if !selected_dir.is_dir() {
        return Err(format!("所选目录不存在: {}", selected_dir.display()));
    }

    let (repo_dir, project_dir) = if is_android_gradle_project(selected_dir) {
        let repo = find_git_root_upwards(selected_dir).unwrap_or_else(|| selected_dir.to_path_buf());
        (repo, selected_dir.to_path_buf())
    } else {
        let mut child_hit: Option<PathBuf> = None;
        if let Ok(rd) = fs::read_dir(selected_dir) {
            for entry in rd.flatten() {
                let p = entry.path();
                if p.is_dir() && is_android_gradle_project(&p) {
                    child_hit = Some(p);
                    break;
                }
            }
        }
        let proj = child_hit.ok_or_else(|| {
            "该目录下未检测到 Android Gradle 工程（需包含 gradlew.bat / settings.gradle 与 app/build.gradle）"
                .to_string()
        })?;
        (selected_dir.to_path_buf(), proj)
    };

    let folder_name = repo_dir
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("AndroidApp");

    let mut app = parse_android_project(
        &repo_dir,
        &project_dir,
        folder_name,
        app_id,
        AndroidSourceKind::ManualProject,
        deploy_root,
        order,
    )
    .ok_or_else(|| "解析 Android 工程配置失败，请检查 app/build.gradle(.kts)".to_string())?;

    if let Some(custom_name) = name_override.map(str::trim).filter(|s| !s.is_empty()) {
        app.name = custom_name.to_string();
    }
    Ok(app)
}

fn find_git_root_upwards(start: &Path) -> Option<PathBuf> {
    let mut cur = Some(start);
    for _ in 0..3 {
        let dir = cur?;
        if dir.join(".git").exists() {
            return Some(dir.to_path_buf());
        }
        cur = dir.parent();
    }
    None
}

pub fn parse_android_project(
    repo_dir: &Path,
    project_dir: &Path,
    folder_name: &str,
    app_id: &str,
    source_kind: AndroidSourceKind,
    deploy_root: &Path,
    order: i32,
) -> Option<AndroidApp> {
    let module_dir = "app";
    let gradle_path = find_gradle_module_file(project_dir, module_dir)?;
    let gradle_raw = fs::read_to_string(&gradle_path).ok()?;

    let package_name = parse_gradle_string_prop(&gradle_raw, "applicationId")
        .or_else(|| parse_gradle_string_prop(&gradle_raw, "namespace"))?;

    let main_dir = project_dir.join(module_dir).join("src").join("main");
    let manifest_raw = fs::read_to_string(main_dir.join("AndroidManifest.xml")).unwrap_or_default();
    let app_name = resolve_android_app_name(&main_dir, &manifest_raw)
        .unwrap_or_else(|| folder_name.to_string());
    let launch_activity = parse_launcher_activity(&manifest_raw);
    let source_icon_path = resolve_android_source_icon(repo_dir, project_dir, &main_dir);

    let has_release_signing = detect_release_signing(project_dir, &gradle_raw);
    let build_variant = if has_release_signing {
        AndroidBuildVariant::Release
    } else {
        AndroidBuildVariant::Debug
    };

    let archived_apk_path = compute_default_archive_apk_path(
        deploy_root,
        folder_name,
        build_variant,
    );

    Some(AndroidApp {
        id: app_id.to_string(),
        name: app_name,
        source_kind,
        package_name,
        launch_activity,
        repo_dir: Some(repo_dir.to_string_lossy().to_string()),
        project_dir: Some(project_dir.to_string_lossy().to_string()),
        module_dir: module_dir.to_string(),
        build_variant,
        build_variant_manual: false,
        custom_gradle_task: None,
        custom_apk_path: None,
        archived_apk_path,
        archived_commit: None,
        source_icon_path,
        hidden: false,
        order,
    })
}

pub fn compute_default_archive_apk_path(
    deploy_root: &Path,
    folder_name: &str,
    variant: AndroidBuildVariant,
) -> Option<String> {
    if deploy_root.as_os_str().is_empty() {
        return None;
    }
    let slug = normalize_slug(folder_name);
    let base = if slug.is_empty() { "app" } else { &slug };
    let suffix = match variant {
        AndroidBuildVariant::Debug => "debug",
        AndroidBuildVariant::Release => "release",
    };
    Some(
        deploy_root
            .join("Android")
            .join(folder_name)
            .join(format!("{base}-{suffix}.apk"))
            .to_string_lossy()
            .to_string(),
    )
}

fn strip_line_comment(line: &str) -> &str {
    line.split("//").next().unwrap_or(line)
}

fn find_key_value_tail<'a>(line: &'a str, key: &str) -> Option<&'a str> {
    let mut search_start = 0usize;
    while let Some(rel) = line[search_start..].find(key) {
        let idx = search_start + rel;
        let before_ok = idx == 0
            || !line[..idx]
                .chars()
                .next_back()
                .map(|c| c.is_ascii_alphanumeric() || c == '_')
                .unwrap_or(false);
        let after_idx = idx + key.len();
        let after_ok = after_idx == line.len()
            || !line[after_idx..]
                .chars()
                .next()
                .map(|c| c.is_ascii_alphanumeric() || c == '_')
                .unwrap_or(false);
        if before_ok && after_ok {
            return Some(line[after_idx..].trim_start());
        }
        search_start = after_idx;
    }
    None
}

pub fn parse_gradle_string_prop(gradle_raw: &str, key: &str) -> Option<String> {
    for raw_line in gradle_raw.lines() {
        let line = strip_line_comment(raw_line).trim();
        let Some(rest) = find_key_value_tail(line, key) else {
            continue;
        };
        if !(rest.starts_with('=') || rest.starts_with('"') || rest.starts_with('\'')) {
            continue;
        }
        let val_part = rest.trim_start_matches('=').trim();
        if let Some(quoted) = extract_quoted_string(val_part) {
            if !quoted.is_empty() && !quoted.contains('$') {
                return Some(quoted);
            }
        }
    }
    None
}

pub fn parse_gradle_int_prop(gradle_raw: &str, key: &str) -> Option<i64> {
    for raw_line in gradle_raw.lines() {
        let line = strip_line_comment(raw_line).trim();
        let Some(rest) = find_key_value_tail(line, key) else {
            continue;
        };
        let val_part = if let Some(after_eq) = rest.strip_prefix('=') {
            after_eq.trim()
        } else if rest.chars().next().map(|c| c.is_ascii_digit()).unwrap_or(false) {
            rest
        } else {
            continue;
        };
        let digits: String = val_part
            .chars()
            .take_while(|c| c.is_ascii_digit())
            .collect();
        if let Ok(num) = digits.parse::<i64>() {
            return Some(num);
        }
    }
    None
}

fn extract_quoted_string(s: &str) -> Option<String> {
    let mut chars = s.chars();
    let quote = chars.next()?;
    if quote != '"' && quote != '\'' {
        return None;
    }
    let rest = &s[quote.len_utf8()..];
    let end = rest.find(quote)?;
    Some(rest[..end].to_string())
}

pub fn read_android_version(project_dir: &Path, module_dir: &str) -> (Option<String>, Option<i64>) {
    // 1. Check `version.properties` in project_dir or its parent repo root (e.g. FuJi).
    let mut prop_candidates = vec![project_dir.join("version.properties")];
    if let Some(parent) = project_dir.parent() {
        prop_candidates.push(parent.join("version.properties"));
    }
    for prop_path in prop_candidates {
        if let Ok(raw) = fs::read_to_string(&prop_path) {
            let mut v_name = None;
            let mut v_code = None;
            for line in raw.lines() {
                let trimmed = line.trim();
                if trimmed.is_empty() || trimmed.starts_with('#') {
                    continue;
                }
                if let Some((k, v)) = trimmed.split_once('=') {
                    match k.trim() {
                        "versionName" => {
                            let val = v.trim();
                            if !val.is_empty() {
                                v_name = Some(val.to_string());
                            }
                        }
                        "versionCode" => {
                            if let Ok(n) = v.trim().parse::<i64>() {
                                v_code = Some(n);
                            }
                        }
                        _ => {}
                    }
                }
            }
            if v_name.is_some() || v_code.is_some() {
                return (v_name, v_code);
            }
        }
    }

    // 2. Fallback: parse literals from `<module>/build.gradle(.kts)`.
    if let Some(gradle_path) = find_gradle_module_file(project_dir, module_dir) {
        if let Ok(raw) = fs::read_to_string(gradle_path) {
            let v_name = parse_gradle_string_prop(&raw, "versionName");
            let v_code = parse_gradle_int_prop(&raw, "versionCode");
            return (v_name, v_code);
        }
    }

    (None, None)
}

pub fn detect_release_signing(project_dir: &Path, gradle_raw: &str) -> bool {
    let stripped: String = gradle_raw
        .lines()
        .map(strip_line_comment)
        .collect::<Vec<_>>()
        .join("\n");

    let has_signing_config_ref = stripped.contains("signingConfig =")
        || stripped.contains("signingConfig=")
        || stripped.contains("signingConfig signingConfigs");
    if !has_signing_config_ref {
        return false;
    }

    // If the build script gates release signing on `keystore.properties`, verify that file exists.
    if stripped.contains("keystore.properties") {
        let ks_in_proj = project_dir.join("keystore.properties").is_file();
        let ks_in_parent = project_dir
            .parent()
            .map(|p| p.join("keystore.properties").is_file())
            .unwrap_or(false);
        return ks_in_proj || ks_in_parent;
    }

    true
}

fn resolve_android_app_name(main_dir: &Path, manifest_raw: &str) -> Option<String> {
    // Look for `android:label="..."` inside `<application ...>` first.
    let app_section = manifest_raw
        .find("<application")
        .map(|idx| &manifest_raw[idx..])
        .unwrap_or(manifest_raw);
    let tag_end = app_section.find('>').unwrap_or(app_section.len());
    let app_tag = &app_section[..tag_end];

    let label = extract_xml_attr(app_tag, "android:label")
        .or_else(|| extract_xml_attr(manifest_raw, "android:label"))?;

    if let Some(str_key) = label.strip_prefix("@string/") {
        let strings_path = main_dir.join("res").join("values").join("strings.xml");
        if let Ok(strings_raw) = fs::read_to_string(strings_path) {
            if let Some(val) = parse_android_string_resource(&strings_raw, str_key) {
                return Some(val);
            }
        }
        return None;
    }

    let trimmed = label.trim();
    if trimmed.is_empty() {
        None
    } else {
        Some(trimmed.to_string())
    }
}

fn extract_xml_attr(text: &str, attr_name: &str) -> Option<String> {
    let needle = format!("{attr_name}=");
    let pos = text.find(&needle)?;
    let after = text[pos + needle.len()..].trim_start();
    extract_quoted_string(after)
}

fn parse_android_string_resource(xml: &str, name: &str) -> Option<String> {
    let pattern1 = format!("name=\"{name}\"");
    let pattern2 = format!("name='{name}'");
    let pos = xml.find(&pattern1).or_else(|| xml.find(&pattern2))?;
    let after = &xml[pos..];
    let gt = after.find('>')?;
    let content = &after[gt + 1..];
    let close = content.find("</string>")?;
    let val = content[..close].trim();
    if val.is_empty() {
        None
    } else {
        Some(val.to_string())
    }
}

pub fn parse_launcher_activity(manifest_raw: &str) -> Option<String> {
    let mut cursor = manifest_raw;
    while let Some(start) = cursor.find("<activity") {
        let slice = &cursor[start..];
        let end = slice
            .find("</activity>")
            .map(|i| i + "</activity>".len())
            .unwrap_or(slice.len());
        let block = &slice[..end];
        if block.contains("android.intent.action.MAIN")
            && block.contains("android.intent.category.LAUNCHER")
        {
            if let Some(name) = extract_xml_attr(block, "android:name") {
                return Some(name);
            }
        }
        if end >= slice.len() {
            break;
        }
        cursor = &slice[end..];
    }
    None
}

fn resolve_android_source_icon(
    repo_dir: &Path,
    project_dir: &Path,
    main_dir: &Path,
) -> Option<String> {
    let res_dir = main_dir.join("res");
    let mipmap_dirs = [
        "mipmap-xxxhdpi",
        "mipmap-xxhdpi",
        "mipmap-xhdpi",
        "mipmap-hdpi",
        "mipmap-mdpi",
    ];
    let icon_files = [
        "ic_launcher.png",
        "ic_launcher.webp",
        "ic_launcher_round.png",
        "ic_launcher_round.webp",
    ];
    for dir in mipmap_dirs {
        for file in icon_files {
            let p = res_dir.join(dir).join(file);
            if p.is_file() {
                return Some(p.to_string_lossy().to_string());
            }
        }
    }

    let drawable_dirs = [
        "drawable-xxxhdpi",
        "drawable-xxhdpi",
        "drawable-xhdpi",
        "drawable-hdpi",
    ];
    for dir in drawable_dirs {
        for file in [
            "ic_launcher_foreground.png",
            "ic_launcher_foreground.webp",
            "ic_launcher.png",
        ] {
            let p = res_dir.join(dir).join(file);
            if p.is_file() {
                return Some(p.to_string_lossy().to_string());
            }
        }
    }

    for fallback in [
        repo_dir.join("img").join("logo.png"),
        project_dir.join("img").join("logo.png"),
    ] {
        if fallback.is_file() {
            return Some(fallback.to_string_lossy().to_string());
        }
    }

    None
}

pub fn resolve_gradle_task(app: &AndroidApp) -> String {
    if let Some(custom) = app
        .custom_gradle_task
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        return custom.to_string();
    }
    match app.build_variant {
        AndroidBuildVariant::Debug => "assembleDebug".to_string(),
        AndroidBuildVariant::Release => "assembleRelease".to_string(),
    }
}

pub fn resolve_built_apk_path(app: &AndroidApp) -> Option<PathBuf> {
    let project_dir = app
        .project_dir
        .as_deref()
        .filter(|s| !s.trim().is_empty())
        .map(Path::new)?;
    let variant_dir_name = match app.build_variant {
        AndroidBuildVariant::Debug => "debug",
        AndroidBuildVariant::Release => "release",
    };
    let out_dir = project_dir
        .join(&app.module_dir)
        .join("build")
        .join("outputs")
        .join("apk")
        .join(variant_dir_name);

    let standard_name = match app.build_variant {
        AndroidBuildVariant::Debug => "app-debug.apk",
        AndroidBuildVariant::Release => "app-release.apk",
    };
    let standard = out_dir.join(standard_name);
    if standard.is_file() {
        return Some(standard);
    }

    // Fallback: pick newest signed `.apk` inside the variant output directory.
    if out_dir.is_dir() {
        let mut apks: Vec<(i64, PathBuf)> = fs::read_dir(&out_dir)
            .ok()
            .into_iter()
            .flatten()
            .flatten()
            .map(|e| e.path())
            .filter(|p| {
                p.is_file()
                    && p.extension()
                        .and_then(|e| e.to_str())
                        .map(|e| e.eq_ignore_ascii_case("apk"))
                        .unwrap_or(false)
                    && !p
                        .file_name()
                        .and_then(|n| n.to_str())
                        .map(|n| n.to_ascii_lowercase().ends_with("-unsigned.apk"))
                        .unwrap_or(false)
            })
            .map(|p| {
                let mt = file_mtime_and_size(&p).1.unwrap_or(0);
                (mt, p)
            })
            .collect();
        apks.sort_by(|a, b| b.0.cmp(&a.0));
        if let Some((_, newest)) = apks.into_iter().next() {
            return Some(newest);
        }
    }

    // Return expected standard path even if not yet built.
    Some(standard)
}

pub fn resolve_effective_apk_path(app: &AndroidApp) -> Option<PathBuf> {
    if let Some(custom) = app
        .custom_apk_path
        .as_deref()
        .filter(|s| !s.trim().is_empty())
    {
        let p = PathBuf::from(custom);
        if p.is_file() {
            return Some(p);
        }
    }

    let built = resolve_built_apk_path(app).filter(|p| p.is_file());
    let archived = app
        .archived_apk_path
        .as_deref()
        .filter(|s| !s.trim().is_empty())
        .map(PathBuf::from)
        .filter(|p| p.is_file());

    match (built, archived) {
        (Some(b), Some(a)) => {
            let bm = file_mtime_and_size(&b).1.unwrap_or(0);
            let am = file_mtime_and_size(&a).1.unwrap_or(0);
            if bm >= am {
                Some(b)
            } else {
                Some(a)
            }
        }
        (Some(b), None) => Some(b),
        (None, Some(a)) => Some(a),
        (None, None) => app
            .custom_apk_path
            .as_deref()
            .filter(|s| !s.trim().is_empty())
            .map(PathBuf::from),
    }
}

/// Atomically copies the built APK into `<deployRoot>\Android\<folder>\...`.
pub fn archive_android_apk(app: &AndroidApp, deploy_root: &Path) -> Result<PathBuf, String> {
    let src = resolve_built_apk_path(app)
        .filter(|p| p.is_file())
        .ok_or_else(|| format!("找不到已编译的 APK 产物（{}）", app.name))?;

    let folder = app
        .repo_dir
        .as_deref()
        .and_then(|r| Path::new(r).file_name())
        .and_then(|n| n.to_str())
        .unwrap_or(&app.name);

    let dest = if let Some(d) = app
        .archived_apk_path
        .as_deref()
        .filter(|s| !s.trim().is_empty())
    {
        PathBuf::from(d)
    } else {
        let computed = compute_default_archive_apk_path(deploy_root, folder, app.build_variant)
            .ok_or_else(|| "未配置独立部署目录".to_string())?;
        PathBuf::from(computed)
    };

    if let Some(parent) = dest.parent() {
        fs::create_dir_all(parent)
            .map_err(|e| format!("创建 APK 归档目录失败 ({}): {e}", parent.display()))?;
    }

    let tmp = dest.with_extension("apk.tmp");
    fs::copy(&src, &tmp).map_err(|e| {
        format!(
            "复制 APK 失败 ({} -> {}): {e}",
            src.display(),
            tmp.display()
        )
    })?;
    if dest.exists() {
        if fs::rename(&tmp, &dest).is_err() {
            let _ = fs::remove_file(&dest);
            fs::rename(&tmp, &dest)
                .map_err(|e| format!("替换归档 APK 失败 ({}): {e}", dest.display()))?;
        }
    } else {
        fs::rename(&tmp, &dest)
            .map_err(|e| format!("写入归档 APK 失败 ({}): {e}", dest.display()))?;
    }
    Ok(dest)
}

fn file_mtime_and_size(path: &Path) -> (bool, Option<i64>, Option<u64>) {
    if !path.is_file() {
        return (false, None, None);
    }
    let Ok(meta) = fs::metadata(path) else {
        return (true, None, None);
    };
    let mtime = meta
        .modified()
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_secs() as i64);
    (true, mtime, Some(meta.len()))
}

const ANDROID_SKIPPED_MTIME_DIRS: &[&str] = &[
    ".git",
    ".gradle",
    ".kotlin",
    ".cxx",
    "build",
    "dist",
    "schemas",
    ".idea",
];

pub fn android_watch_paths(project_dir: &Path, module_dir: &str) -> Vec<PathBuf> {
    let mut watch_paths = vec![
        project_dir.join(module_dir).join("src"),
        project_dir.join(module_dir).join("build.gradle.kts"),
        project_dir.join(module_dir).join("build.gradle"),
        project_dir.join("build.gradle.kts"),
        project_dir.join("build.gradle"),
        project_dir.join("settings.gradle.kts"),
        project_dir.join("settings.gradle"),
        project_dir.join("gradle").join("libs.versions.toml"),
        project_dir.join("version.properties"),
    ];
    if let Some(parent) = project_dir.parent() {
        let vp = parent.join("version.properties");
        if vp.is_file() {
            watch_paths.push(vp);
        }
    }
    watch_paths
}

pub fn latest_android_source_mtime(project_dir: &Path, module_dir: &str) -> Option<i64> {
    let paths = android_watch_paths(project_dir, module_dir);
    collect_source_mtime_stats(&paths, ANDROID_SKIPPED_MTIME_DIRS, None).max_mtime
}

fn parse_version_properties_text(raw: &str) -> (Option<String>, Option<i64>) {
    let mut v_name = None;
    let mut v_code = None;
    for line in raw.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() || trimmed.starts_with('#') {
            continue;
        }
        if let Some((k, v)) = trimmed.split_once('=') {
            match k.trim() {
                "versionName" => {
                    let val = v.trim();
                    if !val.is_empty() {
                        v_name = Some(val.to_string());
                    }
                }
                "versionCode" => {
                    if let Ok(n) = v.trim().parse::<i64>() {
                        v_code = Some(n);
                    }
                }
                _ => {}
            }
        }
    }
    (v_name, v_code)
}

fn read_android_version_at_commit(
    repo_dir: &Path,
    project_dir: &Path,
    module_dir: &str,
    commit: &str,
) -> (Option<String>, Option<i64>) {
    let mut prop_candidates = vec![project_dir.join("version.properties")];
    if let Some(parent) = project_dir.parent() {
        prop_candidates.push(parent.join("version.properties"));
    }
    for prop_path in prop_candidates {
        if let Some(raw) = read_git_file_at_commit(repo_dir, commit, &prop_path) {
            let parsed = parse_version_properties_text(&raw);
            if parsed.0.is_some() || parsed.1.is_some() {
                return parsed;
            }
        }
    }
    for gradle_name in ["build.gradle.kts", "build.gradle"] {
        let p = project_dir.join(module_dir).join(gradle_name);
        if let Some(raw) = read_git_file_at_commit(repo_dir, commit, &p) {
            return (
                parse_gradle_string_prop(&raw, "versionName"),
                parse_gradle_int_prop(&raw, "versionCode"),
            );
        }
    }
    (None, None)
}

/// Fast, zero-subprocess reader for Gradle's `output-metadata.json` sitting alongside a built APK.
pub fn read_apk_metadata_version_fast(apk_path: &Path) -> (Option<String>, Option<i64>) {
    let Some(parent) = apk_path.parent() else {
        return (None, None);
    };
    let meta_path = parent.join("output-metadata.json");
    let (meta_exists, meta_mtime, _) = file_mtime_and_size(&meta_path);
    if !meta_exists {
        return (None, None);
    }
    let (_, apk_mtime, _) = file_mtime_and_size(apk_path);
    if let (Some(mm), Some(am)) = (meta_mtime, apk_mtime) {
        if (mm - am).abs() > 15 {
            return (None, None);
        }
    }
    let Ok(raw) = fs::read_to_string(&meta_path) else {
        return (None, None);
    };
    let Ok(json) = serde_json::from_str::<serde_json::Value>(&raw) else {
        return (None, None);
    };
    let Some(elements) = json.get("elements").and_then(|v| v.as_array()) else {
        return (None, None);
    };
    let apk_name = apk_path.file_name().and_then(|n| n.to_str());
    let matched = elements
        .iter()
        .find(|el| {
            apk_name.is_some()
                && el.get("outputFile").and_then(|v| v.as_str()) == apk_name
        })
        .or_else(|| if elements.len() == 1 { elements.first() } else { None });
    let Some(el) = matched else {
        return (None, None);
    };
    let vn = el
        .get("versionName")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string);
    let vc = el.get("versionCode").and_then(|v| v.as_i64());
    (vn, vc)
}

pub fn android_versions_match(
    apk_vn: Option<&str>,
    apk_vc: Option<i64>,
    repo_vn: Option<&str>,
    repo_vc: Option<i64>,
) -> Option<bool> {
    let mut compared = false;
    if let (Some(avc), Some(rvc)) = (apk_vc, repo_vc) {
        compared = true;
        if avc != rvc {
            return Some(false);
        }
    }
    if let (Some(avn), Some(rvn)) = (apk_vn, repo_vn) {
        if !avn.is_empty() && !rvn.is_empty() {
            compared = true;
            if avn != rvn {
                return Some(false);
            }
        }
    }
    if compared {
        Some(true)
    } else {
        None
    }
}

fn run_git_simple(repo_dir: &Path, args: &[&str]) -> Option<String> {
    let mut cmd = Command::new("git");
    cmd.arg("-C").arg(repo_dir).args(args);
    #[cfg(windows)]
    cmd.creation_flags(CREATE_NO_WINDOW);
    let out = cmd.output().ok()?;
    if !out.status.success() {
        return None;
    }
    Some(String::from_utf8_lossy(&out.stdout).trim().to_string())
}

#[allow(clippy::too_many_arguments)]
pub fn compute_android_sync_state(
    is_manual_apk: bool,
    effective_apk_exists: bool,
    effective_apk_mtime: Option<i64>,
    source_mtime: Option<i64>,
    source_dirty_count: usize,
    commit_source_equivalent: bool,
    version_matches: Option<bool>,
    post_build_merge_matched: bool,
    local_version_name: Option<&str>,
    local_version_code: Option<i64>,
    device_state: Option<&AndroidDeviceAppState>,
) -> AndroidSyncState {
    if !effective_apk_exists {
        return AndroidSyncState::NotBuilt;
    }

    // Check if local source is newer than the latest APK (Gradle projects only).
    if !is_manual_apk {
        if version_matches == Some(false) {
            return AndroidSyncState::BuildBehind;
        }
        let same_clean_commit = source_dirty_count == 0 && commit_source_equivalent;
        if !same_clean_commit {
            if let (Some(sm), Some(am)) = (source_mtime, effective_apk_mtime) {
                if sm > am + 2 && !(source_dirty_count == 0 && post_build_merge_matched) {
                    return AndroidSyncState::BuildBehind;
                }
            }
        }
    }

    let Some(dev) = device_state else {
        return AndroidSyncState::NoDevice;
    };

    if !dev.installed {
        return AndroidSyncState::NotInstalled;
    }

    if let (Some(lv), Some(dv)) = (local_version_code, dev.version_code) {
        if lv > dv {
            return AndroidSyncState::DeviceOutdated;
        }
    }

    if let (Some(ln), Some(dn)) = (local_version_name, dev.version_name.as_deref()) {
        if !ln.is_empty() && !dn.is_empty() && ln != dn {
            return AndroidSyncState::DeviceOutdated;
        }
    }

    if let (Some(am), Some(dm)) = (effective_apk_mtime, dev.last_update_time) {
        if am > dm + 10 {
            return AndroidSyncState::DeviceOutdated;
        }
    }

    AndroidSyncState::Synced
}

pub fn inspect_android_git_build_info(
    app: &AndroidApp,
    toolchain: &AndroidToolchainStatus,
    device_state: Option<&AndroidDeviceAppState>,
) -> AndroidGitBuildInfo {
    inspect_android_git_build_info_detailed(app, toolchain, device_state).0
}

/// Inspects Git & build sync info for an Android app, also returning a verified `HEAD` commit
/// hash when an externally built APK is proven up-to-date and `archived_commit` can be synced.
pub fn inspect_android_git_build_info_detailed(
    app: &AndroidApp,
    toolchain: &AndroidToolchainStatus,
    device_state: Option<&AndroidDeviceAppState>,
) -> (AndroidGitBuildInfo, Option<String>) {
    let is_manual_apk = app.source_kind == AndroidSourceKind::ManualApk;

    let built_apk_path = resolve_built_apk_path(app);
    let (built_apk_exists, built_apk_mtime, built_apk_size) = built_apk_path
        .as_deref()
        .map(file_mtime_and_size)
        .unwrap_or((false, None, None));

    let (archived_apk_exists, archived_apk_mtime, _) = app
        .archived_apk_path
        .as_deref()
        .filter(|s| !s.trim().is_empty())
        .map(|p| file_mtime_and_size(Path::new(p)))
        .unwrap_or((false, None, None));

    let effective_apk = resolve_effective_apk_path(app);
    let (effective_exists, effective_mtime, effective_size) = effective_apk
        .as_deref()
        .map(file_mtime_and_size)
        .unwrap_or((false, None, None));

    let mut version_name = None;
    let mut version_code = None;
    let mut has_release_signing = false;
    let mut watch_paths: Vec<PathBuf> = Vec::new();
    let mut mtime_stats = crate::git_build::SourceMtimeStats::default();

    if let Some(proj_str) = app.project_dir.as_deref().filter(|s| !s.trim().is_empty()) {
        let proj = Path::new(proj_str);
        if proj.is_dir() {
            let (vn, vc) = read_android_version(proj, &app.module_dir);
            version_name = vn;
            version_code = vc;
            if let Some(gf) = find_gradle_module_file(proj, &app.module_dir) {
                if let Ok(raw) = fs::read_to_string(gf) {
                    has_release_signing = detect_release_signing(proj, &raw);
                }
            }
            watch_paths = android_watch_paths(proj, &app.module_dir);
            mtime_stats = collect_source_mtime_stats(
                &watch_paths,
                ANDROID_SKIPPED_MTIME_DIRS,
                effective_mtime,
            );
        }
    } else if is_manual_apk {
        if let Some(apk) = effective_apk.as_deref().filter(|p| p.is_file()) {
            if let Ok(meta) = inspect_apk_metadata(apk, toolchain) {
                version_name = meta.version_name;
                version_code = meta.version_code;
            }
        }
    }

    let (apk_vn, apk_vc) = effective_apk
        .as_deref()
        .map(read_apk_metadata_version_fast)
        .unwrap_or((None, None));
    let version_matches = android_versions_match(
        apk_vn.as_deref(),
        apk_vc,
        version_name.as_deref(),
        version_code,
    );

    let mut has_repo = false;
    let mut branch = None;
    let mut commit_short = None;
    let mut commit_message = None;
    let mut commit_full = None;
    let mut dirty_count = 0usize;
    let mut source_dirty_count = 0usize;
    let mut remote_url = None;
    let mut commit_source_equivalent = false;
    let mut post_build_merge_matched = false;

    if let Some(repo_str) = app.repo_dir.as_deref().filter(|s| !s.trim().is_empty()) {
        let repo_path = Path::new(repo_str);
        if repo_path.is_dir() && run_git_simple(repo_path, &["rev-parse", "--git-dir"]).is_some() {
            has_repo = true;
            branch = run_git_simple(repo_path, &["rev-parse", "--abbrev-ref", "HEAD"]);
            commit_full = current_head_commit(repo_path);
            if let Some(raw) = run_git_simple(repo_path, &["log", "-1", "--format=%h%n%s"]) {
                let mut lines = raw.lines();
                commit_short = lines.next().map(str::to_string);
                commit_message = lines.next().map(str::to_string);
            }
            dirty_count = count_dirty_files(repo_path, app.project_dir.as_deref().map(Path::new));
            source_dirty_count = if dirty_count == 0 {
                0
            } else if !watch_paths.is_empty() {
                count_dirty_in_paths(repo_path, &watch_paths)
            } else {
                dirty_count
            };
            remote_url = run_git_simple(repo_path, &["remote", "get-url", "origin"])
                .and_then(|u| normalize_remote_web_url(&u));

            if source_dirty_count == 0 {
                if let (Some(cur), Some(arch)) =
                    (commit_full.as_deref(), app.archived_commit.as_deref())
                {
                    commit_source_equivalent =
                        is_commit_source_equivalent(repo_path, arch, cur, &watch_paths);
                }
            }

            if !is_manual_apk
                && source_dirty_count == 0
                && !commit_source_equivalent
                && mtime_stats.newer_count > 0
            {
                if let (Some(head), Some(em), Some(proj_str)) = (
                    commit_full.as_deref(),
                    effective_mtime,
                    app.project_dir.as_deref(),
                ) {
                    let proj = Path::new(proj_str);
                    post_build_merge_matched = is_post_build_git_merge_mtime(
                        repo_path,
                        head,
                        em,
                        &mtime_stats,
                        &watch_paths,
                        version_matches,
                        |base_oid| {
                            let (bvn, bvc) = read_android_version_at_commit(
                                repo_path,
                                proj,
                                &app.module_dir,
                                base_oid,
                            );
                            android_versions_match(
                                bvn.as_deref(),
                                bvc,
                                version_name.as_deref(),
                                version_code,
                            ) == Some(false)
                        },
                    );
                }
            }
        }
    }

    let sync_state = compute_android_sync_state(
        is_manual_apk,
        effective_exists,
        effective_mtime,
        mtime_stats.max_mtime,
        source_dirty_count,
        commit_source_equivalent,
        version_matches,
        post_build_merge_matched,
        version_name.as_deref(),
        version_code,
        device_state,
    );

    // Only auto-persist `archived_commit` when there isn't a stale older archived APK sitting
    // behind a newer built APK (so a subsequent `gradlew clean` never mislabels the old archive).
    let archive_is_not_stale = !archived_apk_exists
        || archived_apk_mtime.unwrap_or(0) >= built_apk_mtime.unwrap_or(0);
    let verified_commit = if !is_manual_apk
        && has_repo
        && effective_exists
        && source_dirty_count == 0
        && version_matches != Some(false)
        && archive_is_not_stale
        && !matches!(
            sync_state,
            AndroidSyncState::BuildBehind | AndroidSyncState::NotBuilt
        ) {
        commit_full.clone().filter(|head| {
            app.archived_commit
                .as_deref()
                .map(|arch| !arch.eq_ignore_ascii_case(head))
                .unwrap_or(true)
        })
    } else {
        None
    };

    (
        AndroidGitBuildInfo {
            has_repo,
            branch,
            commit_short,
            commit_message,
            dirty_count,
            remote_url,
            version_name,
            version_code,
            has_release_signing,
            built_apk_path: built_apk_path.map(|p| p.to_string_lossy().to_string()),
            built_apk_exists,
            built_apk_mtime,
            built_apk_size,
            archived_apk_exists,
            archived_apk_mtime,
            effective_apk_path: effective_apk.map(|p| p.to_string_lossy().to_string()),
            effective_apk_size: effective_size,
            sync_state,
        },
        verified_commit,
    )
}

pub fn merge_discovered_android_apps(config: &mut AppConfig, discovered: Vec<AndroidApp>) -> bool {
    let mut changed = false;
    let mut by_id: HashMap<String, usize> = config
        .android_apps
        .iter()
        .enumerate()
        .map(|(i, a)| (a.id.clone(), i))
        .collect();

    for fresh in discovered {
        if let Some(&idx) = by_id.get(&fresh.id) {
            let existing = &mut config.android_apps[idx];
            if existing.repo_dir != fresh.repo_dir {
                existing.repo_dir = fresh.repo_dir;
                changed = true;
            }
            if existing.project_dir != fresh.project_dir {
                existing.project_dir = fresh.project_dir;
                changed = true;
            }
            if existing.package_name != fresh.package_name {
                existing.package_name = fresh.package_name;
                changed = true;
            }
            if existing.launch_activity != fresh.launch_activity && fresh.launch_activity.is_some() {
                existing.launch_activity = fresh.launch_activity;
                changed = true;
            }
            if existing.source_icon_path != fresh.source_icon_path {
                existing.source_icon_path = fresh.source_icon_path;
                changed = true;
            }
            if existing.source_kind == AndroidSourceKind::DiscoveredGradle
                && !existing.build_variant_manual
                && existing.build_variant != fresh.build_variant
            {
                existing.build_variant = fresh.build_variant;
                if fresh.archived_apk_path.is_some() {
                    existing.archived_apk_path = fresh.archived_apk_path.clone();
                }
                changed = true;
            }
            if existing.archived_apk_path.is_none() && fresh.archived_apk_path.is_some() {
                existing.archived_apk_path = fresh.archived_apk_path;
                changed = true;
            }
        } else {
            let next_order = config
                .android_apps
                .iter()
                .map(|a| a.order)
                .max()
                .unwrap_or(-1)
                + 1;
            let mut item = fresh;
            item.order = next_order;
            by_id.insert(item.id.clone(), config.android_apps.len());
            config.android_apps.push(item);
            changed = true;
        }
    }

    changed
}

/// Inspects an `.apk` file using `aapt2 dump badging` to extract packageName, versionName,
/// versionCode, display label, and launchable activity.
pub fn inspect_apk_metadata(
    apk_path: &Path,
    toolchain: &AndroidToolchainStatus,
) -> Result<AndroidApkMetadata, String> {
    if !apk_path.is_file() {
        return Err(format!("APK 文件不存在: {}", apk_path.display()));
    }
    let size_bytes = fs::metadata(apk_path).map(|m| m.len()).unwrap_or(0);
    let aapt2 = toolchain
        .aapt2_path
        .as_deref()
        .filter(|s| Path::new(s).is_file())
        .ok_or_else(|| "未找到 aapt2 工具，请在设置中确认 Android SDK 路径".to_string())?;

    let mut cmd = Command::new(aapt2);
    cmd.args(["dump", "badging"]).arg(apk_path);
    #[cfg(windows)]
    cmd.creation_flags(CREATE_NO_WINDOW);

    let out = cmd
        .output()
        .map_err(|e| format!("执行 aapt2 失败: {e}"))?;
    if !out.status.success() {
        let stderr = String::from_utf8_lossy(&out.stderr).trim().to_string();
        return Err(format!("解析 APK 失败: {stderr}"));
    }

    let text = String::from_utf8_lossy(&out.stdout);
    parse_aapt2_badging(&text, apk_path, size_bytes)
}

pub fn parse_aapt2_badging(
    output: &str,
    apk_path: &Path,
    size_bytes: u64,
) -> Result<AndroidApkMetadata, String> {
    let mut package_name = None;
    let mut version_name = None;
    let mut version_code = None;
    let mut app_name = None;
    let mut app_name_zh = None;
    let mut launch_activity = None;
    let mut icon_entry = None;

    for line in output.lines() {
        let trimmed = line.trim();
        if trimmed.starts_with("package:") {
            package_name = extract_single_quoted_field(trimmed, "name=");
            version_name = extract_single_quoted_field(trimmed, "versionName=");
            version_code = extract_single_quoted_field(trimmed, "versionCode=")
                .and_then(|s| s.parse::<i64>().ok());
        } else if let Some(rest) = trimmed.strip_prefix("application-label-zh-CN:") {
            app_name_zh = extract_quoted_string(rest.trim());
        } else if let Some(rest) = trimmed.strip_prefix("application-label:") {
            app_name = extract_quoted_string(rest.trim());
        } else if trimmed.starts_with("launchable-activity:") {
            if launch_activity.is_none() {
                launch_activity = extract_single_quoted_field(trimmed, "name=");
            }
        } else if trimmed.starts_with("application-icon-") {
            if let Some((_, val)) = trimmed.split_once(':') {
                if let Some(p) = extract_quoted_string(val.trim()) {
                    if p.ends_with(".png") || p.ends_with(".webp") {
                        icon_entry = Some(p);
                    }
                }
            }
        }
    }

    let pkg = package_name.ok_or_else(|| "无法从 APK 中解析包名 (applicationId)".to_string())?;
    Ok(AndroidApkMetadata {
        apk_path: apk_path.to_string_lossy().to_string(),
        package_name: pkg,
        app_name: app_name_zh.or(app_name),
        version_name,
        version_code,
        launch_activity,
        icon_entry,
        size_bytes,
    })
}

fn extract_single_quoted_field(line: &str, key: &str) -> Option<String> {
    let pos = line.find(key)?;
    let after = &line[pos + key.len()..];
    extract_quoted_string(after)
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    #[test]
    fn parses_aapt2_badging_output() {
        let sample = r#"package: name='com.shinemeow.app' versionCode='1' versionName='1.0.0' compileSdkVersion='37'
application-label:'拾影喵'
application-icon-640:'res/mipmap-xxxhdpi-v4/ic_launcher.png'
launchable-activity: name='com.shinemeow.app.MainActivity'  label='' icon=''
"#;
        let meta = parse_aapt2_badging(sample, Path::new("app.apk"), 12345).unwrap();
        assert_eq!(meta.package_name, "com.shinemeow.app");
        assert_eq!(meta.version_code, Some(1));
        assert_eq!(meta.version_name.as_deref(), Some("1.0.0"));
        assert_eq!(meta.app_name.as_deref(), Some("拾影喵"));
        assert_eq!(
            meta.launch_activity.as_deref(),
            Some("com.shinemeow.app.MainActivity")
        );
        assert_eq!(
            meta.icon_entry.as_deref(),
            Some("res/mipmap-xxxhdpi-v4/ic_launcher.png")
        );
    }

    #[test]
    fn discovers_synthetic_top_level_and_nested_monorepo_android_apps() {
        let root = tempdir().unwrap();
        let deploy = tempdir().unwrap();

        // 1) Top-level Android project with version.properties & keystore.properties
        let fuji = root.path().join("DemoPet");
        fs::create_dir_all(fuji.join("app").join("src").join("main").join("res").join("values"))
            .unwrap();
        fs::write(fuji.join("gradlew.bat"), "").unwrap();
        fs::write(fuji.join("keystore.properties"), "storeFile=demo.jks\n").unwrap();
        fs::write(fuji.join("version.properties"), "versionCode=12\nversionName=1.2.3\n").unwrap();
        fs::write(
            fuji.join("app").join("build.gradle.kts"),
            r#"
plugins { alias(libs.plugins.android.application) }
android {
    defaultConfig { applicationId = "com.demo.pet" }
    buildTypes { release { signingConfig = signingConfigs.getByName("release") } }
}
"#,
        )
        .unwrap();
        fs::write(
            fuji.join("app").join("src").join("main").join("AndroidManifest.xml"),
            r#"<manifest><application android:label="@string/app_name"><activity android:name=".MainActivity"><intent-filter><action android:name="android.intent.action.MAIN"/><category android:name="android.intent.category.LAUNCHER"/></intent-filter></activity></application></manifest>"#,
        )
        .unwrap();
        fs::write(
            fuji.join("app")
                .join("src")
                .join("main")
                .join("res")
                .join("values")
                .join("strings.xml"),
            r#"<resources><string name="app_name">小宠日记</string></resources>"#,
        )
        .unwrap();

        // 2) Monorepo with `windows/` + `android/` (unsigned release -> defaults to Debug)
        let mono = root.path().join("DualApp");
        fs::create_dir_all(mono.join(".git")).unwrap();
        fs::create_dir_all(mono.join("windows").join("src-tauri")).unwrap();
        fs::create_dir_all(mono.join("android").join("app").join("src").join("main")).unwrap();
        fs::write(mono.join("android").join("gradlew.bat"), "").unwrap();
        fs::write(
            mono.join("android").join("app").join("build.gradle.kts"),
            r#"
plugins { alias(libs.plugins.android.application) }
android {
    defaultConfig {
        applicationId = "com.demo.dual"
        versionCode = 2
        versionName = "0.2.0"
    }
}
"#,
        )
        .unwrap();
        fs::write(
            mono.join("android")
                .join("app")
                .join("src")
                .join("main")
                .join("AndroidManifest.xml"),
            r#"<manifest><application android:label="DualApp"><activity android:name=".MainActivity"><intent-filter><action android:name="android.intent.action.MAIN"/><category android:name="android.intent.category.LAUNCHER"/></intent-filter></activity></application></manifest>"#,
        )
        .unwrap();

        let found = discover_android_apps(root.path(), deploy.path());
        assert_eq!(found.len(), 2);

        let pet = found.iter().find(|a| a.id == "android:DemoPet").unwrap();
        assert_eq!(pet.name, "小宠日记");
        assert_eq!(pet.package_name, "com.demo.pet");
        assert_eq!(pet.build_variant, AndroidBuildVariant::Release);
        assert_eq!(pet.launch_activity.as_deref(), Some(".MainActivity"));

        let dual = found.iter().find(|a| a.id == "android:DualApp").unwrap();
        assert_eq!(dual.name, "DualApp");
        assert_eq!(dual.package_name, "com.demo.dual");
        assert_eq!(dual.build_variant, AndroidBuildVariant::Debug);
        assert_eq!(dual.repo_dir.as_deref(), Some(mono.to_string_lossy().as_ref()));
        assert_eq!(
            dual.project_dir.as_deref(),
            Some(mono.join("android").to_string_lossy().as_ref())
        );
    }

    #[test]
    fn real_workspace_discovers_fuji_nikon_and_muse_helm_android() {
        let ws = Path::new(r"E:\Code\GitHub");
        if !ws.is_dir() {
            return;
        }
        let found = discover_android_apps(ws, Path::new(r"D:\Tools\HengApps"));
        let ids: Vec<&str> = found.iter().map(|a| a.id.as_str()).collect();
        assert!(ids.contains(&"android:FuJi"), "missing FuJi: {ids:?}");
        assert!(
            ids.contains(&"android:Nikon_Tranf"),
            "missing Nikon_Tranf: {ids:?}"
        );
        assert!(
            ids.contains(&"android:Muse_Helm"),
            "missing Muse_Helm: {ids:?}"
        );

        let fuji = found.iter().find(|a| a.id == "android:FuJi").unwrap();
        assert_eq!(fuji.package_name, "com.xiaofu.daily");
        assert_eq!(fuji.name, "小福日常");
        assert_eq!(fuji.build_variant, AndroidBuildVariant::Release);

        let nikon = found.iter().find(|a| a.id == "android:Nikon_Tranf").unwrap();
        assert_eq!(nikon.package_name, "com.shinemeow.app");
        assert_eq!(nikon.name, "拾影喵");
        assert_eq!(nikon.build_variant, AndroidBuildVariant::Release);

        let muse = found.iter().find(|a| a.id == "android:Muse_Helm").unwrap();
        assert_eq!(muse.package_name, "com.musehelm.app");
        assert_eq!(muse.repo_dir.as_deref(), Some(r"E:\Code\GitHub\Muse_Helm"));
        assert_eq!(
            muse.project_dir.as_deref(),
            Some(r"E:\Code\GitHub\Muse_Helm\android")
        );
        let expected_muse_variant = if ws.join("Muse_Helm").join("android").join("keystore.properties").is_file() {
            AndroidBuildVariant::Release
        } else {
            AndroidBuildVariant::Debug
        };
        assert_eq!(muse.build_variant, expected_muse_variant);
    }

    #[test]
    fn merge_discovered_upgrades_debug_to_release_unless_manually_pinned() {
        let mut cfg = AppConfig::default();
        let make = |variant: AndroidBuildVariant, manual: bool, apk: &str| AndroidApp {
            id: "android:Muse_Helm".to_string(),
            name: "Muse_Helm".to_string(),
            source_kind: AndroidSourceKind::DiscoveredGradle,
            package_name: "com.musehelm.app".to_string(),
            launch_activity: Some(".MainActivity".to_string()),
            repo_dir: Some(r"E:\Code\GitHub\Muse_Helm".to_string()),
            project_dir: Some(r"E:\Code\GitHub\Muse_Helm\android".to_string()),
            module_dir: "app".to_string(),
            build_variant: variant,
            build_variant_manual: manual,
            custom_gradle_task: None,
            custom_apk_path: None,
            archived_apk_path: Some(apk.to_string()),
            archived_commit: None,
            source_icon_path: None,
            hidden: false,
            order: 0,
        };

        cfg.android_apps.push(make(
            AndroidBuildVariant::Debug,
            false,
            r"D:\Tools\HengApps\Android\Muse_Helm\musehelm-debug.apk",
        ));
        let fresh = make(
            AndroidBuildVariant::Release,
            false,
            r"D:\Tools\HengApps\Android\Muse_Helm\musehelm-release.apk",
        );
        assert!(merge_discovered_android_apps(&mut cfg, vec![fresh.clone()]));
        assert_eq!(cfg.android_apps[0].build_variant, AndroidBuildVariant::Release);
        assert_eq!(
            cfg.android_apps[0].archived_apk_path.as_deref(),
            Some(r"D:\Tools\HengApps\Android\Muse_Helm\musehelm-release.apk")
        );

        // If user explicitly pinned Debug, auto-discovery must not override it.
        cfg.android_apps[0].build_variant = AndroidBuildVariant::Debug;
        cfg.android_apps[0].build_variant_manual = true;
        assert!(!merge_discovered_android_apps(&mut cfg, vec![fresh]));
        assert_eq!(cfg.android_apps[0].build_variant, AndroidBuildVariant::Debug);
    }

    #[test]
    fn computes_android_sync_states_properly() {
        let dev_old = AndroidDeviceAppState {
            installed: true,
            version_name: Some("1.5.6".to_string()),
            version_code: Some(30),
            running: false,
            last_update_time: Some(1000),
        };
        assert_eq!(
            compute_android_sync_state(
                false,
                true,
                Some(2000),
                Some(1500),
                0,
                true,
                Some(true),
                false,
                Some("1.5.15"),
                Some(39),
                Some(&dev_old),
            ),
            AndroidSyncState::DeviceOutdated
        );
        assert_eq!(
            compute_android_sync_state(
                false,
                true,
                Some(1000),
                Some(2000),
                1,
                true,
                Some(true),
                false,
                Some("1.5.15"),
                Some(39),
                Some(&dev_old),
            ),
            AndroidSyncState::BuildBehind
        );
        // Post-build git merge mtime artifact does NOT falsely trigger BuildBehind
        assert_eq!(
            compute_android_sync_state(
                false,
                true,
                Some(1000),
                Some(2000),
                0,
                false,
                Some(true),
                true,
                Some("1.5.15"),
                Some(39),
                Some(&dev_old),
            ),
            AndroidSyncState::DeviceOutdated
        );
        // APK version mismatch forces BuildBehind even if commit/merge matched
        assert_eq!(
            compute_android_sync_state(
                false,
                true,
                Some(2000),
                Some(1500),
                0,
                true,
                Some(false),
                true,
                Some("1.5.15"),
                Some(39),
                Some(&dev_old),
            ),
            AndroidSyncState::BuildBehind
        );
        assert_eq!(
            compute_android_sync_state(
                false,
                false,
                None,
                Some(2000),
                0,
                false,
                None,
                false,
                Some("1.5.15"),
                Some(39),
                Some(&dev_old),
            ),
            AndroidSyncState::NotBuilt
        );
        let dev_not_installed = AndroidDeviceAppState {
            installed: false,
            ..Default::default()
        };
        assert_eq!(
            compute_android_sync_state(
                false,
                true,
                Some(2000),
                Some(1500),
                0,
                true,
                Some(true),
                false,
                Some("1.5.15"),
                Some(39),
                Some(&dev_not_installed),
            ),
            AndroidSyncState::NotInstalled
        );
    }

    #[test]
    fn reads_android_output_metadata_and_compares_versions() {
        let dir = tempdir().unwrap();
        let apk = dir.path().join("app-release.apk");
        let meta = dir.path().join("output-metadata.json");
        fs::write(&apk, b"fake apk").unwrap();
        fs::write(
            &meta,
            r#"{"elements":[{"versionCode":49,"versionName":"1.13.0","outputFile":"app-release.apk"}]}"#,
        )
        .unwrap();

        let (vn, vc) = read_apk_metadata_version_fast(&apk);
        assert_eq!(vn.as_deref(), Some("1.13.0"));
        assert_eq!(vc, Some(49));
        assert_eq!(
            android_versions_match(vn.as_deref(), vc, Some("1.13.0"), Some(49)),
            Some(true)
        );
        assert_eq!(
            android_versions_match(vn.as_deref(), vc, Some("1.13.0"), Some(50)),
            Some(false)
        );
    }
}
