use crate::paths::default_oss_tools_root;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub enum OssInstallKind {
    Inno,
    Nsis,
    Msi,
    Msix,
    PortableDir,
    PortableSingle,
    #[default]
    Unknown,
}

impl OssInstallKind {
    pub fn is_installer(self) -> bool {
        matches!(self, Self::Inno | Self::Nsis | Self::Msi)
    }

    pub fn is_portable(self) -> bool {
        matches!(self, Self::PortableDir | Self::PortableSingle)
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub enum OssUpdateState {
    UpToDate,
    UpdateAvailable,
    Skipped,
    NotInstalled,
    #[default]
    Unknown,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub enum OssAuthSource {
    ManualPat,
    GhCli,
    #[default]
    Anonymous,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum OssTaskKind {
    Install,
    Update,
    WingetUpdate,
    Uninstall,
    BatchInstall,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum OssTaskStage {
    Queued,
    Downloading,
    Extracting,
    Stopping,
    Installing,
    Replacing,
    Uninstalling,
    Verifying,
    Succeeded,
    Failed,
    Cancelled,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OssSettings {
    #[serde(default = "default_scan_dirs")]
    pub scan_dirs: Vec<String>,
    #[serde(default = "default_oss_tools_root")]
    pub default_install_root: String,
    #[serde(default = "default_true")]
    pub exclude_dev_toolchains: bool,
    #[serde(default = "default_true")]
    pub auto_check_updates: bool,
    #[serde(default)]
    pub last_auto_check_at: i64,
    #[serde(default)]
    pub last_full_scan_at: i64,
    #[serde(default)]
    pub github_pat_encrypted: String,
}

fn default_scan_dirs() -> Vec<String> {
    vec![default_oss_tools_root()]
}

fn default_true() -> bool {
    true
}

impl Default for OssSettings {
    fn default() -> Self {
        Self {
            scan_dirs: default_scan_dirs(),
            default_install_root: default_oss_tools_root(),
            exclude_dev_toolchains: true,
            auto_check_updates: true,
            last_auto_check_at: 0,
            last_full_scan_at: 0,
            github_pat_encrypted: String::new(),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OssSettingsView {
    pub scan_dirs: Vec<String>,
    pub default_install_root: String,
    pub exclude_dev_toolchains: bool,
    pub auto_check_updates: bool,
    pub last_auto_check_at: i64,
    pub last_full_scan_at: i64,
    pub has_manual_pat: bool,
}

impl From<&OssSettings> for OssSettingsView {
    fn from(s: &OssSettings) -> Self {
        Self {
            scan_dirs: s.scan_dirs.clone(),
            default_install_root: s.default_install_root.clone(),
            exclude_dev_toolchains: s.exclude_dev_toolchains,
            auto_check_updates: s.auto_check_updates,
            last_auto_check_at: s.last_auto_check_at,
            last_full_scan_at: s.last_full_scan_at,
            has_manual_pat: !s.github_pat_encrypted.trim().is_empty(),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OssApp {
    pub id: String,
    pub name: String,
    pub repo_full_name: String,
    #[serde(default)]
    pub install_kind: OssInstallKind,
    #[serde(default)]
    pub install_kind_manual: bool,
    #[serde(default)]
    pub install_dir: Option<String>,
    #[serde(default)]
    pub exe_path: Option<String>,
    #[serde(default)]
    pub installed_version: Option<String>,
    #[serde(default)]
    pub uninstall_string: Option<String>,
    #[serde(default)]
    pub quiet_uninstall_string: Option<String>,
    #[serde(default)]
    pub registry_key: Option<String>,
    #[serde(default)]
    pub winget_id: Option<String>,
    #[serde(default)]
    pub local_repo_dir: Option<String>,
    #[serde(default)]
    pub linked_managed_app_id: Option<String>,
    #[serde(default)]
    pub include_prerelease: bool,
    #[serde(default)]
    pub allow_silent_update: bool,
    #[serde(default)]
    pub skipped_version: Option<String>,
    #[serde(default)]
    pub tags: Vec<String>,
    #[serde(default)]
    pub note: String,
    #[serde(default)]
    pub order: i32,
    #[serde(default)]
    pub added_at: i64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OssCandidate {
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub install_kind: OssInstallKind,
    #[serde(default)]
    pub install_dir: Option<String>,
    #[serde(default)]
    pub exe_path: Option<String>,
    #[serde(default)]
    pub installed_version: Option<String>,
    #[serde(default)]
    pub publisher: Option<String>,
    #[serde(default)]
    pub homepage_url: Option<String>,
    #[serde(default)]
    pub uninstall_string: Option<String>,
    #[serde(default)]
    pub quiet_uninstall_string: Option<String>,
    #[serde(default)]
    pub registry_key: Option<String>,
    #[serde(default)]
    pub winget_id: Option<String>,
    #[serde(default)]
    pub source_hint: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OssIgnoredEntry {
    pub key: String,
    pub display_name: String,
    #[serde(default)]
    pub reason: String,
    #[serde(default)]
    pub ignored_at: i64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OssConfig {
    pub schema_version: u32,
    #[serde(default)]
    pub settings: OssSettings,
    #[serde(default)]
    pub apps: Vec<OssApp>,
    #[serde(default)]
    pub candidates: Vec<OssCandidate>,
    #[serde(default)]
    pub ignored: Vec<OssIgnoredEntry>,
}

impl Default for OssConfig {
    fn default() -> Self {
        Self {
            schema_version: 1,
            settings: OssSettings::default(),
            apps: Vec::new(),
            candidates: Vec::new(),
            ignored: Vec::new(),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CachedWingetInfo {
    pub winget_id: String,
    #[serde(default)]
    pub version: String,
    #[serde(default)]
    pub homepage: Option<String>,
    #[serde(default)]
    pub publisher_url: Option<String>,
    #[serde(default)]
    pub installer_url: Option<String>,
    #[serde(default)]
    pub installer_type: Option<String>,
    #[serde(default)]
    pub license: Option<String>,
    #[serde(default)]
    pub description: Option<String>,
    #[serde(default)]
    pub repo_full_name: Option<String>,
    #[serde(default)]
    pub cached_at: i64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OssAssetInfo {
    pub name: String,
    pub download_url: String,
    pub size_bytes: u64,
    #[serde(default)]
    pub content_type: String,
    #[serde(default)]
    pub inferred_kind: OssInstallKind,
    #[serde(default)]
    pub score: i32,
    #[serde(default)]
    pub recommended: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OssReleaseInfo {
    pub tag_name: String,
    pub version: String,
    pub name: String,
    #[serde(default)]
    pub body: String,
    pub html_url: String,
    #[serde(default)]
    pub published_at: Option<String>,
    #[serde(default)]
    pub prerelease: bool,
    #[serde(default)]
    pub assets: Vec<OssAssetInfo>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CachedGitHubRepo {
    pub repo_full_name: String,
    #[serde(default)]
    pub description: Option<String>,
    #[serde(default)]
    pub stars: u64,
    #[serde(default)]
    pub license: Option<String>,
    #[serde(default)]
    pub homepage: Option<String>,
    #[serde(default)]
    pub default_branch: Option<String>,
    #[serde(default)]
    pub archived: bool,
    #[serde(default)]
    pub etag: Option<String>,
    #[serde(default)]
    pub fetched_at: i64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CachedGitHubRelease {
    pub repo_full_name: String,
    #[serde(default)]
    pub include_prerelease: bool,
    #[serde(default)]
    pub release: Option<OssReleaseInfo>,
    #[serde(default)]
    pub etag: Option<String>,
    #[serde(default)]
    pub fetched_at: i64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct OssCache {
    #[serde(default)]
    pub winget_manifests: HashMap<String, CachedWingetInfo>,
    #[serde(default)]
    pub github_repos: HashMap<String, CachedGitHubRepo>,
    #[serde(default)]
    pub github_releases: HashMap<String, CachedGitHubRelease>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct OssGitHubAuthStatus {
    pub source: OssAuthSource,
    pub has_manual_pat: bool,
    pub gh_available: bool,
    pub gh_account: Option<String>,
    pub rate_limit_remaining: Option<u32>,
    pub rate_limit_limit: Option<u32>,
    pub rate_limit_reset: Option<i64>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OssTaskSummary {
    pub task_id: String,
    pub app_id: Option<String>,
    pub app_name: String,
    pub repo_full_name: Option<String>,
    pub kind: OssTaskKind,
    pub stage: OssTaskStage,
    pub downloaded_bytes: u64,
    pub total_bytes: u64,
    pub speed_bps: u64,
    pub percent: u8,
    pub started_at: i64,
    pub finished_at: Option<i64>,
    pub message: Option<String>,
    pub error: Option<String>,
    pub logs: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OssTaskEvent {
    pub task: OssTaskSummary,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OssAppView {
    pub app: OssApp,
    pub icon_data_url: Option<String>,
    pub running: bool,
    pub pids: Vec<u32>,
    pub exe_exists: bool,
    pub repo_info: Option<CachedGitHubRepo>,
    pub latest_release: Option<OssReleaseInfo>,
    pub update_state: OssUpdateState,
    pub can_winget_update: bool,
    pub active_task: Option<OssTaskSummary>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OssCandidateView {
    pub candidate: OssCandidate,
    pub icon_data_url: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OssDashboardSnapshot {
    pub settings: OssSettingsView,
    pub auth: OssGitHubAuthStatus,
    pub apps: Vec<OssAppView>,
    pub candidates: Vec<OssCandidateView>,
    pub ignored: Vec<OssIgnoredEntry>,
    pub active_tasks: Vec<OssTaskSummary>,
    pub updatable_count: usize,
    pub scanning: bool,
    pub checking_updates: bool,
    pub last_full_scan_at: i64,
    pub last_auto_check_at: i64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OssRepoSuggestion {
    pub repo_full_name: String,
    pub description: Option<String>,
    pub stars: u64,
    pub license: Option<String>,
    pub html_url: String,
    pub updated_at: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OssInstallPreview {
    pub repo_info: CachedGitHubRepo,
    pub release: Option<OssReleaseInfo>,
    pub assets: Vec<OssAssetInfo>,
    pub default_install_dir: String,
    pub already_managed_app_id: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OssManifestItem {
    pub name: String,
    pub repo_full_name: String,
    #[serde(default)]
    pub preferred_install_kind: OssInstallKind,
    #[serde(default)]
    pub folder_name: String,
    #[serde(default)]
    pub winget_id: Option<String>,
    #[serde(default)]
    pub include_prerelease: bool,
    #[serde(default)]
    pub tags: Vec<String>,
    #[serde(default)]
    pub note: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OssManifestExport {
    pub schema_version: u32,
    pub exported_at: String,
    pub items: Vec<OssManifestItem>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OssImportPreviewItem {
    pub item: OssManifestItem,
    pub already_installed: bool,
    pub existing_app_id: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OssImportPreview {
    pub file_path: String,
    pub exported_at: Option<String>,
    pub items: Vec<OssImportPreviewItem>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateOssSettingsInput {
    pub scan_dirs: Vec<String>,
    pub default_install_root: String,
    pub exclude_dev_toolchains: bool,
    pub auto_check_updates: bool,
    /// `None` keeps existing PAT, `Some("")` clears it, `Some(val)` updates & encrypts it.
    pub manual_pat: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateOssAppInput {
    pub id: String,
    pub name: String,
    pub repo_full_name: String,
    pub install_kind: OssInstallKind,
    pub install_dir: Option<String>,
    pub exe_path: Option<String>,
    pub installed_version: Option<String>,
    pub winget_id: Option<String>,
    pub include_prerelease: bool,
    pub allow_silent_update: bool,
    pub skipped_version: Option<String>,
    pub tags: Vec<String>,
    pub note: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ClaimCandidateInput {
    pub candidate_id: String,
    pub repo_input: String,
    pub name: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StartOssInstallInput {
    pub repo_full_name: String,
    pub app_name: Option<String>,
    pub release_tag: String,
    pub release_version: String,
    pub asset_name: String,
    pub asset_url: String,
    pub asset_size: u64,
    pub asset_kind: OssInstallKind,
    pub target_dir: String,
    pub include_prerelease: bool,
    pub tags: Vec<String>,
    pub note: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StartOssUpdateInput {
    pub app_id: String,
    pub asset_name: Option<String>,
    pub asset_url: Option<String>,
    pub asset_size: Option<u64>,
    pub asset_kind: Option<OssInstallKind>,
    pub use_winget: bool,
    pub preserve_configs: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StartBatchImportInput {
    pub items: Vec<OssManifestItem>,
    pub install_root: String,
}
