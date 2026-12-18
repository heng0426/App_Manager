use crate::discovery::resolve_build_dir;
use crate::models::{
    BuildStage, BuildSyncState, BuildTaskSummary, GitBuildInfo, GitChangedFile, GitRepoStatus,
    ManagedApp,
};
use std::collections::HashMap;
use std::fs;
use std::path::Path;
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
    if !repo_dir.is_dir() {
        return Err("源码仓库目录不存在".to_string());
    }
    if count_dirty_files(repo_dir, scope_dir) > 0 {
        return Err("当前端目录存在未提交改动，请先提交后再标记为最新".to_string());
    }
    current_head_commit(repo_dir)
        .filter(|s| !s.is_empty())
        .ok_or_else(|| "无法读取当前 Git 提交".to_string())
}

fn max_mtime_in_path(path: &Path, latest: &mut Option<i64>) {
    if !path.exists() {
        return;
    }
    if path.is_file() {
        if let Ok(m) = fs::metadata(path)
            .and_then(|meta| meta.modified())
            .and_then(|t| t.duration_since(UNIX_EPOCH).map_err(std::io::Error::other))
        {
            let secs = m.as_secs() as i64;
            *latest = Some(latest.map_or(secs, |prev| prev.max(secs)));
        }
        return;
    }
    if !path.is_dir() {
        return;
    }
    let mut stack = vec![path.to_path_buf()];
    while let Some(curr) = stack.pop() {
        let Ok(rd) = fs::read_dir(&curr) else {
            continue;
        };
        for entry in rd.flatten() {
            let p = entry.path();
            if let Some(name) = p.file_name().and_then(|n| n.to_str()) {
                if matches!(
                    name,
                    ".git" | "node_modules" | "dist" | "target" | "bin" | "obj" | "build" | "docs" | "gen"
                ) {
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
                        let secs = dur.as_secs() as i64;
                        *latest = Some(latest.map_or(secs, |prev| prev.max(secs)));
                    }
                }
            }
        }
    }
}

/// Returns the latest modification timestamp among source and build-manifest files in `repo_dir`.
/// Unlike `git commit` timestamp, this does not falsely trigger "待重编" when a developer builds
/// and verifies an `.exe` first and then runs `git commit` afterwards.
pub fn latest_source_mtime(repo_dir: &Path) -> Option<i64> {
    let mut latest: Option<i64> = None;
    let tauri_paths = [
        repo_dir.join("src"),
        repo_dir.join("src-tauri").join("src"),
        repo_dir.join("src-tauri").join("capabilities"),
        repo_dir.join("src-tauri").join("icons"),
        repo_dir.join("src-tauri").join("Cargo.toml"),
        repo_dir.join("src-tauri").join("tauri.conf.json"),
        repo_dir.join("src-tauri").join("build.rs"),
        repo_dir.join("package.json"),
        repo_dir.join("index.html"),
        repo_dir.join("vite.config.ts"),
        repo_dir.join("tsconfig.json"),
    ];
    let has_tauri_layout = repo_dir.join("src-tauri").join("tauri.conf.json").is_file();
    if has_tauri_layout {
        for p in &tauri_paths {
            max_mtime_in_path(p, &mut latest);
        }
    } else {
        max_mtime_in_path(repo_dir, &mut latest);
    }
    latest
}

pub fn compute_build_sync_state(
    has_repo: bool,
    has_deploy_target: bool,
    deployed_exists: bool,
    deployed_mtime: Option<i64>,
    build_exists: bool,
    build_mtime: Option<i64>,
    commit_full: Option<&str>,
    deployed_commit: Option<&str>,
    source_mtime: Option<i64>,
    dirty_count: usize,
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

    // If the working tree is clean and this exact commit was already built/deployed via App Manager,
    // treat as UpToDate even when Cargo incremental caching preserves an older `.exe` mtime.
    if dirty_count == 0 {
        if let (Some(cur), Some(dep)) = (commit_full, deployed_commit) {
            if !cur.is_empty() && cur.eq_ignore_ascii_case(dep) {
                return BuildSyncState::UpToDate;
            }
        }
    }

    let effective_mtime = deployed_mtime.or(build_mtime);
    if let (Some(sm), Some(em)) = (source_mtime, effective_mtime) {
        if sm > em + 2 {
            return BuildSyncState::BuildBehind;
        }
    }

    BuildSyncState::UpToDate
}

pub fn inspect_git_build_info(app: &ManagedApp) -> GitBuildInfo {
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
            None,
            app.deployed_commit.as_deref(),
            None,
            0,
        );
        return GitBuildInfo {
            has_repo: false,
            deployed_exe_exists: deployed_exists,
            deployed_mtime,
            build_exe_exists: build_exists,
            build_mtime,
            sync_state,
            ..Default::default()
        };
    };

    let repo_path = Path::new(repo_str);
    if !repo_path.is_dir() {
        return GitBuildInfo {
            has_repo: false,
            deployed_exe_exists: deployed_exists,
            deployed_mtime,
            build_exe_exists: build_exists,
            build_mtime,
            sync_state: BuildSyncState::Unknown,
            ..Default::default()
        };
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

    let remote_url = run_git(repo_path, &["remote", "get-url", "origin"])
        .and_then(|u| normalize_remote_web_url(&u));

    let source_mtime = latest_source_mtime(project_path);

    let sync_state = compute_build_sync_state(
        true,
        has_deploy_target,
        deployed_exists,
        deployed_mtime,
        build_exists,
        build_mtime,
        commit_full.as_deref(),
        app.deployed_commit.as_deref(),
        source_mtime,
        dirty_count,
    );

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
    }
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
            compute_build_sync_state(true, true, false, None, false, None, Some("abc"), None, Some(100), 0),
            BuildSyncState::NotBuilt
        );
        assert_eq!(
            compute_build_sync_state(true, true, false, None, true, Some(200), Some("abc"), None, Some(100), 0),
            BuildSyncState::NotDeployed
        );
        assert_eq!(
            compute_build_sync_state(true, true, true, Some(150), true, Some(200), Some("abc"), None, Some(100), 0),
            BuildSyncState::NotDeployed
        );
        // Dirty working tree whose changes are ALREADY built & deployed -> UpToDate (git dirty shown separately)
        assert_eq!(
            compute_build_sync_state(true, true, true, Some(200), true, Some(200), Some("abc"), Some("abc"), Some(100), 2),
            BuildSyncState::UpToDate
        );
        // Dirty working tree with source edited AFTER deployed exe -> BuildBehind even if HEAD == deployed_commit
        assert_eq!(
            compute_build_sync_state(true, true, true, Some(200), true, Some(200), Some("abc"), Some("abc"), Some(250), 2),
            BuildSyncState::BuildBehind
        );
        // Same deployed commit overrides stale exe mtime (Cargo Fresh cache case) when working tree is clean
        assert_eq!(
            compute_build_sync_state(true, true, true, Some(100), true, Some(100), Some("abc"), Some("abc"), Some(200), 0),
            BuildSyncState::UpToDate
        );
        // Source modified after exe without matching deployed commit -> BuildBehind
        assert_eq!(
            compute_build_sync_state(true, true, true, Some(100), true, Some(100), Some("def"), Some("abc"), Some(200), 0),
            BuildSyncState::BuildBehind
        );
        // Source older than exe (build first, commit later) -> UpToDate
        assert_eq!(
            compute_build_sync_state(true, true, true, Some(200), true, Some(200), Some("def"), None, Some(100), 0),
            BuildSyncState::UpToDate
        );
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
