use std::fs;
use std::path::{Path, PathBuf};

pub const HENG_SW_DOC_DIR: &str = "HengSwDoc";
pub const APP_DATA_DIR_NAME: &str = "App_Manager";
pub const DEFAULT_DEPLOY_ROOT: &str = r"D:\Tools\HengApps";

/// Dynamically resolves `<System Documents>\HengSwDoc` without hardcoding usernames or drive letters.
pub fn resolve_heng_doc_root() -> Result<PathBuf, String> {
    let docs = dirs::document_dir().ok_or_else(|| "无法获取当前用户的系统文档目录".to_string())?;
    Ok(docs.join(HENG_SW_DOC_DIR))
}

/// Dynamically resolves `<System Documents>\HengSwDoc\App_Manager`.
pub fn resolve_data_dir() -> Result<PathBuf, String> {
    Ok(resolve_heng_doc_root()?.join(APP_DATA_DIR_NAME))
}

pub fn ensure_data_dir(data_dir: &Path) -> Result<(), String> {
    fs::create_dir_all(data_dir)
        .map_err(|e| format!("创建数据目录失败 ({}): {e}", data_dir.display()))
}

pub fn config_file_path(data_dir: &Path) -> PathBuf {
    data_dir.join("config.json")
}

pub fn oss_apps_file_path(data_dir: &Path) -> PathBuf {
    data_dir.join("oss_apps.json")
}

pub fn oss_cache_file_path(data_dir: &Path) -> PathBuf {
    data_dir.join("oss_cache.json")
}

pub fn default_oss_tools_root() -> String {
    r"D:\Tools".to_string()
}

pub fn icons_cache_dir(data_dir: &Path) -> PathBuf {
    data_dir.join("icons")
}

pub fn restore_backups_dir(data_dir: &Path) -> PathBuf {
    data_dir.join("restore-backups")
}

/// Detects the default sibling workspace root (`e:\Code\GitHub` in local dev, or parent of cwd if it contains sibling Tauri repos).
pub fn default_workspace_root() -> String {
    if let Ok(cwd) = std::env::current_dir() {
        // When running under `src-tauri`, walk up to repo root then parent.
        let repo_root = if cwd
            .file_name()
            .and_then(|n| n.to_str())
            .map(|n| n.eq_ignore_ascii_case("src-tauri"))
            .unwrap_or(false)
        {
            cwd.parent().map(Path::to_path_buf).unwrap_or(cwd)
        } else {
            cwd
        };
        if let Some(parent) = repo_root.parent() {
            if parent.is_dir() && has_any_tauri_child(parent) {
                return parent.to_string_lossy().to_string();
            }
        }
    }
    let fallback = PathBuf::from(r"E:\Code\GitHub");
    if fallback.is_dir() {
        return fallback.to_string_lossy().to_string();
    }
    String::new()
}

fn has_any_tauri_child(dir: &Path) -> bool {
    let Ok(rd) = fs::read_dir(dir) else {
        return false;
    };
    for entry in rd.flatten() {
        let p = entry.path();
        if p.is_dir() && p.join("src-tauri").join("tauri.conf.json").is_file() {
            return true;
        }
    }
    false
}

/// Normalizes a path string for case-insensitive Windows comparisons.
pub fn normalize_path_key(path: &str) -> String {
    path.trim()
        .trim_matches('"')
        .replace('/', "\\")
        .trim_end_matches('\\')
        .to_lowercase()
}

/// Normalizes an identifier/folder name by stripping separators and lowercasing (e.g. `Package_Manager` == `PackageManager`).
pub fn normalize_slug(name: &str) -> String {
    name.chars()
        .filter(|c| c.is_ascii_alphanumeric())
        .map(|c| c.to_ascii_lowercase())
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn resolves_dynamic_heng_doc_paths() {
        let root = resolve_heng_doc_root().expect("document_dir should resolve on Windows");
        assert!(root.ends_with(HENG_SW_DOC_DIR));
        let app_dir = resolve_data_dir().expect("data dir should resolve");
        assert!(app_dir.ends_with(Path::new(HENG_SW_DOC_DIR).join(APP_DATA_DIR_NAME)));
    }

    #[test]
    fn normalizes_slug_and_paths() {
        assert_eq!(normalize_slug("Package_Manager"), normalize_slug("PackageManager"));
        assert_eq!(normalize_slug("Agent-Rules"), normalize_slug("Agent_Rules"));
        assert_eq!(
            normalize_path_key("D:/Tools/HengApps/GlaRelay/GlaRelay.exe"),
            normalize_path_key(r"d:\tools\hengapps\glarelay\glarelay.exe")
        );
    }
}
