use crate::git_build::CREATE_NO_WINDOW;
use crate::oss_models::{
    CachedWingetInfo, OssApp, OssCache, OssCandidate, OssConfig, OssInstallKind,
};
use crate::paths::{normalize_path_key, normalize_slug};
use chrono::Utc;
use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;

#[derive(Debug, Clone, Default)]
pub struct PeMetadata {
    pub file_version: Option<String>,
    pub product_version: Option<String>,
    pub product_name: Option<String>,
    pub company_name: Option<String>,
    pub file_description: Option<String>,
    pub legal_copyright: Option<String>,
}

#[derive(Debug, Clone)]
pub struct RegistryAppEntry {
    pub registry_key: String,
    pub display_name: String,
    pub display_version: Option<String>,
    pub publisher: Option<String>,
    pub install_location: Option<String>,
    pub display_icon: Option<String>,
    pub uninstall_string: Option<String>,
    pub quiet_uninstall_string: Option<String>,
    pub url_info_about: Option<String>,
    pub help_link: Option<String>,
    pub url_update_info: Option<String>,
    pub is_msi: bool,
    pub is_inno: bool,
    pub inferred_dir: Option<String>,
    pub inferred_exe: Option<String>,
    pub github_repo: Option<String>,
    pub install_kind: OssInstallKind,
}

#[derive(Debug, Clone)]
pub struct WingetInstalledEntry {
    pub name: String,
    pub winget_id: String,
    pub version: String,
}

#[derive(Debug, Clone)]
struct PortableDirEntry {
    dir_name: String,
    dir_path: String,
    exe_path: Option<String>,
    exe_count: usize,
    total_files: usize,
    has_uninstaller: bool,
    pe: PeMetadata,
    github_repo: Option<String>,
}

#[derive(Debug, Clone)]
struct LocalGitRepoEntry {
    folder_name: String,
    repo_dir: String,
    repo_full_name: String,
}

const RESERVED_GITHUB_OWNERS: &[&str] = &[
    "about",
    "account",
    "apps",
    "blog",
    "collections",
    "contact",
    "customer-stories",
    "enterprise",
    "events",
    "explore",
    "features",
    "issues",
    "login",
    "marketplace",
    "new",
    "notifications",
    "orgs",
    "organizations",
    "pricing",
    "pulls",
    "search",
    "security",
    "settings",
    "signup",
    "site",
    "sponsors",
    "team",
    "topics",
    "trending",
    "users",
];

const NON_MAIN_EXE_KEYWORDS: &[&str] = &[
    "unins",
    "uninstall",
    "setup",
    "install",
    "crashpad",
    "update",
    "updater",
    "helper",
    "service",
    "bridge",
    "createdump",
    "ffmpeg",
    "ffprobe",
    "webview",
    "hook",
    "driver",
    "notify",
    "startup",
    "runtime",
    "enableloopback",
    "restartagent",
    "patch",
    "keygen",
    "elevate",
    "squirrel",
];

const SYSTEM_RUNTIME_WINGET_PREFIXES: &[&str] = &[
    "microsoft.vcredist",
    "microsoft.dotnet",
    "microsoft.ui.xaml",
    "microsoft.vclibs",
    "microsoft.appinstaller",
    "microsoft.edge",
    "microsoft.directx",
    "windowsappruntime.",
    "nvidia.physx",
];

const DEV_TOOLCHAIN_WINGET_PREFIXES: &[&str] = &[
    "git.git",
    "openjs.nodejs",
    "python.",
    "microsoft.powershell",
    "microsoft.visualstudiocode",
    "microsoft.visualstudio.",
    "microsoft.windowsterminal",
    "gyan.ffmpeg",
    "github.cli",
    "rustlang.",
    "oracle.jdk",
    "eclipseadoptium.",
    "jetbrains.",
    "docker.",
    "kitware.cmake",
    "llvm.",
    "golang.",
];

const PROPRIETARY_WINGET_PREFIXES: &[&str] = &[
    "google.",
    "tencent.",
    "baidu.",
    "bytedance.",
    "bilibili.",
    "netease.",
    "valve.",
    "nvidia.",
    "openai.",
    "adobe.",
    "apple.",
    "daum.",
    "scootersoftware.",
    "voidtools.",
    "flydigi.",
    "mchose.",
    "citrolabs.",
    "mozilla.",
    "7zip.",
];

/// Extracts canonical `owner/repo` from any GitHub URL (HTTPS, HTTP, SSH, releases/issues subpath).
pub fn extract_github_repo(raw: &str) -> Option<String> {
    let trimmed = raw.trim().trim_matches(|c| matches!(c, '"' | '\'' | '<' | '>' | ','));
    if trimmed.is_empty() {
        return None;
    }
    let lower = trimmed.to_ascii_lowercase();
    let rest = if let Some(idx) = lower.find("github.com/") {
        &trimmed[idx + "github.com/".len()..]
    } else if let Some(idx) = lower.find("github.com:") {
        &trimmed[idx + "github.com:".len()..]
    } else {
        return None;
    };

    let clean = rest
        .split(['?', '#'])
        .next()
        .unwrap_or("")
        .trim_start_matches('/');
    let mut parts = clean.split('/').filter(|s| !s.is_empty());
    let owner = parts.next()?.trim();
    let repo_raw = parts.next()?.trim();
    let repo = repo_raw.strip_suffix(".git").unwrap_or(repo_raw);

    validate_owner_repo(owner, repo)
}

/// Parses user input that may be either a full GitHub URL or bare `owner/repo`.
pub fn parse_user_repo_input(raw: &str) -> Option<String> {
    if let Some(found) = extract_github_repo(raw) {
        return Some(found);
    }
    let trimmed = raw.trim().trim_matches('/');
    let mut parts = trimmed.split('/');
    let owner = parts.next()?.trim();
    let repo_raw = parts.next()?.trim();
    if parts.next().is_some() {
        return None;
    }
    let repo = repo_raw.strip_suffix(".git").unwrap_or(repo_raw);
    validate_owner_repo(owner, repo)
}

fn validate_owner_repo(owner: &str, repo: &str) -> Option<String> {
    if owner.is_empty() || repo.is_empty() {
        return None;
    }
    let owner_lower = owner.to_ascii_lowercase();
    if RESERVED_GITHUB_OWNERS.contains(&owner_lower.as_str()) {
        return None;
    }
    let valid_owner = owner
        .chars()
        .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_');
    let valid_repo = repo
        .chars()
        .all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.'));
    if !valid_owner || !valid_repo || repo == "." || repo == ".." {
        return None;
    }
    Some(format!("{owner}/{repo}"))
}

pub fn make_oss_app_id(repo_full_name: &str) -> String {
    format!("oss:{}", repo_full_name.trim().to_ascii_lowercase())
}

pub fn make_ignore_key(
    install_dir: Option<&str>,
    registry_key: Option<&str>,
    winget_id: Option<&str>,
    name: &str,
) -> String {
    if let Some(dir) = install_dir.filter(|s| !s.trim().is_empty()) {
        return format!("dir:{}", normalize_path_key(dir));
    }
    if let Some(wid) = winget_id.filter(|s| !s.trim().is_empty()) {
        return format!("winget:{}", wid.trim().to_ascii_lowercase());
    }
    if let Some(rk) = registry_key.filter(|s| !s.trim().is_empty()) {
        return format!("reg:{}", rk.trim().to_ascii_lowercase());
    }
    format!("name:{}", normalize_slug(name))
}

#[cfg(windows)]
pub fn read_exe_pe_metadata(path: &Path) -> PeMetadata {
    use std::ffi::c_void;
    use std::os::windows::ffi::OsStrExt;
    use windows::core::PCWSTR;
    use windows::Win32::Storage::FileSystem::{
        GetFileVersionInfoSizeW, GetFileVersionInfoW, VerQueryValueW, VS_FIXEDFILEINFO,
    };

    let mut out = PeMetadata::default();
    if !path.is_file() {
        return out;
    }
    let wide: Vec<u16> = path
        .as_os_str()
        .encode_wide()
        .chain(std::iter::once(0))
        .collect();
    let mut handle = 0u32;
    let size = unsafe { GetFileVersionInfoSizeW(PCWSTR(wide.as_ptr()), Some(&mut handle)) };
    if size == 0 {
        return out;
    }
    let mut buf = vec![0u8; size as usize];
    unsafe {
        if GetFileVersionInfoW(
            PCWSTR(wide.as_ptr()),
            Some(0),
            size,
            buf.as_mut_ptr() as *mut c_void,
        )
        .is_err()
        {
            return out;
        }
    }

    // Fixed version fallback
    let root_block: Vec<u16> = "\\\0".encode_utf16().collect();
    let mut ptr: *mut c_void = std::ptr::null_mut();
    let mut len = 0u32;
    let ok = unsafe {
        VerQueryValueW(
            buf.as_ptr() as *const c_void,
            PCWSTR(root_block.as_ptr()),
            &mut ptr,
            &mut len,
        )
        .as_bool()
    };
    if ok && !ptr.is_null() && (len as usize) >= std::mem::size_of::<VS_FIXEDFILEINFO>() {
        let info = unsafe { *(ptr as *const VS_FIXEDFILEINFO) };
        if info.dwSignature == 0xFEEF_04BD {
            let major = (info.dwFileVersionMS >> 16) & 0xFFFF;
            let minor = info.dwFileVersionMS & 0xFFFF;
            let patch = (info.dwFileVersionLS >> 16) & 0xFFFF;
            let build = info.dwFileVersionLS & 0xFFFF;
            if major != 0 || minor != 0 || patch != 0 || build != 0 {
                out.file_version = Some(if build == 0 {
                    format!("{major}.{minor}.{patch}")
                } else {
                    format!("{major}.{minor}.{patch}.{build}")
                });
            }
        }
    }

    // Language/codepage table for StringFileInfo
    let mut codepages: Vec<String> = Vec::new();
    let trans_block: Vec<u16> = "\\VarFileInfo\\Translation\0".encode_utf16().collect();
    let mut t_ptr: *mut c_void = std::ptr::null_mut();
    let mut t_len = 0u32;
    let t_ok = unsafe {
        VerQueryValueW(
            buf.as_ptr() as *const c_void,
            PCWSTR(trans_block.as_ptr()),
            &mut t_ptr,
            &mut t_len,
        )
        .as_bool()
    };
    if t_ok && !t_ptr.is_null() && t_len >= 4 {
        let pairs = (t_len as usize) / 4;
        let slice = unsafe { std::slice::from_raw_parts(t_ptr as *const u16, pairs * 2) };
        for i in 0..pairs {
            let lang = slice[i * 2];
            let cp = slice[i * 2 + 1];
            codepages.push(format!("{lang:04x}{cp:04x}"));
        }
    }
    for fallback in ["040904b0", "040904e4", "080404b0", "000004b0"] {
        if !codepages.iter().any(|c| c.eq_ignore_ascii_case(fallback)) {
            codepages.push(fallback.to_string());
        }
    }

    let query_str = |field: &str| -> Option<String> {
        for cp in &codepages {
            let q: Vec<u16> = format!("\\StringFileInfo\\{cp}\\{field}\0")
                .encode_utf16()
                .collect();
            let mut v_ptr: *mut c_void = std::ptr::null_mut();
            let mut v_len = 0u32;
            let ok = unsafe {
                VerQueryValueW(
                    buf.as_ptr() as *const c_void,
                    PCWSTR(q.as_ptr()),
                    &mut v_ptr,
                    &mut v_len,
                )
                .as_bool()
            };
            if ok && !v_ptr.is_null() && v_len > 0 {
                let slice = unsafe { std::slice::from_raw_parts(v_ptr as *const u16, v_len as usize) };
                let end = slice.iter().position(|&c| c == 0).unwrap_or(slice.len());
                let text = String::from_utf16_lossy(&slice[..end]).trim().to_string();
                if !text.is_empty() {
                    return Some(text);
                }
            }
        }
        None
    };

    if let Some(pv) = query_str("ProductVersion") {
        out.product_version = Some(pv);
    }
    if let Some(fv) = query_str("FileVersion") {
        if out.file_version.is_none() {
            out.file_version = Some(fv);
        }
    }
    out.product_name = query_str("ProductName");
    out.company_name = query_str("CompanyName");
    out.file_description = query_str("FileDescription");
    out.legal_copyright = query_str("LegalCopyright");
    out
}

#[cfg(not(windows))]
pub fn read_exe_pe_metadata(_path: &Path) -> PeMetadata {
    PeMetadata::default()
}

pub fn clean_registry_path(raw: &str) -> Option<String> {
    let mut s = raw.trim().to_string();
    if s.is_empty() {
        return None;
    }
    if let Some(rest) = s.strip_prefix('"') {
        if let Some(end) = rest.find('"') {
            s = rest[..end].to_string();
        } else {
            s = rest.to_string();
        }
    } else if let Some((before_comma, _)) = s.split_once(',') {
        s = before_comma.trim().to_string();
    }
    let mut cleaned = s
        .trim()
        .trim_matches('"')
        .replace('/', "\\")
        .trim_end_matches('\\')
        .to_string();
    // Collapse accidental double backslashes inside non-UNC paths (e.g. `D:\Tools\SnowShot\bin\\snow_shot.exe`)
    if !cleaned.starts_with("\\\\") {
        while cleaned.contains("\\\\") {
            cleaned = cleaned.replace("\\\\", "\\");
        }
    }
    if cleaned.is_empty() {
        None
    } else {
        Some(cleaned)
    }
}

fn is_windows_system_binary(path: &str) -> bool {
    let lower = path.to_ascii_lowercase();
    let file_name = Path::new(&lower)
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or("");
    matches!(
        file_name,
        "explorer.exe" | "msiexec.exe" | "rundll32.exe" | "cmd.exe" | "powershell.exe" | "pwsh.exe"
    ) && (lower.starts_with("c:\\windows\\") || lower.contains("\\system32\\"))
}

pub fn extract_exe_from_display_icon(raw: &str) -> Option<String> {
    let path = clean_registry_path(raw)?;
    if path.to_ascii_lowercase().ends_with(".exe")
        && !is_windows_system_binary(&path)
        && Path::new(&path).is_file()
    {
        Some(path)
    } else {
        None
    }
}

pub fn extract_dir_from_uninstall_string(raw: &str) -> Option<String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return None;
    }
    let lower = trimmed.to_ascii_lowercase();
    if lower.starts_with("msiexec") {
        return None;
    }
    let exe_str = if let Some(rest) = trimmed.strip_prefix('"') {
        rest.split('"').next().unwrap_or("")
    } else if let Some(idx) = lower.find(".exe") {
        &trimmed[..idx + 4]
    } else {
        trimmed.split_whitespace().next().unwrap_or("")
    };
    let p = Path::new(exe_str.trim());
    let parent = p.parent()?;
    if parent.is_dir() {
        Some(parent.to_string_lossy().to_string())
    } else {
        None
    }
}

pub fn infer_install_kind_from_registry(
    is_msi: bool,
    is_inno: bool,
    uninstall_string: Option<&str>,
    install_dir: Option<&str>,
) -> OssInstallKind {
    if let Some(dir) = install_dir {
        if dir.to_ascii_lowercase().contains("\\windowsapps\\") {
            return OssInstallKind::Msix;
        }
    }
    if is_inno {
        return OssInstallKind::Inno;
    }
    if is_msi {
        return OssInstallKind::Msi;
    }
    if let Some(u) = uninstall_string {
        let lower = u.to_ascii_lowercase();
        if lower.contains("msiexec") {
            return OssInstallKind::Msi;
        }
        if lower.contains("unins000") || lower.contains("unins001") {
            return OssInstallKind::Inno;
        }
        if lower.contains("uninstall") && lower.contains(".exe") {
            return OssInstallKind::Nsis;
        }
    }
    OssInstallKind::Unknown
}

pub fn infer_install_kind_from_winget_type(raw: Option<&str>) -> OssInstallKind {
    let Some(t) = raw.map(|s| s.trim().to_ascii_lowercase()) else {
        return OssInstallKind::Unknown;
    };
    match t.as_str() {
        "inno" => OssInstallKind::Inno,
        "nullsoft" | "nsis" => OssInstallKind::Nsis,
        "msi" | "wix" => OssInstallKind::Msi,
        "msix" | "appx" | "msstore" => OssInstallKind::Msix,
        "portable" | "zip" => OssInstallKind::PortableDir,
        _ => OssInstallKind::Unknown,
    }
}

#[cfg(windows)]
pub fn scan_uninstall_registry() -> Vec<RegistryAppEntry> {
    use winreg::enums::{HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE, KEY_READ};
    use winreg::RegKey;

    let roots = [
        (
            HKEY_LOCAL_MACHINE,
            "HKLM",
            r"SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall",
        ),
        (
            HKEY_LOCAL_MACHINE,
            "HKLM32",
            r"SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall",
        ),
        (
            HKEY_CURRENT_USER,
            "HKCU",
            r"SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall",
        ),
    ];

    let mut out = Vec::new();
    for (hive, hive_label, sub_path) in roots {
        let root_key = RegKey::predef(hive);
        let Ok(uninst_key) = root_key.open_subkey_with_flags(sub_path, KEY_READ) else {
            continue;
        };
        for key_name in uninst_key.enum_keys().flatten() {
            let Ok(app_key) = uninst_key.open_subkey_with_flags(&key_name, KEY_READ) else {
                continue;
            };
            let display_name: String = match app_key.get_value("DisplayName") {
                Ok(v) => v,
                Err(_) => continue,
            };
            let display_name = display_name.trim().to_string();
            if display_name.is_empty() {
                continue;
            }
            let sys_comp: u32 = app_key.get_value("SystemComponent").unwrap_or(0);
            if sys_comp == 1 {
                continue;
            }

            let read_opt = |name: &str| -> Option<String> {
                app_key
                    .get_value::<String, _>(name)
                    .ok()
                    .map(|s| s.trim().to_string())
                    .filter(|s| !s.is_empty())
            };

            let display_version = read_opt("DisplayVersion");
            let publisher = read_opt("Publisher");
            let install_location = read_opt("InstallLocation").and_then(|s| clean_registry_path(&s));
            let inno_app_path =
                read_opt("Inno Setup: App Path").and_then(|s| clean_registry_path(&s));
            let display_icon = read_opt("DisplayIcon");
            let uninstall_string = read_opt("UninstallString");
            let quiet_uninstall_string = read_opt("QuietUninstallString");
            let url_info_about = read_opt("URLInfoAbout");
            let help_link = read_opt("HelpLink");
            let url_update_info = read_opt("URLUpdateInfo");
            let windows_installer: u32 = app_key.get_value("WindowsInstaller").unwrap_or(0);
            let is_msi = windows_installer == 1;
            let is_inno = inno_app_path.is_some()
                || key_name.to_ascii_lowercase().ends_with("_is1");

            let inferred_exe = display_icon
                .as_deref()
                .and_then(extract_exe_from_display_icon);

            let inferred_dir = inno_app_path
                .or_else(|| install_location.clone())
                .filter(|d| Path::new(d).is_dir())
                .or_else(|| {
                    uninstall_string
                        .as_deref()
                        .and_then(extract_dir_from_uninstall_string)
                })
                .or_else(|| {
                    inferred_exe
                        .as_deref()
                        .and_then(|e| Path::new(e).parent())
                        .filter(|p| p.is_dir())
                        .map(|p| p.to_string_lossy().to_string())
                });

            let github_repo = url_info_about
                .as_deref()
                .and_then(extract_github_repo)
                .or_else(|| help_link.as_deref().and_then(extract_github_repo))
                .or_else(|| url_update_info.as_deref().and_then(extract_github_repo));

            let install_kind = infer_install_kind_from_registry(
                is_msi,
                is_inno,
                uninstall_string.as_deref(),
                inferred_dir.as_deref(),
            );

            out.push(RegistryAppEntry {
                registry_key: format!("{hive_label}\\{key_name}"),
                display_name,
                display_version,
                publisher,
                install_location,
                display_icon,
                uninstall_string,
                quiet_uninstall_string,
                url_info_about,
                help_link,
                url_update_info,
                is_msi,
                is_inno,
                inferred_dir,
                inferred_exe,
                github_repo,
                install_kind,
            });
        }
    }
    out
}

#[cfg(not(windows))]
pub fn scan_uninstall_registry() -> Vec<RegistryAppEntry> {
    Vec::new()
}

/// Splits a winget table row by runs of 2+ spaces (immune to CJK double-width column drift).
pub fn split_multi_space_columns(line: &str) -> Vec<String> {
    let mut cols = Vec::new();
    let mut cur = String::new();
    let mut space_run = 0usize;
    for ch in line.chars() {
        if ch == ' ' {
            space_run += 1;
        } else {
            if space_run >= 2 {
                let trimmed = cur.trim().to_string();
                if !trimmed.is_empty() {
                    cols.push(trimmed);
                }
                cur.clear();
            } else if space_run == 1 && !cur.is_empty() {
                cur.push(' ');
            }
            space_run = 0;
            cur.push(ch);
        }
    }
    let trimmed = cur.trim().to_string();
    if !trimmed.is_empty() {
        cols.push(trimmed);
    }
    cols
}

pub fn parse_winget_list_output(raw: &str) -> Vec<WingetInstalledEntry> {
    let mut out = Vec::new();
    let mut past_divider = false;
    for raw_line in raw.lines() {
        // Winget prints spinner lines with `\r` before the final line content.
        let line = raw_line.rsplit('\r').next().unwrap_or(raw_line).trim();
        if line.is_empty() {
            continue;
        }
        if !past_divider {
            if line.len() >= 10 && line.chars().all(|c| c == '-') {
                past_divider = true;
            }
            continue;
        }
        let cols = split_multi_space_columns(line);
        if cols.len() < 3 {
            continue;
        }
        // Standard columns: Name | Id | Version | [Available]
        let name = cols[0].clone();
        let winget_id = cols[1].clone();
        let version = cols[2].trim_start_matches("< ").trim().to_string();
        if !looks_like_winget_id(&winget_id) {
            continue;
        }
        out.push(WingetInstalledEntry {
            name,
            winget_id,
            version,
        });
    }
    out
}

fn looks_like_winget_id(s: &str) -> bool {
    s.contains('.')
        && !s.contains(' ')
        && s.len() >= 3
        && s.chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_' | '+'))
}

pub fn run_winget_list() -> Vec<WingetInstalledEntry> {
    let mut cmd = Command::new("winget");
    cmd.args([
        "list",
        "--source",
        "winget",
        "--accept-source-agreements",
        "--disable-interactivity",
    ]);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    let Ok(output) = cmd.output() else {
        return Vec::new();
    };
    let text = String::from_utf8_lossy(&output.stdout);
    parse_winget_list_output(&text)
}

pub fn parse_winget_show_output(winget_id: &str, raw: &str) -> CachedWingetInfo {
    let mut info = CachedWingetInfo {
        winget_id: winget_id.to_string(),
        version: String::new(),
        homepage: None,
        publisher_url: None,
        installer_url: None,
        installer_type: None,
        license: None,
        description: None,
        repo_full_name: None,
        cached_at: Utc::now().timestamp_millis(),
    };

    let mut release_notes_url: Option<String> = None;
    let mut support_url: Option<String> = None;
    let mut license_url: Option<String> = None;

    for raw_line in raw.lines() {
        let line = raw_line.rsplit('\r').next().unwrap_or(raw_line).trim();
        let Some((k, v)) = line.split_once(':') else {
            continue;
        };
        let key = k.trim().to_ascii_lowercase();
        let val = v.trim();
        if val.is_empty() {
            continue;
        }
        match key.as_str() {
            "version" | "版本" => {
                if info.version.is_empty() {
                    info.version = val.to_string();
                }
            }
            "homepage" | "package url" | "主页" => {
                if info.homepage.is_none() {
                    info.homepage = Some(val.to_string());
                }
            }
            "publisher url" | "发布者 url" => {
                if info.publisher_url.is_none() {
                    info.publisher_url = Some(val.to_string());
                }
            }
            "publisher support url" | "发布者支持 url" => {
                if support_url.is_none() {
                    support_url = Some(val.to_string());
                }
            }
            "release notes url" | "发行说明 url" => {
                if release_notes_url.is_none() {
                    release_notes_url = Some(val.to_string());
                }
            }
            "license url" | "许可证 url" => {
                if license_url.is_none() {
                    license_url = Some(val.to_string());
                }
            }
            "license" | "许可证" => {
                if info.license.is_none() {
                    info.license = Some(val.to_string());
                }
            }
            "description" | "说明" | "描述" => {
                if info.description.is_none() {
                    info.description = Some(val.to_string());
                }
            }
            "installer type" | "安装程序类型" => {
                if info.installer_type.is_none() {
                    info.installer_type = Some(val.to_string());
                }
            }
            "installer url" | "安装程序 url" => {
                if info.installer_url.is_none() {
                    info.installer_url = Some(val.to_string());
                }
            }
            _ => {}
        }
    }

    for cand in [
        info.homepage.as_deref(),
        release_notes_url.as_deref(),
        info.installer_url.as_deref(),
        support_url.as_deref(),
        license_url.as_deref(),
        info.publisher_url.as_deref(),
    ]
    .into_iter()
    .flatten()
    {
        if let Some(repo) = extract_github_repo(cand) {
            info.repo_full_name = Some(repo);
            break;
        }
    }

    info
}

pub fn fetch_winget_show(winget_id: &str) -> Option<CachedWingetInfo> {
    let mut cmd = Command::new("winget");
    cmd.args([
        "show",
        "--id",
        winget_id,
        "--exact",
        "--source",
        "winget",
        "--accept-source-agreements",
        "--disable-interactivity",
    ]);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    let output = cmd.output().ok()?;
    if !output.status.success() {
        return None;
    }
    let text = String::from_utf8_lossy(&output.stdout);
    Some(parse_winget_show_output(winget_id, &text))
}

pub fn is_system_runtime(name: &str, winget_id: Option<&str>) -> bool {
    if let Some(wid) = winget_id {
        let lower = wid.to_ascii_lowercase();
        if SYSTEM_RUNTIME_WINGET_PREFIXES
            .iter()
            .any(|p| lower.starts_with(p))
        {
            return true;
        }
    }
    let lower_name = name.to_ascii_lowercase();
    lower_name.contains("visual c++")
        || lower_name.contains("redistributable")
        || lower_name.contains(".net runtime")
        || lower_name.contains(".net desktop runtime")
        || lower_name.contains("webview2")
        || lower_name.starts_with("windowsappruntime")
        || lower_name.starts_with("microsoft.ui.xaml")
        || lower_name.contains("nvidia physx")
}

pub fn is_dev_toolchain(name: &str, winget_id: Option<&str>) -> bool {
    if let Some(wid) = winget_id {
        let lower = wid.to_ascii_lowercase();
        if DEV_TOOLCHAIN_WINGET_PREFIXES
            .iter()
            .any(|p| lower.starts_with(p))
        {
            return true;
        }
    }
    let lower_name = name.to_ascii_lowercase();
    lower_name == "git"
        || lower_name.starts_with("git ")
        || lower_name.starts_with("node.js")
        || lower_name.starts_with("python ")
        || lower_name == "python launcher"
        || lower_name == "powershell"
        || lower_name.starts_with("powershell ")
        || lower_name.starts_with("microsoft visual studio")
        || lower_name == "visual studio code"
        || lower_name.contains("windows 终端")
        || lower_name == "windows terminal"
        || lower_name == "ffmpeg"
}

fn is_known_proprietary_winget(winget_id: &str) -> bool {
    let lower = winget_id.to_ascii_lowercase();
    PROPRIETARY_WINGET_PREFIXES
        .iter()
        .any(|p| lower.starts_with(p))
}

pub fn pick_main_exe_in_dir(dir: &Path, folder_hint: &str) -> Option<PathBuf> {
    if !dir.is_dir() {
        return None;
    }
    let mut candidates: Vec<(i32, PathBuf)> = Vec::new();
    let folder_slug = normalize_slug(folder_hint);

    let mut search_dirs = vec![(dir.to_path_buf(), 0i32)];
    for sub in ["bin", "app"] {
        let p = dir.join(sub);
        if p.is_dir() {
            search_dirs.push((p, -5));
        }
    }

    for (scan_root, depth_bias) in search_dirs {
        let Ok(rd) = fs::read_dir(&scan_root) else {
            continue;
        };
        for entry in rd.flatten() {
            let path = entry.path();
            if !path.is_file() {
                continue;
            }
            let Some(ext) = path.extension().and_then(|s| s.to_str()) else {
                continue;
            };
            if !ext.eq_ignore_ascii_case("exe") {
                continue;
            }
            let Some(stem) = path.file_stem().and_then(|s| s.to_str()) else {
                continue;
            };
            let lower = stem.to_ascii_lowercase();
            let mut score = 50 + depth_bias;

            if NON_MAIN_EXE_KEYWORDS.iter().any(|kw| lower.contains(kw)) {
                score -= 90;
            }
            if lower.ends_with("-cli") || lower.ends_with("_cli") || lower == "cli" {
                score -= 25;
            }
            if lower.ends_with("-core") || lower.ends_with("core") {
                score -= 20;
            }
            if lower.ends_with("-settings") {
                score -= 15;
            }
            let stem_slug = normalize_slug(stem);
            if !folder_slug.is_empty() && !stem_slug.is_empty() {
                if stem_slug == folder_slug {
                    score += 60;
                } else if stem_slug.contains(&folder_slug) || folder_slug.contains(&stem_slug) {
                    score += 30;
                }
            }
            if let Ok(meta) = entry.metadata() {
                // Real app binaries are usually > 200 KB (boost slightly over tiny shims).
                if meta.len() >= 200 * 1024 {
                    score += 8;
                }
            }
            candidates.push((score, path));
        }
    }

    candidates.sort_by(|a, b| b.0.cmp(&a.0).then_with(|| a.1.cmp(&b.1)));
    candidates
        .into_iter()
        .find(|(score, _)| *score > -20)
        .map(|(_, p)| p)
}

fn inspect_dir_for_github_repo(dir: &Path) -> Option<String> {
    // Check deterministic package metadata files (e.g. Electron / Node desktop apps).
    for rel in [
        "resources\\app\\package.json",
        "package.json",
    ] {
        let p = dir.join(rel);
        if let Ok(raw) = fs::read_to_string(&p) {
            if let Ok(json) = serde_json::from_str::<serde_json::Value>(&raw) {
                if let Some(hp) = json.get("homepage").and_then(|v| v.as_str()) {
                    if let Some(repo) = extract_github_repo(hp) {
                        return Some(repo);
                    }
                }
                if let Some(r) = json.get("repository") {
                    let url = r
                        .as_str()
                        .or_else(|| r.get("url").and_then(|u| u.as_str()));
                    if let Some(u) = url {
                        if let Some(repo) = extract_github_repo(u) {
                            return Some(repo);
                        }
                    }
                }
            }
        }
    }
    None
}

fn scan_portable_dirs(scan_dirs: &[String], deploy_root: &Path) -> Vec<PortableDirEntry> {
    let deploy_key = normalize_path_key(&deploy_root.to_string_lossy());
    let mut out = Vec::new();
    let mut seen_dirs = HashSet::new();

    for raw_root in scan_dirs {
        let trimmed = raw_root.trim();
        if trimmed.is_empty() {
            continue;
        }
        let root = Path::new(trimmed);
        if !root.is_dir() {
            continue;
        }
        let Ok(rd) = fs::read_dir(root) else {
            continue;
        };
        for entry in rd.flatten() {
            let path = entry.path();
            if !path.is_dir() {
                continue;
            }
            let Some(dir_name) = path.file_name().and_then(|n| n.to_str()).map(str::to_string) else {
                continue;
            };
            if dir_name.starts_with('.') || dir_name.ends_with("._oss_backup") {
                continue;
            }
            let dir_str = path.to_string_lossy().to_string();
            let dir_key = normalize_path_key(&dir_str);
            if (!deploy_key.is_empty() && dir_key == deploy_key) || !seen_dirs.insert(dir_key) {
                continue;
            }

            let mut exe_count = 0usize;
            let mut total_files = 0usize;
            let mut has_uninstaller = false;
            if let Ok(sub_rd) = fs::read_dir(&path) {
                for sub in sub_rd.flatten() {
                    let sp = sub.path();
                    total_files += 1;
                    if sp.is_file() {
                        if let Some(name) = sp.file_name().and_then(|n| n.to_str()) {
                            let lower = name.to_ascii_lowercase();
                            if lower.ends_with(".exe") {
                                exe_count += 1;
                                if lower.contains("unins") || lower.contains("uninstall") {
                                    has_uninstaller = true;
                                }
                            }
                        }
                    }
                }
            }

            let main_exe = pick_main_exe_in_dir(&path, &dir_name);
            if main_exe.is_none() && exe_count == 0 {
                continue;
            }
            let pe = main_exe
                .as_deref()
                .map(read_exe_pe_metadata)
                .unwrap_or_default();
            let github_repo = inspect_dir_for_github_repo(&path);

            out.push(PortableDirEntry {
                dir_name,
                dir_path: dir_str,
                exe_path: main_exe.map(|p| p.to_string_lossy().to_string()),
                exe_count,
                total_files,
                has_uninstaller,
                pe,
                github_repo,
            });
        }
    }

    out
}

fn parse_git_origin_from_dir(dir: &Path) -> Option<String> {
    let git_cfg = dir.join(".git").join("config");
    let raw = fs::read_to_string(git_cfg).ok()?;
    let mut in_origin = false;
    for line in raw.lines() {
        let t = line.trim();
        if t.starts_with('[') {
            in_origin = t.eq_ignore_ascii_case("[remote \"origin\"]");
            continue;
        }
        if in_origin {
            if let Some((k, v)) = t.split_once('=') {
                if k.trim().eq_ignore_ascii_case("url") {
                    return extract_github_repo(v.trim());
                }
            }
        }
    }
    None
}

fn scan_third_party_local_repos(
    workspace_root: &Path,
    self_repo_dirs: &HashSet<String>,
) -> Vec<LocalGitRepoEntry> {
    if !workspace_root.is_dir() {
        return Vec::new();
    }
    let mut out = Vec::new();
    let Ok(rd) = fs::read_dir(workspace_root) else {
        return out;
    };
    for entry in rd.flatten() {
        let p = entry.path();
        if !p.is_dir() {
            continue;
        }
        let Some(name) = p.file_name().and_then(|n| n.to_str()) else {
            continue;
        };
        if name.starts_with('.') {
            continue;
        }
        let p_key = normalize_path_key(&p.to_string_lossy());
        if p.join(".git").is_dir() {
            if !self_repo_dirs.contains(&p_key) {
                if let Some(repo) = parse_git_origin_from_dir(&p) {
                    if !repo.to_ascii_lowercase().starts_with("heng0426/") {
                        out.push(LocalGitRepoEntry {
                            folder_name: name.to_string(),
                            repo_dir: p.to_string_lossy().to_string(),
                            repo_full_name: repo,
                        });
                    }
                }
            }
            continue;
        }

        // Check 2nd-level grouping folders (e.g. `E:\Code\GitHub\island\BrimDeck`).
        if let Ok(sub_rd) = fs::read_dir(&p) {
            for sub in sub_rd.flatten() {
                let sp = sub.path();
                if !sp.is_dir() {
                    continue;
                }
                let Some(sub_name) = sp.file_name().and_then(|n| n.to_str()) else {
                    continue;
                };
                if sub_name.starts_with('.') || !sp.join(".git").is_dir() {
                    continue;
                }
                let sp_key = normalize_path_key(&sp.to_string_lossy());
                if self_repo_dirs.contains(&sp_key) {
                    continue;
                }
                if let Some(repo) = parse_git_origin_from_dir(&sp) {
                    if !repo.to_ascii_lowercase().starts_with("heng0426/") {
                        out.push(LocalGitRepoEntry {
                            folder_name: sub_name.to_string(),
                            repo_dir: sp.to_string_lossy().to_string(),
                            repo_full_name: repo,
                        });
                    }
                }
            }
        }
    }
    out
}

fn strip_version_suffix_from_display_name(name: &str) -> String {
    let mut s = name.trim().to_string();
    for marker in [" 版本 ", " version ", " Version ", " v", " V"] {
        if let Some(idx) = s.find(marker) {
            let tail = s[idx + marker.len()..].trim();
            if tail.chars().next().map(|c| c.is_ascii_digit()).unwrap_or(false) {
                s = s[..idx].trim().to_string();
                break;
            }
        }
    }
    // Also strip trailing bare version token like `Comfy Desktop 1.3.0` or `WorkBuddy 5.12.3`
    if let Some((head, tail)) = s.rsplit_once(' ') {
        let t = tail.trim();
        let looks_like_ver = t.contains('.')
            && t.chars().next().map(|c| c.is_ascii_digit()).unwrap_or(false)
            && t.chars()
                .all(|c| c.is_ascii_digit() || matches!(c, '.' | '-' | '+' | 'a'..='z' | 'A'..='Z'));
        if looks_like_ver && !head.trim().is_empty() {
            s = head.trim().to_string();
        }
    }
    s
}

fn names_exact_same(a: &str, b: &str) -> bool {
    let sa = normalize_slug(&strip_version_suffix_from_display_name(a));
    let sb = normalize_slug(&strip_version_suffix_from_display_name(b));
    !sa.is_empty() && sa == sb
}

fn names_likely_same(a: &str, b: &str) -> bool {
    let sa = normalize_slug(&strip_version_suffix_from_display_name(a));
    let sb = normalize_slug(&strip_version_suffix_from_display_name(b));
    if sa.is_empty() || sb.is_empty() {
        return false;
    }
    sa == sb || (sa.len() >= 5 && sb.len() >= 5 && (sa.contains(&sb) || sb.contains(&sa)))
}

fn path_is_inside_any(path: &str, roots: &[String]) -> bool {
    let key = normalize_path_key(path);
    roots.iter().any(|r| {
        let rk = normalize_path_key(r);
        !rk.is_empty() && (key == rk || key.starts_with(&format!("{rk}\\")))
    })
}

fn best_pe_version(pe: &PeMetadata) -> Option<String> {
    pe.product_version
        .as_deref()
        .or(pe.file_version.as_deref())
        .map(|s| s.split('+').next().unwrap_or(s).trim().to_string())
        .filter(|s| !s.is_empty())
}

#[derive(Debug, Clone)]
struct MergedRecord {
    name: String,
    repo_full_name: Option<String>,
    install_kind: OssInstallKind,
    install_dir: Option<String>,
    exe_path: Option<String>,
    installed_version: Option<String>,
    publisher: Option<String>,
    homepage_url: Option<String>,
    uninstall_string: Option<String>,
    quiet_uninstall_string: Option<String>,
    registry_key: Option<String>,
    winget_id: Option<String>,
    local_repo_dir: Option<String>,
    in_scan_dir: bool,
    source_hint: String,
}

pub struct FullScanOutcome {
    pub discovered_apps: Vec<OssApp>,
    pub candidates: Vec<OssCandidate>,
    pub cache_dirty: bool,
}

/// Performs a full multi-source discovery scan (Registry + winget + scan_dirs + local git repos).
pub fn perform_full_oss_scan(
    oss_cfg: &OssConfig,
    cache: &mut OssCache,
    workspace_root: &Path,
    deploy_root: &Path,
    self_repo_dirs: &HashSet<String>,
) -> FullScanOutcome {
    let reg_entries = scan_uninstall_registry();
    let winget_entries = run_winget_list();
    let portable_entries = scan_portable_dirs(&oss_cfg.settings.scan_dirs, deploy_root);
    let local_repos = scan_third_party_local_repos(workspace_root, self_repo_dirs);

    let deploy_key = normalize_path_key(&deploy_root.to_string_lossy());
    let ignored_keys: HashSet<String> = oss_cfg
        .ignored
        .iter()
        .map(|i| i.key.to_ascii_lowercase())
        .collect();

    // 1. Seed merged records from Registry entries
    let mut records: Vec<MergedRecord> = Vec::new();
    let mut reg_dir_to_idx: HashMap<String, usize> = HashMap::new();

    for reg in reg_entries {
        if is_system_runtime(&reg.display_name, None) {
            continue;
        }
        if oss_cfg.settings.exclude_dev_toolchains && is_dev_toolchain(&reg.display_name, None) {
            continue;
        }
        if let Some(ref dir) = reg.inferred_dir {
            let dk = normalize_path_key(dir);
            if !deploy_key.is_empty() && (dk == deploy_key || dk.starts_with(&format!("{deploy_key}\\"))) {
                continue;
            }
            // Deduplicate HKLM / WOW6432Node pointing to the exact same directory & display name
            if let Some(&existing_idx) = reg_dir_to_idx.get(&dk) {
                let existing = &mut records[existing_idx];
                if names_likely_same(&existing.name, &reg.display_name) {
                    if existing.repo_full_name.is_none() {
                        existing.repo_full_name = reg.github_repo;
                    }
                    if existing.exe_path.is_none() {
                        existing.exe_path = reg.inferred_exe;
                    }
                    if existing.uninstall_string.is_none() {
                        existing.uninstall_string = reg.uninstall_string;
                    }
                    continue;
                }
            }
            reg_dir_to_idx.insert(dk, records.len());
        }

        let in_scan_dir = reg
            .inferred_dir
            .as_deref()
            .map(|d| path_is_inside_any(d, &oss_cfg.settings.scan_dirs))
            .unwrap_or(false);

        let exe_path = reg.inferred_exe.clone().or_else(|| {
            reg.inferred_dir
                .as_deref()
                .and_then(|d| pick_main_exe_in_dir(Path::new(d), &reg.display_name))
                .map(|p| p.to_string_lossy().to_string())
        });

        let homepage_url = reg
            .url_info_about
            .clone()
            .or_else(|| reg.help_link.clone())
            .or_else(|| reg.url_update_info.clone());

        let clean_name = strip_version_suffix_from_display_name(&reg.display_name);
        records.push(MergedRecord {
            name: if clean_name.is_empty() {
                reg.display_name.clone()
            } else {
                clean_name
            },
            repo_full_name: reg.github_repo,
            install_kind: reg.install_kind,
            install_dir: reg.inferred_dir,
            exe_path,
            installed_version: reg.display_version,
            publisher: reg.publisher,
            homepage_url,
            uninstall_string: reg.uninstall_string,
            quiet_uninstall_string: reg.quiet_uninstall_string,
            registry_key: Some(reg.registry_key),
            winget_id: None,
            local_repo_dir: None,
            in_scan_dir,
            source_hint: if in_scan_dir {
                "工具目录 + 注册表".to_string()
            } else {
                "卸载注册表".to_string()
            },
        });
    }

    // 2. Merge Portable / Tool directory entries
    for port in portable_entries {
        let dk = normalize_path_key(&port.dir_path);
        let matched_idx = records.iter().position(|r| {
            r.install_dir
                .as_deref()
                .map(normalize_path_key)
                .map(|rk| rk == dk)
                .unwrap_or(false)
        });

        if let Some(idx) = matched_idx {
            let rec = &mut records[idx];
            rec.in_scan_dir = true;
            if rec.exe_path.is_none() || !Path::new(rec.exe_path.as_deref().unwrap_or("")).is_file()
            {
                rec.exe_path = port.exe_path;
            }
            if rec.installed_version.is_none() {
                rec.installed_version = best_pe_version(&port.pe);
            }
            if rec.repo_full_name.is_none() {
                rec.repo_full_name = port.github_repo;
            }
        } else {
            let kind = if port.has_uninstaller {
                OssInstallKind::Unknown
            } else if port.exe_count == 1 && port.total_files <= 4 {
                OssInstallKind::PortableSingle
            } else {
                OssInstallKind::PortableDir
            };
            let display_name = port
                .pe
                .product_name
                .as_deref()
                .filter(|s| {
                    let l = s.to_ascii_lowercase();
                    !l.is_empty() && l != "app" && l != "application" && l.len() <= 40
                })
                .map(str::to_string)
                .unwrap_or_else(|| port.dir_name.clone());

            records.push(MergedRecord {
                name: display_name,
                repo_full_name: port.github_repo,
                install_kind: kind,
                install_dir: Some(port.dir_path),
                exe_path: port.exe_path,
                installed_version: best_pe_version(&port.pe),
                publisher: port.pe.company_name.clone(),
                homepage_url: None,
                uninstall_string: None,
                quiet_uninstall_string: None,
                registry_key: None,
                winget_id: None,
                local_repo_dir: None,
                in_scan_dir: true,
                source_hint: "工具目录扫描".to_string(),
            });
        }
    }

    // 3. Match winget installed entries & determine which ones need `winget show`
    let mut need_winget_show: Vec<(String, String)> = Vec::new();
    let mut winget_to_record_idx: HashMap<String, usize> = HashMap::new();

    for wg in winget_entries {
        if is_system_runtime(&wg.name, Some(&wg.winget_id)) {
            continue;
        }
        if oss_cfg.settings.exclude_dev_toolchains
            && is_dev_toolchain(&wg.name, Some(&wg.winget_id))
        {
            continue;
        }
        let wid_key = wg.winget_id.to_ascii_lowercase();
        let wid_pkg_part = wg.winget_id.split('.').nth(1).unwrap_or("");
        // Pass 1: exact slug match on display name, install folder name, or winget package segment
        let exact_idx = records.iter().position(|r| {
            r.winget_id.is_none()
                && (names_exact_same(&r.name, &wg.name)
                    || (!wid_pkg_part.is_empty() && names_exact_same(&r.name, wid_pkg_part))
                    || r.install_dir
                        .as_deref()
                        .and_then(|d| Path::new(d).file_name())
                        .and_then(|n| n.to_str())
                        .map(|folder| {
                            names_exact_same(folder, &wg.name)
                                || (!wid_pkg_part.is_empty() && names_exact_same(folder, wid_pkg_part))
                        })
                        .unwrap_or(false))
        });
        // Pass 2: fuzzy fallback ONLY for records without an existing winget_id
        let matched_idx = exact_idx.or_else(|| {
            records.iter().position(|r| {
                r.winget_id.is_none()
                    && (names_likely_same(&r.name, &wg.name)
                        || r.install_dir
                            .as_deref()
                            .and_then(|d| Path::new(d).file_name())
                            .and_then(|n| n.to_str())
                            .map(|folder| names_likely_same(folder, &wg.name))
                            .unwrap_or(false))
            })
        });

        let rec_idx = if let Some(idx) = matched_idx {
            let rec = &mut records[idx];
            if rec.winget_id.is_none() {
                rec.winget_id = Some(wg.winget_id.clone());
            }
            if rec.installed_version.is_none() && !wg.version.is_empty() {
                rec.installed_version = Some(wg.version.clone());
            }
            idx
        } else {
            if is_known_proprietary_winget(&wg.winget_id) {
                continue;
            }
            let clean_name = strip_version_suffix_from_display_name(&wg.name);
            records.push(MergedRecord {
                name: if clean_name.is_empty() {
                    wg.name.clone()
                } else {
                    clean_name
                },
                repo_full_name: None,
                install_kind: OssInstallKind::Unknown,
                install_dir: None,
                exe_path: None,
                installed_version: (!wg.version.is_empty()).then_some(wg.version.clone()),
                publisher: None,
                homepage_url: None,
                uninstall_string: None,
                quiet_uninstall_string: None,
                registry_key: None,
                winget_id: Some(wg.winget_id.clone()),
                local_repo_dir: None,
                in_scan_dir: false,
                source_hint: "winget 清单".to_string(),
            });
            records.len() - 1
        };

        winget_to_record_idx.insert(wid_key.clone(), rec_idx);

        // Skip querying `winget show` if already known proprietary, already ignored, or cached for this version.
        let rec = &records[rec_idx];
        let ig_key = make_ignore_key(
            rec.install_dir.as_deref(),
            rec.registry_key.as_deref(),
            rec.winget_id.as_deref(),
            &rec.name,
        )
        .to_ascii_lowercase();
        if ignored_keys.contains(&ig_key) {
            continue;
        }
        if is_known_proprietary_winget(&wg.winget_id) && !rec.in_scan_dir {
            continue;
        }
        let cached_ok = cache
            .winget_manifests
            .get(&wid_key)
            .map(|c| {
                // Re-use cache for up to 14 days when version matches (or repo already resolved)
                let age_ms = Utc::now().timestamp_millis().saturating_sub(c.cached_at);
                age_ms < 14 * 24 * 3600 * 1000 && (!c.version.is_empty() || c.repo_full_name.is_some())
            })
            .unwrap_or(false);
        if !cached_ok && !need_winget_show.iter().any(|(id, _)| id.eq_ignore_ascii_case(&wg.winget_id))
        {
            need_winget_show.push((wg.winget_id.clone(), wid_key));
        }
    }

    // 4. Fetch uncached `winget show` manifests in bounded parallel threads (max 4 concurrent).
    let mut cache_dirty = false;
    if !need_winget_show.is_empty() {
        let fetched: Vec<(String, CachedWingetInfo)> = std::thread::scope(|scope| {
            let chunks: Vec<&[(String, String)]> = need_winget_show
                .chunks((need_winget_show.len() + 3) / 4)
                .collect();
            let handles: Vec<_> = chunks
                .into_iter()
                .map(|chunk| {
                    scope.spawn(move || {
                        let mut local = Vec::new();
                        for (wid, wid_key) in chunk {
                            if let Some(info) = fetch_winget_show(wid) {
                                local.push((wid_key.clone(), info));
                            }
                        }
                        local
                    })
                })
                .collect();
            let mut all = Vec::new();
            for h in handles {
                if let Ok(part) = h.join() {
                    all.extend(part);
                }
            }
            all
        });

        for (wid_key, info) in fetched {
            cache.winget_manifests.insert(wid_key, info);
            cache_dirty = true;
        }
    }

    // Apply winget manifest metadata back onto merged records.
    for (wid_key, rec_idx) in winget_to_record_idx {
        if let Some(info) = cache.winget_manifests.get(&wid_key) {
            let rec = &mut records[rec_idx];
            if rec.repo_full_name.is_none() {
                rec.repo_full_name = info.repo_full_name.clone();
            }
            if rec.homepage_url.is_none() {
                rec.homepage_url = info.homepage.clone();
            }
            if rec.install_kind == OssInstallKind::Unknown {
                let inferred = infer_install_kind_from_winget_type(info.installer_type.as_deref());
                if inferred != OssInstallKind::Unknown {
                    rec.install_kind = inferred;
                }
            }
        }
    }

    // 5. Link third-party local git repositories (e.g. `E:\Code\GitHub\island\xiaotang-daozai` -> `Daozai`)
    for local_repo in &local_repos {
        let repo_name_part = local_repo
            .repo_full_name
            .split('/')
            .nth(1)
            .unwrap_or(&local_repo.folder_name);
        let matched = records.iter_mut().find(|r| {
            r.repo_full_name
                .as_deref()
                .map(|rf| rf.eq_ignore_ascii_case(&local_repo.repo_full_name))
                .unwrap_or(false)
                || names_likely_same(&r.name, &local_repo.folder_name)
                || names_likely_same(&r.name, repo_name_part)
                || r.install_dir
                    .as_deref()
                    .and_then(|d| Path::new(d).file_name())
                    .and_then(|n| n.to_str())
                    .map(|f| names_likely_same(f, &local_repo.folder_name) || names_likely_same(f, repo_name_part))
                    .unwrap_or(false)
        });
        if let Some(rec) = matched {
            if rec.repo_full_name.is_none() {
                rec.repo_full_name = Some(local_repo.repo_full_name.clone());
            }
            rec.local_repo_dir = Some(local_repo.repo_dir.clone());
        }
    }

    // 6. Partition into confirmed OSS apps vs uncertain candidates (respecting ignored keys & existing apps).
    let existing_by_dir: HashMap<String, String> = oss_cfg
        .apps
        .iter()
        .filter_map(|a| {
            a.install_dir
                .as_deref()
                .map(|d| (normalize_path_key(d), a.repo_full_name.clone()))
        })
        .collect();

    let mut confirmed_by_repo: HashMap<String, OssApp> = HashMap::new();
    let mut candidates: Vec<OssCandidate> = Vec::new();
    let now_ms = Utc::now().timestamp_millis();

    for mut rec in records {
        // If user already claimed this install_dir under a GitHub repo previously, preserve that binding!
        if rec.repo_full_name.is_none() {
            if let Some(ref dir) = rec.install_dir {
                if let Some(existing_repo) = existing_by_dir.get(&normalize_path_key(dir)) {
                    rec.repo_full_name = Some(existing_repo.clone());
                }
            }
        }

        let ig_key = make_ignore_key(
            rec.install_dir.as_deref(),
            rec.registry_key.as_deref(),
            rec.winget_id.as_deref(),
            &rec.name,
        );
        if ignored_keys.contains(&ig_key.to_ascii_lowercase()) {
            continue;
        }

        if let Some(repo) = rec.repo_full_name {
            let repo_key = repo.to_ascii_lowercase();
            // Skip self-owned repos under heng0426 (managed in Windows/Android tabs).
            if repo_key.starts_with("heng0426/") {
                continue;
            }
            let app_id = make_oss_app_id(&repo);
            let candidate_app = OssApp {
                id: app_id,
                name: rec.name,
                repo_full_name: repo,
                install_kind: rec.install_kind,
                install_kind_manual: false,
                install_dir: rec.install_dir,
                exe_path: rec.exe_path,
                installed_version: rec.installed_version,
                uninstall_string: rec.uninstall_string,
                quiet_uninstall_string: rec.quiet_uninstall_string,
                registry_key: rec.registry_key,
                winget_id: rec.winget_id,
                local_repo_dir: rec.local_repo_dir,
                linked_managed_app_id: None,
                include_prerelease: false,
                allow_silent_update: false,
                skipped_version: None,
                tags: Vec::new(),
                note: String::new(),
                order: 0,
                added_at: now_ms,
            };

            // If multiple records resolve to the same repo, prefer the one with local install_dir/exe_path.
            if let Some(prev) = confirmed_by_repo.get_mut(&repo_key) {
                if prev.install_dir.is_none() && candidate_app.install_dir.is_some() {
                    prev.install_dir = candidate_app.install_dir;
                }
                if prev.exe_path.is_none() && candidate_app.exe_path.is_some() {
                    prev.exe_path = candidate_app.exe_path;
                }
                if prev.installed_version.is_none() && candidate_app.installed_version.is_some() {
                    prev.installed_version = candidate_app.installed_version;
                }
                if prev.uninstall_string.is_none() && candidate_app.uninstall_string.is_some() {
                    prev.uninstall_string = candidate_app.uninstall_string;
                }
                if prev.winget_id.is_none() && candidate_app.winget_id.is_some() {
                    prev.winget_id = candidate_app.winget_id;
                }
                if prev.install_kind == OssInstallKind::Unknown
                    && candidate_app.install_kind != OssInstallKind::Unknown
                {
                    prev.install_kind = candidate_app.install_kind;
                }
            } else {
                confirmed_by_repo.insert(repo_key, candidate_app);
            }
        } else if rec.in_scan_dir {
            candidates.push(OssCandidate {
                id: ig_key,
                name: rec.name,
                install_kind: rec.install_kind,
                install_dir: rec.install_dir,
                exe_path: rec.exe_path,
                installed_version: rec.installed_version,
                publisher: rec.publisher,
                homepage_url: rec.homepage_url,
                uninstall_string: rec.uninstall_string,
                quiet_uninstall_string: rec.quiet_uninstall_string,
                registry_key: rec.registry_key,
                winget_id: rec.winget_id,
                source_hint: rec.source_hint,
            });
        }
    }

    let mut discovered_apps: Vec<OssApp> = confirmed_by_repo.into_values().collect();
    discovered_apps.sort_by(|a, b| a.name.to_ascii_lowercase().cmp(&b.name.to_ascii_lowercase()));
    candidates.sort_by(|a, b| a.name.to_ascii_lowercase().cmp(&b.name.to_ascii_lowercase()));

    FullScanOutcome {
        discovered_apps,
        candidates,
        cache_dirty,
    }
}

/// Merges full-scan results into `OssConfig` without overwriting user edits (`tags`, `note`,
/// `include_prerelease`, `allow_silent_update`, `skipped_version`, `linked_managed_app_id`, `order`).
pub fn merge_full_scan_into_config(cfg: &mut OssConfig, outcome: FullScanOutcome) -> bool {
    let mut changed = false;
    let mut by_id: HashMap<String, usize> = cfg
        .apps
        .iter()
        .enumerate()
        .map(|(i, a)| (a.id.to_ascii_lowercase(), i))
        .collect();

    for fresh in outcome.discovered_apps {
        let key = fresh.id.to_ascii_lowercase();
        if let Some(&idx) = by_id.get(&key) {
            let ex = &mut cfg.apps[idx];
            if !ex.install_kind_manual
                && fresh.install_kind != OssInstallKind::Unknown
                && ex.install_kind != fresh.install_kind
            {
                ex.install_kind = fresh.install_kind;
                changed = true;
            }
            if fresh.install_dir.is_some() && ex.install_dir != fresh.install_dir {
                ex.install_dir = fresh.install_dir;
                changed = true;
            }
            if fresh.exe_path.is_some() && ex.exe_path != fresh.exe_path {
                ex.exe_path = fresh.exe_path;
                changed = true;
            }
            if fresh.installed_version.is_some() && ex.installed_version != fresh.installed_version
            {
                ex.installed_version = fresh.installed_version;
                changed = true;
            }
            if fresh.uninstall_string.is_some() && ex.uninstall_string != fresh.uninstall_string {
                ex.uninstall_string = fresh.uninstall_string;
                changed = true;
            }
            if fresh.quiet_uninstall_string.is_some()
                && ex.quiet_uninstall_string != fresh.quiet_uninstall_string
            {
                ex.quiet_uninstall_string = fresh.quiet_uninstall_string;
                changed = true;
            }
            if fresh.registry_key.is_some() && ex.registry_key != fresh.registry_key {
                ex.registry_key = fresh.registry_key;
                changed = true;
            }
            if fresh.winget_id.is_some() && ex.winget_id != fresh.winget_id {
                ex.winget_id = fresh.winget_id;
                changed = true;
            }
            if fresh.local_repo_dir.is_some() && ex.local_repo_dir != fresh.local_repo_dir {
                ex.local_repo_dir = fresh.local_repo_dir;
                changed = true;
            }
        } else {
            let next_order = cfg.apps.iter().map(|a| a.order).max().unwrap_or(-1) + 1;
            let mut item = fresh;
            item.order = next_order;
            by_id.insert(key, cfg.apps.len());
            cfg.apps.push(item);
            changed = true;
        }
    }

    if cfg.candidates != outcome.candidates {
        cfg.candidates = outcome.candidates;
        changed = true;
    }

    cfg.settings.last_full_scan_at = Utc::now().timestamp_millis();
    changed
}

/// Fast (~10-30ms) local-only state check (Registry + PE VersionInfo + file existence, zero winget subprocesses).
/// Updates installed versions & executable paths when the user updated an app externally.
pub fn refresh_local_app_states(apps: &mut [OssApp]) -> bool {
    if apps.is_empty() {
        return false;
    }
    let reg_entries = scan_uninstall_registry();
    let mut reg_by_key: HashMap<String, &RegistryAppEntry> = HashMap::new();
    let mut reg_by_dir: HashMap<String, &RegistryAppEntry> = HashMap::new();
    for r in &reg_entries {
        reg_by_key.insert(r.registry_key.to_ascii_lowercase(), r);
        if let Some(ref d) = r.inferred_dir {
            reg_by_dir.insert(normalize_path_key(d), r);
        }
    }

    let mut changed = false;
    for app in apps.iter_mut() {
        let matched_reg = app
            .registry_key
            .as_deref()
            .and_then(|k| reg_by_key.get(&k.to_ascii_lowercase()).copied())
            .or_else(|| {
                app.install_dir
                    .as_deref()
                    .and_then(|d| reg_by_dir.get(&normalize_path_key(d)).copied())
            })
            .or_else(|| {
                reg_entries.iter().find(|r| {
                    r.github_repo
                        .as_deref()
                        .map(|g| g.eq_ignore_ascii_case(&app.repo_full_name))
                        .unwrap_or(false)
                        || names_likely_same(&r.display_name, &app.name)
                })
            });

        if let Some(reg) = matched_reg {
            if let Some(ref ver) = reg.display_version {
                if app.installed_version.as_deref() != Some(ver.as_str()) {
                    app.installed_version = Some(ver.clone());
                    changed = true;
                }
            }
            if let Some(ref dir) = reg.inferred_dir {
                if app.install_dir.as_deref().map(normalize_path_key)
                    != Some(normalize_path_key(dir))
                {
                    app.install_dir = Some(dir.clone());
                    changed = true;
                }
            }
            if app.uninstall_string != reg.uninstall_string && reg.uninstall_string.is_some() {
                app.uninstall_string = reg.uninstall_string.clone();
                changed = true;
            }
            if !app.install_kind_manual
                && reg.install_kind != OssInstallKind::Unknown
                && app.install_kind != reg.install_kind
            {
                app.install_kind = reg.install_kind;
                changed = true;
            }
            if let Some(ref exe) = reg.inferred_exe {
                if Path::new(exe).is_file()
                    && app.exe_path.as_deref().map(normalize_path_key)
                        != Some(normalize_path_key(exe))
                {
                    app.exe_path = Some(exe.clone());
                    changed = true;
                }
            }
        }

        // Re-detect exe inside install_dir if missing or moved.
        let exe_ok = app
            .exe_path
            .as_deref()
            .map(|p| Path::new(p).is_file())
            .unwrap_or(false);
        if !exe_ok {
            if let Some(ref dir) = app.install_dir {
                if let Some(found) = pick_main_exe_in_dir(Path::new(dir), &app.name) {
                    let s = found.to_string_lossy().to_string();
                    if app.exe_path.as_deref() != Some(s.as_str()) {
                        app.exe_path = Some(s);
                        changed = true;
                    }
                }
            }
        }

        // For portable apps (no registry match), refresh version from PE metadata.
        if matched_reg.is_none() {
            if let Some(ref exe) = app.exe_path {
                let p = Path::new(exe);
                if p.is_file() {
                    let pe = read_exe_pe_metadata(p);
                    if let Some(ver) = best_pe_version(&pe) {
                        if app.installed_version.as_deref() != Some(ver.as_str()) {
                            app.installed_version = Some(ver);
                            changed = true;
                        }
                    }
                }
            }
        }
    }

    changed
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn extracts_github_repos_from_various_urls_and_rejects_non_repos() {
        assert_eq!(
            extract_github_repo("https://github.com/farion1231/cc-switch/releases/tag/v4.0.59")
                .as_deref(),
            Some("farion1231/cc-switch")
        );
        assert_eq!(
            extract_github_repo("git@github.com:Renly1994/xiaotang-daozai.git").as_deref(),
            Some("Renly1994/xiaotang-daozai")
        );
        assert_eq!(
            extract_github_repo("https://github.com/viarotel-org/escrcpy/issues").as_deref(),
            Some("viarotel-org/escrcpy")
        );
        // Single-segment publisher URL must NOT match as a repo
        assert_eq!(extract_github_repo("https://github.com/farion1231"), None);
        assert_eq!(extract_github_repo("https://github.com/topics/rust"), None);
        assert_eq!(
            parse_user_repo_input("localsend/localsend").as_deref(),
            Some("localsend/localsend")
        );
    }

    #[test]
    fn parses_real_winget_list_with_cjk_names() {
        let sample = r#"
Name                                                         Id                                     Version          Available
------------------------------------------------------------------------------------------------------------------------------------
CC Switch                                                    farion1231.CC-Switch                   4.0.60
Clash Verge                                                  ClashVergeRev.ClashVergeRev            2.5.10           2.6.0
FlClash 版本 0.9.7+2026122018                                chen08209.FlClash                      0.9.7+2026122018
LocalSend 版本 1.18.2                                        LocalSend.LocalSend                    1.18.2           1.19.1
Python Launcher                                              Python.Launcher                        < 3.15.2         3.15.3
微信                                                         Tencent.WeChat.Universal               4.2.0.52         4.2.2.13
"#;
        let parsed = parse_winget_list_output(sample);
        assert_eq!(parsed.len(), 6);
        assert_eq!(parsed[0].winget_id, "farion1231.CC-Switch");
        assert_eq!(parsed[0].version, "4.0.60");
        assert_eq!(parsed[2].winget_id, "chen08209.FlClash");
        assert_eq!(parsed[2].version, "0.9.7+2026122018");
        assert_eq!(parsed[4].version, "3.15.2");
        assert_eq!(parsed[5].winget_id, "Tencent.WeChat.Universal");
    }

    #[test]
    fn parses_winget_show_and_extracts_repo_and_installer_type() {
        let sample = r#"
Found CC Switch [farion1231.CC-Switch]
Version: 4.0.59
Publisher: farion1231
Publisher Url: https://github.com/farion1231
Homepage: https://github.com/farion1231/cc-switch
License: MIT
Installer:
  Installer Type: wix
  Installer Url: https://github.com/farion1231/cc-switch/releases/download/v4.0.59/CC-Switch-v4.0.59-Windows.msi
"#;
        let info = parse_winget_show_output("farion1231.CC-Switch", sample);
        assert_eq!(info.repo_full_name.as_deref(), Some("farion1231/cc-switch"));
        assert_eq!(info.installer_type.as_deref(), Some("wix"));
        assert_eq!(
            infer_install_kind_from_winget_type(info.installer_type.as_deref()),
            OssInstallKind::Msi
        );
    }

    #[test]
    fn infers_install_kinds_from_registry_signals() {
        assert_eq!(
            infer_install_kind_from_registry(
                false,
                false,
                Some(r#""D:\Tools\FlClash\unins000.exe""#),
                Some(r"D:\Tools\FlClash")
            ),
            OssInstallKind::Inno
        );
        assert_eq!(
            infer_install_kind_from_registry(
                false,
                false,
                Some(r#""D:\Tools\Escrcpy\Uninstall Escrcpy.exe" /allusers"#),
                Some(r"D:\Tools\Escrcpy")
            ),
            OssInstallKind::Nsis
        );
        assert_eq!(
            infer_install_kind_from_registry(
                true,
                false,
                Some("MsiExec.exe /X{2D9844AA-C601-4391-9A0D-DDA32F469AF9}"),
                Some(r"D:\Tools\CC Switch")
            ),
            OssInstallKind::Msi
        );
    }

    #[test]
    fn normalizes_paths_rejects_system_binaries_and_avoids_name_collision() {
        assert_eq!(
            clean_registry_path(r#""D:\Tools\SnowShot\bin\\snow_shot.exe""#).as_deref(),
            Some(r"D:\Tools\SnowShot\bin\snow_shot.exe")
        );
        assert!(is_windows_system_binary(r"C:\WINDOWS\explorer.exe"));
        assert!(!is_windows_system_binary(r"D:\Tools\Clash Verge\clash-verge.exe"));
        assert_eq!(
            strip_version_suffix_from_display_name("Comfy Desktop 1.3.0"),
            "Comfy Desktop"
        );
        assert_eq!(
            strip_version_suffix_from_display_name("WorkBuddy 5.12.3"),
            "WorkBuddy"
        );
        assert!(!names_exact_same("WorkBuddy 5.12.3", "workbuddy-switch"));
        assert!(names_exact_same("workbuddy-switch", "WorkBuddySwitch"));
    }
}
