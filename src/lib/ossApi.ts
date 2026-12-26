import { invoke } from '@tauri-apps/api/core';
import { listen, type UnlistenFn } from '@tauri-apps/api/event';
import { open, save } from '@tauri-apps/plugin-dialog';
import type {
  ClaimCandidateInput,
  OssDashboardSnapshot,
  OssImportPreview,
  OssInstallKind,
  OssInstallPreview,
  OssRepoSuggestion,
  OssTaskEvent,
  OssTaskStage,
  OssTaskSummary,
  StartBatchImportInput,
  StartOssInstallInput,
  StartOssUpdateInput,
  UpdateOssAppInput,
  UpdateOssSettingsInput,
} from '@/types/oss';

export const EVENT_OSS_DASHBOARD_UPDATED = 'oss-dashboard-updated';
export const EVENT_OSS_TASK_EVENT = 'oss-task-event';

export const ossApi = {
  getDashboard: (refreshLocal = true) =>
    invoke<OssDashboardSnapshot>('get_oss_dashboard', { refreshLocal }),
  scanApps: () => invoke<OssDashboardSnapshot>('scan_oss_apps'),
  checkUpdates: (appId?: string | null) =>
    invoke<OssDashboardSnapshot>('check_oss_updates', { appId: appId ?? null }),
  searchRepoSuggestions: (query: string) =>
    invoke<OssRepoSuggestion[]>('search_oss_repo_suggestions', { query }),
  claimCandidate: (input: ClaimCandidateInput) =>
    invoke<OssDashboardSnapshot>('claim_oss_candidate', { input }),
  ignoreCandidate: (candidateId: string, reason?: string | null) =>
    invoke<OssDashboardSnapshot>('ignore_oss_candidate', {
      candidateId,
      reason: reason ?? null,
    }),
  restoreIgnored: (key: string) =>
    invoke<OssDashboardSnapshot>('restore_ignored_oss', { key }),
  previewInstall: (repoInput: string, includePrerelease = false) =>
    invoke<OssInstallPreview>('preview_oss_install', { repoInput, includePrerelease }),
  startInstall: (input: StartOssInstallInput) =>
    invoke<OssTaskSummary>('start_oss_install', { input }),
  startUpdate: (input: StartOssUpdateInput) =>
    invoke<OssTaskSummary>('start_oss_update', { input }),
  cancelTask: (taskId: string) => invoke<void>('cancel_oss_task', { taskId }),
  uninstallApp: (appId: string, alsoRemoveLinkedWindowsApp: boolean) =>
    invoke<OssTaskSummary>('uninstall_oss_app', {
      appId,
      alsoRemoveLinkedWindowsApp,
    }),
  removeAppRecord: (appId: string) =>
    invoke<OssDashboardSnapshot>('remove_oss_app_record', { appId }),
  reorderApps: (appIds: string[]) =>
    invoke<OssDashboardSnapshot>('reorder_oss_apps', { appIds }),
  updateApp: (input: UpdateOssAppInput) =>
    invoke<OssDashboardSnapshot>('update_oss_app', { input }),
  skipAppVersion: (appId: string, version: string | null) =>
    invoke<OssDashboardSnapshot>('skip_oss_app_version', { appId, version }),
  launchOrFocusApp: (appId: string) =>
    invoke<string>('launch_or_focus_oss_app', { appId }),
  linkToWindowsApp: (appId: string) =>
    invoke<OssDashboardSnapshot>('link_oss_to_windows_app', { appId }),
  updateSettings: (input: UpdateOssSettingsInput) =>
    invoke<OssDashboardSnapshot>('update_oss_settings', { input }),
  exportManifest: (destPath: string) =>
    invoke<number>('export_oss_manifest', { destPath }),
  inspectManifest: (filePath: string) =>
    invoke<OssImportPreview>('inspect_oss_manifest', { filePath }),
  startBatchImport: (input: StartBatchImportInput) =>
    invoke<OssTaskSummary>('start_batch_oss_import', { input }),

  onDashboardUpdated: (cb: (snap: OssDashboardSnapshot) => void): Promise<UnlistenFn> =>
    listen<OssDashboardSnapshot>(EVENT_OSS_DASHBOARD_UPDATED, (e) => cb(e.payload)),
  onTaskEvent: (cb: (ev: OssTaskEvent) => void): Promise<UnlistenFn> =>
    listen<OssTaskEvent>(EVENT_OSS_TASK_EVENT, (e) => cb(e.payload)),
};

export async function pickOssManifestOpen(): Promise<string | null> {
  const selected = await open({
    multiple: false,
    directory: false,
    filters: [{ name: '开源软件清单 JSON', extensions: ['json'] }],
  });
  return typeof selected === 'string' ? selected : null;
}

export async function pickOssManifestSave(defaultName: string): Promise<string | null> {
  const selected = await save({
    defaultPath: defaultName,
    filters: [{ name: '开源软件清单 JSON', extensions: ['json'] }],
  });
  return typeof selected === 'string' ? selected : null;
}

export function isOssTaskActive(stage: OssTaskStage): boolean {
  return stage !== 'succeeded' && stage !== 'failed' && stage !== 'cancelled';
}

export function ossInstallKindLabel(kind: OssInstallKind): string {
  switch (kind) {
    case 'inno':
      return 'Inno 安装';
    case 'nsis':
      return 'NSIS 安装';
    case 'msi':
      return 'MSI 安装';
    case 'msix':
      return '商店 / MSIX';
    case 'portableDir':
      return '绿色解压版';
    case 'portableSingle':
      return '单文件绿色版';
    default:
      return '未知方式';
  }
}

export function ossInstallKindTone(kind: OssInstallKind): string {
  switch (kind) {
    case 'inno':
    case 'nsis':
    case 'msi':
      return 'bg-sky-500/12 text-sky-700 dark:text-sky-300';
    case 'msix':
      return 'bg-violet-500/12 text-violet-700 dark:text-violet-300';
    case 'portableDir':
    case 'portableSingle':
      return 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300';
    default:
      return 'bg-black/[0.05] text-[#636C7A] dark:bg-white/[0.08] dark:text-[#98A4B8]';
  }
}

export function formatStars(stars: number): string {
  if (stars >= 1000) {
    return `${(stars / 1000).toFixed(stars >= 10000 ? 0 : 1)}k`;
  }
  return String(stars);
}

export function formatSpeed(bps: number): string {
  if (bps <= 0) return '';
  if (bps >= 1024 * 1024) return `${(bps / (1024 * 1024)).toFixed(1)} MB/s`;
  if (bps >= 1024) return `${(bps / 1024).toFixed(0)} KB/s`;
  return `${bps} B/s`;
}

export function ossTaskStageLabel(stage: OssTaskStage): string {
  switch (stage) {
    case 'queued':
      return '等待中';
    case 'downloading':
      return '下载中';
    case 'extracting':
      return '解压中';
    case 'stopping':
      return '停止进程';
    case 'installing':
      return '安装中';
    case 'replacing':
      return '替换文件';
    case 'uninstalling':
      return '卸载中';
    case 'verifying':
      return '核验中';
    case 'succeeded':
      return '已完成';
    case 'failed':
      return '失败';
    case 'cancelled':
      return '已取消';
  }
}
