use crate::models::AppConfig;
use crate::paths::{config_file_path, ensure_data_dir};
use std::fs;
use std::path::Path;

pub fn load_config(data_dir: &Path) -> Result<AppConfig, String> {
    let path = config_file_path(data_dir);
    if !path.is_file() {
        return Ok(AppConfig::default());
    }
    let raw = fs::read_to_string(&path)
        .map_err(|e| format!("读取配置文件失败 ({}): {e}", path.display()))?;
    let parsed: AppConfig = serde_json::from_str(&raw)
        .map_err(|e| format!("解析配置文件失败 ({}): {e}", path.display()))?;
    Ok(parsed)
}

/// Atomically writes config.json via temp file + rename in the same directory.
pub fn save_config(data_dir: &Path, config: &AppConfig) -> Result<(), String> {
    ensure_data_dir(data_dir)?;
    let target = config_file_path(data_dir);
    let tmp = data_dir.join("config.json.tmp");
    let json = serde_json::to_string_pretty(config)
        .map_err(|e| format!("序列化配置失败: {e}"))?;
    fs::write(&tmp, json)
        .map_err(|e| format!("写入临时配置文件失败 ({}): {e}", tmp.display()))?;
    if target.exists() {
        // Windows fs::rename overwrites cleanly on modern NTFS, fallback remove+rename if needed.
        if fs::rename(&tmp, &target).is_err() {
            let _ = fs::remove_file(&target);
            fs::rename(&tmp, &target)
                .map_err(|e| format!("替换配置文件失败 ({}): {e}", target.display()))?;
        }
    } else {
        fs::rename(&tmp, &target)
            .map_err(|e| format!("保存配置文件失败 ({}): {e}", target.display()))?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    #[test]
    fn atomic_save_and_reload_roundtrip() {
        let dir = tempdir().unwrap();
        let mut cfg = AppConfig::default();
        cfg.settings.global_hotkey = "Ctrl+Alt+M".to_string();
        cfg.settings.ui_style = crate::models::UiStyle::Glass;
        save_config(dir.path(), &cfg).unwrap();

        let loaded = load_config(dir.path()).unwrap();
        assert_eq!(loaded.settings.global_hotkey, "Ctrl+Alt+M");
        assert_eq!(loaded.settings.ui_style, crate::models::UiStyle::Glass);
        assert!(!dir.path().join("config.json.tmp").exists());
    }

    #[test]
    fn loads_legacy_config_with_recent_wifi_endpoints_without_error() {
        let dir = tempdir().unwrap();
        let legacy = r#"{
            "schemaVersion": 1,
            "settings": {
                "workspaceRoot": "E:\\Code\\GitHub",
                "deployRoot": "D:\\Tools\\HengApps",
                "globalHotkey": "Alt+Space",
                "android": {
                    "autoLaunchAfterInstall": false,
                    "selectedDeviceSerial": "192.168.5.65:5555",
                    "recentWifiEndpoints": ["192.168.5.65:5555", "192.168.5.20:5555"]
                }
            }
        }"#;
        fs::write(config_file_path(dir.path()), legacy).unwrap();

        let loaded = load_config(dir.path()).unwrap();
        assert_eq!(loaded.settings.ui_style, crate::models::UiStyle::Heroui);
        assert!(!loaded.settings.android.auto_launch_after_install);
        assert_eq!(
            loaded.settings.android.selected_device_serial.as_deref(),
            Some("192.168.5.65:5555")
        );
        assert!(loaded.settings.android.recent_wifi_devices.is_empty());
    }
}
