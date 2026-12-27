export type ThemeMode = 'light' | 'dark' | 'system';
export type UiStyle = 'heroui' | 'glass';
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
  | 'installing'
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
  ossAppId?: string | null;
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

export interface RecentWifiDevice {
  endpoint: string;
  deviceId: string | null;
  deviceName: string | null;
  model: string | null;
  lastConnectedAt: number;
}

export interface AndroidSettings {
  autoLaunchAfterInstall: boolean;
  jdkHome: string;
  sdkRoot: string;
  gradleUserHome: string;
  androidUserHome: string;
  selectedDeviceSerial: string | null;
  recentWifiDevices: RecentWifiDevice[];
}

export type ProxyMode = 'system' | 'custom' | 'direct';

export interface ProxyConfig {
  mode: ProxyMode;
  url: string;
}

export interface UpdateConfig {
  autoCheck: boolean;
  skippedVersion: string;
  lastCheckedAt: number;
}

export type AppUpdatePhase =
  | 'idle'
  | 'checking'
  | 'up_to_date'
  | 'available'
  | 'downloading'
  | 'verifying'
  | 'ready_to_install'
  | 'installing'
  | 'error';

export interface WindowsUpdateInfo {
  version: string;
  fileName: string;
  sha256: string;
  sizeBytes: number;
}

export interface AppUpdateStatus {
  phase: AppUpdatePhase;
  currentVersion: string;
  latestWindows: WindowsUpdateInfo | null;
  changelog: string[];
  publishedAt: string | null;
  downloadedBytes: number;
  totalBytes: number;
  speedBps: number;
  percent: number;
  stagedReady: boolean;
  canSelfReplace: boolean;
  selfReplaceBlockReason: string | null;
  lastCheckedAt: number;
  error: string | null;
  skipped: boolean;
  postUpdateNotice: string | null;
}

export interface AppSettings {
  workspaceRoot: string;
  deployRoot: string;
  theme: ThemeMode;
  uiStyle?: UiStyle;
  closeBehavior: CloseBehavior;
  globalHotkey: string;
  autostartEnabled: boolean;
  viewMode: 'grid' | 'list';
  android: AndroidSettings;
  proxy?: ProxyConfig;
  update?: UpdateConfig;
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
  androidAppCount: number;
  androidToolchain: AndroidToolchainStatus;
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
  | { kind: 'android' }
  | { kind: 'oss' }
  | { kind: 'group'; groupId: string }
  | { kind: 'backup' }
  | { kind: 'settings' };

// ===== Android Management Types =====

export type AndroidSourceKind = 'discoveredGradle' | 'manualProject' | 'manualApk';
export type AndroidBuildVariant = 'debug' | 'release';
export type AndroidSyncState =
  | 'synced'
  | 'deviceOutdated'
  | 'notInstalled'
  | 'buildBehind'
  | 'notBuilt'
  | 'noDevice';

export interface AndroidApp {
  id: string;
  name: string;
  sourceKind: AndroidSourceKind;
  packageName: string;
  launchActivity: string | null;
  repoDir: string | null;
  projectDir: string | null;
  moduleDir: string;
  buildVariant: AndroidBuildVariant;
  buildVariantManual?: boolean;
  customGradleTask: string | null;
  customApkPath: string | null;
  archivedApkPath: string | null;
  archivedCommit: string | null;
  sourceIconPath: string | null;
  hidden: boolean;
  order: number;
}

export interface AndroidToolchainStatus {
  adbPath: string | null;
  adbOk: boolean;
  aapt2Path: string | null;
  javaHome: string | null;
  javaOk: boolean;
  sdkRoot: string | null;
  sdkOk: boolean;
  gradleUserHome: string | null;
  androidUserHome: string | null;
}

export interface AdbDevice {
  serial: string;
  state: string;
  model: string | null;
  product: string | null;
  transport: 'usb' | 'wifi' | string;
  androidVersion: string | null;
  batteryLevel: number | null;
  hardwareSerial: string | null;
  deviceName: string | null;
}

export interface AndroidDeviceAppState {
  installed: boolean;
  versionName: string | null;
  versionCode: number | null;
  running: boolean;
  lastUpdateTime: number | null;
}

export interface AndroidGitBuildInfo {
  hasRepo: boolean;
  branch: string | null;
  commitShort: string | null;
  commitMessage: string | null;
  dirtyCount: number;
  remoteUrl: string | null;
  versionName: string | null;
  versionCode: number | null;
  hasReleaseSigning: boolean;
  builtApkPath: string | null;
  builtApkExists: boolean;
  builtApkMtime: number | null;
  builtApkSize: number | null;
  archivedApkExists: boolean;
  archivedApkMtime: number | null;
  effectiveApkPath: string | null;
  effectiveApkSize: number | null;
  syncState: AndroidSyncState;
}

export interface AndroidAppView {
  app: AndroidApp;
  iconDataUrl: string | null;
  gitBuild: AndroidGitBuildInfo;
  deviceState: AndroidDeviceAppState | null;
  isBuilding: boolean;
}

export interface AndroidDashboardSnapshot {
  devices: AdbDevice[];
  selectedSerial: string | null;
  toolchain: AndroidToolchainStatus;
  apps: AndroidAppView[];
  recentWifiDevices: RecentWifiDevice[];
}

export interface AndroidApkMetadata {
  apkPath: string;
  packageName: string;
  appName: string | null;
  versionName: string | null;
  versionCode: number | null;
  launchActivity: string | null;
  iconEntry: string | null;
  sizeBytes: number;
}

export interface AddAndroidProjectInput {
  projectDir: string;
  name: string | null;
}

export interface AddAndroidApkInput {
  apkPath: string;
  name: string | null;
  packageName: string | null;
}

export interface UpdateAndroidAppInput {
  id: string;
  name: string;
  packageName: string;
  launchActivity: string | null;
  buildVariant: AndroidBuildVariant;
  customGradleTask: string | null;
  customApkPath: string | null;
  archivedApkPath: string | null;
}

export interface AndroidInstallResult {
  status: 'installed' | 'signature_conflict' | string;
  launched: boolean;
  message: string;
}

export interface AndroidLogcatSnapshot {
  packageName: string;
  deviceSerial: string;
  capturedAt: number;
  lines: string[];
}

export interface GitCommitTarget {
  id: string;
  name: string;
  repoDir: string | null;
}

export interface PairedBuildResult {
  tasks: BuildTaskSummary[];
  warnings: string[];
}
