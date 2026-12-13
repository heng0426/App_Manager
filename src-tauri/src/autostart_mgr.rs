use crate::discovery::resolve_effective_exe_path;
use crate::models::ManagedApp;
use crate::paths::{normalize_path_key, normalize_slug};
use crate::process_mgr::candidate_exe_keys;
use std::path::Path;

#[cfg(windows)]
const RUN_SUBKEY: &str = r"Software\Microsoft\Windows\CurrentVersion\Run";

pub fn list_hkcu_run_entries() -> Vec<(String, String)> {
    #[cfg(windows)]
    {
        use winreg::enums::HKEY_CURRENT_USER;
        use winreg::RegKey;
        let hkcu = RegKey::predef(HKEY_CURRENT_USER);
        let Ok(run_key) = hkcu.open_subkey(RUN_SUBKEY) else {
            return Vec::new();
        };
        run_key
            .enum_values()
            .flatten()
            .filter_map(|(name, val)| {
                let s = val.to_string();
                if s.is_empty() {
                    None
                } else {
                    Some((name, s))
                }
            })
            .collect()
    }
    #[cfg(not(windows))]
    {
        Vec::new()
    }
}

/// Extracts the executable path portion from a Windows Run registry command string.
pub fn extract_exe_from_command(command: &str) -> String {
    let trimmed = command.trim();
    if let Some(rest) = trimmed.strip_prefix('"') {
        if let Some(end) = rest.find('"') {
            return rest[..end].to_string();
        }
    }
    // Handle unquoted path that might contain spaces before `.exe`.
    let lower = trimmed.to_ascii_lowercase();
    if let Some(idx) = lower.find(".exe") {
        return trimmed[..idx + 4].trim().to_string();
    }
    trimmed
        .split_whitespace()
        .next()
        .unwrap_or("")
        .to_string()
}

pub fn match_app_autostart(app: &ManagedApp, entries: &[(String, String)]) -> Option<String> {
    let (keys, expected_file) = candidate_exe_keys(app);
    for (name, cmd) in entries {
        let exe = extract_exe_from_command(cmd);
        let exe_key = normalize_path_key(&exe);
        if !exe_key.is_empty() && keys.contains(&exe_key) {
            return Some(name.clone());
        }
        if let Some(ref fname) = expected_file {
            if let Some(actual_fname) = Path::new(&exe_key)
                .file_name()
                .and_then(|n| n.to_str())
            {
                if actual_fname == fname {
                    return Some(name.clone());
                }
            }
        }
    }
    None
}

pub fn set_app_autostart(app: &ManagedApp, enabled: bool) -> Result<bool, String> {
    #[cfg(windows)]
    {
        use winreg::enums::{HKEY_CURRENT_USER, KEY_READ, KEY_WRITE};
        use winreg::RegKey;

        let hkcu = RegKey::predef(HKEY_CURRENT_USER);
        let run_key = hkcu
            .open_subkey_with_flags(RUN_SUBKEY, KEY_READ | KEY_WRITE)
            .map_err(|e| format!("无法打开开机自启注册表项: {e}"))?;

        let existing_entries = list_hkcu_run_entries();
        let existing_name = match_app_autostart(app, &existing_entries);

        if enabled {
            let exe = resolve_effective_exe_path(app)
                .ok_or_else(|| format!("{} 未配置可执行文件路径，无法设置自启", app.name))?;
            if !Path::new(&exe).is_file() {
                return Err(format!("可执行文件不存在: {exe}"));
            }

            let args = if !app.silent_args.is_empty() {
                &app.silent_args
            } else {
                &app.launch_args
            };
            let cmd = if args.is_empty() {
                format!("\"{exe}\"")
            } else {
                format!("\"{exe}\" {}", args.join(" "))
            };

            let entry_name = existing_name.unwrap_or_else(|| {
                let slug = normalize_slug(&app.name);
                if slug.is_empty() {
                    app.id.clone()
                } else {
                    app.name.clone()
                }
            });

            run_key
                .set_value(&entry_name, &cmd)
                .map_err(|e| format!("写入开机自启失败: {e}"))?;
            Ok(true)
        } else {
            if let Some(name) = existing_name {
                let _ = run_key.delete_value(&name);
            }
            Ok(false)
        }
    }
    #[cfg(not(windows))]
    {
        let _ = (app, enabled);
        Err("仅支持 Windows 开机自启管理".to_string())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn extracts_quoted_and_unquoted_run_commands() {
        assert_eq!(
            extract_exe_from_command(r#""D:\Tools\HengApps\GlaRelay\GlaRelay.exe" --minimized"#),
            r"D:\Tools\HengApps\GlaRelay\GlaRelay.exe"
        );
        assert_eq!(
            extract_exe_from_command(r"D:\Tools\workbuddy-switch\wb-switch-rust.exe --hidden"),
            r"D:\Tools\workbuddy-switch\wb-switch-rust.exe"
        );
        assert_eq!(
            extract_exe_from_command(r"D:\Program Files\My App\demo.exe -silent"),
            r"D:\Program Files\My App\demo.exe"
        );
    }
}
