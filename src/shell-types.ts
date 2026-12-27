import type { Dispatch, SetStateAction } from 'react';
import type {
  AndroidAppView,
  AndroidDashboardSnapshot,
  AppGroup,
  AppSettings,
  AppUpdateStatus,
  BackupInspectResult,
  BuildTaskSummary,
  DashboardSnapshot,
  GitCommitResult,
  GitCommitTarget,
  ManagedAppView,
  ManualAppInput,
  NavSection,
  UiStyle,
  UpdateAppInput,
} from '@/types';
import type { OssDashboardSnapshot } from '@/types/oss';

export interface AppShellProps {
  snapshot: DashboardSnapshot | null;
  androidSnapshot: AndroidDashboardSnapshot | null;
  ossSnapshot: OssDashboardSnapshot | null;
  nav: NavSection;
  onNavigate: (next: NavSection) => void;
  search: string;
  onSearchChange: (q: string) => void;
  viewMode: 'grid' | 'list';
  onViewModeChange: (mode: 'grid' | 'list') => void;
  uiStyle: UiStyle;
  onChangeUiStyle: (style: UiStyle) => Promise<void>;
  isDark: boolean;
  refreshing: boolean;
  busyAppId: string | null;
  selectedAppId: string | null;
  onSelectApp: (appId: string | null) => void;
  androidFocusAppId: string | null;
  onAndroidFocusConsumed: () => void;
  buildDrawerOpen: boolean;
  onBuildDrawerOpenChange: (open: boolean) => void;
  selectedBuildTaskId: string | null;
  onSelectBuildTask: (taskId: string | null) => void;
  addOpen: boolean;
  onAddOpenChange: (open: boolean) => void;
  groupDialog: { open: boolean; editing: AppGroup | null };
  onGroupDialogChange: (next: { open: boolean; editing: AppGroup | null }) => void;
  restoreInspect: BackupInspectResult | null;
  onRestoreInspectChange: (inspect: BackupInspectResult | null) => void;
  gitCommitTarget: GitCommitTarget | null;
  onGitCommitTargetChange: (target: GitCommitTarget | null) => void;
  forceKillPrompt: ManagedAppView | null;
  onForceKillPromptChange: (item: ManagedAppView | null) => void;
  removePrompt: ManagedAppView | null;
  onRemovePromptChange: (item: ManagedAppView | null) => void;
  updateStatus: AppUpdateStatus | null;
  updateDialogOpen: boolean;
  onUpdateDialogOpenChange: (open: boolean) => void;

  // Derived data
  apps: ManagedAppView[];
  groups: AppGroup[];
  builds: BuildTaskSummary[];
  activeBuildCount: number;
  androidByWinId: Map<string, AndroidAppView>;
  winByAndroidId: Map<string, ManagedAppView>;
  hasOnlineAndroidDevice: boolean;
  activeGroup: AppGroup | null;
  filteredApps: ManagedAppView[];
  canReorder: boolean;
  selectedApp: ManagedAppView | null;
  sectionTitle: string;
  hasUpdateBadge: boolean;

  // Actions
  onRefreshAll: () => void;
  onNotify: (kind: 'success' | 'error' | 'info', msg: string) => void;
  onAndroidSnapshotChange: Dispatch<SetStateAction<AndroidDashboardSnapshot | null>>;
  onOssSnapshotChange: (next: OssDashboardSnapshot) => void;
  onLaunchOrFocus: (appId: string, silent?: boolean) => void;
  onHideWindow: (appId: string) => void;
  onCloseApp: (appId: string) => void;
  onForceKill: (appId: string) => void;
  onDeployNow: (appId: string) => void;
  onMarkUpToDate: (appId: string) => void;
  onDeployAllBuilt: () => void;
  onBuildAndDeploy: (appId: string) => void;
  onCancelBuild: (taskId: string) => void;
  onJumpToAndroid: (androidAppId: string) => void;
  onJumpToWindows: (winAppId: string) => void;
  onPairedLaunch: (winAppId: string, androidAppId: string) => void;
  onPairedClose: (winAppId: string, androidAppId: string) => void;
  onPairedBuild: (winAppId: string, androidAppId: string) => void;
  onGitCommitted: (appName: string, result: GitCommitResult) => void;
  onAddManualApp: (input: ManualAppInput) => Promise<void>;
  onSaveApp: (input: UpdateAppInput) => Promise<void>;
  onConfirmRemove: (item: ManagedAppView) => Promise<void>;
  onSaveGroup: (group: AppGroup) => Promise<void>;
  onDeleteGroup: (groupId: string) => Promise<void>;
  onLaunchGroup: (groupId: string) => void;
  onCloseGroup: (groupId: string) => void;
  onToggleAutostart: (appId: string, enabled: boolean) => void;
  onSaveSettings: (next: AppSettings) => Promise<void>;
  onOpenPath: (path: string) => void;
  onOpenUrl: (url: string) => void;
  onReorderVisible: (nextIds: string[]) => void;
  onRescanWorkspace: () => Promise<void>;
  onRestoreHiddenApps: () => Promise<void>;
  onCheckUpdate: () => Promise<void>;
  onSaveUpdateSettings: (autoCheck: boolean) => Promise<void>;
  onStartUpdateDownload: () => Promise<void>;
  onCancelUpdateDownload: () => Promise<void>;
  onApplyUpdate: () => Promise<void>;
  onSkipUpdateVersion: (version: string) => Promise<void>;
  onExportManualUpdate: () => Promise<void>;
  onRelaunchAdmin: () => Promise<void>;
  onRetryUpdateCheck: () => Promise<void>;
  onBuildStarted: (taskId: string) => void;
}
