use crate::git_build::CREATE_NO_WINDOW;
use crate::oss_models::{
    OssApp, OssImportPreview, OssImportPreviewItem, OssInstallKind, OssManifestExport,
    OssManifestItem,
};
use crate::proxy::{self, ProxyConfig};
use chrono::Local;
use std::collections::HashSet;
use std::fs::{self, File};
use std::io::{self, Write};
use std::path::{Component, Path, PathBuf};
use std::process::Command;
use std::time::{Duration, Instant};
use tokio::io::{AsyncBufReadExt, BufReader};
use tokio::process::Command as AsyncCommand;
use tokio::sync::watch;
use uuid::Uuid;
use zip::ZipArchive;

const DOWNLOAD_USER_AGENT: &str = concat!("AppManager-OSS/", env!("CARGO_PKG_VERSION"));

const PROTECTED_CONFIG_DIRS: &[&str] = &[
    "config",
    "configs",
    "data",
    "userdata",
    "user_data",
    "profiles",
    "profile",
    "settings",
    "db",
    "database",
    "plugins",
    "extensions",
    "portable_data",
];

const PROTECTED_CONFIG_EXTS: &[&str] = &[
    "json", "toml", "ini", "cfg", "conf", "yaml", "yml", "db", "sqlite", "sqlite3", "env", "xml",
];

const APP_METADATA_JSON_SUFFIXES: &[&str] = &[
    "package.json",
    "manifest.json",
    "version.json",
    ".deps.json",
    ".runtimeconfig.json",
];

pub fn staging_downloads_dir(install_root: &str) -> PathBuf {
    let root = if install_root.trim().is_empty() {
        r"D:\Tools"
    } else {
        install_root.trim()
    };
    PathBuf::from(root).join(".downloads")
}

pub fn sanitize_bare_filename(name: &str) -> Result<String, String> {
    let trimmed = name.trim();
    if trimmed.is_empty()
        || trimmed.contains('/')
        || trimmed.contains('\\')
        || trimmed.contains(':')
        || trimmed.contains("..")
    {
        return Err(format!("非法的文件名: {name}"));
    }
    let mut comps = Path::new(trimmed).components();
    if matches!(comps.next(), Some(Component::Normal(_))) && comps.next().is_none() {
        Ok(trimmed.to_string())
    } else {
        Err(format!("非法的文件名: {name}"))
    }
}

pub async fn download_asset_to_staging<F>(
    proxy_cfg: &ProxyConfig,
    download_url: &str,
    staging_dir: &Path,
    file_name: &str,
    expected_size: u64,
    mut cancel_rx: watch::Receiver<bool>,
    mut on_progress: F,
) -> Result<PathBuf, String>
where
    F: FnMut(u64, u64, u64, u8),
{
    let safe_name = sanitize_bare_filename(file_name)?;
    fs::create_dir_all(staging_dir)
        .map_err(|e| format!("创建下载暂存目录失败 ({}): {e}", staging_dir.display()))?;

    let final_path = staging_dir.join(&safe_name);
    let part_path = staging_dir.join(format!("{safe_name}.{}.part", Uuid::new_v4().simple()));

    let (client, _) = proxy::build_http_client(proxy_cfg, 15, None, Some(DOWNLOAD_USER_AGENT))?;
    let mut resp = client
        .get(download_url)
        .header("Cache-Control", "no-store")
        .send()
        .await
        .map_err(|e| format!("下载请求失败: {e}"))?;

    if !resp.status().is_success() {
        return Err(format!("下载失败（HTTP {}）", resp.status().as_u16()));
    }

    let total = resp
        .content_length()
        .filter(|&v| v > 0)
        .unwrap_or(expected_size);
    let mut out = File::create(&part_path)
        .map_err(|e| format!("创建临时下载文件失败 ({}): {e}", part_path.display()))?;

    let mut written = 0u64;
    let mut win_start = Instant::now();
    let mut win_bytes = 0u64;
    let mut speed_bps = 0u64;
    let mut last_emit = Instant::now() - Duration::from_secs(1);

    on_progress(0, total, 0, 0);

    loop {
        let next_chunk = tokio::select! {
            biased;
            _ = cancel_rx.changed() => {
                if *cancel_rx.borrow() {
                    drop(out);
                    let _ = fs::remove_file(&part_path);
                    return Err("已取消下载".to_string());
                }
                continue;
            }
            chunk = resp.chunk() => chunk,
        };

        match next_chunk {
            Ok(Some(bytes)) => {
                if let Err(e) = out.write_all(&bytes) {
                    drop(out);
                    let _ = fs::remove_file(&part_path);
                    return Err(format!("写入下载文件失败: {e}"));
                }
                let len = bytes.len() as u64;
                written += len;
                win_bytes += len;

                let elapsed = win_start.elapsed().as_secs_f64();
                if elapsed >= 0.35 {
                    speed_bps = (win_bytes as f64 / elapsed) as u64;
                    win_start = Instant::now();
                    win_bytes = 0;
                }
                if last_emit.elapsed() >= Duration::from_millis(120) || (total > 0 && written >= total)
                {
                    let pct = if total > 0 {
                        ((written.saturating_mul(100)) / total).min(100) as u8
                    } else {
                        0
                    };
                    on_progress(written, total, speed_bps, pct);
                    last_emit = Instant::now();
                }
            }
            Ok(None) => break,
            Err(e) => {
                drop(out);
                let _ = fs::remove_file(&part_path);
                return Err(format!("下载中断: {e}"));
            }
        }
    }

    out.flush()
        .map_err(|e| format!("刷新下载文件失败: {e}"))?;
    drop(out);

    if final_path.exists() {
        let _ = fs::remove_file(&final_path);
    }
    fs::rename(&part_path, &final_path).map_err(|e| {
        let _ = fs::remove_file(&part_path);
        format!("保存下载文件失败: {e}")
    })?;

    on_progress(written, total.max(written), speed_bps, 100);
    Ok(final_path)
}

fn validate_archive_rel_path(raw: &str) -> Result<PathBuf, String> {
    let normalized = raw.replace('\\', "/");
    let p = Path::new(&normalized);
    if p.is_absolute() {
        return Err(format!("压缩包包含非法绝对路径: {raw}"));
    }
    let mut clean = PathBuf::new();
    for comp in p.components() {
        match comp {
            Component::Normal(seg) => clean.push(seg),
            Component::CurDir => {}
            Component::ParentDir | Component::RootDir | Component::Prefix(_) => {
                return Err(format!("压缩包包含路径穿越片段: {raw}"));
            }
        }
    }
    Ok(clean)
}

/// Safely extracts a `.zip` or `.7z` archive into `dest_dir`, stripping a redundant single wrapper directory.
pub fn extract_archive_to_dir(archive_path: &Path, dest_dir: &Path) -> Result<(), String> {
    fs::create_dir_all(dest_dir)
        .map_err(|e| format!("创建解压目标目录失败 ({}): {e}", dest_dir.display()))?;

    let lower = archive_path
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();

    if lower.ends_with(".zip") {
        extract_zip_safe(archive_path, dest_dir)?;
    } else if lower.ends_with(".7z") {
        extract_7z_via_cli(archive_path, dest_dir)?;
    } else {
        return Err(format!("暂不支持的压缩包格式: {}", archive_path.display()));
    }

    flatten_single_wrapper_dir(dest_dir)?;
    Ok(())
}

fn extract_zip_safe(archive_path: &Path, dest_dir: &Path) -> Result<(), String> {
    let file = File::open(archive_path)
        .map_err(|e| format!("打开压缩包失败 ({}): {e}", archive_path.display()))?;
    let mut archive =
        ZipArchive::new(file).map_err(|e| format!("无效的 Zip 文件: {e}"))?;

    // Validate all entry paths before writing anything
    for i in 0..archive.len() {
        let entry = archive
            .by_index(i)
            .map_err(|e| format!("读取压缩条目失败: {e}"))?;
        let _ = validate_archive_rel_path(entry.name())?;
    }

    for i in 0..archive.len() {
        let mut entry = archive
            .by_index(i)
            .map_err(|e| format!("读取压缩条目失败: {e}"))?;
        let clean = validate_archive_rel_path(entry.name())?;
        if clean.as_os_str().is_empty() {
            continue;
        }
        let target = dest_dir.join(&clean);
        if entry.is_dir() {
            fs::create_dir_all(&target)
                .map_err(|e| format!("创建目录失败 ({}): {e}", target.display()))?;
        } else {
            if let Some(parent) = target.parent() {
                fs::create_dir_all(parent)
                    .map_err(|e| format!("创建父目录失败 ({}): {e}", parent.display()))?;
            }
            let mut out = File::create(&target)
                .map_err(|e| format!("创建解压文件失败 ({}): {e}", target.display()))?;
            io::copy(&mut entry, &mut out)
                .map_err(|e| format!("写入解压文件失败 ({}): {e}", target.display()))?;
        }
    }
    Ok(())
}

fn find_7z_executable() -> Option<PathBuf> {
    for candidate in [
        "7z.exe",
        r"C:\Program Files\7-Zip\7z.exe",
        r"D:\Program Files\7-Zip\7z.exe",
        r"D:\Tools\7-Zip\7z.exe",
    ] {
        let p = Path::new(candidate);
        if p.is_file() {
            return Some(p.to_path_buf());
        }
    }
    // Probe PATH
    let mut cmd = Command::new("7z");
    cmd.arg("--help");
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    if cmd.output().is_ok() {
        return Some(PathBuf::from("7z"));
    }
    None
}

fn extract_7z_via_cli(archive_path: &Path, dest_dir: &Path) -> Result<(), String> {
    let seven_z = find_7z_executable()
        .ok_or_else(|| "解压 .7z 需要本机安装 7-Zip，请改选 .zip 资产或先安装 7-Zip".to_string())?;
    let mut cmd = Command::new(seven_z);
    cmd.arg("x")
        .arg(archive_path)
        .arg(format!("-o{}", dest_dir.display()))
        .arg("-y");
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    let out = cmd
        .output()
        .map_err(|e| format!("调用 7-Zip 解压失败: {e}"))?;
    if !out.status.success() {
        let stderr = String::from_utf8_lossy(&out.stderr);
        return Err(format!("7-Zip 解压失败: {}", stderr.trim()));
    }
    Ok(())
}

fn flatten_single_wrapper_dir(dest_dir: &Path) -> Result<(), String> {
    let entries: Vec<PathBuf> = fs::read_dir(dest_dir)
        .map_err(|e| format!("读取解压目录失败: {e}"))?
        .flatten()
        .map(|e| e.path())
        .collect();
    if entries.len() != 1 || !entries[0].is_dir() {
        return Ok(());
    }
    let inner = &entries[0];
    let temp_holder = dest_dir.join(format!(".oss_flatten_{}", Uuid::new_v4().simple()));
    fs::rename(inner, &temp_holder)
        .map_err(|e| format!("整理压缩包顶层目录失败: {e}"))?;

    for item in fs::read_dir(&temp_holder)
        .map_err(|e| format!("读取内层目录失败: {e}"))?
        .flatten()
    {
        let src = item.path();
        let dst = dest_dir.join(item.file_name());
        fs::rename(&src, &dst).map_err(|e| format!("移动解压条目失败: {e}"))?;
    }
    let _ = fs::remove_dir_all(&temp_holder);
    Ok(())
}

pub fn is_protected_config_relative(rel: &Path) -> bool {
    let mut comps = rel.components();
    let Some(Component::Normal(first)) = comps.next() else {
        return false;
    };
    let first_lower = first.to_string_lossy().to_ascii_lowercase();
    if comps.next().is_some() {
        // Inside a subdirectory: check if top-level subdir is a known config/data folder
        return PROTECTED_CONFIG_DIRS.contains(&first_lower.as_str());
    }
    // Top-level file
    if APP_METADATA_JSON_SUFFIXES
        .iter()
        .any(|suf| first_lower.ends_with(suf))
    {
        return false;
    }
    Path::new(&first_lower)
        .extension()
        .and_then(|s| s.to_str())
        .map(|ext| PROTECTED_CONFIG_EXTS.contains(&ext))
        .unwrap_or(false)
}

fn copy_dir_recursive(src: &Path, dst: &Path) -> Result<(), String> {
    fs::create_dir_all(dst)
        .map_err(|e| format!("创建目录失败 ({}): {e}", dst.display()))?;
    for entry in fs::read_dir(src)
        .map_err(|e| format!("读取目录失败 ({}): {e}", src.display()))?
        .flatten()
    {
        let p = entry.path();
        let target = dst.join(entry.file_name());
        if p.is_dir() {
            copy_dir_recursive(&p, &target)?;
        } else if p.is_file() {
            fs::copy(&p, &target)
                .map_err(|e| format!("复制文件失败 ({}): {e}", p.display()))?;
        }
    }
    Ok(())
}

/// Atomically installs or replaces a portable directory from an archive, optionally preserving existing user configs
/// and rolling back cleanly if the swap fails.
pub fn install_or_replace_portable_dir(
    archive_path: &Path,
    target_dir: &Path,
    preserve_configs: bool,
) -> Result<(), String> {
    let parent = target_dir
        .parent()
        .ok_or_else(|| format!("无效的目标目录: {}", target_dir.display()))?;
    fs::create_dir_all(parent)
        .map_err(|e| format!("创建父目录失败 ({}): {e}", parent.display()))?;

    let folder_name = target_dir
        .file_name()
        .and_then(|s| s.to_str())
        .ok_or_else(|| "无法解析目标目录名称".to_string())?;

    let stage_dir = parent.join(format!(".{folder_name}_stage_{}", Uuid::new_v4().simple()));
    let backup_dir = parent.join(format!("{folder_name}._oss_backup"));

    let extract_res = extract_archive_to_dir(archive_path, &stage_dir);
    if let Err(e) = extract_res {
        let _ = fs::remove_dir_all(&stage_dir);
        return Err(e);
    }

    // Preserve user configs/data from existing target_dir into stage_dir before atomic swap.
    if preserve_configs && target_dir.is_dir() {
        let mut stack = vec![target_dir.to_path_buf()];
        while let Some(curr) = stack.pop() {
            let Ok(rd) = fs::read_dir(&curr) else {
                continue;
            };
            for entry in rd.flatten() {
                let p = entry.path();
                let Ok(rel) = p.strip_prefix(target_dir) else {
                    continue;
                };
                if p.is_dir() {
                    let first = rel
                        .components()
                        .next()
                        .map(|c| c.as_os_str().to_string_lossy().to_ascii_lowercase())
                        .unwrap_or_default();
                    if rel.components().count() == 1 && PROTECTED_CONFIG_DIRS.contains(&first.as_str())
                    {
                        let dst = stage_dir.join(rel);
                        if let Err(e) = copy_dir_recursive(&p, &dst) {
                            let _ = fs::remove_dir_all(&stage_dir);
                            return Err(format!("保留配置目录失败 ({}): {e}", rel.display()));
                        }
                    } else {
                        stack.push(p);
                    }
                } else if p.is_file() && is_protected_config_relative(rel) {
                    let dst = stage_dir.join(rel);
                    if let Some(dp) = dst.parent() {
                        let _ = fs::create_dir_all(dp);
                    }
                    if let Err(e) = fs::copy(&p, &dst) {
                        let _ = fs::remove_dir_all(&stage_dir);
                        return Err(format!("保留配置文件失败 ({}): {e}", rel.display()));
                    }
                }
            }
        }
    }

    if backup_dir.exists() {
        let _ = fs::remove_dir_all(&backup_dir);
    }

    let had_existing = target_dir.exists();
    if had_existing {
        if let Err(e) = fs::rename(target_dir, &backup_dir) {
            let _ = fs::remove_dir_all(&stage_dir);
            return Err(format!(
                "无法切换旧目录（可能有文件被占用）: {e}"
            ));
        }
    }

    if let Err(e) = fs::rename(&stage_dir, target_dir) {
        if had_existing {
            let _ = fs::rename(&backup_dir, target_dir);
        }
        let _ = fs::remove_dir_all(&stage_dir);
        return Err(format!("写入新版目录失败，已自动回滚: {e}"));
    }

    if had_existing {
        let _ = fs::remove_dir_all(&backup_dir);
    }
    Ok(())
}

/// Atomically installs or replaces a single portable `.exe` with rollback protection.
pub fn install_or_replace_portable_single(
    downloaded_exe: &Path,
    target_exe: &Path,
) -> Result<(), String> {
    if let Some(parent) = target_exe.parent() {
        fs::create_dir_all(parent)
            .map_err(|e| format!("创建目标目录失败 ({}): {e}", parent.display()))?;
    }
    let staged_new = target_exe.with_extension("exe.oss_new");
    let backup_prev = target_exe.with_extension("exe.oss_prev");

    fs::copy(downloaded_exe, &staged_new)
        .map_err(|e| format!("复制可执行文件失败: {e}"))?;

    let had_existing = target_exe.is_file();
    if backup_prev.exists() {
        let _ = fs::remove_file(&backup_prev);
    }
    if had_existing {
        if let Err(e) = fs::rename(target_exe, &backup_prev) {
            let _ = fs::remove_file(&staged_new);
            return Err(format!("旧程序被占用无法替换: {e}"));
        }
    }
    if let Err(e) = fs::rename(&staged_new, target_exe) {
        if had_existing {
            let _ = fs::rename(&backup_prev, target_exe);
        }
        let _ = fs::remove_file(&staged_new);
        return Err(format!("替换单文件程序失败，已自动回滚: {e}"));
    }
    if had_existing {
        let _ = fs::remove_file(&backup_prev);
    }
    Ok(())
}

/// Splits a Windows command string (such as Registry `UninstallString`) into `(executable, args_str)`.
pub fn parse_windows_command_line(raw: &str) -> Option<(String, String)> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return None;
    }
    if let Some(rest) = trimmed.strip_prefix('"') {
        let end = rest.find('"')?;
        let exe = rest[..end].trim().to_string();
        let args = rest[end + 1..].trim().to_string();
        if exe.is_empty() {
            None
        } else {
            Some((exe, args))
        }
    } else {
        let lower = trimmed.to_ascii_lowercase();
        if let Some(idx) = lower.find(".exe") {
            let exe = trimmed[..idx + 4].trim().to_string();
            let args = trimmed[idx + 4..].trim().to_string();
            Some((exe, args))
        } else if let Some((first, rest)) = trimmed.split_once(char::is_whitespace) {
            Some((first.trim().to_string(), rest.trim().to_string()))
        } else {
            Some((trimmed.to_string(), String::new()))
        }
    }
}

/// Launches an installer (`.exe` / `.msi`) via `ShellExecuteExW` (supports UAC elevation) and waits until exit.
pub fn execute_installer_and_wait(
    installer_path: &Path,
    install_kind: OssInstallKind,
    target_dir: Option<&str>,
    allow_silent: bool,
) -> Result<u32, String> {
    if !installer_path.is_file() {
        return Err(format!("安装包不存在: {}", installer_path.display()));
    }
    let lower = installer_path
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();

    if lower.ends_with(".msi") || install_kind == OssInstallKind::Msi {
        let mut args = format!("/i \"{}\"", installer_path.display());
        if allow_silent {
            args.push_str(" /qn /norestart");
        }
        return shell_execute_and_wait("msiexec.exe", &args, installer_path.parent());
    }

    let mut args = String::new();
    let dir_clean = target_dir
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| s.trim_end_matches('\\'));

    match install_kind {
        OssInstallKind::Inno => {
            if allow_silent {
                args.push_str("/VERYSILENT /NORESTART ");
            }
            if let Some(d) = dir_clean {
                args.push_str(&format!("/DIR=\"{d}\""));
            }
        }
        OssInstallKind::Nsis => {
            if allow_silent {
                args.push_str("/S");
                if let Some(d) = dir_clean {
                    // NSIS requires /D= to be the last parameter without surrounding quotes
                    args.push_str(&format!(" /D={d}"));
                }
            }
        }
        _ => {
            if allow_silent {
                args.push_str("/S");
            }
        }
    }

    shell_execute_and_wait(
        &installer_path.to_string_lossy(),
        args.trim(),
        installer_path.parent(),
    )
}

pub fn execute_uninstall_string_and_wait(uninstall_string: &str) -> Result<u32, String> {
    let (exe, args) = parse_windows_command_line(uninstall_string)
        .ok_or_else(|| "无法解析卸载命令".to_string())?;
    let work_dir = Path::new(&exe).parent().filter(|p| p.is_dir());
    shell_execute_and_wait(&exe, &args, work_dir)
}

#[cfg(windows)]
fn shell_execute_and_wait(
    file: &str,
    params: &str,
    working_dir: Option<&Path>,
) -> Result<u32, String> {
    use std::os::windows::ffi::OsStrExt;
    use windows::core::PCWSTR;
    use windows::Win32::Foundation::{CloseHandle, WAIT_OBJECT_0};
    use windows::Win32::System::Threading::{GetExitCodeProcess, WaitForSingleObject, INFINITE};
    use windows::Win32::UI::Shell::{ShellExecuteExW, SEE_MASK_NOCLOSEPROCESS, SHELLEXECUTEINFOW};
    use windows::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL;

    fn to_wide(s: &str) -> Vec<u16> {
        std::ffi::OsStr::new(s)
            .encode_wide()
            .chain(std::iter::once(0))
            .collect()
    }

    let file_w = to_wide(file);
    let params_w = to_wide(params);
    let dir_w = working_dir.map(|d| to_wide(&d.to_string_lossy()));

    let mut sei = SHELLEXECUTEINFOW {
        cbSize: std::mem::size_of::<SHELLEXECUTEINFOW>() as u32,
        fMask: SEE_MASK_NOCLOSEPROCESS,
        lpFile: PCWSTR(file_w.as_ptr()),
        lpParameters: if params.is_empty() {
            PCWSTR::null()
        } else {
            PCWSTR(params_w.as_ptr())
        },
        lpDirectory: dir_w
            .as_ref()
            .map(|w| PCWSTR(w.as_ptr()))
            .unwrap_or(PCWSTR::null()),
        nShow: SW_SHOWNORMAL.0,
        ..Default::default()
    };

    unsafe {
        ShellExecuteExW(&mut sei)
            .map_err(|e| format!("启动外部程序失败 ({file}): {e}"))?;
        if !sei.hProcess.is_invalid() {
            let wait_res = WaitForSingleObject(sei.hProcess, INFINITE);
            let mut exit_code = 0u32;
            if wait_res == WAIT_OBJECT_0 {
                let _ = GetExitCodeProcess(sei.hProcess, &mut exit_code);
            }
            let _ = CloseHandle(sei.hProcess);
            Ok(exit_code)
        } else {
            Ok(0)
        }
    }
}

#[cfg(not(windows))]
fn shell_execute_and_wait(
    _file: &str,
    _params: &str,
    _working_dir: Option<&Path>,
) -> Result<u32, String> {
    Err("仅支持 Windows 平台执行安装器".to_string())
}

/// Safely moves a portable file or directory to the Windows Recycle Bin (`FO_DELETE` + `FOF_ALLOWUNDO`).
#[cfg(windows)]
pub fn move_path_to_recycle_bin(path: &Path) -> Result<(), String> {
    use std::os::windows::ffi::OsStrExt;
    use windows::core::PCWSTR;
    use windows::Win32::UI::Shell::{
        SHFileOperationW, FOF_ALLOWUNDO, FOF_NOCONFIRMATION, FOF_NOERRORUI, FOF_SILENT, FO_DELETE,
        SHFILEOPSTRUCTW,
    };

    if !path.exists() {
        return Ok(());
    }
    // SHFileOperationW requires a double-NUL terminated path list
    let mut wide: Vec<u16> = path
        .as_os_str()
        .encode_wide()
        .chain([0u16, 0u16])
        .collect();

    let mut op = SHFILEOPSTRUCTW {
        wFunc: FO_DELETE,
        pFrom: PCWSTR(wide.as_mut_ptr()),
        fFlags: (FOF_ALLOWUNDO.0 | FOF_NOCONFIRMATION.0 | FOF_SILENT.0 | FOF_NOERRORUI.0) as u16,
        ..Default::default()
    };

    let code = unsafe { SHFileOperationW(&mut op) };
    if code != 0 || op.fAnyOperationsAborted.as_bool() {
        return Err(format!(
            "移入回收站失败（错误码 {code}），请确认目录未被占用: {}",
            path.display()
        ));
    }
    Ok(())
}

#[cfg(not(windows))]
pub fn move_path_to_recycle_bin(_path: &Path) -> Result<(), String> {
    Err("仅 Windows 支持移入回收站".to_string())
}

/// Runs `winget upgrade` or `winget uninstall` streaming output lines via callback.
pub async fn run_winget_command_streaming<F>(
    action: &str,
    winget_id: &str,
    mut on_line: F,
) -> Result<(), String>
where
    F: FnMut(String),
{
    let mut cmd = AsyncCommand::new("winget");
    cmd.args([
        action,
        "--id",
        winget_id,
        "--exact",
        "--source",
        "winget",
        "--accept-source-agreements",
        "--disable-interactivity",
    ]);
    if action == "upgrade" || action == "install" {
        cmd.arg("--accept-package-agreements");
    }
    cmd.stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::piped());
    #[cfg(windows)]
    {
        cmd.creation_flags(CREATE_NO_WINDOW);
    }

    let mut child = cmd
        .spawn()
        .map_err(|e| format!("启动 winget {action} 失败: {e}"))?;

    let stdout = child.stdout.take();
    let stderr = child.stderr.take();

    if let Some(out) = stdout {
        let mut reader = BufReader::new(out).lines();
        while let Ok(Some(line)) = reader.next_line().await {
            let clean = line.rsplit('\r').next().unwrap_or(&line).trim().to_string();
            if !clean.is_empty() {
                on_line(clean);
            }
        }
    }
    if let Some(err) = stderr {
        let mut reader = BufReader::new(err).lines();
        while let Ok(Some(line)) = reader.next_line().await {
            let clean = line.rsplit('\r').next().unwrap_or(&line).trim().to_string();
            if !clean.is_empty() {
                on_line(clean);
            }
        }
    }

    let status = child
        .wait()
        .await
        .map_err(|e| format!("等待 winget {action} 失败: {e}"))?;
    if !status.success() {
        return Err(format!(
            "winget {action} 退出码异常（{:?}）",
            status.code()
        ));
    }
    Ok(())
}

// ===== Portable JSON Manifest Export / Import =====

pub fn build_manifest_export(apps: &[OssApp]) -> OssManifestExport {
    let mut sorted = apps.to_vec();
    sorted.sort_by_key(|a| a.order);
    let items = sorted
        .into_iter()
        .map(|app| {
            let folder_name = app
                .install_dir
                .as_deref()
                .and_then(|d| Path::new(d).file_name())
                .and_then(|n| n.to_str())
                .map(str::to_string)
                .unwrap_or_else(|| {
                    app.repo_full_name
                        .split('/')
                        .nth(1)
                        .unwrap_or(&app.name)
                        .to_string()
                });
            OssManifestItem {
                name: app.name,
                repo_full_name: app.repo_full_name,
                preferred_install_kind: app.install_kind,
                folder_name,
                winget_id: app.winget_id,
                include_prerelease: app.include_prerelease,
                tags: app.tags,
                note: app.note,
            }
        })
        .collect();

    OssManifestExport {
        schema_version: 1,
        exported_at: Local::now().to_rfc3339(),
        items,
    }
}

pub fn export_manifest_to_file(apps: &[OssApp], dest_path: &Path) -> Result<usize, String> {
    let manifest = build_manifest_export(apps);
    let count = manifest.items.len();
    if let Some(parent) = dest_path.parent() {
        fs::create_dir_all(parent)
            .map_err(|e| format!("创建导出目录失败 ({}): {e}", parent.display()))?;
    }
    let json = serde_json::to_string_pretty(&manifest)
        .map_err(|e| format!("序列化导出清单失败: {e}"))?;
    fs::write(dest_path, json)
        .map_err(|e| format!("写入导出清单失败 ({}): {e}", dest_path.display()))?;
    Ok(count)
}

pub fn inspect_manifest_file(
    file_path: &Path,
    existing_apps: &[OssApp],
) -> Result<OssImportPreview, String> {
    let raw = fs::read_to_string(file_path)
        .map_err(|e| format!("读取清单文件失败 ({}): {e}", file_path.display()))?;
    let parsed: OssManifestExport = serde_json::from_str(&raw)
        .map_err(|e| format!("清单 JSON 格式无效: {e}"))?;

    let mut seen = HashSet::new();
    let mut items = Vec::new();
    for item in parsed.items {
        let key = item.repo_full_name.trim().to_ascii_lowercase();
        if key.is_empty() || !seen.insert(key.clone()) {
            continue;
        }
        let existing = existing_apps
            .iter()
            .find(|a| a.repo_full_name.to_ascii_lowercase() == key);
        items.push(OssImportPreviewItem {
            item,
            already_installed: existing.is_some(),
            existing_app_id: existing.map(|a| a.id.clone()),
        });
    }

    if items.is_empty() {
        return Err("清单中没有有效的开源软件记录".to_string());
    }

    Ok(OssImportPreview {
        file_path: file_path.to_string_lossy().to_string(),
        exported_at: (!parsed.exported_at.trim().is_empty()).then_some(parsed.exported_at),
        items,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;
    use zip::write::SimpleFileOptions;
    use zip::ZipWriter;

    fn write_test_zip(zip_path: &Path, entries: &[(&str, &str)]) {
        let file = File::create(zip_path).unwrap();
        let mut zw = ZipWriter::new(file);
        let opts = SimpleFileOptions::default();
        for (name, content) in entries {
            zw.start_file(*name, opts).unwrap();
            zw.write_all(content.as_bytes()).unwrap();
        }
        zw.finish().unwrap();
    }

    #[test]
    fn extracts_zip_flattening_single_root_and_preserves_user_configs() {
        let root = tempdir().unwrap();
        let target = root.path().join("MyTool");
        fs::create_dir_all(target.join("config")).unwrap();
        fs::write(target.join("mytool.exe"), "old-binary").unwrap();
        fs::write(target.join("settings.json"), r#"{"theme":"dark"}"#).unwrap();
        fs::write(target.join("config").join("user.toml"), "port = 9999").unwrap();
        fs::write(target.join("package.json"), r#"{"version":"1.0.0"}"#).unwrap();

        let zip_path = root.path().join("release.zip");
        write_test_zip(
            &zip_path,
            &[
                ("MyTool-v2.0.0/mytool.exe", "new-binary"),
                ("MyTool-v2.0.0/settings.json", r#"{"theme":"default"}"#),
                ("MyTool-v2.0.0/package.json", r#"{"version":"2.0.0"}"#),
                ("MyTool-v2.0.0/config/default.toml", "port = 8080"),
            ],
        );

        install_or_replace_portable_dir(&zip_path, &target, true).unwrap();

        assert_eq!(fs::read_to_string(target.join("mytool.exe")).unwrap(), "new-binary");
        // User settings preserved over zip default!
        assert_eq!(
            fs::read_to_string(target.join("settings.json")).unwrap(),
            r#"{"theme":"dark"}"#
        );
        assert_eq!(
            fs::read_to_string(target.join("config").join("user.toml")).unwrap(),
            "port = 9999"
        );
        // App metadata package.json updated to v2.0.0!
        assert_eq!(
            fs::read_to_string(target.join("package.json")).unwrap(),
            r#"{"version":"2.0.0"}"#
        );
        assert!(!root.path().join("MyTool._oss_backup").exists());
    }

    #[test]
    fn rejects_zip_slip_archive() {
        let root = tempdir().unwrap();
        let zip_path = root.path().join("evil.zip");
        write_test_zip(&zip_path, &[("../escape.txt", "bad")]);
        let dest = root.path().join("out");
        assert!(extract_archive_to_dir(&zip_path, &dest).is_err());
    }

    #[test]
    fn parses_uninstall_command_lines() {
        assert_eq!(
            parse_windows_command_line(r#""D:\Tools\BrimDeck\unins000.exe" /SILENT /UI"#),
            Some((
                r"D:\Tools\BrimDeck\unins000.exe".to_string(),
                "/SILENT /UI".to_string()
            ))
        );
        assert_eq!(
            parse_windows_command_line("MsiExec.exe /X{2D9844AA-C601-4391-9A0D-DDA32F469AF9}"),
            Some((
                "MsiExec.exe".to_string(),
                "/X{2D9844AA-C601-4391-9A0D-DDA32F469AF9}".to_string()
            ))
        );
    }

    #[test]
    fn manifest_export_omits_local_paths_and_roundtrips_import_dedup() {
        let dir = tempdir().unwrap();
        let app = OssApp {
            id: "oss:localsend/localsend".into(),
            name: "LocalSend".into(),
            repo_full_name: "localsend/localsend".into(),
            install_kind: OssInstallKind::Inno,
            install_kind_manual: false,
            install_dir: Some(r"D:\Tools\LocalSend".into()),
            exe_path: Some(r"D:\Tools\LocalSend\localsend_app.exe".into()),
            installed_version: Some("1.18.2".into()),
            uninstall_string: Some(r#""D:\Tools\LocalSend\unins000.exe""#.into()),
            quiet_uninstall_string: None,
            registry_key: None,
            winget_id: Some("LocalSend.LocalSend".into()),
            local_repo_dir: None,
            linked_managed_app_id: None,
            include_prerelease: false,
            allow_silent_update: false,
            skipped_version: None,
            tags: vec!["传输".into()],
            note: "局域网互传".into(),
            order: 0,
            added_at: 0,
        };
        let manifest_path = dir.path().join("oss-manifest.json");
        export_manifest_to_file(&[app.clone()], &manifest_path).unwrap();
        let raw = fs::read_to_string(&manifest_path).unwrap();
        assert!(!raw.contains(r"D:\Tools"));
        assert!(raw.contains("localsend/localsend"));

        let preview = inspect_manifest_file(&manifest_path, &[app]).unwrap();
        assert_eq!(preview.items.len(), 1);
        assert!(preview.items[0].already_installed);
    }
}
