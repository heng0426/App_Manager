import { invoke } from '@tauri-apps/api/core';
import { listen, type UnlistenFn } from '@tauri-apps/api/event';
import { open, save } from '@tauri-apps/plugin-dialog';
import type {
  AddAndroidApkInput,
  AddAndroidProjectInput,
  AndroidApkMetadata,
  AndroidDashboardSnapshot,
  AndroidInstallResult,
  AndroidLogcatSnapshot,
  AppGroup,
  AppSettings,
  AppUpdateStatus,
  BackupExportResult,
  BackupInspectResult,
  BatchActionReport,
  BuildLogEvent,
  BuildTaskSummary,
  DashboardSnapshot,
  GitCommitResult,
  GitRepoStatus,
  HengDocSummary,
  ManualAppInput,
  PairedBuildResult,
  QuickImportCandidate,
  RecentWifiDevice,
  RestoreResult,
  UpdateAndroidAppInput,
  UpdateAppInput,
} from '@/types';

export const EVENT_DASHBOARD_UPDATED = 'dashboard-updated';
export const EVENT_BUILD_LOG = 'build-log-event';
export const EVENT_ANDROID_UPDATED = 'android-updated';

export const api = {
  getDashboard: (refreshGit = false) =>
    invoke<DashboardSnapshot>('get_dashboard', { refreshGit }),
  rescanWorkspace: () => invoke<DashboardSnapshot>('rescan_workspace'),
  getQuickImportCandidates: () =>
    invoke<QuickImportCandidate[]>('get_quick_import_candidates'),
  addManualApp: (input: ManualAppInput) =>
    invoke<DashboardSnapshot>('add_manual_app', { input }),
  updateApp: (input: UpdateAppInput) =>
    invoke<DashboardSnapshot>('update_app', { input }),
  removeApp: (appId: string) => invoke<DashboardSnapshot>('remove_app', { appId }),
  restoreHiddenApps: () => invoke<DashboardSnapshot>('restore_hidden_apps'),
  reorderApps: (appIds: string[]) => invoke<DashboardSnapshot>('reorder_apps', { appIds }),

  launchOrFocusApp: (appId: string, silent = false) =>
    invoke<string>('launch_or_focus_app', { appId, silent }),
  hideAppWindow: (appId: string) => invoke<boolean>('hide_app_window', { appId }),
  closeApp: (appId: string) => invoke<string>('close_app', { appId }),
  forceKillApp: (appId: string) => invoke<void>('force_kill_app', { appId }),
  closeAppsBatch: (appIds: string[]) =>
    invoke<BatchActionReport>('close_apps_batch', { appIds }),

  deployAppNow: (appId: string) => invoke<DashboardSnapshot>('deploy_app_now', { appId }),
  markAppUpToDate: (appId: string) => invoke<DashboardSnapshot>('mark_app_up_to_date', { appId }),
  deployAllBuilt: () => invoke<BatchActionReport>('deploy_all_built'),
  startBuildAndDeploy: (appId: string) =>
    invoke<BuildTaskSummary>('start_build_and_deploy', { appId }),
  cancelBuild: (taskId: string) => invoke<void>('cancel_build', { taskId }),

  launchPairedApps: (
    windowsAppId: string,
    androidAppId: string,
    deviceSerial?: string | null,
  ) =>
    invoke<string>('launch_paired_apps', {
      windowsAppId,
      androidAppId,
      deviceSerial: deviceSerial ?? null,
    }),
  closePairedApps: (
    windowsAppId: string,
    androidAppId: string,
    deviceSerial?: string | null,
  ) =>
    invoke<string>('close_paired_apps', {
      windowsAppId,
      androidAppId,
      deviceSerial: deviceSerial ?? null,
    }),
  startPairedBuild: (
    windowsAppId: string,
    androidAppId: string,
    installAndroidAfter: boolean,
    deviceSerial?: string | null,
  ) =>
    invoke<PairedBuildResult>('start_paired_build', {
      windowsAppId,
      androidAppId,
      installAndroidAfter,
      deviceSerial: deviceSerial ?? null,
    }),

  inspectGitChanges: (appId: string) =>
    invoke<GitRepoStatus>('inspect_git_changes', { appId }),
  commitGitChanges: (
    appId: string,
    message: string,
    files: string[] | null,
    push: boolean,
  ) => invoke<GitCommitResult>('commit_git_changes', { appId, message, files, push }),

  saveGroup: (group: AppGroup) => invoke<DashboardSnapshot>('save_group', { group }),
  deleteGroup: (groupId: string) => invoke<DashboardSnapshot>('delete_group', { groupId }),
  launchGroup: (groupId: string) => invoke<BatchActionReport>('launch_group', { groupId }),
  closeGroup: (groupId: string) => invoke<BatchActionReport>('close_group', { groupId }),

  toggleAppAutostart: (appId: string, enabled: boolean) =>
    invoke<DashboardSnapshot>('toggle_app_autostart', { appId, enabled }),
  updateSettings: (settings: AppSettings) =>
    invoke<DashboardSnapshot>('update_settings', { settings }),

  listHengDocs: () => invoke<HengDocSummary[]>('list_heng_docs'),
  exportHengDocs: (
    dirNames: string[],
    includeInternalBackups: boolean,
    destZip: string,
  ) =>
    invoke<BackupExportResult>('export_heng_docs', {
      dirNames,
      includeInternalBackups,
      destZip,
    }),
  inspectHengBackup: (zipPath: string) =>
    invoke<BackupInspectResult>('inspect_heng_backup', { zipPath }),
  restoreHengBackup: (zipPath: string, selectedDirs: string[]) =>
    invoke<RestoreResult>('restore_heng_backup', { zipPath, selectedDirs }),

  openPathInExplorer: (path: string) =>
    invoke<void>('open_path_in_explorer', { path }),
  openExternalUrl: (url: string) => invoke<void>('open_external_url', { url }),

  // Android management
  getAndroidDashboard: (deviceSerial?: string | null, rescan = false) =>
    invoke<AndroidDashboardSnapshot>('get_android_dashboard', {
      deviceSerial: deviceSerial ?? null,
      rescan,
    }),
  selectAndroidDevice: (serial: string | null) =>
    invoke<AndroidDashboardSnapshot>('select_android_device', { serial }),
  adbConnectWifi: (endpoint: string) =>
    invoke<AndroidDashboardSnapshot>('adb_connect_wifi', { endpoint }),
  removeRecentWifiDevices: (endpoints: string[]) =>
    invoke<RecentWifiDevice[]>('remove_recent_wifi_devices', { endpoints }),
  adbPairWifi: (endpoint: string, pairingCode: string) =>
    invoke<string>('adb_pair_wifi', { endpoint, pairingCode }),
  adbDisconnectWifi: (endpoint: string) =>
    invoke<AndroidDashboardSnapshot>('adb_disconnect_wifi', { endpoint }),
  adbEnableUsbWifi: (usbSerial: string) =>
    invoke<AndroidDashboardSnapshot>('adb_enable_usb_wifi', { usbSerial }),
  inspectAndroidApk: (apkPath: string) =>
    invoke<AndroidApkMetadata>('inspect_android_apk', { apkPath }),
  addAndroidProject: (input: AddAndroidProjectInput) =>
    invoke<AndroidDashboardSnapshot>('add_android_project', { input }),
  addAndroidApk: (input: AddAndroidApkInput) =>
    invoke<AndroidDashboardSnapshot>('add_android_apk', { input }),
  updateAndroidApp: (input: UpdateAndroidAppInput) =>
    invoke<AndroidDashboardSnapshot>('update_android_app', { input }),
  removeAndroidApp: (appId: string) =>
    invoke<AndroidDashboardSnapshot>('remove_android_app', { appId }),
  reorderAndroidApps: (appIds: string[]) =>
    invoke<AndroidDashboardSnapshot>('reorder_android_apps', { appIds }),
  markAndroidAppUpToDate: (appId: string) =>
    invoke<AndroidDashboardSnapshot>('mark_android_app_up_to_date', { appId }),
  startAndroidBuild: (appId: string, installAfter: boolean, deviceSerial?: string | null) =>
    invoke<BuildTaskSummary>('start_android_build', {
      appId,
      installAfter,
      deviceSerial: deviceSerial ?? null,
    }),
  installAndroidApp: (appId: string, deviceSerial: string, forceReinstall = false) =>
    invoke<AndroidInstallResult>('install_android_app', {
      appId,
      deviceSerial,
      forceReinstall,
    }),
  installAdhocApk: (apkPath: string, deviceSerial: string, forceReinstall = false) =>
    invoke<AndroidInstallResult>('install_adhoc_apk', {
      apkPath,
      deviceSerial,
      forceReinstall,
    }),
  launchAndroidApp: (appId: string, deviceSerial: string) =>
    invoke<void>('launch_android_app_cmd', { appId, deviceSerial }),
  forceStopAndroidApp: (appId: string, deviceSerial: string) =>
    invoke<void>('force_stop_android_app_cmd', { appId, deviceSerial }),
  uninstallAndroidApp: (appId: string, deviceSerial: string) =>
    invoke<void>('uninstall_android_app_cmd', { appId, deviceSerial }),
  clearAndroidAppData: (appId: string, deviceSerial: string) =>
    invoke<void>('clear_android_app_data_cmd', { appId, deviceSerial }),
  captureAndroidCrashLog: (appId: string, deviceSerial: string) =>
    invoke<AndroidLogcatSnapshot>('capture_android_crash_log_cmd', { appId, deviceSerial }),

  onDashboardUpdated: (cb: (snap: DashboardSnapshot) => void): Promise<UnlistenFn> =>
    listen<DashboardSnapshot>(EVENT_DASHBOARD_UPDATED, (e) => cb(e.payload)),
  onBuildLog: (cb: (ev: BuildLogEvent) => void): Promise<UnlistenFn> =>
    listen<BuildLogEvent>(EVENT_BUILD_LOG, (e) => cb(e.payload)),
  onAndroidUpdated: (cb: (snap: AndroidDashboardSnapshot) => void): Promise<UnlistenFn> =>
    listen<AndroidDashboardSnapshot>(EVENT_ANDROID_UPDATED, (e) => cb(e.payload)),

  detectSystemProxy: () => invoke<string | null>('detect_system_proxy'),
  getAppUpdateState: () => invoke<AppUpdateStatus>('get_app_update_state'),
  consumePostUpdateNotice: () => invoke<string | null>('consume_post_update_notice'),
  checkAppUpdate: () => invoke<AppUpdateStatus>('check_app_update'),
  startAppUpdateDownload: () => invoke<void>('start_app_update_download'),
  cancelAppUpdate: () => invoke<AppUpdateStatus>('cancel_app_update'),
  applyAppUpdate: () => invoke<void>('apply_app_update'),
  skipAppUpdateVersion: (version: string) =>
    invoke<AppUpdateStatus>('skip_app_update_version', { version }),
  exportStagedWindowsUpdate: () => invoke<string>('export_staged_windows_update'),
  saveUpdateSettings: (autoCheck: boolean) =>
    invoke<void>('save_update_settings', { autoCheck }),
  relaunchAsAdmin: () => invoke<void>('relaunch_as_admin'),
  onAppUpdateState: (cb: (status: AppUpdateStatus) => void): Promise<UnlistenFn> =>
    listen<AppUpdateStatus>('app-update-state', (e) => cb(e.payload)),
};

export async function pickApkFile(): Promise<string | null> {
  const selected = await open({
    multiple: false,
    directory: false,
    filters: [{ name: 'Android 安装包', extensions: ['apk'] }],
  });
  return typeof selected === 'string' ? selected : null;
}

export async function pickExeFile(): Promise<string | null> {
  const selected = await open({
    multiple: false,
    directory: false,
    filters: [{ name: '可执行文件', extensions: ['exe'] }],
  });
  return typeof selected === 'string' ? selected : null;
}

export async function pickFolder(defaultPath?: string): Promise<string | null> {
  const selected = await open({
    multiple: false,
    directory: true,
    defaultPath: defaultPath || undefined,
  });
  return typeof selected === 'string' ? selected : null;
}

export async function pickBackupZipOpen(): Promise<string | null> {
  const selected = await open({
    multiple: false,
    directory: false,
    filters: [{ name: '配置备份包', extensions: ['zip'] }],
  });
  return typeof selected === 'string' ? selected : null;
}

export async function pickBackupZipSave(defaultName: string): Promise<string | null> {
  const selected = await save({
    defaultPath: defaultName,
    filters: [{ name: '配置备份包', extensions: ['zip'] }],
  });
  return typeof selected === 'string' ? selected : null;
}
