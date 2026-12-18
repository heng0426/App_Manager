use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub enum ThemeMode {
    Light,
    Dark,
    #[default]
    System,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub enum CloseBehavior {
    #[default]
    MinimizeToTray,
    Exit,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub enum AppSourceKind {
    #[default]
    DiscoveredTauri,
    Manual,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub enum RunState {
    #[default]
    Stopped,
    RunningForeground,
    RunningTray,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub enum BuildSyncState {
    UpToDate,
    BuildBehind,
    NotDeployed,
    NotBuilt,
    #[default]
    Unknown,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub enum ProbeKind {
    #[default]
    None,
    Tcp,
    GlaRelayDynamic,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ServiceProbeConfig {
    pub kind: ProbeKind,
    pub host: String,
    pub port: Option<u16>,
    pub label: Option<String>,
}

impl Default for ServiceProbeConfig {
    fn default() -> Self {
        Self {
            kind: ProbeKind::None,
            host: "127.0.0.1".to_string(),
            port: None,
            label: None,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct ServiceProbeStatus {
    pub configured: bool,
    pub online: bool,
    pub port: Option<u16>,
    pub label: String,
    pub latency_ms: Option<u64>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ManagedApp {
    pub id: String,
    pub name: String,
    pub source_kind: AppSourceKind,
    pub repo_dir: Option<String>,
    #[serde(default)]
    pub build_dir: Option<String>,
    pub build_output_exe: Option<String>,
    pub deployed_exe: Option<String>,
    #[serde(default)]
    pub deployed_commit: Option<String>,
    pub custom_exe: Option<String>,
    pub build_command: Option<String>,
    #[serde(default)]
    pub launch_args: Vec<String>,
    #[serde(default)]
    pub silent_args: Vec<String>,
    pub working_dir: Option<String>,
    #[serde(default)]
    pub tray_resident: bool,
    pub heng_doc_dir_name: Option<String>,
    pub source_icon_path: Option<String>,
    #[serde(default)]
    pub probe: ServiceProbeConfig,
    #[serde(default)]
    pub hidden: bool,
    #[serde(default)]
    pub order: i32,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppGroup {
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub app_ids: Vec<String>,
    #[serde(default)]
    pub launch_silent: bool,
    #[serde(default = "default_group_color")]
    pub color: String,
}

fn default_group_color() -> String {
    "#0A84FF".to_string()
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppSettings {
    pub workspace_root: String,
    pub deploy_root: String,
    #[serde(default)]
    pub theme: ThemeMode,
    #[serde(default)]
    pub close_behavior: CloseBehavior,
    #[serde(default = "default_hotkey")]
    pub global_hotkey: String,
    #[serde(default)]
    pub autostart_enabled: bool,
    #[serde(default = "default_view_mode")]
    pub view_mode: String,
}

fn default_hotkey() -> String {
    "Alt+Space".to_string()
}

fn default_view_mode() -> String {
    "grid".to_string()
}

impl Default for AppSettings {
    fn default() -> Self {
        Self {
            workspace_root: crate::paths::default_workspace_root(),
            deploy_root: crate::paths::DEFAULT_DEPLOY_ROOT.to_string(),
            theme: ThemeMode::System,
            close_behavior: CloseBehavior::MinimizeToTray,
            global_hotkey: default_hotkey(),
            autostart_enabled: false,
            view_mode: default_view_mode(),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppConfig {
    pub schema_version: u32,
    #[serde(default)]
    pub settings: AppSettings,
    #[serde(default)]
    pub apps: Vec<ManagedApp>,
    #[serde(default)]
    pub groups: Vec<AppGroup>,
}

impl Default for AppConfig {
    fn default() -> Self {
        Self {
            schema_version: 1,
            settings: AppSettings::default(),
            apps: Vec::new(),
            groups: Vec::new(),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct RuntimeInfo {
    pub state: RunState,
    pub pids: Vec<u32>,
    pub memory_bytes: u64,
    pub uptime_secs: Option<u64>,
    pub running_exe_path: Option<String>,
    pub running_from_non_deployed: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct GitBuildInfo {
    pub has_repo: bool,
    pub branch: Option<String>,
    pub commit_short: Option<String>,
    pub commit_message: Option<String>,
    pub commit_timestamp: Option<i64>,
    pub dirty_count: usize,
    pub remote_url: Option<String>,
    pub version: Option<String>,
    pub deployed_exe_exists: bool,
    pub deployed_mtime: Option<i64>,
    pub build_exe_exists: bool,
    pub build_mtime: Option<i64>,
    pub sync_state: BuildSyncState,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HengDocSummary {
    pub dir_name: String,
    pub full_path: String,
    pub exists: bool,
    pub file_count: usize,
    pub total_bytes: u64,
    pub modified_at: Option<i64>,
    pub app_id: Option<String>,
    pub app_name: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ManagedAppView {
    pub app: ManagedApp,
    pub effective_exe_path: Option<String>,
    pub icon_data_url: Option<String>,
    pub runtime: RuntimeInfo,
    pub git_build: GitBuildInfo,
    pub probe_status: ServiceProbeStatus,
    pub autostart_enabled: bool,
    pub autostart_entry_name: Option<String>,
    pub heng_doc: Option<HengDocSummary>,
    pub is_building: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct QuickImportCandidate {
    pub name: String,
    pub exe_path: String,
    pub repo_dir: Option<String>,
    pub tray_resident: bool,
    pub silent_args: Vec<String>,
    pub already_added: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum BuildStage {
    Queued,
    Stopping,
    Building,
    Deploying,
    Restarting,
    Succeeded,
    Failed,
    Cancelled,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BuildTaskSummary {
    pub task_id: String,
    pub app_id: String,
    pub app_name: String,
    pub stage: BuildStage,
    pub started_at: i64,
    pub finished_at: Option<i64>,
    pub was_running: bool,
    pub error: Option<String>,
    pub logs: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BuildLogEvent {
    pub task_id: String,
    pub app_id: String,
    pub stage: BuildStage,
    pub line: Option<String>,
    pub error: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DashboardSnapshot {
    pub app_version: String,
    pub settings: AppSettings,
    pub apps: Vec<ManagedAppView>,
    pub groups: Vec<AppGroup>,
    pub hotkey_conflict: Option<String>,
    pub active_builds: Vec<BuildTaskSummary>,
    pub self_data_dir: String,
    pub heng_doc_root: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ManualAppInput {
    pub name: String,
    pub exe_path: String,
    pub repo_dir: Option<String>,
    #[serde(default)]
    pub launch_args: Vec<String>,
    #[serde(default)]
    pub silent_args: Vec<String>,
    pub working_dir: Option<String>,
    #[serde(default)]
    pub tray_resident: bool,
    pub heng_doc_dir_name: Option<String>,
    #[serde(default)]
    pub probe: ServiceProbeConfig,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateAppInput {
    pub id: String,
    pub name: String,
    pub custom_exe: Option<String>,
    pub deployed_exe: Option<String>,
    pub repo_dir: Option<String>,
    pub build_command: Option<String>,
    pub launch_args: Vec<String>,
    pub silent_args: Vec<String>,
    pub working_dir: Option<String>,
    pub tray_resident: bool,
    pub heng_doc_dir_name: Option<String>,
    pub probe: ServiceProbeConfig,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupManifestEntry {
    pub dir_name: String,
    pub file_count: usize,
    pub total_bytes: u64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupManifest {
    pub format_version: u32,
    pub created_at: String,
    pub include_internal_backups: bool,
    pub entries: Vec<BackupManifestEntry>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupRunningConflict {
    pub dir_name: String,
    pub app_id: String,
    pub app_name: String,
    pub pids: Vec<u32>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupInspectResult {
    pub zip_path: String,
    pub created_at: Option<String>,
    pub entries: Vec<BackupManifestEntry>,
    pub running_conflicts: Vec<BackupRunningConflict>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupExportResult {
    pub zip_path: String,
    pub dir_count: usize,
    pub file_count: usize,
    pub total_bytes: u64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RestoreResult {
    pub restored_dirs: Vec<String>,
    pub restored_files: usize,
    pub safety_snapshot_path: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BatchActionReport {
    pub succeeded: Vec<String>,
    pub failed: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GitChangedFile {
    pub path: String,
    pub status: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GitRepoStatus {
    pub branch: Option<String>,
    pub has_remote: bool,
    pub ahead_count: usize,
    pub files: Vec<GitChangedFile>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GitCommitResult {
    pub commit_short: String,
    pub pushed: bool,
    pub push_error: Option<String>,
    pub snapshot: DashboardSnapshot,
}
