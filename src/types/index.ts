export type ThemeMode = 'light' | 'dark' | 'system';
export type CloseBehavior = 'minimizeToTray' | 'exit';
export type AppSourceKind = 'discoveredTauri' | 'manual';
export type RunState = 'stopped' | 'runningForeground' | 'runningTray';
export type BuildSyncState =
  | 'upToDate'
  | 'buildBehind'
  | 'notDeployed'
  | 'notBuilt'
  | 'unknown';
export type ProbeKind = 'none' | 'tcp' | 'glaRelayDynamic';
export type BuildStage =
  | 'queued'
  | 'stopping'
  | 'building'
  | 'deploying'
  | 'restarting'
  | 'succeeded'
  | 'failed'
  | 'cancelled';

export interface ServiceProbeConfig {
  kind: ProbeKind;
  host: string;
  port: number | null;
  label: string | null;
}

export interface ServiceProbeStatus {
  configured: boolean;
  online: boolean;
  port: number | null;
  label: string;
  latencyMs: number | null;
}

export interface ManagedApp {
  id: string;
  name: string;
  sourceKind: AppSourceKind;
  repoDir: string | null;
  buildDir?: string | null;
  buildOutputExe: string | null;
  deployedExe: string | null;
  deployedCommit: string | null;
  customExe: string | null;
  buildCommand: string | null;
  launchArgs: string[];
  silentArgs: string[];
  workingDir: string | null;
  trayResident: boolean;
  hengDocDirName: string | null;
  sourceIconPath: string | null;
  probe: ServiceProbeConfig;
  hidden: boolean;
  order: number;
}

export interface AppGroup {
  id: string;
  name: string;
  appIds: string[];
  launchSilent: boolean;
  color: string;
}

export interface AppSettings {
  workspaceRoot: string;
  deployRoot: string;
  theme: ThemeMode;
  closeBehavior: CloseBehavior;
  globalHotkey: string;
  autostartEnabled: boolean;
  viewMode: 'grid' | 'list';
}

export interface RuntimeInfo {
  state: RunState;
  pids: number[];
  memoryBytes: number;
  uptimeSecs: number | null;
  runningExePath: string | null;
  runningFromNonDeployed: boolean;
}

export interface GitBuildInfo {
  hasRepo: boolean;
  branch: string | null;
  commitShort: string | null;
  commitMessage: string | null;
  commitTimestamp: number | null;
  dirtyCount: number;
  remoteUrl: string | null;
  version: string | null;
  deployedExeExists: boolean;
  deployedMtime: number | null;
  buildExeExists: boolean;
  buildMtime: number | null;
  syncState: BuildSyncState;
}

export interface HengDocSummary {
  dirName: string;
  fullPath: string;
  exists: boolean;
  fileCount: number;
  totalBytes: number;
  modifiedAt: number | null;
  appId: string | null;
  appName: string | null;
}

export interface ManagedAppView {
  app: ManagedApp;
  effectiveExePath: string | null;
  iconDataUrl: string | null;
  runtime: RuntimeInfo;
  gitBuild: GitBuildInfo;
  probeStatus: ServiceProbeStatus;
  autostartEnabled: boolean;
  autostartEntryName: string | null;
  hengDoc: HengDocSummary | null;
  isBuilding: boolean;
}

export interface QuickImportCandidate {
  name: string;
  exePath: string;
  repoDir: string | null;
  trayResident: boolean;
  silentArgs: string[];
  alreadyAdded: boolean;
}

export interface BuildTaskSummary {
  taskId: string;
  appId: string;
  appName: string;
  stage: BuildStage;
  startedAt: number;
  finishedAt: number | null;
  wasRunning: boolean;
  error: string | null;
  logs: string[];
}

export interface BuildLogEvent {
  taskId: string;
  appId: string;
  stage: BuildStage;
  line: string | null;
  error: string | null;
}

export interface DashboardSnapshot {
  appVersion: string;
  settings: AppSettings;
  apps: ManagedAppView[];
  groups: AppGroup[];
  hotkeyConflict: string | null;
  activeBuilds: BuildTaskSummary[];
  selfDataDir: string;
  hengDocRoot: string;
}

export interface ManualAppInput {
  name: string;
  exePath: string;
  repoDir: string | null;
  launchArgs: string[];
  silentArgs: string[];
  workingDir: string | null;
  trayResident: boolean;
  hengDocDirName: string | null;
  probe: ServiceProbeConfig;
}

export interface UpdateAppInput {
  id: string;
  name: string;
  customExe: string | null;
  deployedExe: string | null;
  repoDir: string | null;
  buildCommand: string | null;
  launchArgs: string[];
  silentArgs: string[];
  workingDir: string | null;
  trayResident: boolean;
  hengDocDirName: string | null;
  probe: ServiceProbeConfig;
}

export interface BackupManifestEntry {
  dirName: string;
  fileCount: number;
  totalBytes: number;
}

export interface BackupRunningConflict {
  dirName: string;
  appId: string;
  appName: string;
  pids: number[];
}

export interface BackupInspectResult {
  zipPath: string;
  createdAt: string | null;
  entries: BackupManifestEntry[];
  runningConflicts: BackupRunningConflict[];
}

export interface BackupExportResult {
  zipPath: string;
  dirCount: number;
  fileCount: number;
  totalBytes: number;
}

export interface RestoreResult {
  restoredDirs: string[];
  restoredFiles: number;
  safetySnapshotPath: string | null;
}

export interface BatchActionReport {
  succeeded: string[];
  failed: string[];
}

export interface GitChangedFile {
  path: string;
  status: string;
}

export interface GitRepoStatus {
  branch: string | null;
  hasRemote: boolean;
  aheadCount: number;
  files: GitChangedFile[];
}

export interface GitCommitResult {
  commitShort: string;
  pushed: boolean;
  pushError: string | null;
  snapshot: DashboardSnapshot;
}

export type NavSection =
  | { kind: 'all' }
  | { kind: 'running' }
  | { kind: 'group'; groupId: string }
  | { kind: 'backup' }
  | { kind: 'settings' };
