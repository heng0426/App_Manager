use crate::oss_models::{OssCache, OssConfig};
use crate::paths::{ensure_data_dir, oss_apps_file_path, oss_cache_file_path};
use base64::Engine;
use std::fs;
use std::path::Path;

pub fn load_oss_config(data_dir: &Path) -> Result<OssConfig, String> {
    let path = oss_apps_file_path(data_dir);
    if !path.is_file() {
        return Ok(OssConfig::default());
    }
    let raw = fs::read_to_string(&path)
        .map_err(|e| format!("读取开源软件配置失败 ({}): {e}", path.display()))?;
    let parsed: OssConfig = serde_json::from_str(&raw)
        .map_err(|e| format!("解析开源软件配置失败 ({}): {e}", path.display()))?;
    Ok(parsed)
}

pub fn save_oss_config(data_dir: &Path, config: &OssConfig) -> Result<(), String> {
    ensure_data_dir(data_dir)?;
    let target = oss_apps_file_path(data_dir);
    let tmp = data_dir.join("oss_apps.json.tmp");
    let json = serde_json::to_string_pretty(config)
        .map_err(|e| format!("序列化开源软件配置失败: {e}"))?;
    write_atomic(&tmp, &target, &json)
}

pub fn load_oss_cache(data_dir: &Path) -> OssCache {
    let path = oss_cache_file_path(data_dir);
    if !path.is_file() {
        return OssCache::default();
    }
    fs::read_to_string(&path)
        .ok()
        .and_then(|raw| serde_json::from_str::<OssCache>(&raw).ok())
        .unwrap_or_default()
}

pub fn save_oss_cache(data_dir: &Path, cache: &OssCache) -> Result<(), String> {
    ensure_data_dir(data_dir)?;
    let target = oss_cache_file_path(data_dir);
    let tmp = data_dir.join("oss_cache.json.tmp");
    let json = serde_json::to_string(cache)
        .map_err(|e| format!("序列化开源软件缓存失败: {e}"))?;
    write_atomic(&tmp, &target, &json)
}

fn write_atomic(tmp: &Path, target: &Path, content: &str) -> Result<(), String> {
    fs::write(tmp, content).map_err(|e| format!("写入临时文件失败 ({}): {e}", tmp.display()))?;
    if target.exists() {
        if fs::rename(tmp, target).is_err() {
            let _ = fs::remove_file(target);
            fs::rename(tmp, target)
                .map_err(|e| format!("替换目标文件失败 ({}): {e}", target.display()))?;
        }
    } else {
        fs::rename(tmp, target)
            .map_err(|e| format!("保存目标文件失败 ({}): {e}", target.display()))?;
    }
    Ok(())
}

/// Encrypts a secret string using Windows DPAPI (`CryptProtectData`, CurrentUser scope)
/// and returns a prefixed Base64 representation.
#[cfg(windows)]
pub fn encrypt_secret(plain: &str) -> Result<String, String> {
    use std::ffi::c_void;

    #[repr(C)]
    struct DataBlob {
        cb_data: u32,
        pb_data: *mut u8,
    }

    #[link(name = "crypt32")]
    extern "system" {
        fn CryptProtectData(
            p_data_in: *const DataBlob,
            sz_data_descr: *const u16,
            p_optional_entropy: *const DataBlob,
            pv_reserved: *mut c_void,
            p_prompt_struct: *mut c_void,
            dw_flags: u32,
            p_data_out: *mut DataBlob,
        ) -> i32;
    }

    #[link(name = "kernel32")]
    extern "system" {
        fn LocalFree(hmem: *mut c_void) -> *mut c_void;
    }

    const CRYPTPROTECT_UI_FORBIDDEN: u32 = 0x1;

    let trimmed = plain.trim();
    if trimmed.is_empty() {
        return Ok(String::new());
    }
    let mut input_bytes = trimmed.as_bytes().to_vec();
    let in_blob = DataBlob {
        cb_data: input_bytes.len() as u32,
        pb_data: input_bytes.as_mut_ptr(),
    };
    let mut out_blob = DataBlob {
        cb_data: 0,
        pb_data: std::ptr::null_mut(),
    };
    let ok = unsafe {
        CryptProtectData(
            &in_blob,
            std::ptr::null(),
            std::ptr::null(),
            std::ptr::null_mut(),
            std::ptr::null_mut(),
            CRYPTPROTECT_UI_FORBIDDEN,
            &mut out_blob,
        )
    };
    if ok == 0 || out_blob.pb_data.is_null() {
        return Err("Windows DPAPI 加密 Token 失败".to_string());
    }
    let encrypted = unsafe {
        let slice = std::slice::from_raw_parts(out_blob.pb_data, out_blob.cb_data as usize);
        let vec = slice.to_vec();
        LocalFree(out_blob.pb_data as *mut c_void);
        vec
    };
    let encoded = base64::engine::general_purpose::STANDARD.encode(encrypted);
    Ok(format!("dpapi:{encoded}"))
}

#[cfg(windows)]
pub fn decrypt_secret(encoded: &str) -> Option<String> {
    use std::ffi::c_void;

    #[repr(C)]
    struct DataBlob {
        cb_data: u32,
        pb_data: *mut u8,
    }

    #[link(name = "crypt32")]
    extern "system" {
        fn CryptUnprotectData(
            p_data_in: *const DataBlob,
            ppsz_data_descr: *mut *mut u16,
            p_optional_entropy: *const DataBlob,
            pv_reserved: *mut c_void,
            p_prompt_struct: *mut c_void,
            dw_flags: u32,
            p_data_out: *mut DataBlob,
        ) -> i32;
    }

    #[link(name = "kernel32")]
    extern "system" {
        fn LocalFree(hmem: *mut c_void) -> *mut c_void;
    }

    const CRYPTPROTECT_UI_FORBIDDEN: u32 = 0x1;

    let trimmed = encoded.trim();
    if trimmed.is_empty() {
        return None;
    }
    let payload = trimmed.strip_prefix("dpapi:")?;
    let mut raw = base64::engine::general_purpose::STANDARD
        .decode(payload)
        .ok()?;
    if raw.is_empty() {
        return None;
    }
    let in_blob = DataBlob {
        cb_data: raw.len() as u32,
        pb_data: raw.as_mut_ptr(),
    };
    let mut out_blob = DataBlob {
        cb_data: 0,
        pb_data: std::ptr::null_mut(),
    };
    let ok = unsafe {
        CryptUnprotectData(
            &in_blob,
            std::ptr::null_mut(),
            std::ptr::null(),
            std::ptr::null_mut(),
            std::ptr::null_mut(),
            CRYPTPROTECT_UI_FORBIDDEN,
            &mut out_blob,
        )
    };
    if ok == 0 || out_blob.pb_data.is_null() {
        return None;
    }
    let bytes = unsafe {
        let slice = std::slice::from_raw_parts(out_blob.pb_data, out_blob.cb_data as usize);
        let vec = slice.to_vec();
        LocalFree(out_blob.pb_data as *mut c_void);
        vec
    };
    let text = String::from_utf8(bytes).ok()?;
    let cleaned = text.trim().to_string();
    if cleaned.is_empty() {
        None
    } else {
        Some(cleaned)
    }
}

#[cfg(not(windows))]
pub fn encrypt_secret(plain: &str) -> Result<String, String> {
    let trimmed = plain.trim();
    if trimmed.is_empty() {
        return Ok(String::new());
    }
    let encoded = base64::engine::general_purpose::STANDARD.encode(trimmed.as_bytes());
    Ok(format!("b64:{encoded}"))
}

#[cfg(not(windows))]
pub fn decrypt_secret(encoded: &str) -> Option<String> {
    let payload = encoded.trim().strip_prefix("b64:")?;
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(payload)
        .ok()?;
    let text = String::from_utf8(bytes).ok()?;
    let cleaned = text.trim().to_string();
    (!cleaned.is_empty()).then_some(cleaned)
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    #[test]
    fn dpapi_roundtrip_encrypts_and_decrypts_token() {
        let secret = "ghp_testToken1234567890_secret";
        let encrypted = encrypt_secret(secret).unwrap();
        assert_ne!(encrypted, secret);
        assert!(!encrypted.contains("testToken"));
        assert_eq!(decrypt_secret(&encrypted).as_deref(), Some(secret));
        assert_eq!(decrypt_secret(""), None);
    }

    #[test]
    fn oss_config_and_cache_atomic_roundtrip() {
        let dir = tempdir().unwrap();
        let mut cfg = OssConfig::default();
        cfg.settings.exclude_dev_toolchains = false;
        save_oss_config(dir.path(), &cfg).unwrap();
        let loaded = load_oss_config(dir.path()).unwrap();
        assert!(!loaded.settings.exclude_dev_toolchains);
        assert!(!dir.path().join("oss_apps.json.tmp").exists());

        let cache = OssCache::default();
        save_oss_cache(dir.path(), &cache).unwrap();
        let loaded_cache = load_oss_cache(dir.path());
        assert!(loaded_cache.github_repos.is_empty());
    }
}
