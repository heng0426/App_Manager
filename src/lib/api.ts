import { invoke } from '@tauri-apps/api/core';
import { listen, type UnlistenFn } from '@tauri-apps/api/event';
import { open, save } from '@tauri-apps/plugin-dialog';
import type {
  AppGroup,
  AppSettings,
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
  QuickImportCandidate,
  RestoreResult,
  UpdateAppInput,
} from '@/types';

export const EVENT_DASHBOARD_UPDATED = 'dashboard-updated';
export const EVENT_BUILD_LOG = 'build-log-event';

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
  deployAllBuilt: () => invoke<BatchActionReport>('deploy_all_built'),
  startBuildAndDeploy: (appId: string) =>
    invoke<BuildTaskSummary>('start_build_and_deploy', { appId }),
  cancelBuild: (taskId: string) => invoke<void>('cancel_build', { taskId }),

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

  onDashboardUpdated: (cb: (snap: DashboardSnapshot) => void): Promise<UnlistenFn> =>
    listen<DashboardSnapshot>(EVENT_DASHBOARD_UPDATED, (e) => cb(e.payload)),
  onBuildLog: (cb: (ev: BuildLogEvent) => void): Promise<UnlistenFn> =>
    listen<BuildLogEvent>(EVENT_BUILD_LOG, (e) => cb(e.payload)),
};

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
