use crate::discovery::resolve_build_dir;
use crate::models::{
    BuildStage, BuildSyncState, BuildTaskSummary, GitBuildInfo, GitChangedFile, GitRepoStatus,
    ManagedApp,
};
use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::Mutex;
use std::time::UNIX_EPOCH;

#[cfg(windows)]
use std::os::windows::process::CommandExt;

#[cfg(windows)]
pub const CREATE_NO_WINDOW: u32 = 0x0800_0000;

fn run_git(repo_dir: &Path, args: &[&str]) -> Option<String> {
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

fn run_git_raw(repo_dir: &Path, args: &[&str]) -> Result<String, String> {
    let mut cmd = Command::new("git");
    cmd.arg("-C")
        .arg(repo_dir)
        .args(["-c", "core.quotepath=false"])
        .args(args);
    #[cfg(windows)]
    cmd.creation_flags(CREATE_NO_WINDOW);

    let out = cmd
        .output()
        .map_err(|e| format!("无法执行 git 命令: {e}"))?;
    let stdout = String::from_utf8_lossy(&out.stdout).to_string();
    if out.status.success() {
        return Ok(stdout);
    }
    let stderr = String::from_utf8_lossy(&out.stderr).trim().to_string();
    let msg = if !stderr.is_empty() {
        stderr
    } else if !stdout.trim().is_empty() {
        stdout.trim().to_string()
    } else {
        format!("git {} 退出码 {:?}", args.first().copied().unwrap_or(""), out.status.code())
    };
    Err(msg)
}

pub fn parse_porcelain_line(line: &str) -> Option<GitChangedFile> {
    let bytes = line.as_bytes();
    if bytes.len() < 4 {
        return None;
    }
    let xy = &line[..2];
    let raw_path = line[3..].trim();
    if raw_path.is_empty() {
        return None;
    }
    let path = raw_path
        .strip_prefix('"')
        .and_then(|s| s.strip_suffix('"'))
        .unwrap_or(raw_path)
        .to_string();
    let status = if xy == "??" {
        "??"
    } else if xy.contains('U') {
        "U"
    } else if xy.contains('R') {
        "R"
    } else if xy.contains('C') {
        "C"
    } else if xy.contains('D') {
        "D"
    } else if xy.contains('A') {
        "A"
    } else {
        "M"
    };
    Some(GitChangedFile {
        path,
        status: status.to_string(),
    })
}

pub fn inspect_git_repo_status(repo_dir: &Path) -> Result<GitRepoStatus, String> {
    if !repo_dir.is_dir() {
        return Err("源码仓库目录不存在".to_string());
    }
    let branch = run_git(repo_dir, &["rev-parse", "--abbrev-ref", "HEAD"]);
    let has_remote = run_git(repo_dir, &["remote", "get-url", "origin"]).is_some();
    let ahead_count = run_git(repo_dir, &["rev-list", "--count", "@{u}..HEAD"])
        .and_then(|s| s.parse::<usize>().ok())
        .unwrap_or(0);
    let raw = run_git_raw(repo_dir, &["status", "--porcelain=v1", "-uall"])?;
    let files = raw.lines().filter_map(parse_porcelain_line).collect();
    Ok(GitRepoStatus {
        branch,
        has_remote,
        ahead_count,
        files,
    })
}

pub fn commit_and_optionally_push(
    repo_dir: &Path,
    message: &str,
    selected_files: Option<&[String]>,
    push: bool,
) -> Result<(String, bool, Option<String>), String> {
    let msg = message.trim();
    if msg.is_empty() {
        return Err("请填写提交说明".to_string());
    }
    if !repo_dir.is_dir() {
        return Err("源码仓库目录不存在".to_string());
    }

    let status = inspect_git_repo_status(repo_dir)?;
    if status.files.is_empty() {
        return Err("当前工作区没有可提交的改动".to_string());
    }

    let commit_all = match selected_files {
        None => true,
        Some(sel) => {
            if sel.is_empty() {
                return Err("请至少选择一个改动文件".to_string());
            }
            status
                .files
                .iter()
                .all(|f| sel.iter().any(|p| p == &f.path))
        }
    };

    if commit_all {
        run_git_raw(repo_dir, &["add", "-A"])?;
        run_git_raw(repo_dir, &["commit", "-m", msg])?;
    } else if let Some(sel) = selected_files {
        let mut path_args: Vec<&str> = Vec::new();
        for p in sel {
            if let Some((old_p, new_p)) = p.split_once(" -> ") {
                path_args.push(old_p.trim());
                path_args.push(new_p.trim());
            } else {
                path_args.push(p.as_str());
            }
        }
        let mut add_args = vec!["add", "-A", "--"];
        add_args.extend(path_args.iter().copied());
        run_git_raw(repo_dir, &add_args)?;

        let mut commit_args = vec!["commit", "-m", msg, "--"];
        commit_args.extend(path_args.iter().copied());
        run_git_raw(repo_dir, &commit_args)?;
    }

    let commit_short = run_git(repo_dir, &["rev-parse", "--short", "HEAD"])
        .unwrap_or_else(|| "HEAD".to_string());

    if !push {
        return Ok((commit_short, false, None));
    }

    match run_git_raw(repo_dir, &["push"]) {
        Ok(_) => Ok((commit_short, true, None)),
        Err(first_err) => {
            if first_err.contains("has no upstream branch")
                || first_err.contains("--set-upstream")
            {
                if let Some(branch) = status.branch.as_deref().filter(|b| !b.is_empty() && *b != "HEAD") {
                    match run_git_raw(repo_dir, &["push", "-u", "origin", branch]) {
                        Ok(_) => return Ok((commit_short, true, None)),
                        Err(e) => return Ok((commit_short, false, Some(e))),
                    }
                }
            }
            Ok((commit_short, false, Some(first_err)))
        }
    }
}

fn file_mtime_secs(path: Option<&str>) -> (bool, Option<i64>) {
    let Some(p_str) = path.filter(|s| !s.trim().is_empty()) else {
        return (false, None);
    };
    let p = Path::new(p_str);
    if !p.is_file() {
        return (false, None);
    }
    let mtime = fs::metadata(p)
        .ok()
        .and_then(|m| m.modified().ok())
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_secs() as i64);
    (true, mtime)
}

fn read_repo_version(repo_dir: &Path) -> Option<String> {
    let tauri_conf = repo_dir.join("src-tauri").join("tauri.conf.json");
    if let Ok(raw) = fs::read_to_string(tauri_conf) {
        if let Ok(json) = serde_json::from_str::<serde_json::Value>(&raw) {
            if let Some(v) = json.get("version").and_then(|v| v.as_str()) {
                return Some(v.to_string());
            }
        }
    }
    let pkg = repo_dir.join("package.json");
    if let Ok(raw) = fs::read_to_string(pkg) {
        if let Ok(json) = serde_json::from_str::<serde_json::Value>(&raw) {
            if let Some(v) = json.get("version").and_then(|v| v.as_str()) {
                return Some(v.to_string());
            }
        }
    }
    None
}

pub fn normalize_remote_web_url(raw: &str) -> Option<String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return None;
    }
    if let Some(rest) = trimmed.strip_prefix("git@github.com:") {
        return Some(format!(
            "https://github.com/{}",
            rest.trim_end_matches(".git")
        ));
    }
    if trimmed.starts_with("http://") || trimmed.starts_with("https://") {
        return Some(trimmed.trim_end_matches(".git").to_string());
    }
    None
}

pub fn current_head_commit(repo_dir: &Path) -> Option<String> {
    if !repo_dir.is_dir() {
        return None;
    }
    run_git(repo_dir, &["rev-parse", "HEAD"])
}

pub fn repo_relative_scope(repo_dir: &Path, scope_dir: Option<&Path>) -> Option<String> {
    let scope = scope_dir?;
    if let Ok(rel) = scope.strip_prefix(repo_dir) {
        let s = rel.to_string_lossy().replace('\\', "/");
        let trimmed = s.trim_matches('/');
        return if trimmed.is_empty() || trimmed == "." {
            None
        } else {
            Some(trimmed.to_string())
        };
    }
    let repo_norm = repo_dir
        .to_string_lossy()
        .replace('\\', "/")
        .trim_end_matches('/')
        .to_lowercase();
    let scope_raw = scope
        .to_string_lossy()
        .replace('\\', "/")
        .trim_end_matches('/')
        .to_string();
    let scope_lower = scope_raw.to_lowercase();
    let prefix = format!("{repo_norm}/");
    if scope_lower.starts_with(&prefix) && scope_raw.len() > prefix.len() {
        let tail = scope_raw[prefix.len()..].trim_matches('/');
        if !tail.is_empty() && tail != "." {
            return Some(tail.to_string());
        }
    }
    None
}

pub fn count_dirty_files(repo_dir: &Path, scope_dir: Option<&Path>) -> usize {
    let rel = repo_relative_scope(repo_dir, scope_dir);
    let out = match rel.as_deref() {
        Some(sub) => run_git(repo_dir, &["status", "--porcelain", "--", sub]),
        None => run_git(repo_dir, &["status", "--porcelain"]),
    };
    out.map(|s| s.lines().filter(|l| !l.trim().is_empty()).count())
        .unwrap_or(0)
}

pub fn resolve_clean_head_for_mark(
    repo_dir: &Path,
    scope_dir: Option<&Path>,
) -> Result<String, String> {
    resolve_clean_head_for_mark_paths(repo_dir, scope_dir, &[])
}

pub fn resolve_clean_head_for_mark_paths(
    repo_dir: &Path,
    scope_dir: Option<&Path>,
    watch_paths: &[PathBuf],
) -> Result<String, String> {
    if !repo_dir.is_dir() {
        return Err("源码仓库目录不存在".to_string());
    }
    let dirty = if watch_paths.is_empty() {
        count_dirty_files(repo_dir, scope_dir)
    } else {
        count_dirty_in_paths(repo_dir, watch_paths)
    };
    if dirty > 0 {
        return Err("当前端源码存在未提交改动，请先提交后再标记为最新".to_string());
    }
    current_head_commit(repo_dir)
        .filter(|s| !s.is_empty())
        .ok_or_else(|| "无法读取当前 Git 提交".to_string())
}

const TAURI_SKIPPED_DIRS: &[&str] = &[
    ".git",
    "node_modules",
    "dist",
    "target",
    "bin",
    "obj",
    "build",
    "docs",
    "gen",
];

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct SourceMtimeStats {
    pub max_mtime: Option<i64>,
    pub newer_min_mtime: Option<i64>,
    pub newer_max_mtime: Option<i64>,
    pub newer_count: usize,
}

fn record_file_mtime(secs: i64, binary_mtime: Option<i64>, stats: &mut SourceMtimeStats) {
    stats.max_mtime = Some(stats.max_mtime.map_or(secs, |prev| prev.max(secs)));
    if let Some(bin_ts) = binary_mtime {
        if secs > bin_ts + 2 {
            stats.newer_count += 1;
            stats.newer_min_mtime = Some(stats.newer_min_mtime.map_or(secs, |p| p.min(secs)));
            stats.newer_max_mtime = Some(stats.newer_max_mtime.map_or(secs, |p| p.max(secs)));
        }
    }
}

pub fn collect_source_mtime_stats(
    paths: &[PathBuf],
    skip_dirs: &[&str],
    binary_mtime: Option<i64>,
) -> SourceMtimeStats {
    let mut stats = SourceMtimeStats::default();
    for root in paths {
        if !root.exists() {
            continue;
        }
        if root.is_file() {
            if let Ok(m) = fs::metadata(root)
                .and_then(|meta| meta.modified())
                .and_then(|t| t.duration_since(UNIX_EPOCH).map_err(std::io::Error::other))
            {
                record_file_mtime(m.as_secs() as i64, binary_mtime, &mut stats);
            }
            continue;
        }
        if !root.is_dir() {
            continue;
        }
        let mut stack = vec![root.clone()];
        while let Some(curr) = stack.pop() {
            let Ok(rd) = fs::read_dir(&curr) else {
                continue;
            };
            for entry in rd.flatten() {
                let p = entry.path();
                if let Some(name) = p.file_name().and_then(|n| n.to_str()) {
                    if skip_dirs.iter().any(|skip| *skip == name) {
                        continue;
                    }
                }
                let Ok(meta) = entry.metadata() else {
                    continue;
                };
                if meta.is_dir() {
                    stack.push(p);
                } else if meta.is_file() {
                    if let Ok(m) = meta.modified() {
                        if let Ok(dur) = m.duration_since(UNIX_EPOCH) {
                            record_file_mtime(dur.as_secs() as i64, binary_mtime, &mut stats);
                        }
                    }
                }
            }
        }
    }
    stats
}

pub fn tauri_watch_paths(project_dir: &Path) -> Vec<PathBuf> {
    if project_dir.join("src-tauri").join("tauri.conf.json").is_file() {
        vec![
            project_dir.join("src"),
            project_dir.join("src-tauri").join("src"),
            project_dir.join("src-tauri").join("capabilities"),
            project_dir.join("src-tauri").join("icons"),
            project_dir.join("src-tauri").join("Cargo.toml"),
            project_dir.join("src-tauri").join("tauri.conf.json"),
            project_dir.join("src-tauri").join("build.rs"),
            project_dir.join("package.json"),
            project_dir.join("index.html"),
            project_dir.join("vite.config.ts"),
            project_dir.join("tsconfig.json"),
        ]
    } else {
        vec![project_dir.to_path_buf()]
    }
}

/// Returns the latest modification timestamp among source and build-manifest files in `repo_dir`.
/// Unlike `git commit` timestamp, this does not falsely trigger "待重编" when a developer builds
/// and verifies an `.exe` first and then runs `git commit` afterwards.
pub fn latest_source_mtime(repo_dir: &Path) -> Option<i64> {
    let paths = tauri_watch_paths(repo_dir);
    collect_source_mtime_stats(&paths, TAURI_SKIPPED_DIRS, None).max_mtime
}

fn resolve_watch_pathspecs(repo_dir: &Path, watch_paths: &[PathBuf]) -> Option<Vec<String>> {
    let mut rels = Vec::new();
    let repo_key = repo_dir
        .to_string_lossy()
        .replace('\\', "/")
        .trim_end_matches('/')
        .to_lowercase();
    for p in watch_paths {
        let p_key = p
            .to_string_lossy()
            .replace('\\', "/")
            .trim_end_matches('/')
            .to_lowercase();
        if p_key == repo_key {
            return None;
        }
        if let Some(rel) = repo_relative_scope(repo_dir, Some(p)) {
            if !rels.iter().any(|existing: &String| existing.eq_ignore_ascii_case(&rel)) {
                rels.push(rel);
            }
        }
    }
    if rels.is_empty() {
        None
    } else {
        Some(rels)
    }
}

pub fn count_dirty_in_paths(repo_dir: &Path, watch_paths: &[PathBuf]) -> usize {
    let mut args: Vec<String> = vec!["status".to_string(), "--porcelain".to_string()];
    if let Some(rels) = resolve_watch_pathspecs(repo_dir, watch_paths) {
        args.push("--".to_string());
        args.extend(rels);
    }
    let arg_refs: Vec<&str> = args.iter().map(String::as_str).collect();
    run_git(repo_dir, &arg_refs)
        .map(|s| s.lines().filter(|l| !l.trim().is_empty()).count())
        .unwrap_or(0)
}

pub fn is_commit_source_equivalent(
    repo_dir: &Path,
    commit_a: &str,
    commit_b: &str,
    watch_paths: &[PathBuf],
) -> bool {
    if commit_a.is_empty() || commit_b.is_empty() {
        return false;
    }
    if commit_a.eq_ignore_ascii_case(commit_b) {
        return true;
    }
    let mut cmd = Command::new("git");
    cmd.arg("-C")
        .arg(repo_dir)
        .args(["diff", "--quiet", commit_a, commit_b]);
    if let Some(rels) = resolve_watch_pathspecs(repo_dir, watch_paths) {
        cmd.arg("--");
        for r in rels {
            cmd.arg(r);
        }
    }
    #[cfg(windows)]
    cmd.creation_flags(CREATE_NO_WINDOW);
    cmd.output().map(|o| o.status.success()).unwrap_or(false)
}

fn parse_semver_core(raw: &str) -> Option<(u32, u32, u32)> {
    let trimmed = raw.trim().trim_start_matches(['v', 'V']);
    let core = trimmed.split(['-', '+']).next()?.trim();
    if core.is_empty() {
        return None;
    }
    let mut parts = core.split('.');
    let major = parts.next()?.parse::<u32>().ok()?;
    let minor = parts.next().unwrap_or("0").parse::<u32>().ok()?;
    let patch = parts.next().unwrap_or("0").parse::<u32>().ok()?;
    Some((major, minor, patch))
}

pub fn semver_core_matches(bin_version: Option<&str>, repo_version: Option<&str>) -> Option<bool> {
    let b = parse_semver_core(bin_version?)?;
    let r = parse_semver_core(repo_version?)?;
    if b == (0, 0, 0) {
        return None;
    }
    Some(b == r)
}

#[cfg(windows)]
pub fn read_exe_file_version(path: &Path) -> Option<String> {
    use std::ffi::c_void;
    use std::os::windows::ffi::OsStrExt;
    use windows::core::PCWSTR;
    use windows::Win32::Storage::FileSystem::{
        GetFileVersionInfoSizeW, GetFileVersionInfoW, VerQueryValueW, VS_FIXEDFILEINFO,
    };

    if !path.is_file() {
        return None;
    }
    let wide: Vec<u16> = path
        .as_os_str()
        .encode_wide()
        .chain(std::iter::once(0))
        .collect();
    let mut handle = 0u32;
    let size = unsafe { GetFileVersionInfoSizeW(PCWSTR(wide.as_ptr()), Some(&mut handle)) };
    if size == 0 {
        return None;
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
            return None;
        }
    }
    let sub_block: Vec<u16> = "\\\0".encode_utf16().collect();
    let mut ptr: *mut c_void = std::ptr::null_mut();
    let mut len = 0u32;
    let ok = unsafe {
        VerQueryValueW(
            buf.as_ptr() as *const c_void,
            PCWSTR(sub_block.as_ptr()),
            &mut ptr,
            &mut len,
        )
        .as_bool()
    };
    if !ok || ptr.is_null() || (len as usize) < std::mem::size_of::<VS_FIXEDFILEINFO>() {
        return None;
    }
    let info = unsafe { *(ptr as *const VS_FIXEDFILEINFO) };
    if info.dwSignature != 0xFEEF_04BD {
        return None;
    }
    let major = (info.dwFileVersionMS >> 16) & 0xFFFF;
    let minor = info.dwFileVersionMS & 0xFFFF;
    let patch = (info.dwFileVersionLS >> 16) & 0xFFFF;
    let build = info.dwFileVersionLS & 0xFFFF;
    if major == 0 && minor == 0 && patch == 0 && build == 0 {
        return None;
    }
    if build == 0 {
        Some(format!("{major}.{minor}.{patch}"))
    } else {
        Some(format!("{major}.{minor}.{patch}.{build}"))
    }
}

#[cfg(not(windows))]
pub fn read_exe_file_version(_path: &Path) -> Option<String> {
    None
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ReflogEntry {
    pub old_oid: String,
    pub new_oid: String,
    pub timestamp: i64,
    pub message: String,
}

pub fn parse_reflog_line(line: &str) -> Option<ReflogEntry> {
    let (meta, msg) = line.split_once('\t')?;
    let tokens: Vec<&str> = meta.split_whitespace().collect();
    if tokens.len() < 5 {
        return None;
    }
    let timestamp = tokens[tokens.len() - 2].parse::<i64>().ok()?;
    Some(ReflogEntry {
        old_oid: tokens[0].to_string(),
        new_oid: tokens[1].to_string(),
        timestamp,
        message: msg.trim().to_string(),
    })
}

pub fn read_recent_reflog(repo_dir: &Path, max_entries: usize) -> Vec<ReflogEntry> {
    let direct = repo_dir.join(".git").join("logs").join("HEAD");
    let log_path = if direct.is_file() {
        direct
    } else if let Some(rel) = run_git(repo_dir, &["rev-parse", "--git-path", "logs/HEAD"]) {
        let p = PathBuf::from(&rel);
        if p.is_absolute() {
            p
        } else {
            repo_dir.join(p)
        }
    } else {
        return Vec::new();
    };

    let Ok(raw) = fs::read_to_string(log_path) else {
        return Vec::new();
    };
    let all: Vec<ReflogEntry> = raw.lines().filter_map(parse_reflog_line).collect();
    if all.len() > max_entries {
        all[all.len() - max_entries..].to_vec()
    } else {
        all
    }
}

fn commit_timestamp_of(repo_dir: &Path, oid: &str) -> Option<i64> {
    run_git(repo_dir, &["show", "-s", "--format=%ct", oid])?.parse::<i64>().ok()
}

pub fn read_git_file_at_commit(repo_dir: &Path, commit: &str, path: &Path) -> Option<String> {
    let rel = repo_relative_scope(repo_dir, Some(path))?;
    let spec = format!("{commit}:{rel}");
    run_git(repo_dir, &["show", &spec])
}

fn read_repo_version_at_commit(repo_dir: &Path, project_dir: &Path, commit: &str) -> Option<String> {
    let tauri_conf = project_dir.join("src-tauri").join("tauri.conf.json");
    if let Some(raw) = read_git_file_at_commit(repo_dir, commit, &tauri_conf) {
        if let Ok(json) = serde_json::from_str::<serde_json::Value>(&raw) {
            if let Some(v) = json.get("version").and_then(|v| v.as_str()) {
                return Some(v.to_string());
            }
        }
    }
    let pkg = project_dir.join("package.json");
    if let Some(raw) = read_git_file_at_commit(repo_dir, commit, &pkg) {
        if let Ok(json) = serde_json::from_str::<serde_json::Value>(&raw) {
            if let Some(v) = json.get("version").and_then(|v| v.as_str()) {
                return Some(v.to_string());
            }
        }
    }
    None
}

/// Checks whether newer source mtimes (`stats.newer_count > 0`) are purely a side effect of
/// building on a local feature branch first and then running `git commit -> checkout -> merge`,
/// which rewrites working-tree file timestamps to the merge timestamp without changing source code.
pub fn is_post_build_git_merge_mtime<F>(
    repo_dir: &Path,
    head_oid: &str,
    binary_mtime: i64,
    stats: &SourceMtimeStats,
    watch_paths: &[PathBuf],
    version_matches: Option<bool>,
    version_bumped_from_base: F,
) -> bool
where
    F: Fn(&str) -> bool,
{
    if version_matches == Some(false) {
        return false;
    }
    let (Some(newer_min), Some(newer_max)) = (stats.newer_min_mtime, stats.newer_max_mtime) else {
        return false;
    };
    if stats.newer_count == 0 {
        return false;
    }

    let entries = read_recent_reflog(repo_dir, 40);
    if entries.len() < 3 {
        return false;
    }

    for m in (2..entries.len()).rev() {
        let merge_entry = &entries[m];
        if !merge_entry.message.starts_with("merge ") {
            continue;
        }
        let merge_ts = merge_entry.timestamp;
        // Every watched file newer than the binary must have been rewritten by this merge.
        if newer_min < merge_ts - 2 || newer_max > merge_ts + 5 {
            continue;
        }
        if binary_mtime > merge_ts + 2 {
            continue;
        }
        // No watched source code changes may have been committed after this merge.
        if !is_commit_source_equivalent(repo_dir, &merge_entry.new_oid, head_oid, watch_paths) {
            continue;
        }

        // Immediately preceding reflog entry must be switching from the feature branch to the merge base.
        let checkout_entry = &entries[m - 1];
        if !checkout_entry.message.starts_with("checkout: moving from ")
            || !checkout_entry.new_oid.eq_ignore_ascii_case(&merge_entry.old_oid)
            || merge_ts < checkout_entry.timestamp
            || merge_ts - checkout_entry.timestamp > 120
        {
            continue;
        }

        let feat_tip = &checkout_entry.old_oid;
        let mut effective_base_oid = merge_entry.old_oid.as_str();

        // Walk back across contiguous local `commit` entries (and optional immediate chained
        // `checkout + merge`, e.g., `feat -> dev` followed immediately by `dev -> main`) ending at `feat_tip`.
        let mut cursor = m - 1;
        let mut expected_oid = feat_tip.as_str();
        let mut commit_count = 0usize;
        let mut last_commit_ts: Option<i64> = None;
        let mut chain_start_oid = feat_tip.as_str();

        while cursor > 0 {
            let prev = &entries[cursor - 1];
            if prev.message.starts_with("commit")
                && prev.new_oid.eq_ignore_ascii_case(expected_oid)
            {
                if last_commit_ts.is_none() {
                    last_commit_ts = Some(prev.timestamp);
                }
                commit_count += 1;
                expected_oid = prev.old_oid.as_str();
                chain_start_oid = expected_oid;
                cursor -= 1;
            } else if commit_count == 0
                && cursor >= 2
                && prev.message.starts_with("merge ")
                && prev.new_oid.eq_ignore_ascii_case(expected_oid)
                && merge_ts >= prev.timestamp
                && merge_ts - prev.timestamp <= 300
            {
                let prev_co = &entries[cursor - 2];
                if prev_co.message.starts_with("checkout: moving from ")
                    && prev_co.new_oid.eq_ignore_ascii_case(&prev.old_oid)
                    && prev.timestamp >= prev_co.timestamp
                    && prev.timestamp - prev_co.timestamp <= 120
                    && is_commit_source_equivalent(
                        repo_dir,
                        &prev_co.old_oid,
                        &prev.new_oid,
                        watch_paths,
                    )
                {
                    effective_base_oid = prev.old_oid.as_str();
                    expected_oid = prev_co.old_oid.as_str();
                    chain_start_oid = expected_oid;
                    cursor -= 2;
                    continue;
                }
                break;
            } else {
                break;
            }
        }

        let Some(latest_commit_ts) = last_commit_ts else {
            continue;
        };
        if commit_count == 0 || merge_ts < latest_commit_ts || merge_ts - latest_commit_ts > 300 {
            continue;
        }

        // Optional branch-creation checkout right before the local commits.
        let branch_start_ts = if cursor > 0 {
            let maybe_branch_checkout = &entries[cursor - 1];
            if maybe_branch_checkout.message.starts_with("checkout: moving from ")
                && maybe_branch_checkout
                    .new_oid
                    .eq_ignore_ascii_case(chain_start_oid)
            {
                Some(maybe_branch_checkout.timestamp)
            } else {
                None
            }
        } else {
            None
        };

        // Watched source tree at merge result must equal the feature branch tip that was built.
        if !is_commit_source_equivalent(repo_dir, feat_tip, &merge_entry.new_oid, watch_paths) {
            continue;
        }

        // Prove the binary was built during this branch session, strictly after the base commit.
        if let Some(bs) = branch_start_ts {
            if binary_mtime < bs - 2 {
                continue;
            }
        }
        if let Some(base_ts) = commit_timestamp_of(repo_dir, effective_base_oid) {
            if binary_mtime <= base_ts {
                continue;
            }
        }

        let max_gap_secs =
            if version_matches == Some(true) && version_bumped_from_base(effective_base_oid) {
                3600
            } else {
                900
            };
        if merge_ts - binary_mtime > max_gap_secs {
            continue;
        }

        return true;
    }

    false
}

#[allow(clippy::too_many_arguments)]
pub fn compute_build_sync_state(
    has_repo: bool,
    has_deploy_target: bool,
    deployed_exists: bool,
    deployed_mtime: Option<i64>,
    build_exists: bool,
    build_mtime: Option<i64>,
    commit_source_equivalent: bool,
    source_mtime: Option<i64>,
    source_dirty_count: usize,
    version_matches: Option<bool>,
    post_build_merge_matched: bool,
) -> BuildSyncState {
    if !has_repo {
        return if deployed_exists || build_exists {
            BuildSyncState::UpToDate
        } else {
            BuildSyncState::Unknown
        };
    }

    if !deployed_exists && !build_exists {
        return BuildSyncState::NotBuilt;
    }

    if has_deploy_target && !deployed_exists && build_exists {
        return BuildSyncState::NotDeployed;
    }

    if let (Some(bm), Some(dm)) = (build_mtime, deployed_mtime) {
        if bm > dm + 2 {
            return BuildSyncState::NotDeployed;
        }
    }

    if version_matches == Some(false) {
        return BuildSyncState::BuildBehind;
    }

    // If watched source files are clean and this exact source tree was already built/deployed,
    // treat as UpToDate even when Cargo incremental caching preserves an older `.exe` mtime.
    if source_dirty_count == 0 && commit_source_equivalent {
        return BuildSyncState::UpToDate;
    }

    let effective_mtime = deployed_mtime.or(build_mtime);
    if let (Some(sm), Some(em)) = (source_mtime, effective_mtime) {
        if sm > em + 2 {
            if source_dirty_count == 0 && post_build_merge_matched {
                return BuildSyncState::UpToDate;
            }
            return BuildSyncState::BuildBehind;
        }
    }

    BuildSyncState::UpToDate
}

pub fn inspect_git_build_info(app: &ManagedApp) -> GitBuildInfo {
    inspect_git_build_info_detailed(app).0
}

/// Inspects Git & build sync info for a Windows app, also returning a verified `HEAD` commit hash
/// whenever an externally built & deployed binary is proven up-to-date and `deployed_commit` can
/// be automatically synced.
pub fn inspect_git_build_info_detailed(app: &ManagedApp) -> (GitBuildInfo, Option<String>) {
    let (deployed_exists, deployed_mtime) = file_mtime_secs(app.deployed_exe.as_deref());
    let (build_exists, build_mtime) = file_mtime_secs(app.build_output_exe.as_deref());
    let has_deploy_target = app
        .deployed_exe
        .as_deref()
        .map(|s| !s.trim().is_empty())
        .unwrap_or(false);

    let Some(repo_str) = app.repo_dir.as_deref().filter(|s| !s.trim().is_empty()) else {
        let sync_state = compute_build_sync_state(
            false,
            has_deploy_target,
            deployed_exists,
            deployed_mtime,
            build_exists,
            build_mtime,
            false,
            None,
            0,
            None,
            false,
        );
        return (
            GitBuildInfo {
                has_repo: false,
                deployed_exe_exists: deployed_exists,
                deployed_mtime,
                build_exe_exists: build_exists,
                build_mtime,
                sync_state,
                ..Default::default()
            },
            None,
        );
    };

    let repo_path = Path::new(repo_str);
    if !repo_path.is_dir() {
        return (
            GitBuildInfo {
                has_repo: false,
                deployed_exe_exists: deployed_exists,
                deployed_mtime,
                build_exe_exists: build_exists,
                build_mtime,
                sync_state: BuildSyncState::Unknown,
                ..Default::default()
            },
            None,
        );
    }

    let project_path = resolve_build_dir(app).unwrap_or(repo_path);
    let version = read_repo_version(project_path);
    let branch = run_git(repo_path, &["rev-parse", "--abbrev-ref", "HEAD"]);
    let commit_full = current_head_commit(repo_path);
    let log_out = run_git(repo_path, &["log", "-1", "--format=%h%n%ct%n%s"]);
    let (commit_short, commit_timestamp, commit_message) = if let Some(raw) = log_out {
        let mut lines = raw.lines();
        let short = lines.next().map(str::to_string);
        let ts = lines.next().and_then(|s| s.trim().parse::<i64>().ok());
        let msg = lines.next().map(str::to_string);
        (short, ts, msg)
    } else {
        (None, None, None)
    };

    let dirty_count = count_dirty_files(repo_path, Some(project_path));
    let watch_paths = tauri_watch_paths(project_path);
    let source_dirty_count = if dirty_count == 0 {
        0
    } else {
        count_dirty_in_paths(repo_path, &watch_paths)
    };

    let remote_url = run_git(repo_path, &["remote", "get-url", "origin"])
        .and_then(|u| normalize_remote_web_url(&u));

    let effective_mtime = deployed_mtime.or(build_mtime);
    let effective_exe_for_ver = if deployed_exists {
        app.deployed_exe.as_deref()
    } else if build_exists {
        app.build_output_exe.as_deref()
    } else {
        None
    };
    let exe_version = effective_exe_for_ver.and_then(|p| read_exe_file_version(Path::new(p)));
    let version_matches = semver_core_matches(exe_version.as_deref(), version.as_deref());

    let mtime_stats = collect_source_mtime_stats(&watch_paths, TAURI_SKIPPED_DIRS, effective_mtime);

    let commit_source_equivalent = if source_dirty_count == 0 {
        match (commit_full.as_deref(), app.deployed_commit.as_deref()) {
            (Some(cur), Some(dep)) => {
                is_commit_source_equivalent(repo_path, dep, cur, &watch_paths)
            }
            _ => false,
        }
    } else {
        false
    };

    let post_build_merge_matched = if source_dirty_count == 0
        && !commit_source_equivalent
        && mtime_stats.newer_count > 0
    {
        match (commit_full.as_deref(), effective_mtime) {
            (Some(head), Some(em)) => is_post_build_git_merge_mtime(
                repo_path,
                head,
                em,
                &mtime_stats,
                &watch_paths,
                version_matches,
                |base_oid| {
                    let base_ver = read_repo_version_at_commit(repo_path, project_path, base_oid);
                    match (base_ver.as_deref(), version.as_deref()) {
                        (Some(bv), Some(cv)) => {
                            semver_core_matches(Some(bv), Some(cv)) == Some(false)
                        }
                        _ => false,
                    }
                },
            ),
            _ => false,
        }
    } else {
        false
    };

    let sync_state = compute_build_sync_state(
        true,
        has_deploy_target,
        deployed_exists,
        deployed_mtime,
        build_exists,
        build_mtime,
        commit_source_equivalent,
        mtime_stats.max_mtime,
        source_dirty_count,
        version_matches,
        post_build_merge_matched,
    );

    let verified_commit = if sync_state == BuildSyncState::UpToDate
        && deployed_exists
        && source_dirty_count == 0
        && version_matches != Some(false)
    {
        commit_full.clone().filter(|head| {
            app.deployed_commit
                .as_deref()
                .map(|dep| !dep.eq_ignore_ascii_case(head))
                .unwrap_or(true)
        })
    } else {
        None
    };

    (
        GitBuildInfo {
            has_repo: true,
            branch,
            commit_short,
            commit_message,
            commit_timestamp,
            dirty_count,
            remote_url,
            version,
            deployed_exe_exists: deployed_exists,
            deployed_mtime,
            build_exe_exists: build_exists,
            build_mtime,
            sync_state,
        },
        verified_commit,
    )
}

pub struct BuildRegistry {
    pub tasks: Mutex<Vec<BuildTaskSummary>>,
    pub running_child_pids: Mutex<HashMap<String, u32>>,
    pub cancelled_tasks: Mutex<HashMap<String, bool>>,
}

impl Default for BuildRegistry {
    fn default() -> Self {
        Self {
            tasks: Mutex::new(Vec::new()),
            running_child_pids: Mutex::new(HashMap::new()),
            cancelled_tasks: Mutex::new(HashMap::new()),
        }
    }
}

impl BuildRegistry {
    pub fn list_tasks(&self) -> Vec<BuildTaskSummary> {
        self.tasks.lock().unwrap().clone()
    }

    pub fn is_app_building(&self, app_id: &str) -> bool {
        self.tasks.lock().unwrap().iter().any(|t| {
            t.app_id == app_id
                && matches!(
                    t.stage,
                    BuildStage::Queued
                        | BuildStage::Stopping
                        | BuildStage::Building
                        | BuildStage::Deploying
                        | BuildStage::Installing
                        | BuildStage::Restarting
                )
        })
    }

    pub fn insert_task(&self, task: BuildTaskSummary) {
        let mut guard = self.tasks.lock().unwrap();
        guard.insert(0, task);
        if guard.len() > 20 {
            guard.truncate(20);
        }
    }

    pub fn update_stage(&self, task_id: &str, stage: BuildStage, error: Option<String>) {
        let mut guard = self.tasks.lock().unwrap();
        if let Some(t) = guard.iter_mut().find(|t| t.task_id == task_id) {
            t.stage = stage;
            if let Some(err) = error {
                t.error = Some(err);
            }
            if matches!(
                stage,
                BuildStage::Succeeded | BuildStage::Failed | BuildStage::Cancelled
            ) {
                t.finished_at = Some(chrono::Utc::now().timestamp());
            }
        }
    }

    pub fn append_log(&self, task_id: &str, line: String) {
        let mut guard = self.tasks.lock().unwrap();
        if let Some(t) = guard.iter_mut().find(|t| t.task_id == task_id) {
            t.logs.push(line);
            if t.logs.len() > 1500 {
                let excess = t.logs.len() - 1500;
                t.logs.drain(0..excess);
            }
        }
    }

    pub fn set_child_pid(&self, task_id: &str, pid: Option<u32>) {
        let mut guard = self.running_child_pids.lock().unwrap();
        if let Some(p) = pid {
            guard.insert(task_id.to_string(), p);
        } else {
            guard.remove(task_id);
        }
    }

    pub fn is_cancelled(&self, task_id: &str) -> bool {
        self.cancelled_tasks
            .lock()
            .unwrap()
            .get(task_id)
            .copied()
            .unwrap_or(false)
    }

    pub fn cancel_task(&self, task_id: &str) -> Result<(), String> {
        self.cancelled_tasks
            .lock()
            .unwrap()
            .insert(task_id.to_string(), true);

        let pid = self.running_child_pids.lock().unwrap().get(task_id).copied();
        if let Some(pid) = pid {
            kill_process_tree(pid);
        }
        Ok(())
    }
}

pub fn kill_process_tree(pid: u32) {
    #[cfg(windows)]
    {
        let mut cmd = Command::new("taskkill");
        cmd.args(["/T", "/F", "/PID", &pid.to_string()])
            .creation_flags(CREATE_NO_WINDOW);
        let _ = cmd.output();
    }
    #[cfg(not(windows))]
    {
        let _ = pid;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn computes_build_sync_states_accurately() {
        assert_eq!(
            compute_build_sync_state(true, true, false, None, false, None, false, Some(100), 0, None, false),
            BuildSyncState::NotBuilt
        );
        assert_eq!(
            compute_build_sync_state(true, true, false, None, true, Some(200), false, Some(100), 0, None, false),
            BuildSyncState::NotDeployed
        );
        assert_eq!(
            compute_build_sync_state(true, true, true, Some(150), true, Some(200), false, Some(100), 0, None, false),
            BuildSyncState::NotDeployed
        );
        // Dirty working tree whose changes are ALREADY built & deployed -> UpToDate (git dirty shown separately)
        assert_eq!(
            compute_build_sync_state(true, true, true, Some(200), true, Some(200), true, Some(100), 2, Some(true), false),
            BuildSyncState::UpToDate
        );
        // Dirty working tree with source edited AFTER deployed exe -> BuildBehind even if commit matches
        assert_eq!(
            compute_build_sync_state(true, true, true, Some(200), true, Some(200), true, Some(250), 2, Some(true), false),
            BuildSyncState::BuildBehind
        );
        // Same deployed source tree overrides stale exe mtime (Cargo Fresh cache case) when source is clean
        assert_eq!(
            compute_build_sync_state(true, true, true, Some(100), true, Some(100), true, Some(200), 0, Some(true), false),
            BuildSyncState::UpToDate
        );
        // Binary version mismatch forces BuildBehind even if mtime or commit matches
        assert_eq!(
            compute_build_sync_state(true, true, true, Some(200), true, Some(200), true, Some(100), 0, Some(false), true),
            BuildSyncState::BuildBehind
        );
        // Post-build git merge mtime artifact resolves to UpToDate when source is clean & version matches
        assert_eq!(
            compute_build_sync_state(true, true, true, Some(100), true, Some(100), false, Some(200), 0, Some(true), true),
            BuildSyncState::UpToDate
        );
        // Source modified after exe without matching deployed commit or post-build merge -> BuildBehind
        assert_eq!(
            compute_build_sync_state(true, true, true, Some(100), true, Some(100), false, Some(200), 0, Some(true), false),
            BuildSyncState::BuildBehind
        );
        // Source older than exe (build first, commit later) -> UpToDate
        assert_eq!(
            compute_build_sync_state(true, true, true, Some(200), true, Some(200), false, Some(100), 0, Some(true), false),
            BuildSyncState::UpToDate
        );
    }

    #[test]
    fn parses_reflog_and_semver_core() {
        let line = "f9d57bfde8f81cf8a87af9769ddb370cabe7483e 50ed4be1f7672ed837905544ef29875ae54699fa Heng Dev <dev@example.com> 1798174682 +0800\tmerge feat/in-app-update: Merge made by the 'ort' strategy.";
        let parsed = parse_reflog_line(line).unwrap();
        assert_eq!(parsed.old_oid, "f9d57bfde8f81cf8a87af9769ddb370cabe7483e");
        assert_eq!(parsed.new_oid, "50ed4be1f7672ed837905544ef29875ae54699fa");
        assert_eq!(parsed.timestamp, 1798174682);
        assert!(parsed.message.starts_with("merge feat/in-app-update"));

        assert_eq!(semver_core_matches(Some("1.1.0"), Some("1.1.0")), Some(true));
        assert_eq!(semver_core_matches(Some("1.1.0.0"), Some("v1.1.0")), Some(true));
        assert_eq!(semver_core_matches(Some("1.0.1"), Some("1.1.0")), Some(false));
        assert_eq!(semver_core_matches(Some("0.0.0"), Some("1.1.0")), None);
        assert_eq!(semver_core_matches(None, Some("1.1.0")), None);
    }

    #[test]
    fn post_build_branch_merge_resolves_up_to_date_and_rejects_unbuilt_changes() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();

        let git_with_date = |args: &[&str], epoch: i64| {
            let date = format!("{epoch} +0800");
            let mut cmd = Command::new("git");
            cmd.arg("-C")
                .arg(root)
                .args(args)
                .env("GIT_AUTHOR_DATE", &date)
                .env("GIT_COMMITTER_DATE", &date);
            #[cfg(windows)]
            cmd.creation_flags(CREATE_NO_WINDOW);
            let out = cmd.output().unwrap();
            assert!(
                out.status.success(),
                "git {args:?} failed: {}",
                String::from_utf8_lossy(&out.stderr)
            );
        };

        git_with_date(&["init", "-b", "dev"], 1_700_000_000);
        assert!(run_git_raw(root, &["config", "user.email", "test@example.com"]).is_ok());
        assert!(run_git_raw(root, &["config", "user.name", "Tester"]).is_ok());

        fs::create_dir_all(root.join("src")).unwrap();
        fs::create_dir_all(root.join("src-tauri")).unwrap();
        fs::write(root.join("src").join("App.tsx"), "export const v = 1;").unwrap();
        fs::write(
            root.join("src-tauri").join("tauri.conf.json"),
            r#"{"version":"1.0.0"}"#,
        )
        .unwrap();
        fs::write(root.join("README.md"), "# Demo\n").unwrap();
        git_with_date(&["add", "-A"], 1_700_000_000);
        git_with_date(&["commit", "-m", "init"], 1_700_000_000);

        // Start a feature branch, edit source, "build" binary BEFORE committing & merging.
        assert!(run_git_raw(root, &["checkout", "-b", "feat/demo"]).is_ok());
        let branch_start = chrono::Utc::now().timestamp();
        fs::write(root.join("src").join("App.tsx"), "export const v = 2;").unwrap();
        fs::write(
            root.join("src-tauri").join("tauri.conf.json"),
            r#"{"version":"1.1.0"}"#,
        )
        .unwrap();

        // Simulate binary built right now (between branch_start and the upcoming merge).
        let bin_mtime = branch_start + 1;
        std::thread::sleep(std::time::Duration::from_secs(4));

        // Commit on feature branch, switch to dev, and merge (--no-ff) -> rewrites file mtimes to NOW!
        assert!(run_git_raw(root, &["add", "-A"]).is_ok());
        assert!(run_git_raw(root, &["commit", "-m", "feat: v1.1.0"]).is_ok());
        assert!(run_git_raw(root, &["checkout", "dev"]).is_ok());
        assert!(run_git_raw(root, &["merge", "--no-ff", "feat/demo", "-m", "merge feat/demo"]).is_ok());

        let watch_paths = tauri_watch_paths(root);
        let head = current_head_commit(root).unwrap();
        let stats = collect_source_mtime_stats(&watch_paths, TAURI_SKIPPED_DIRS, Some(bin_mtime));
        assert!(stats.newer_count >= 2, "merge must bump mtime past bin_mtime");

        // 1) Genuine post-build merge -> recognized as UpToDate!
        assert!(is_post_build_git_merge_mtime(
            root,
            &head,
            bin_mtime,
            &stats,
            &watch_paths,
            Some(true),
            |_| true,
        ));

        // 2) Version mismatch -> MUST be rejected (BuildBehind)!
        assert!(!is_post_build_git_merge_mtime(
            root,
            &head,
            bin_mtime,
            &stats,
            &watch_paths,
            Some(false),
            |_| true,
        ));

        // 3) Ancient binary built before base commit -> MUST be rejected (BuildBehind)!
        let ancient_bin_mtime = 1_699_999_000;
        let ancient_stats =
            collect_source_mtime_stats(&watch_paths, TAURI_SKIPPED_DIRS, Some(ancient_bin_mtime));
        assert!(!is_post_build_git_merge_mtime(
            root,
            &head,
            ancient_bin_mtime,
            &ancient_stats,
            &watch_paths,
            Some(true),
            |_| true,
        ));

        // 4) Untracked non-source dir (e.g. .workbuddy) must NOT mark watched sources dirty or block mark.
        fs::create_dir_all(root.join(".workbuddy")).unwrap();
        fs::write(root.join(".workbuddy").join("state.json"), "{}").unwrap();
        assert_eq!(count_dirty_in_paths(root, &watch_paths), 0);
        assert!(resolve_clean_head_for_mark_paths(root, None, &watch_paths).is_ok());
        let _ = fs::remove_dir_all(root.join(".workbuddy"));

        // 5) Subsequent docs-only commit on dev must NOT invalidate the verified post-build merge!
        fs::write(root.join("README.md"), "# Demo v1.1.0\n").unwrap();
        assert!(run_git_raw(root, &["add", "README.md"]).is_ok());
        assert!(run_git_raw(root, &["commit", "-m", "docs: update README"]).is_ok());
        let head_after_docs = current_head_commit(root).unwrap();
        assert!(is_commit_source_equivalent(root, &head, &head_after_docs, &watch_paths));
        assert!(is_post_build_git_merge_mtime(
            root,
            &head_after_docs,
            bin_mtime,
            &stats,
            &watch_paths,
            Some(true),
            |_| true,
        ));

        // 5b) Immediate release merge (dev -> main -> checkout dev) right after feat -> dev merge
        // rewrites file mtimes to the main merge timestamp, yet must still resolve as UpToDate.
        assert!(run_git_raw(root, &["branch", "main", "HEAD~2"]).is_ok());
        assert!(run_git_raw(root, &["checkout", "main"]).is_ok());
        assert!(run_git_raw(root, &["merge", "--no-ff", "dev", "-m", "merge dev into main"]).is_ok());
        assert!(run_git_raw(root, &["checkout", "dev"]).is_ok());
        let stats_after_main_merge =
            collect_source_mtime_stats(&watch_paths, TAURI_SKIPPED_DIRS, Some(bin_mtime));
        assert!(is_post_build_git_merge_mtime(
            root,
            &head_after_docs,
            bin_mtime,
            &stats_after_main_merge,
            &watch_paths,
            Some(true),
            |_| true,
        ));

        // 6) Real source commit after merge WITHOUT rebuilding -> MUST return false (BuildBehind)!
        fs::write(root.join("src").join("App.tsx"), "export const v = 3;").unwrap();
        assert!(run_git_raw(root, &["add", "src/App.tsx"]).is_ok());
        assert!(run_git_raw(root, &["commit", "-m", "fix: unbuilt edit"]).is_ok());
        let head_unbuilt = current_head_commit(root).unwrap();
        assert!(!is_commit_source_equivalent(root, &head, &head_unbuilt, &watch_paths));
        let stats_unbuilt =
            collect_source_mtime_stats(&watch_paths, TAURI_SKIPPED_DIRS, Some(bin_mtime));
        assert!(!is_post_build_git_merge_mtime(
            root,
            &head_unbuilt,
            bin_mtime,
            &stats_unbuilt,
            &watch_paths,
            Some(true),
            |_| false,
        ));
    }

    #[test]
    fn parses_git_porcelain_lines() {
        assert_eq!(
            parse_porcelain_line(" M src/App.tsx"),
            Some(GitChangedFile {
                path: "src/App.tsx".to_string(),
                status: "M".to_string()
            })
        );
        assert_eq!(
            parse_porcelain_line("?? src/vite-env.d.ts"),
            Some(GitChangedFile {
                path: "src/vite-env.d.ts".to_string(),
                status: "??".to_string()
            })
        );
        assert_eq!(
            parse_porcelain_line("R  old.ts -> new.ts"),
            Some(GitChangedFile {
                path: "old.ts -> new.ts".to_string(),
                status: "R".to_string()
            })
        );
        assert_eq!(
            parse_porcelain_line(" D deleted.png"),
            Some(GitChangedFile {
                path: "deleted.png".to_string(),
                status: "D".to_string()
            })
        );
    }

    #[test]
    fn normalizes_github_remotes() {
        assert_eq!(
            normalize_remote_web_url("https://github.com/heng0426/GlaRelay.git").as_deref(),
            Some("https://github.com/heng0426/GlaRelay")
        );
        assert_eq!(
            normalize_remote_web_url("git@github.com:heng0426/Agent_Rules.git").as_deref(),
            Some("https://github.com/heng0426/Agent_Rules")
        );
    }

    #[test]
    fn inspects_real_sibling_git_repo_if_present() {
        let ws = Path::new(r"E:\Code\GitHub");
        if !ws.join("GlaRelay").is_dir() {
            return;
        }
        let heng = crate::paths::resolve_heng_doc_root().unwrap();
        let found = crate::discovery::discover_tauri_apps(ws, Path::new(r"D:\Tools\HengApps"), &heng);
        let gr = found.into_iter().find(|a| a.id == "tauri:GlaRelay").unwrap();
        let info = inspect_git_build_info(&gr);
        assert!(info.has_repo);
        assert!(info.branch.is_some());
        assert!(info.commit_short.is_some());
        assert!(info.version.is_some());
        assert_eq!(
            info.remote_url.as_deref(),
            Some("https://github.com/heng0426/GlaRelay")
        );
        // Once deployed_commit matches HEAD (e.g. after deploy / Cargo Fresh build), must resolve to UpToDate
        let mut deployed_gr = gr;
        deployed_gr.deployed_commit = current_head_commit(&ws.join("GlaRelay"));
        if deployed_gr
            .deployed_exe
            .as_deref()
            .map(|p| Path::new(p).is_file())
            .unwrap_or(false)
        {
            let after_deploy = inspect_git_build_info(&deployed_gr);
            assert_eq!(after_deploy.sync_state, BuildSyncState::UpToDate);
        }

        if ws.join("Muse_Helm").join("windows").join("src-tauri").join("tauri.conf.json").is_file() {
            let found = crate::discovery::discover_tauri_apps(ws, Path::new(r"D:\Tools\HengApps"), &heng);
            let mh = found.into_iter().find(|a| a.id == "tauri:Muse_Helm").unwrap();
            let mh_info = inspect_git_build_info(&mh);
            assert!(mh_info.has_repo);
            assert!(mh_info.branch.is_some());
            assert!(mh_info.version.is_some());
        }
    }

    #[test]
    fn resolve_clean_head_rejects_dirty_and_accepts_clean_repo() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        assert!(run_git_raw(root, &["init"]).is_ok());
        assert!(run_git_raw(root, &["config", "user.email", "test@example.com"]).is_ok());
        assert!(run_git_raw(root, &["config", "user.name", "Tester"]).is_ok());
        fs::create_dir_all(root.join("windows")).unwrap();
        fs::create_dir_all(root.join("android")).unwrap();
        fs::write(root.join("windows").join("app.ts"), "v1").unwrap();
        fs::write(root.join("android").join("Main.kt"), "v1").unwrap();
        assert!(run_git_raw(root, &["add", "-A"]).is_ok());
        assert!(run_git_raw(root, &["commit", "-m", "init"]).is_ok());

        let clean_head = resolve_clean_head_for_mark(root, None).unwrap();
        assert!(!clean_head.is_empty());

        // Dirtying android/ only should NOT block windows/ or mark windows/ dirty.
        fs::write(root.join("android").join("Main.kt"), "v2").unwrap();
        assert_eq!(count_dirty_files(root, Some(&root.join("windows"))), 0);
        assert_eq!(count_dirty_files(root, Some(&root.join("android"))), 1);
        assert!(resolve_clean_head_for_mark(root, Some(&root.join("windows"))).is_ok());
        let err = resolve_clean_head_for_mark(root, Some(&root.join("android"))).unwrap_err();
        assert!(err.contains("未提交改动"));
    }
}
