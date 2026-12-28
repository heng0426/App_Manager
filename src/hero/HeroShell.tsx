import { useEffect, useMemo, useRef, useState } from 'react';
import { getCurrentWindow } from '@tauri-apps/api/window';
import {
  Archive,
  ArrowDownToLine,
  Boxes,
  Copy,
  FolderKanban,
  Loader2,
  Minus,
  Monitor,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  Settings,
  Skull,
  Smartphone,
  Square,
  Terminal,
  X,
} from 'lucide-react';
import {
  Button,
  Chip,
  Kbd,
  Separator,
  Skeleton,
  Surface,
  Tabs,
  Toast,
  Tooltip,
} from '@heroui/react';
import appIconUrl from '../../src-tauri/icons/128x128.png';
import { HeroAndroidView } from '@/hero/HeroAndroidView';
import { HeroBackupView } from '@/hero/HeroBackupView';
import { HeroBuildLogDrawer } from '@/hero/HeroBuildLogDrawer';
import {
  HeroAddAppDialog,
  HeroAppUpdateDialog,
  HeroConfirmDialog,
  HeroGitCommitDialog,
  HeroGroupDialog,
  HeroRestoreDialog,
} from '@/hero/HeroDialogs';
import { HeroOssView, type HeroOssSubTab } from '@/hero/HeroOssView';
import { HeroSettingsView } from '@/hero/HeroSettingsView';
import { HeroWindowsView } from '@/hero/HeroWindowsView';
import { formatBytes } from '@/lib/format';
import type { AppShellProps } from '@/shell-types';
import type { ManagedAppView, NavSection } from '@/types';

type WinSubFilter = 'all' | 'running' | 'stale';

export function HeroShell(props: AppShellProps) {
  const {
    snapshot,
    androidSnapshot,
    ossSnapshot,
    nav,
    onNavigate,
    search,
    onSearchChange,
    uiStyle,
    onChangeUiStyle,
    refreshing,
    busyAppId,
    selectedAppId,
    onSelectApp,
    androidFocusAppId,
    onAndroidFocusConsumed,
    buildDrawerOpen,
    onBuildDrawerOpenChange,
    selectedBuildTaskId,
    onSelectBuildTask,
    addOpen,
    onAddOpenChange,
    groupDialog,
    onGroupDialogChange,
    restoreInspect,
    onRestoreInspectChange,
    gitCommitTarget,
    onGitCommitTargetChange,
    forceKillPrompt,
    onForceKillPromptChange,
    removePrompt,
    onRemovePromptChange,
    updateStatus,
    updateDialogOpen,
    onUpdateDialogOpenChange,
    apps,
    groups,
    builds,
    activeBuildCount,
    androidByWinId,
    winByAndroidId,
    hasOnlineAndroidDevice,
    activeGroup,
    filteredApps,
    canReorder,
    hasUpdateBadge,
    onRefreshAll,
    onNotify,
    onAndroidSnapshotChange,
    onOssSnapshotChange,
    onLaunchOrFocus,
    onHideWindow,
    onCloseApp,
    onForceKill,
    onDeployNow,
    onMarkUpToDate,
    onDeployAllBuilt,
    onBuildAndDeploy,
    onCancelBuild,
    onJumpToAndroid,
    onJumpToWindows,
    onPairedLaunch,
    onPairedClose,
    onPairedBuild,
    onGitCommitted,
    onAddManualApp,
    onSaveApp,
    onConfirmRemove,
    onSaveGroup,
    onDeleteGroup,
    onLaunchGroup,
    onCloseGroup,
    onToggleAutostart,
    onSaveSettings,
    onOpenPath,
    onOpenUrl,
    onReorderVisible,
    onRescanWorkspace,
    onRestoreHiddenApps,
    onCheckUpdate,
    onSaveUpdateSettings,
    onStartUpdateDownload,
    onCancelUpdateDownload,
    onApplyUpdate,
    onSkipUpdateVersion,
    onExportManualUpdate,
    onRelaunchAdmin,
    onRetryUpdateCheck,
    onBuildStarted,
  } = props;

  const [maximized, setMaximized] = useState(false);
  const [winSubFilter, setWinSubFilter] = useState<WinSubFilter>('all');
  const [ossSubTab, setOssSubTab] = useState<HeroOssSubTab>('all');
  const [heroViewMode, setHeroViewMode] = useState<'list' | 'grid'>(() => {
    try {
      return localStorage.getItem('app-manager.hero-view-mode') === 'grid' ? 'grid' : 'list';
    } catch {
      return 'list';
    }
  });

  const handleHeroViewModeChange = (mode: 'list' | 'grid') => {
    setHeroViewMode(mode);
    try {
      localStorage.setItem('app-manager.hero-view-mode', mode);
    } catch {
      // ignore
    }
  };

  const lastForceKillRef = useRef<ManagedAppView | null>(null);
  const lastRemoveRef = useRef<ManagedAppView | null>(null);
  if (forceKillPrompt) lastForceKillRef.current = forceKillPrompt;
  if (removePrompt) lastRemoveRef.current = removePrompt;

  useEffect(() => {
    const win = getCurrentWindow();
    void win.isMaximized().then(setMaximized).catch(() => {});
    let unlisten: (() => void) | undefined;
    void win
      .onResized(() => {
        void win.isMaximized().then(setMaximized).catch(() => {});
      })
      .then((fn) => {
        unlisten = fn;
      })
      .catch(() => {});
    return () => {
      unlisten?.();
    };
  }, []);

  // Keep winSubFilter synchronized if nav switches externally to 'running'
  useEffect(() => {
    if (nav.kind === 'running') {
      setWinSubFilter('running');
    } else if (nav.kind === 'all' && winSubFilter === 'running') {
      setWinSubFilter('all');
    }
  }, [nav.kind]);

  // Clear selected app if switching into a scene group that does not contain it
  useEffect(() => {
    if (nav.kind === 'group' && activeGroup && selectedAppId) {
      if (!activeGroup.appIds.includes(selectedAppId)) {
        onSelectApp(null);
      }
    }
  }, [nav.kind, activeGroup?.id, activeGroup?.appIds, selectedAppId, onSelectApp]);

  const runningApps = useMemo(() => apps.filter((a) => a.runtime.state !== 'stopped'), [apps]);
  const totalMemory = useMemo(
    () => runningApps.reduce((sum, a) => sum + a.runtime.memoryBytes, 0),
    [runningApps],
  );
  const staleCount = useMemo(
    () =>
      apps.filter(
        (a) =>
          a.gitBuild.syncState === 'buildBehind' ||
          a.gitBuild.syncState === 'notDeployed' ||
          a.gitBuild.syncState === 'notBuilt',
      ).length,
    [apps],
  );

  const visibleWindowsApps = useMemo(() => {
    if (nav.kind === 'all' && winSubFilter === 'stale') {
      return filteredApps.filter(
        (a) =>
          a.gitBuild.syncState === 'buildBehind' ||
          a.gitBuild.syncState === 'notDeployed' ||
          a.gitBuild.syncState === 'notBuilt',
      );
    }
    return filteredApps;
  }, [filteredApps, nav.kind, winSubFilter]);

  const windowsCanReorder = canReorder && (nav.kind !== 'all' || winSubFilter === 'all');

  const androidAppCount = androidSnapshot
    ? androidSnapshot.apps.length
    : (snapshot?.androidAppCount ?? 0);
  const onlineAndroidCount = useMemo(
    () => (androidSnapshot?.devices ?? []).filter((d) => d.state === 'device').length,
    [androidSnapshot?.devices],
  );
  const ossAppCount = ossSnapshot?.apps.length ?? 0;
  const ossUpdatableCount = ossSnapshot?.updatableCount ?? 0;
  const ossCandidateCount = ossSnapshot?.candidates.length ?? 0;

  const isNavActive = (candidate: NavSection) => {
    if (candidate.kind === 'all') return nav.kind === 'all' || nav.kind === 'running';
    if (nav.kind !== candidate.kind) return false;
    if (nav.kind === 'group' && candidate.kind === 'group') {
      return nav.groupId === candidate.groupId;
    }
    return true;
  };

  const isSplitWorkbench =
    nav.kind === 'all' ||
    nav.kind === 'running' ||
    nav.kind === 'group' ||
    nav.kind === 'android' ||
    nav.kind === 'oss';

  const pageTitle = (() => {
    switch (nav.kind) {
      case 'all':
      case 'running':
        return 'Windows 应用';
      case 'group':
        return activeGroup?.name ?? '场景分组';
      case 'android':
        return 'Android 控制台';
      case 'oss':
        return '开源软件';
      case 'backup':
        return '配置备份';
      case 'settings':
        return '应用设置';
    }
  })();

  const handleMinimize = () => void getCurrentWindow().minimize().catch(() => {});
  const handleToggleMax = () => void getCurrentWindow().toggleMaximize().catch(() => {});
  const handleClose = () => void getCurrentWindow().close().catch(() => {});

  return (
    <div className="flex h-full w-full overflow-hidden bg-background text-foreground">
      {/* Left Navigation Sidebar (216px, bg-surface, border-r border-separator) */}
      <aside className="flex w-[216px] shrink-0 flex-col border-r border-separator bg-surface select-none">
        {/* Brand Header (48px, draggable) */}
        <div
          data-tauri-drag-region
          className="flex h-12 shrink-0 items-center justify-between gap-2 px-4"
        >
          <div data-tauri-drag-region className="flex min-w-0 items-center gap-2.5">
            <img
              src={appIconUrl}
              alt="App Manager"
              draggable={false}
              className="pointer-events-none size-6 shrink-0 object-contain"
            />
            <span
              data-tauri-drag-region
              className="truncate text-[14px] font-semibold tracking-[-0.015em] text-foreground"
            >
              App Manager
            </span>
          </div>
          {snapshot?.appVersion && (
            <span
              data-tauri-drag-region
              className="shrink-0 font-mono text-[10.5px] text-muted tabular-nums"
            >
              V{snapshot.appVersion}
            </span>
          )}
        </div>

        {/* Navigation Links + Scene Groups */}
        <div className="scroll-stable flex-1 overflow-x-hidden overflow-y-auto px-2.5 py-2">
          <nav aria-label="主功能导航" className="space-y-1">
            {/* Windows Apps */}
            <button
              type="button"
              onClick={() => {
                setWinSubFilter('all');
                onNavigate({ kind: 'all' });
              }}
              className={`group flex h-9 w-full cursor-pointer items-center justify-between gap-2 rounded-xl px-3 text-[13px] transition-colors duration-150 focus-visible:ring-2 focus-visible:ring-focus ${
                isNavActive({ kind: 'all' })
                  ? 'bg-accent-soft font-medium text-accent'
                  : 'text-foreground/80 hover:bg-default/75 hover:text-foreground'
              }`}
            >
              <span className="flex min-w-0 items-center gap-2.5">
                <Monitor
                  className={`size-4 shrink-0 ${
                    isNavActive({ kind: 'all' })
                      ? 'text-accent'
                      : 'text-muted group-hover:text-foreground'
                  }`}
                />
                <span className="truncate">Windows 应用</span>
              </span>
              <Chip
                size="sm"
                variant="soft"
                color={runningApps.length > 0 ? 'success' : 'default'}
                className="h-5 shrink-0 px-1.5 font-mono text-[10.5px] tabular-nums"
              >
                {runningApps.length > 0 ? `${runningApps.length}/${apps.length}` : apps.length}
              </Chip>
            </button>

            {/* Android Apps */}
            <button
              type="button"
              onClick={() => onNavigate({ kind: 'android' })}
              className={`group flex h-9 w-full cursor-pointer items-center justify-between gap-2 rounded-xl px-3 text-[13px] transition-colors duration-150 focus-visible:ring-2 focus-visible:ring-focus ${
                isNavActive({ kind: 'android' })
                  ? 'bg-accent-soft font-medium text-accent'
                  : 'text-foreground/80 hover:bg-default/75 hover:text-foreground'
              }`}
            >
              <span className="flex min-w-0 items-center gap-2.5">
                <Smartphone
                  className={`size-4 shrink-0 ${
                    isNavActive({ kind: 'android' })
                      ? 'text-accent'
                      : 'text-muted group-hover:text-foreground'
                  }`}
                />
                <span className="truncate">Android 应用</span>
              </span>
              <span className="flex shrink-0 items-center gap-1.5">
                {onlineAndroidCount > 0 && <span className="size-2 rounded-full bg-success" />}
                <Chip
                  size="sm"
                  variant="soft"
                  color="default"
                  className="h-5 px-1.5 font-mono text-[10.5px] tabular-nums"
                >
                  {androidAppCount}
                </Chip>
              </span>
            </button>

            {/* GitHub OSS */}
            <button
              type="button"
              onClick={() => onNavigate({ kind: 'oss' })}
              className={`group flex h-9 w-full cursor-pointer items-center justify-between gap-2 rounded-xl px-3 text-[13px] transition-colors duration-150 focus-visible:ring-2 focus-visible:ring-focus ${
                isNavActive({ kind: 'oss' })
                  ? 'bg-accent-soft font-medium text-accent'
                  : 'text-foreground/80 hover:bg-default/75 hover:text-foreground'
              }`}
            >
              <span className="flex min-w-0 items-center gap-2.5">
                <Boxes
                  className={`size-4 shrink-0 ${
                    isNavActive({ kind: 'oss' })
                      ? 'text-accent'
                      : 'text-muted group-hover:text-foreground'
                  }`}
                />
                <span className="truncate">开源软件</span>
              </span>
              <span className="flex shrink-0 items-center gap-1">
                {ossUpdatableCount > 0 && (
                  <Tooltip>
                    <Tooltip.Trigger className="inline-flex">
                      <Chip
                        size="sm"
                        variant="soft"
                        color="warning"
                        className="h-5 px-1.5 font-mono text-[10.5px] tabular-nums"
                      >
                        {ossUpdatableCount}
                      </Chip>
                    </Tooltip.Trigger>
                    <Tooltip.Content>{ossUpdatableCount} 款开源软件有新版本</Tooltip.Content>
                  </Tooltip>
                )}
                <Chip
                  size="sm"
                  variant="soft"
                  color="default"
                  className="h-5 px-1.5 font-mono text-[10.5px] tabular-nums"
                >
                  {ossAppCount}
                </Chip>
              </span>
            </button>
          </nav>

          {/* Scene Groups */}
          <div className="mt-5">
            <div className="mb-1.5 flex items-center justify-between px-2.5">
              <span className="text-[11px] font-semibold tracking-wider text-muted uppercase">
                场景分组
              </span>
              <Tooltip>
                <Button
                  isIconOnly
                  size="sm"
                  variant="ghost"
                  aria-label="新建场景分组"
                  onPress={() => onGroupDialogChange({ open: true, editing: null })}
                  className="size-6 min-w-6 rounded-md text-muted hover:text-foreground [&_svg]:size-3.5"
                >
                  <Plus />
                </Button>
                <Tooltip.Content>新建分组</Tooltip.Content>
              </Tooltip>
            </div>

            {groups.length === 0 ? (
              <button
                type="button"
                onClick={() => onGroupDialogChange({ open: true, editing: null })}
                className="flex h-9 w-full cursor-pointer items-center gap-2 rounded-xl border border-dashed border-border px-3 text-xs text-muted transition-colors hover:border-accent/50 hover:text-accent"
              >
                <FolderKanban className="size-3.5 shrink-0" />
                <span className="truncate">创建场景分组</span>
              </button>
            ) : (
              <div className="space-y-1">
                {groups.map((g) => {
                  const active = isNavActive({ kind: 'group', groupId: g.id });
                  const runningInGroup = apps.filter(
                    (a) => g.appIds.includes(a.app.id) && a.runtime.state !== 'stopped',
                  ).length;
                  return (
                    <div
                      key={g.id}
                      className={`group flex h-9 items-center rounded-xl transition-colors ${
                        active
                          ? 'bg-accent-soft text-accent'
                          : 'text-foreground/80 hover:bg-default/75 hover:text-foreground'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => onNavigate({ kind: 'group', groupId: g.id })}
                        className="flex min-w-0 flex-1 cursor-pointer items-center gap-2.5 pr-1 pl-3 text-left text-[13px]"
                      >
                        <span
                          className="size-2.5 shrink-0 rounded-full"
                          style={{ backgroundColor: g.color || '#0074EE' }}
                        />
                        <span className={`truncate ${active ? 'font-medium' : ''}`}>{g.name}</span>
                      </button>

                      <div className="flex shrink-0 items-center gap-0.5 pr-1.5">
                        <Tooltip>
                          <Button
                            isIconOnly
                            size="sm"
                            variant="ghost"
                            aria-label="启动整组"
                            onPress={() => onLaunchGroup(g.id)}
                            className="hidden size-6 min-w-6 text-success hover:bg-success/15 group-hover:inline-flex [&_svg]:size-3"
                          >
                            <Play className="fill-current" />
                          </Button>
                          <Tooltip.Content>{g.launchSilent ? '静默启组' : '启动整组'}</Tooltip.Content>
                        </Tooltip>
                        {runningInGroup > 0 && (
                          <Tooltip>
                            <Button
                              isIconOnly
                              size="sm"
                              variant="ghost"
                              aria-label="关闭整组"
                              onPress={() => onCloseGroup(g.id)}
                              className="hidden size-6 min-w-6 text-danger hover:bg-danger/15 group-hover:inline-flex [&_svg]:size-3"
                            >
                              <Square className="fill-current" />
                            </Button>
                            <Tooltip.Content>关闭整组</Tooltip.Content>
                          </Tooltip>
                        )}
                        <span className="px-1.5 font-mono text-[10.5px] text-muted tabular-nums group-hover:hidden">
                          {runningInGroup}/{g.appIds.length}
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          <Separator className="my-4" />

          {/* Utility Links */}
          <div className="space-y-1">
            <button
              type="button"
              onClick={() => onNavigate({ kind: 'backup' })}
              className={`group flex h-9 w-full cursor-pointer items-center justify-between gap-2 rounded-xl px-3 text-[13px] transition-colors duration-150 focus-visible:ring-2 focus-visible:ring-focus ${
                isNavActive({ kind: 'backup' })
                  ? 'bg-accent-soft font-medium text-accent'
                  : 'text-foreground/80 hover:bg-default/75 hover:text-foreground'
              }`}
            >
              <span className="flex min-w-0 items-center gap-2.5">
                <Archive
                  className={`size-4 shrink-0 ${
                    isNavActive({ kind: 'backup' })
                      ? 'text-accent'
                      : 'text-muted group-hover:text-foreground'
                  }`}
                />
                <span className="truncate">配置备份</span>
              </span>
            </button>

            <button
              type="button"
              onClick={() => onNavigate({ kind: 'settings' })}
              className={`group flex h-9 w-full cursor-pointer items-center justify-between gap-2 rounded-xl px-3 text-[13px] transition-colors duration-150 focus-visible:ring-2 focus-visible:ring-focus ${
                isNavActive({ kind: 'settings' })
                  ? 'bg-accent-soft font-medium text-accent'
                  : 'text-foreground/80 hover:bg-default/75 hover:text-foreground'
              }`}
            >
              <span className="flex min-w-0 items-center gap-2.5">
                <Settings
                  className={`size-4 shrink-0 ${
                    isNavActive({ kind: 'settings' })
                      ? 'text-accent'
                      : 'text-muted group-hover:text-foreground'
                  }`}
                />
                <span className="truncate">设置</span>
              </span>
              {hasUpdateBadge && <span aria-label="有可用更新" className="size-2 shrink-0 rounded-full bg-danger" />}
            </button>
          </div>
        </div>

        {/* Sidebar Footer: Update Banner + Live Fleet Dock */}
        <div className="shrink-0 space-y-2 border-t border-separator p-2.5">
          {hasUpdateBadge && updateStatus && (
            <button
              type="button"
              onClick={() => onUpdateDialogOpenChange(true)}
              className="flex w-full cursor-pointer items-center justify-between gap-2 rounded-xl bg-accent-soft px-3 py-2 text-left text-xs font-medium text-accent transition-colors hover:bg-accent-soft-hover"
            >
              <span className="flex min-w-0 items-center gap-1.5 truncate">
                <ArrowDownToLine className="size-3.5 shrink-0" />
                <span className="truncate">
                  {updateStatus.phase === 'ready_to_install'
                    ? '重启安装新版本'
                    : updateStatus.latestWindows
                      ? `新版 V${updateStatus.latestWindows.version}`
                      : '有可用更新'}
                </span>
              </span>
            </button>
          )}

          <Surface variant="secondary" className="space-y-1.5 rounded-xl px-3 py-2.5">
            <div className="flex items-center justify-between gap-2 text-[11.5px]">
              <span className="flex min-w-0 items-center gap-1.5 font-medium text-foreground">
                <span
                  className={`size-2 shrink-0 rounded-full ${
                    runningApps.length > 0 ? 'bg-success' : 'bg-muted/45'
                  }`}
                />
                <span className="truncate font-mono tabular-nums">{runningApps.length} 运行中</span>
              </span>
              <span className="shrink-0 font-mono text-[10.5px] text-muted tabular-nums">
                {totalMemory > 0 ? formatBytes(totalMemory) : '0 MB'}
              </span>
            </div>

            <div className="flex items-center justify-between gap-2 text-[10.5px] text-muted">
              <span className="truncate">
                {onlineAndroidCount > 0 ? `${onlineAndroidCount} 台真机在线` : '无真机连接'}
              </span>
              {activeBuildCount > 0 ? (
                <button
                  type="button"
                  onClick={() => onBuildDrawerOpenChange(true)}
                  className="inline-flex shrink-0 cursor-pointer items-center gap-1 font-medium text-accent hover:underline"
                >
                  <Loader2 className="size-2.5 animate-spin" />
                  构建 {activeBuildCount}
                </button>
              ) : staleCount > 0 ? (
                <span className="shrink-0 font-mono text-warning tabular-nums">{staleCount} 待同步</span>
              ) : (
                <span className="shrink-0 text-success">已就绪</span>
              )}
            </div>
          </Surface>
        </div>
      </aside>

      {/* Right Main Column */}
      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        {/* Slim Draggable Window Header (48px, bg-background border-b border-separator/80) */}
        <header
          data-tauri-drag-region
          className="flex h-12 shrink-0 items-center justify-between gap-3 border-b border-separator/80 bg-background px-5 select-none"
        >
          <div data-tauri-drag-region className="flex min-w-0 items-center gap-3.5">
            <div data-tauri-drag-region className="flex min-w-0 items-center gap-2">
              {nav.kind === 'group' && activeGroup && (
                <span
                  className="size-2.5 shrink-0 rounded-full"
                  style={{ backgroundColor: activeGroup.color || '#0074EE' }}
                />
              )}
              <h1
                data-tauri-drag-region
                className="truncate text-[15px] font-semibold tracking-[-0.015em] text-foreground"
              >
                {pageTitle}
              </h1>
            </div>

            {/* Contextual Group Controls in Top Bar */}
            {nav.kind === 'group' && activeGroup && (
              <div className="flex shrink-0 items-center gap-1.5">
                <Button
                  size="sm"
                  variant="primary"
                  onPress={() => onLaunchGroup(activeGroup.id)}
                  className="h-7 px-2.5 text-xs [&_svg]:size-3"
                >
                  <Play className="fill-current" />
                  {activeGroup.launchSilent ? '静默启组' : '整组启动'}
                </Button>
                <Button
                  size="sm"
                  variant="danger-soft"
                  onPress={() => onCloseGroup(activeGroup.id)}
                  className="h-7 px-2.5 text-xs [&_svg]:size-3"
                >
                  <Square className="fill-current" />
                  整组关闭
                </Button>
                <Button
                  size="sm"
                  variant="secondary"
                  onPress={() => onGroupDialogChange({ open: true, editing: activeGroup })}
                  className="h-7 px-2.5 text-xs [&_svg]:size-3"
                >
                  <Pencil />
                  编辑分组
                </Button>
              </div>
            )}

            {/* Contextual Sub-Tabs for Windows Apps */}
            {(nav.kind === 'all' || nav.kind === 'running') && (
              <Tabs
                selectedKey={nav.kind === 'running' ? 'running' : winSubFilter}
                onSelectionChange={(k) => {
                  if (k === 'all') {
                    setWinSubFilter('all');
                    onNavigate({ kind: 'all' });
                  } else if (k === 'running') {
                    setWinSubFilter('running');
                    onNavigate({ kind: 'running' });
                  } else if (k === 'stale') {
                    setWinSubFilter('stale');
                    onNavigate({ kind: 'all' });
                  }
                }}
                className="w-auto"
              >
                <Tabs.ListContainer>
                  <Tabs.List aria-label="Windows 应用筛选" className="p-0.5">
                    <Tabs.Tab id="all" className="h-7 px-2.5 text-xs">
                      全部 ({apps.length})
                      <Tabs.Indicator />
                    </Tabs.Tab>
                    <Tabs.Tab id="running" className="h-7 px-2.5 text-xs">
                      运行中 ({runningApps.length})
                      <Tabs.Indicator />
                    </Tabs.Tab>
                    <Tabs.Tab id="stale" className="h-7 px-2.5 text-xs">
                      待同步{staleCount > 0 ? ` (${staleCount})` : ''}
                      <Tabs.Indicator />
                    </Tabs.Tab>
                  </Tabs.List>
                </Tabs.ListContainer>
              </Tabs>
            )}

            {/* Contextual Sub-Tabs for OSS */}
            {nav.kind === 'oss' && (
              <Tabs
                selectedKey={ossSubTab}
                onSelectionChange={(k) => {
                  if (k === 'all' || k === 'updatable' || k === 'candidates') setOssSubTab(k);
                }}
                className="w-auto"
              >
                <Tabs.ListContainer>
                  <Tabs.List aria-label="开源软件视图" className="p-0.5">
                    <Tabs.Tab id="all" className="h-7 px-2.5 text-xs">
                      已纳管 ({ossAppCount})
                      <Tabs.Indicator />
                    </Tabs.Tab>
                    <Tabs.Tab id="updatable" className="h-7 px-2.5 text-xs">
                      可更新{ossUpdatableCount > 0 ? ` (${ossUpdatableCount})` : ''}
                      <Tabs.Indicator />
                    </Tabs.Tab>
                    <Tabs.Tab id="candidates" className="h-7 px-2.5 text-xs">
                      待确认{ossCandidateCount > 0 ? ` (${ossCandidateCount})` : ''}
                      <Tabs.Indicator />
                    </Tabs.Tab>
                  </Tabs.List>
                </Tabs.ListContainer>
              </Tabs>
            )}
          </div>

          {/* Right Action Cluster + Native-Feel Window Controls */}
          <div className="flex shrink-0 items-center gap-1.5">
            {snapshot?.settings.globalHotkey && (
              <Tooltip>
                <Tooltip.Trigger className="hidden items-center sm:inline-flex">
                  {snapshot.hotkeyConflict ? (
                    <Chip size="sm" variant="soft" color="warning">
                      热键冲突
                    </Chip>
                  ) : (
                    <Kbd className="text-[11px]">
                      <Kbd.Content>{snapshot.settings.globalHotkey}</Kbd.Content>
                    </Kbd>
                  )}
                </Tooltip.Trigger>
                <Tooltip.Content>
                  {snapshot.hotkeyConflict ?? `全局呼出快捷键：${snapshot.settings.globalHotkey}`}
                </Tooltip.Content>
              </Tooltip>
            )}

            <Button
              size="sm"
              variant={activeBuildCount > 0 ? 'primary' : 'secondary'}
              onPress={() => onBuildDrawerOpenChange(!buildDrawerOpen)}
              className="h-7.5 px-2.5 text-xs [&_svg]:size-3.5"
            >
              {activeBuildCount > 0 ? <Loader2 className="animate-spin" /> : <Terminal />}
              {activeBuildCount > 0 ? `构建中 (${activeBuildCount})` : '构建日志'}
            </Button>

            <Tooltip>
              <Button
                isIconOnly
                size="sm"
                variant="ghost"
                isDisabled={refreshing}
                aria-label="刷新全部状态"
                onPress={onRefreshAll}
                className="size-8 rounded-lg text-muted hover:text-foreground [&_svg]:size-3.5"
              >
                <RefreshCw className={refreshing ? 'animate-spin' : undefined} />
              </Button>
              <Tooltip.Content>刷新应用与设备状态</Tooltip.Content>
            </Tooltip>

            <Separator orientation="vertical" className="mx-0.5 h-4" />

            <Tooltip>
              <Button
                isIconOnly
                size="sm"
                variant="ghost"
                aria-label="最小化"
                onPress={handleMinimize}
                className="size-8 rounded-lg text-muted hover:text-foreground [&_svg]:size-3.5"
              >
                <Minus />
              </Button>
              <Tooltip.Content>最小化</Tooltip.Content>
            </Tooltip>

            <Tooltip>
              <Button
                isIconOnly
                size="sm"
                variant="ghost"
                aria-label={maximized ? '还原窗口' : '最大化窗口'}
                onPress={handleToggleMax}
                className="size-8 rounded-lg text-muted hover:text-foreground [&_svg]:size-3.5"
              >
                {maximized ? <Copy /> : <Square />}
              </Button>
              <Tooltip.Content>{maximized ? '还原' : '最大化'}</Tooltip.Content>
            </Tooltip>

            <Tooltip>
              <Button
                isIconOnly
                size="sm"
                variant="ghost"
                aria-label="关闭窗口"
                onPress={handleClose}
                className="size-8 rounded-lg text-muted hover:bg-danger/15 hover:text-danger [&_svg]:size-3.5"
              >
                <X />
              </Button>
              <Tooltip.Content>关闭</Tooltip.Content>
            </Tooltip>
          </div>
        </header>

        {/* Main Content Viewport */}
        <main
          className={`min-h-0 flex-1 overflow-x-hidden ${
            isSplitWorkbench
              ? 'overflow-hidden p-3.5'
              : 'scroll-stable overflow-y-auto px-6 py-5'
          }`}
        >
          {!snapshot ? (
            <div className="mx-auto max-w-[1140px] space-y-4">
              <div className="grid grid-cols-12 gap-5">
                <div className="col-span-7 space-y-4">
                  <Skeleton className="h-56 w-full rounded-2xl" />
                  <Skeleton className="h-32 w-full rounded-2xl" />
                </div>
                <div className="col-span-5">
                  <Skeleton className="h-92 w-full rounded-2xl" />
                </div>
              </div>
            </div>
          ) : (
            <div className={isSplitWorkbench ? 'h-full w-full' : 'mx-auto max-w-[1140px]'}>
              {nav.kind === 'android' ? (
                <HeroAndroidView
                  snapshot={androidSnapshot}
                  winByAndroidId={winByAndroidId}
                  initialSelectedAppId={androidFocusAppId}
                  onInitialSelectedConsumed={onAndroidFocusConsumed}
                  viewMode={heroViewMode}
                  onViewModeChange={handleHeroViewModeChange}
                  onSnapshotChange={onAndroidSnapshotChange}
                  onNotify={onNotify}
                  onBuildStarted={(taskId) => onBuildStarted(taskId)}
                  onPairedLaunch={onPairedLaunch}
                  onPairedClose={onPairedClose}
                  onPairedBuild={onPairedBuild}
                  onJumpToWindows={onJumpToWindows}
                  onOpenBuildLog={() => onBuildDrawerOpenChange(true)}
                  onOpenGitCommit={onGitCommitTargetChange}
                  onOpenPath={onOpenPath}
                  onOpenUrl={onOpenUrl}
                />
              ) : nav.kind === 'oss' ? (
                <HeroOssView
                  snapshot={ossSnapshot}
                  subTab={ossSubTab}
                  onSubTabChange={setOssSubTab}
                  viewMode={heroViewMode}
                  onViewModeChange={handleHeroViewModeChange}
                  onSnapshotChange={onOssSnapshotChange}
                  onNotify={onNotify}
                  onJumpToWindows={onJumpToWindows}
                  onOpenPath={onOpenPath}
                  onOpenUrl={onOpenUrl}
                />
              ) : nav.kind === 'backup' ? (
                <HeroBackupView
                  hengDocRoot={snapshot.hengDocRoot}
                  onNotify={onNotify}
                  onOpenPath={onOpenPath}
                  onOpenRestoreDialog={onRestoreInspectChange}
                />
              ) : nav.kind === 'settings' ? (
                <HeroSettingsView
                  appVersion={snapshot.appVersion || '1.8.0'}
                  settings={snapshot.settings}
                  uiStyle={uiStyle}
                  onChangeUiStyle={onChangeUiStyle}
                  androidToolchain={snapshot.androidToolchain}
                  ossSnapshot={ossSnapshot}
                  hotkeyConflict={snapshot.hotkeyConflict}
                  selfDataDir={snapshot.selfDataDir}
                  updateStatus={updateStatus}
                  onSaveSettings={onSaveSettings}
                  onOssSnapshotChange={onOssSnapshotChange}
                  onCheckUpdate={onCheckUpdate}
                  onOpenUpdateDialog={() => onUpdateDialogOpenChange(true)}
                  onSaveUpdateSettings={onSaveUpdateSettings}
                  onNotify={onNotify}
                  onRescan={onRescanWorkspace}
                  onRestoreHidden={onRestoreHiddenApps}
                  onOpenPath={onOpenPath}
                />
              ) : (
                <HeroWindowsView
                  allApps={apps}
                  filteredApps={visibleWindowsApps}
                  groups={groups}
                  androidByWinId={androidByWinId}
                  hasOnlineAndroidDevice={hasOnlineAndroidDevice}
                  activeGroup={activeGroup}
                  canReorder={windowsCanReorder}
                  search={search}
                  onSearchChange={onSearchChange}
                  viewMode={heroViewMode}
                  onViewModeChange={handleHeroViewModeChange}
                  busyAppId={busyAppId}
                  selectedAppId={selectedAppId}
                  onSelectApp={onSelectApp}
                  onAddApp={() => onAddOpenChange(true)}
                  onReorder={onReorderVisible}
                  onLaunchOrFocus={onLaunchOrFocus}
                  onHideWindow={onHideWindow}
                  onCloseApp={onCloseApp}
                  onForceKill={onForceKill}
                  onDeployNow={onDeployNow}
                  onMarkUpToDate={onMarkUpToDate}
                  onDeployAllBuilt={onDeployAllBuilt}
                  onBuildAndDeploy={onBuildAndDeploy}
                  onPairedLaunch={onPairedLaunch}
                  onPairedClose={onPairedClose}
                  onPairedBuild={onPairedBuild}
                  onToggleAutostart={onToggleAutostart}
                  onSaveApp={onSaveApp}
                  onRemoveApp={onRemovePromptChange}
                  onOpenGitCommit={(item) =>
                    onGitCommitTargetChange({
                      id: item.app.id,
                      name: item.app.name,
                      repoDir: item.app.repoDir,
                    })
                  }
                  onOpenBuildLog={() => onBuildDrawerOpenChange(true)}
                  onJumpToAndroid={onJumpToAndroid}
                  onOpenPath={onOpenPath}
                  onOpenUrl={onOpenUrl}
                  onCreateGroup={() => onGroupDialogChange({ open: true, editing: null })}
                  onLaunchGroup={onLaunchGroup}
                  onCloseGroup={onCloseGroup}
                />
              )}
            </div>
          )}
        </main>
      </div>

      {/* Build Logs Slide-Over */}
      <HeroBuildLogDrawer
        open={buildDrawerOpen}
        tasks={builds}
        selectedTaskId={selectedBuildTaskId}
        onSelectTask={onSelectBuildTask}
        onCancelBuild={onCancelBuild}
        onClose={() => onBuildDrawerOpenChange(false)}
      />

      {/* HeroUI Modals & AlertDialogs */}
      <HeroAddAppDialog open={addOpen} onOpenChange={onAddOpenChange} onSubmit={onAddManualApp} />

      <HeroGroupDialog
        open={groupDialog.open}
        editing={groupDialog.editing}
        apps={apps}
        onOpenChange={(o) => onGroupDialogChange({ ...groupDialog, open: o })}
        onSave={onSaveGroup}
        onDelete={onDeleteGroup}
      />

      <HeroRestoreDialog
        inspect={restoreInspect}
        onClose={() => onRestoreInspectChange(null)}
        onRefreshInspect={onRestoreInspectChange}
        onRestored={(msg) => onNotify('success', msg)}
        onError={(msg) => onNotify('error', msg)}
      />

      <HeroGitCommitDialog
        item={gitCommitTarget}
        onClose={() => onGitCommitTargetChange(null)}
        onOpenPath={onOpenPath}
        onCommitted={onGitCommitted}
      />

      <HeroConfirmDialog
        open={Boolean(forceKillPrompt)}
        status="danger"
        title="应用尚未退出"
        description={`${lastForceKillRef.current?.app.name ?? ''} 收到关闭信号后仍未退出（可能有未保存弹窗）。是否强制终止进程？`}
        confirmLabel="强制终止"
        confirmIcon={<Skull />}
        onClose={() => onForceKillPromptChange(null)}
        onConfirm={() => {
          const target = forceKillPrompt;
          onForceKillPromptChange(null);
          if (target) onForceKill(target.app.id);
        }}
      />

      <HeroConfirmDialog
        open={Boolean(removePrompt)}
        status="danger"
        title="移除应用"
        description={`确定从列表移除「${lastRemoveRef.current?.app.name ?? ''}」？此操作不会删除硬盘上的程序文件或源码。`}
        confirmLabel="确认移除"
        onClose={() => onRemovePromptChange(null)}
        onConfirm={() => {
          if (removePrompt) void onConfirmRemove(removePrompt);
        }}
      />

      <HeroAppUpdateDialog
        open={updateDialogOpen}
        status={updateStatus}
        onOpenChange={onUpdateDialogOpenChange}
        onStartDownload={onStartUpdateDownload}
        onCancelDownload={onCancelUpdateDownload}
        onApplyUpdate={onApplyUpdate}
        onSkipVersion={onSkipUpdateVersion}
        onExportManual={onExportManualUpdate}
        onRelaunchAdmin={onRelaunchAdmin}
        onRetryCheck={onRetryUpdateCheck}
      />

      <Toast.Provider placement="bottom end" />
    </div>
  );
}
