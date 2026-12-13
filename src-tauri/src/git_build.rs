use crate::models::{BuildStage, BuildSyncState, BuildTaskSummary, GitBuildInfo, ManagedApp};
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

pub fn compute_build_sync_state(
    has_repo: bool,
    has_deploy_target: bool,
    deployed_exists: bool,
    deployed_mtime: Option<i64>,
    build_exists: bool,
    build_mtime: Option<i64>,
    commit_timestamp: Option<i64>,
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

    let effective_mtime = deployed_mtime.or(build_mtime);
    if dirty_count > 0 {
        return BuildSyncState::WorkingTreeDirty;
    }
    if let (Some(ct), Some(em)) = (commit_timestamp, effective_mtime) {
        if ct > em + 2 {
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

    let version = read_repo_version(repo_path);
    let branch = run_git(repo_path, &["rev-parse", "--abbrev-ref", "HEAD"]);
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

    let dirty_count = run_git(repo_path, &["status", "--porcelain"])
        .map(|s| s.lines().filter(|l| !l.trim().is_empty()).count())
        .unwrap_or(0);

    let remote_url = run_git(repo_path, &["remote", "get-url", "origin"])
        .and_then(|u| normalize_remote_web_url(&u));

    let sync_state = compute_build_sync_state(
        true,
        has_deploy_target,
        deployed_exists,
        deployed_mtime,
        build_exists,
        build_mtime,
        commit_timestamp,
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
            compute_build_sync_state(true, true, false, None, false, None, Some(100), 0),
            BuildSyncState::NotBuilt
        );
        assert_eq!(
            compute_build_sync_state(true, true, false, None, true, Some(200), Some(100), 0),
            BuildSyncState::NotDeployed
        );
        assert_eq!(
            compute_build_sync_state(true, true, true, Some(150), true, Some(200), Some(100), 0),
            BuildSyncState::NotDeployed
        );
        assert_eq!(
            compute_build_sync_state(true, true, true, Some(200), true, Some(200), Some(100), 2),
            BuildSyncState::WorkingTreeDirty
        );
        assert_eq!(
            compute_build_sync_state(true, true, true, Some(100), true, Some(100), Some(200), 0),
            BuildSyncState::BuildBehind
        );
        assert_eq!(
            compute_build_sync_state(true, true, true, Some(200), true, Some(200), Some(100), 0),
            BuildSyncState::UpToDate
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
        assert_eq!(info.version.as_deref(), Some("1.0.0"));
        assert_eq!(
            info.remote_url.as_deref(),
            Some("https://github.com/heng0426/GlaRelay")
        );
    }
}
