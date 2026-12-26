export type OssInstallKind =
  | 'inno'
  | 'nsis'
  | 'msi'
  | 'msix'
  | 'portableDir'
  | 'portableSingle'
  | 'unknown';

export type OssUpdateState =
  | 'upToDate'
  | 'updateAvailable'
  | 'skipped'
  | 'notInstalled'
  | 'unknown';

export type OssAuthSource = 'manualPat' | 'ghCli' | 'anonymous';

export type OssTaskKind =
  | 'install'
  | 'update'
  | 'wingetUpdate'
  | 'uninstall'
  | 'batchInstall';

export type OssTaskStage =
  | 'queued'
  | 'downloading'
  | 'extracting'
  | 'stopping'
  | 'installing'
  | 'replacing'
  | 'uninstalling'
  | 'verifying'
  | 'succeeded'
  | 'failed'
  | 'cancelled';

export interface OssSettingsView {
  scanDirs: string[];
  defaultInstallRoot: string;
  excludeDevToolchains: boolean;
  autoCheckUpdates: boolean;
  lastAutoCheckAt: number;
  lastFullScanAt: number;
  hasManualPat: boolean;
}

export interface OssApp {
  id: string;
  name: string;
  repoFullName: string;
  installKind: OssInstallKind;
  installKindManual: boolean;
  installDir: string | null;
  exePath: string | null;
  installedVersion: string | null;
  uninstallString: string | null;
  quietUninstallString: string | null;
  registryKey: string | null;
  wingetId: string | null;
  localRepoDir: string | null;
  linkedManagedAppId: string | null;
  includePrerelease: boolean;
  allowSilentUpdate: boolean;
  skippedVersion: string | null;
  tags: string[];
  note: string;
  order: number;
  addedAt: number;
}

export interface OssCandidate {
  id: string;
  name: string;
  installKind: OssInstallKind;
  installDir: string | null;
  exePath: string | null;
  installedVersion: string | null;
  publisher: string | null;
  homepageUrl: string | null;
  uninstallString: string | null;
  quietUninstallString: string | null;
  registryKey: string | null;
  wingetId: string | null;
  sourceHint: string;
}

export interface OssIgnoredEntry {
  key: string;
  displayName: string;
  reason: string;
  ignoredAt: number;
}

export interface OssAssetInfo {
  name: string;
  downloadUrl: string;
  sizeBytes: number;
  contentType: string;
  inferredKind: OssInstallKind;
  score: number;
  recommended: boolean;
}

export interface OssReleaseInfo {
  tagName: string;
  version: string;
  name: string;
  body: string;
  htmlUrl: string;
  publishedAt: string | null;
  prerelease: boolean;
  assets: OssAssetInfo[];
}

export interface CachedGitHubRepo {
  repoFullName: string;
  description: string | null;
  stars: number;
  license: string | null;
  homepage: string | null;
  defaultBranch: string | null;
  archived: boolean;
  etag: string | null;
  fetchedAt: number;
}

export interface OssGitHubAuthStatus {
  source: OssAuthSource;
  hasManualPat: boolean;
  ghAvailable: boolean;
  ghAccount: string | null;
  rateLimitRemaining: number | null;
  rateLimitLimit: number | null;
  rateLimitReset: number | null;
}

export interface OssTaskSummary {
  taskId: string;
  appId: string | null;
  appName: string;
  repoFullName: string | null;
  kind: OssTaskKind;
  stage: OssTaskStage;
  downloadedBytes: number;
  totalBytes: number;
  speedBps: number;
  percent: number;
  startedAt: number;
  finishedAt: number | null;
  message: string | null;
  error: string | null;
  logs: string[];
}

export interface OssTaskEvent {
  task: OssTaskSummary;
}

export interface OssAppView {
  app: OssApp;
  iconDataUrl: string | null;
  running: boolean;
  pids: number[];
  exeExists: boolean;
  repoInfo: CachedGitHubRepo | null;
  latestRelease: OssReleaseInfo | null;
  updateState: OssUpdateState;
  canWingetUpdate: boolean;
  activeTask: OssTaskSummary | null;
}

export interface OssCandidateView {
  candidate: OssCandidate;
  iconDataUrl: string | null;
}

export interface OssDashboardSnapshot {
  settings: OssSettingsView;
  auth: OssGitHubAuthStatus;
  apps: OssAppView[];
  candidates: OssCandidateView[];
  ignored: OssIgnoredEntry[];
  activeTasks: OssTaskSummary[];
  updatableCount: number;
  scanning: boolean;
  checkingUpdates: boolean;
  lastFullScanAt: number;
  lastAutoCheckAt: number;
}

export interface OssRepoSuggestion {
  repoFullName: string;
  description: string | null;
  stars: number;
  license: string | null;
  htmlUrl: string;
  updatedAt: string | null;
}

export interface OssInstallPreview {
  repoInfo: CachedGitHubRepo;
  release: OssReleaseInfo | null;
  assets: OssAssetInfo[];
  defaultInstallDir: string;
  alreadyManagedAppId: string | null;
}

export interface OssManifestItem {
  name: string;
  repoFullName: string;
  preferredInstallKind: OssInstallKind;
  folderName: string;
  wingetId: string | null;
  includePrerelease: boolean;
  tags: string[];
  note: string;
}

export interface OssImportPreviewItem {
  item: OssManifestItem;
  alreadyInstalled: boolean;
  existingAppId: string | null;
}

export interface OssImportPreview {
  filePath: string;
  exportedAt: string | null;
  items: OssImportPreviewItem[];
}

export interface UpdateOssSettingsInput {
  scanDirs: string[];
  defaultInstallRoot: string;
  excludeDevToolchains: boolean;
  autoCheckUpdates: boolean;
  manualPat: string | null;
}

export interface UpdateOssAppInput {
  id: string;
  name: string;
  repoFullName: string;
  installKind: OssInstallKind;
  installDir: string | null;
  exePath: string | null;
  installedVersion: string | null;
  wingetId: string | null;
  includePrerelease: boolean;
  allowSilentUpdate: boolean;
  skippedVersion: string | null;
  tags: string[];
  note: string;
}

export interface ClaimCandidateInput {
  candidateId: string;
  repoInput: string;
  name: string | null;
}

export interface StartOssInstallInput {
  repoFullName: string;
  appName: string | null;
  releaseTag: string;
  releaseVersion: string;
  assetName: string;
  assetUrl: string;
  assetSize: number;
  assetKind: OssInstallKind;
  targetDir: string;
  includePrerelease: boolean;
  tags: string[];
  note: string;
}

export interface StartOssUpdateInput {
  appId: string;
  assetName: string | null;
  assetUrl: string | null;
  assetSize: number | null;
  assetKind: OssInstallKind | null;
  useWinget: boolean;
  preserveConfigs: boolean;
}

export interface StartBatchImportInput {
  items: OssManifestItem[];
  installRoot: string;
}
