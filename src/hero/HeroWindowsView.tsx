import { useCallback, useLayoutEffect, useMemo, useState, type MouseEvent } from 'react';
import {
  Activity,
  AppWindow,
  ArrowUpRight,
  CheckCircle2,
  Cpu,
  ExternalLink,
  EyeOff,
  FolderCode,
  FolderCog,
  FolderKanban,
  FolderOpen,
  GitBranch,
  GitCommitHorizontal,
  Hammer,
  LayoutGrid,
  List,
  Loader2,
  MoreHorizontal,
  Play,
  Plus,
  Power,
  Radio,
  Save,
  Settings2,
  Skull,
  Smartphone,
  Square,
  Trash2,
  Upload,
  X,
  Zap,
} from 'lucide-react';
import {
  Alert,
  Button,
  Card,
  Chip,
  Input,
  Label,
  SearchField,
  Separator,
  Surface,
  Tabs,
  TextField,
  Tooltip,
} from '@heroui/react';
import { HeroSelect } from '@/hero/HeroSelect';
import {
  HeroContextMenu,
  SettingSwitchRow,
  androidSyncHeroMeta,
  buildSyncHeroMeta,
  runStateHeroMeta,
  type HeroMenuEntry,
} from '@/hero/HeroShared';
import { useSortableDrag } from '@/hooks/useSortableDrag';
import { pickExeFile } from '@/lib/api';
import { formatBytes, formatTimestamp, formatUptime, splitArgsInput } from '@/lib/format';
import type {
  AndroidAppView,
  AppGroup,
  ManagedAppView,
  ProbeKind,
  UpdateAppInput,
} from '@/types';

interface HeroWindowsViewProps {
  allApps: ManagedAppView[];
  filteredApps: ManagedAppView[];
  groups: AppGroup[];
  androidByWinId: Map<string, AndroidAppView>;
  hasOnlineAndroidDevice: boolean;
  activeGroup: AppGroup | null;
  canReorder: boolean;
  search: string;
  onSearchChange: (q: string) => void;
  viewMode: 'grid' | 'list';
  onViewModeChange: (mode: 'grid' | 'list') => void;
  busyAppId: string | null;
  selectedAppId: string | null;
  onSelectApp: (appId: string | null) => void;
  onAddApp: () => void;
  onReorder: (nextIds: string[]) => void;
  onLaunchOrFocus: (appId: string, silent?: boolean) => void;
  onHideWindow: (appId: string) => void;
  onCloseApp: (appId: string) => void;
  onForceKill: (appId: string) => void;
  onDeployNow: (appId: string) => void;
  onMarkUpToDate: (appId: string) => void;
  onDeployAllBuilt: () => void;
  onBuildAndDeploy: (appId: string) => void;
  onPairedLaunch: (winAppId: string, androidAppId: string) => void;
  onPairedClose: (winAppId: string, androidAppId: string) => void;
  onPairedBuild: (winAppId: string, androidAppId: string) => void;
  onToggleAutostart: (appId: string, enabled: boolean) => void;
  onSaveApp: (input: UpdateAppInput) => Promise<void>;
  onRemoveApp: (item: ManagedAppView) => void;
  onOpenGitCommit: (item: ManagedAppView) => void;
  onOpenBuildLog: () => void;
  onJumpToAndroid: (androidAppId: string) => void;
  onOpenPath: (path: string) => void;
  onOpenUrl: (url: string) => void;
  onCreateGroup: () => void;
  onLaunchGroup: (groupId: string) => void;
  onCloseGroup: (groupId: string) => void;
}

const PROBE_OPTIONS: Array<{ value: ProbeKind; label: string }> = [
  { value: 'none', label: '无' },
  { value: 'tcp', label: '本地 TCP' },
  { value: 'glaRelayDynamic', label: 'GlaRelay 动态端口' },
];

export function HeroWindowsView(props: HeroWindowsViewProps) {
  const {
    allApps,
    filteredApps,
    groups,
    androidByWinId,
    hasOnlineAndroidDevice,
    activeGroup,
    canReorder,
    search,
    onSearchChange,
    viewMode,
    onViewModeChange,
    busyAppId,
    selectedAppId,
    onSelectApp,
    onAddApp,
    onReorder,
    onLaunchOrFocus,
    onHideWindow,
    onCloseApp,
    onForceKill,
    onDeployNow,
    onMarkUpToDate,
    onDeployAllBuilt,
    onBuildAndDeploy,
    onPairedLaunch,
    onPairedClose,
    onPairedBuild,
    onToggleAutostart,
    onSaveApp,
    onRemoveApp,
    onOpenGitCommit,
    onOpenBuildLog,
    onJumpToAndroid,
    onOpenPath,
    onOpenUrl,
    onCreateGroup,
    onLaunchGroup,
    onCloseGroup,
  } = props;

  const [contextMenu, setContextMenu] = useState<{ x: number; y: number; item: ManagedAppView } | null>(
    null,
  );

  const externalIds = useMemo(() => filteredApps.map((a) => a.app.id), [filteredApps]);
  const byId = useMemo(
    () => new Map(filteredApps.map((item) => [item.app.id, item])),
    [filteredApps],
  );

  const {
    orderedIds,
    activeId,
    settlingId,
    registerItem,
    handlePointerDown,
    shouldSuppressClick,
  } = useSortableDrag(externalIds, canReorder, onReorder);

  const displayApps = useMemo(
    () => orderedIds.map((id) => byId.get(id)).filter((x): x is ManagedAppView => x !== undefined),
    [orderedIds, byId],
  );

  const selectedItem = useMemo(
    () => allApps.find((a) => a.app.id === selectedAppId) ?? null,
    [allApps, selectedAppId],
  );

  // Fleet telemetry metrics (scoped to active group when inside a scene group)
  const scopeApps = useMemo(
    () =>
      activeGroup
        ? allApps.filter((a) => activeGroup.appIds.includes(a.app.id))
        : allApps,
    [allApps, activeGroup],
  );
  const runningApps = useMemo(
    () => scopeApps.filter((a) => a.runtime.state !== 'stopped'),
    [scopeApps],
  );
  const totalMemory = useMemo(
    () => runningApps.reduce((sum, a) => sum + a.runtime.memoryBytes, 0),
    [runningApps],
  );
  const notDeployedApps = useMemo(
    () => scopeApps.filter((a) => a.gitBuild.syncState === 'notDeployed'),
    [scopeApps],
  );
  const staleApps = useMemo(
    () =>
      scopeApps.filter(
        (a) =>
          a.gitBuild.syncState === 'buildBehind' ||
          a.gitBuild.syncState === 'notDeployed' ||
          a.gitBuild.syncState === 'notBuilt',
      ),
    [scopeApps],
  );
  const dirtyApps = useMemo(
    () => scopeApps.filter((a) => a.gitBuild.hasRepo && a.gitBuild.dirtyCount > 0),
    [scopeApps],
  );
  const probes = useMemo(() => scopeApps.filter((a) => a.probeStatus.configured), [scopeApps]);
  const onlineProbes = useMemo(() => probes.filter((a) => a.probeStatus.online), [probes]);

  const openContextMenu = useCallback((e: MouseEvent, item: ManagedAppView) => {
    e.preventDefault();
    e.stopPropagation();
    setContextMenu({ x: e.clientX, y: e.clientY, item });
  }, []);

  const menuEntries = useMemo<HeroMenuEntry[]>(() => {
    if (!contextMenu) return [];
    const { item } = contextMenu;
    const { app, runtime, gitBuild, hengDoc, effectiveExePath } = item;
    const isRunning = runtime.state !== 'stopped';
    const peer = androidByWinId.get(app.id) ?? null;
    const list: HeroMenuEntry[] = [
      {
        kind: 'item',
        id: 'launch',
        label: isRunning ? '置顶 / 唤醒窗口' : '打开应用',
        icon: isRunning ? <AppWindow /> : <Play />,
        onAction: () => onLaunchOrFocus(app.id, false),
      },
    ];

    if (!isRunning && app.silentArgs.length > 0) {
      list.push({
        kind: 'item',
        id: 'silent',
        label: '静默后台启动',
        icon: <EyeOff />,
        onAction: () => onLaunchOrFocus(app.id, true),
      });
    }
    if (runtime.state === 'runningForeground') {
      list.push({
        kind: 'item',
        id: 'hide',
        label: app.trayResident ? '隐藏到托盘' : '最小化窗口',
        icon: <EyeOff />,
        onAction: () => onHideWindow(app.id),
      });
    }
    if (isRunning) {
      list.push(
        {
          kind: 'item',
          id: 'close',
          label: '关闭应用',
          icon: <Power />,
          onAction: () => onCloseApp(app.id),
        },
        {
          kind: 'item',
          id: 'kill',
          label: '强制终止进程',
          icon: <Skull />,
          danger: true,
          onAction: () => onForceKill(app.id),
        },
      );
    }

    if (gitBuild.hasRepo) {
      list.push({ kind: 'divider', id: 'div-git' });
      list.push({
        kind: 'item',
        id: 'build',
        label: '重新构建并部署',
        icon: <Hammer />,
        disabled: item.isBuilding,
        onAction: () => onBuildAndDeploy(app.id),
      });
      if (gitBuild.buildExeExists) {
        list.push({
          kind: 'item',
          id: 'deploy',
          label: '部署现有 Release 产物',
          icon: <Upload />,
          onAction: () => onDeployNow(app.id),
        });
      }
      if (gitBuild.syncState === 'buildBehind') {
        list.push({
          kind: 'item',
          id: 'uptodate',
          label: '标记为最新',
          icon: <CheckCircle2 />,
          disabled: item.isBuilding,
          onAction: () => onMarkUpToDate(app.id),
        });
      }
      if (gitBuild.dirtyCount > 0) {
        list.push({
          kind: 'item',
          id: 'commit',
          label: `提交改动 (${gitBuild.dirtyCount})`,
          icon: <GitCommitHorizontal />,
          onAction: () => onOpenGitCommit(item),
        });
      }
    }

    if (peer) {
      list.push({ kind: 'divider', id: 'div-peer' });
      if (hasOnlineAndroidDevice && Boolean(peer.deviceState?.installed)) {
        list.push({
          kind: 'item',
          id: 'paired-launch',
          label: '双端联启 (PC + 手机)',
          icon: <Play />,
          onAction: () => onPairedLaunch(app.id, peer.app.id),
        });
      }
      if (hasOnlineAndroidDevice && (isRunning || Boolean(peer.deviceState?.running))) {
        list.push({
          kind: 'item',
          id: 'paired-close',
          label: '双端关闭',
          icon: <Power />,
          onAction: () => onPairedClose(app.id, peer.app.id),
        });
      }
      if (gitBuild.hasRepo && Boolean(peer.app.projectDir)) {
        list.push({
          kind: 'item',
          id: 'paired-build',
          label: '双端重编部署',
          icon: <Hammer />,
          disabled: item.isBuilding || peer.isBuilding,
          onAction: () => onPairedBuild(app.id, peer.app.id),
        });
      }
      list.push({
        kind: 'item',
        id: 'jump-android',
        label: '查看关联 Android 端',
        icon: <Smartphone />,
        trailing: <ArrowUpRight className="size-3.5" />,
        onAction: () => onJumpToAndroid(peer.app.id),
      });
    }

    list.push({ kind: 'divider', id: 'div-path' });
    if (effectiveExePath) {
      list.push({
        kind: 'item',
        id: 'open-exe',
        label: '定位可执行文件',
        icon: <FolderOpen />,
        onAction: () => onOpenPath(effectiveExePath),
      });
    }
    if (app.repoDir) {
      list.push({
        kind: 'item',
        id: 'open-repo',
        label: '打开源码仓库目录',
        icon: <FolderCode />,
        onAction: () => onOpenPath(app.repoDir!),
      });
    }
    if (hengDoc) {
      list.push({
        kind: 'item',
        id: 'open-doc',
        label: '打开 HengSwDoc 配置',
        icon: <FolderCog />,
        onAction: () => onOpenPath(hengDoc.fullPath),
      });
    }
    if (gitBuild.remoteUrl) {
      list.push({
        kind: 'item',
        id: 'open-url',
        label: '打开 GitHub 仓库',
        icon: <ExternalLink />,
        onAction: () => onOpenUrl(gitBuild.remoteUrl!),
      });
    }

    list.push(
      { kind: 'divider', id: 'div-edit' },
      {
        kind: 'item',
        id: 'inspect',
        label: '检视与配置',
        icon: <Settings2 />,
        onAction: () => onSelectApp(app.id),
      },
      {
        kind: 'item',
        id: 'remove',
        label: '从列表移除',
        icon: <Trash2 />,
        danger: true,
        onAction: () => onRemoveApp(item),
      },
    );
    return list;
  }, [
    contextMenu,
    androidByWinId,
    hasOnlineAndroidDevice,
    onLaunchOrFocus,
    onHideWindow,
    onCloseApp,
    onForceKill,
    onBuildAndDeploy,
    onDeployNow,
    onMarkUpToDate,
    onOpenGitCommit,
    onPairedLaunch,
    onPairedClose,
    onPairedBuild,
    onJumpToAndroid,
    onOpenPath,
    onOpenUrl,
    onSelectApp,
    onRemoveApp,
  ]);

  return (
    <div className="flex h-full w-full gap-4 overflow-hidden">
      {/* Left Primary Pane: Fleet Console */}
      <Card className="flex min-w-0 flex-1 flex-col overflow-hidden p-0">
        {/* Top Fleet Telemetry & Toolbar */}
        <div className="shrink-0 space-y-3 border-b border-separator px-4 py-3.5">
          {/* 4-cell compact inset telemetry rail (locked row height for zero-shift alignment) */}
          <div className="grid grid-cols-2 gap-2.5 lg:grid-cols-4">
            <Surface variant="secondary" className="flex items-center justify-between gap-2 rounded-xl px-3 py-2">
              <div className="min-w-0">
                <div className="text-[11px] leading-4 text-muted">运行中</div>
                <div className="flex h-6 items-baseline font-mono text-[15px] font-semibold text-foreground tabular-nums">
                  <span>{runningApps.length}</span>
                  <span className="ml-1 text-xs font-normal text-muted">/ {scopeApps.length}</span>
                </div>
              </div>
              <Activity className={`size-4 shrink-0 ${runningApps.length > 0 ? 'text-success' : 'text-muted/50'}`} />
            </Surface>

            <Surface variant="secondary" className="flex items-center justify-between gap-2 rounded-xl px-3 py-2">
              <div className="min-w-0">
                <div className="text-[11px] leading-4 text-muted">内存占用</div>
                <div className="flex h-6 items-baseline truncate font-mono text-[15px] font-semibold text-foreground tabular-nums">
                  {totalMemory > 0 ? formatBytes(totalMemory) : '0 MB'}
                </div>
              </div>
              <Cpu className="size-4 shrink-0 text-accent" />
            </Surface>

            <Surface variant="secondary" className="flex items-center justify-between gap-2 rounded-xl px-3 py-2">
              <div className="min-w-0">
                <div className="text-[11px] leading-4 text-muted">待同步构建</div>
                <div className="flex h-6 items-center gap-1.5">
                  <span className="font-mono text-[15px] font-semibold text-foreground tabular-nums">
                    {staleApps.length}
                  </span>
                  {notDeployedApps.length > 0 && (
                    <button
                      type="button"
                      onClick={onDeployAllBuilt}
                      className="inline-flex h-5 cursor-pointer items-center rounded-full bg-accent-soft px-2 text-[10.5px] font-medium whitespace-nowrap text-accent transition-colors hover:bg-accent hover:text-accent-foreground"
                    >
                      一键部署 ({notDeployedApps.length})
                    </button>
                  )}
                </div>
              </div>
              <GitBranch className={`size-4 shrink-0 ${staleApps.length > 0 ? 'text-warning' : 'text-muted/50'}`} />
            </Surface>

            <Surface variant="secondary" className="flex items-center justify-between gap-2 rounded-xl px-3 py-2">
              <div className="min-w-0">
                <div className="text-[11px] leading-4 text-muted">服务探针</div>
                <div className="flex h-6 items-baseline font-mono text-[15px] font-semibold text-foreground tabular-nums">
                  <span>{onlineProbes.length}</span>
                  <span className="ml-1 text-xs font-normal text-muted">/ {probes.length}</span>
                </div>
              </div>
              <Radio className={`size-4 shrink-0 ${onlineProbes.length > 0 ? 'text-success' : 'text-muted/50'}`} />
            </Surface>
          </div>

          {/* Search & Actions Row */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <SearchField
              variant="secondary"
              aria-label="搜索 Windows 应用"
              value={search}
              onChange={onSearchChange}
              className="w-full max-w-[260px]"
            >
              <SearchField.Group className="h-8.5">
                <SearchField.SearchIcon />
                <SearchField.Input placeholder="搜索应用、分支或路径..." className="text-xs" />
                <SearchField.ClearButton />
              </SearchField.Group>
            </SearchField>

            <div className="flex shrink-0 items-center gap-2">
              <Tabs
                selectedKey={viewMode}
                onSelectionChange={(k) => {
                  if (k === 'list' || k === 'grid') onViewModeChange(k);
                }}
                className="w-auto"
              >
                <Tabs.ListContainer>
                  <Tabs.List aria-label="视图模式" className="p-0.5">
                    <Tabs.Tab id="list" className="h-7 px-2.5 text-xs">
                      <List className="size-3.5" />
                      <Tabs.Indicator />
                    </Tabs.Tab>
                    <Tabs.Tab id="grid" className="h-7 px-2.5 text-xs">
                      <LayoutGrid className="size-3.5" />
                      <Tabs.Indicator />
                    </Tabs.Tab>
                  </Tabs.List>
                </Tabs.ListContainer>
              </Tabs>

              <Button
                size="sm"
                variant={activeGroup ? 'secondary' : 'primary'}
                onPress={onAddApp}
                className="[&_svg]:size-3.5"
              >
                <Plus />
                添加应用
              </Button>
            </div>
          </div>
        </div>

        {/* Scrollable Fleet List / Compact Inset Grid */}
        <div className="scroll-stable min-h-0 flex-1 overflow-x-hidden overflow-y-auto">
          {displayApps.length === 0 ? (
            <div className="flex h-full items-center justify-center p-6">
              <Surface
                variant="secondary"
                className="flex flex-col items-center gap-2.5 rounded-2xl border border-dashed border-border px-10 py-10 text-center"
              >
                <AppWindow className="size-7 text-muted" />
                <div className="text-[13.5px] font-medium text-foreground">
                  {search ? '没有匹配的应用' : '当前视图暂无应用'}
                </div>
                {!search && (
                  <Button size="sm" variant="primary" onPress={onAddApp} className="mt-1 [&_svg]:size-3.5">
                    <Plus />
                    添加本地应用
                  </Button>
                )}
              </Surface>
            </div>
          ) : viewMode === 'list' ? (
            <div className="divide-y divide-separator pb-3">
              {displayApps.map((item) => {
                const { app, runtime, gitBuild, probeStatus, iconDataUrl, autostartEnabled, isBuilding } =
                  item;
                const isRunning = runtime.state !== 'stopped';
                const st = runStateHeroMeta(runtime.state);
                const sync = buildSyncHeroMeta(gitBuild.syncState);
                const peer = androidByWinId.get(app.id) ?? null;
                const selected = selectedAppId === app.id;
                const isDragging = activeId === app.id;
                const isElevated = isDragging || settlingId === app.id;
                const busy = busyAppId === app.id;

                return (
                  <div
                    key={app.id}
                    ref={registerItem(app.id)}
                    onPointerDown={(e) => handlePointerDown(app.id, e)}
                    onClick={() => {
                      if (shouldSuppressClick()) return;
                      onSelectApp(app.id);
                    }}
                    onContextMenu={(e) => openContextMenu(e, item)}
                    className={`group relative flex items-center gap-3 px-4 py-2.5 transition-colors select-none will-change-transform ${
                      isElevated ? 'z-30' : 'z-0'
                    } ${
                      isDragging
                        ? 'cursor-grabbing rounded-xl bg-surface shadow-lg ring-2 ring-accent/50'
                        : selected
                          ? 'bg-accent-soft/55'
                          : canReorder
                            ? 'cursor-grab hover:bg-surface-secondary/70'
                            : 'cursor-pointer hover:bg-surface-secondary/70'
                    }`}
                  >
                    {/* Left selection rail */}
                    {selected && (
                      <span className="absolute top-2 bottom-2 left-0 w-[3px] rounded-r-full bg-accent" />
                    )}

                    {/* App Icon + Status Dot */}
                    <div className="relative flex size-9 shrink-0 items-center justify-center rounded-xl bg-surface-secondary">
                      {iconDataUrl ? (
                        <img
                          src={iconDataUrl}
                          alt={app.name}
                          className="size-6 object-contain"
                          draggable={false}
                        />
                      ) : (
                        <AppWindow className="size-4.5 text-accent" />
                      )}
                      <span
                        className={`absolute -right-0.5 -bottom-0.5 size-2.5 rounded-full ring-2 ring-surface ${st.dotClass}`}
                      />
                    </div>

                    {/* Locked 2-line Identity & Telemetry */}
                    <div className="min-w-0 flex-1">
                      <div className="flex h-6 min-w-0 flex-nowrap items-center gap-1.5 overflow-hidden whitespace-nowrap">
                        <span className="min-w-0 truncate text-[13.5px] font-medium text-foreground">
                          {app.name}
                        </span>
                        {gitBuild.version && (
                          <span className="shrink-0 font-mono text-[11px] text-muted tabular-nums">
                            v{gitBuild.version}
                          </span>
                        )}
                        {autostartEnabled && (
                          <Tooltip>
                            <Tooltip.Trigger className="inline-flex shrink-0 text-warning">
                              <Zap className="size-3.5 fill-current" />
                            </Tooltip.Trigger>
                            <Tooltip.Content>已开启 Windows 开机自启</Tooltip.Content>
                          </Tooltip>
                        )}
                        {sync && sync.needsAction && (
                          <Tooltip>
                            <Tooltip.Trigger
                              onClick={(e) => {
                                e.stopPropagation();
                                if (gitBuild.syncState === 'notDeployed') onDeployNow(app.id);
                                else onBuildAndDeploy(app.id);
                              }}
                              className="shrink-0 cursor-pointer"
                            >
                              <Chip size="sm" variant="soft" color={sync.color} className="gap-1">
                                {gitBuild.syncState === 'notDeployed' ? (
                                  <Upload className="size-2.5" />
                                ) : (
                                  <Hammer className="size-2.5" />
                                )}
                                {sync.label}
                              </Chip>
                            </Tooltip.Trigger>
                            <Tooltip.Content>
                              {gitBuild.syncState === 'notDeployed'
                                ? '点击直接部署到独立运行目录'
                                : '点击重新构建并部署'}
                            </Tooltip.Content>
                          </Tooltip>
                        )}
                        {gitBuild.hasRepo && gitBuild.dirtyCount > 0 && (
                          <Tooltip>
                            <Tooltip.Trigger
                              onClick={(e) => {
                                e.stopPropagation();
                                onOpenGitCommit(item);
                              }}
                              className="shrink-0 cursor-pointer"
                            >
                              <Chip size="sm" variant="soft" color="warning" className="gap-1 font-mono tabular-nums">
                                <GitCommitHorizontal className="size-2.5" />
                                +{gitBuild.dirtyCount}
                              </Chip>
                            </Tooltip.Trigger>
                            <Tooltip.Content>
                              有 {gitBuild.dirtyCount} 处未提交改动，点击快速提交
                            </Tooltip.Content>
                          </Tooltip>
                        )}
                      </div>

                      <div className="flex h-4.5 min-w-0 flex-nowrap items-center gap-2 overflow-hidden whitespace-nowrap text-[11.5px] text-muted">
                        <span
                          className={`shrink-0 ${
                            runtime.state === 'runningForeground'
                              ? 'text-success'
                              : runtime.state === 'runningTray'
                                ? 'text-accent'
                                : ''
                          }`}
                        >
                          {st.label}
                        </span>
                        {isRunning && (
                          <span className="shrink-0 font-mono text-foreground/75 tabular-nums">
                            {formatBytes(runtime.memoryBytes)}
                            {runtime.uptimeSecs !== null ? ` · ${formatUptime(runtime.uptimeSecs)}` : ''}
                          </span>
                        )}
                        {probeStatus.configured && probeStatus.port && (
                          <span
                            className={`inline-flex shrink-0 items-center gap-0.5 font-mono tabular-nums ${
                              probeStatus.online ? 'text-success' : 'text-muted'
                            }`}
                          >
                            <Radio className="size-3" />:{probeStatus.port}
                          </span>
                        )}
                        {(isRunning || (probeStatus.configured && probeStatus.port)) && gitBuild.branch && (
                          <span className="shrink-0 opacity-50">·</span>
                        )}
                        {gitBuild.branch && (
                          <span className="min-w-0 truncate font-mono text-[11px] opacity-80">
                            {gitBuild.branch}
                            {gitBuild.commitShort ? ` · ${gitBuild.commitShort}` : ''}
                          </span>
                        )}
                        {peer && (
                          <Tooltip>
                            <Tooltip.Trigger
                              onClick={(e) => {
                                e.stopPropagation();
                                onJumpToAndroid(peer.app.id);
                              }}
                              className="inline-flex shrink-0 cursor-pointer items-center gap-1 text-accent hover:underline"
                            >
                              <Smartphone className="size-3" />
                              <span>Android</span>
                            </Tooltip.Trigger>
                            <Tooltip.Content>切换到关联 Android 端 ({peer.app.name})</Tooltip.Content>
                          </Tooltip>
                        )}
                      </div>
                    </div>

                    {/* Right Quick Controls */}
                    <div
                      className="flex shrink-0 items-center gap-1.5"
                      onClick={(e) => e.stopPropagation()}
                    >
                      {isBuilding ? (
                        <Button
                          size="sm"
                          variant="secondary"
                          onPress={onOpenBuildLog}
                          className="h-7 px-2.5 text-xs [&_svg]:size-3"
                        >
                          <Loader2 className="animate-spin text-accent" />
                          构建中
                        </Button>
                      ) : isRunning ? (
                        <>
                          <Button
                            size="sm"
                            variant="secondary"
                            isDisabled={busy}
                            onPress={() => onLaunchOrFocus(app.id, false)}
                            className="h-7 px-2.5 text-xs"
                          >
                            {runtime.state === 'runningTray' ? '唤醒' : '置顶'}
                          </Button>
                          <Tooltip>
                            <Button
                              isIconOnly
                              size="sm"
                              variant="ghost"
                              isDisabled={busy}
                              aria-label="关闭应用"
                              onPress={() => onCloseApp(app.id)}
                              className="size-7 min-w-7 text-muted hover:bg-danger/12 hover:text-danger [&_svg]:size-3.5"
                            >
                              <Power />
                            </Button>
                            <Tooltip.Content>关闭应用</Tooltip.Content>
                          </Tooltip>
                        </>
                      ) : (
                        <>
                          <Button
                            size="sm"
                            variant="secondary"
                            isDisabled={busy}
                            onPress={() => onLaunchOrFocus(app.id, false)}
                            className="h-7 px-2.5 text-xs [&_svg]:size-3"
                          >
                            <Play className="fill-current" />
                            打开
                          </Button>
                          {app.silentArgs.length > 0 && (
                            <Tooltip>
                              <Button
                                isIconOnly
                                size="sm"
                                variant="ghost"
                                isDisabled={busy}
                                aria-label="静默后台启动"
                                onPress={() => onLaunchOrFocus(app.id, true)}
                                className="size-7 min-w-7 text-muted hover:text-foreground [&_svg]:size-3.5"
                              >
                                <EyeOff />
                              </Button>
                              <Tooltip.Content>后台启动 ({app.silentArgs.join(' ')})</Tooltip.Content>
                            </Tooltip>
                          )}
                        </>
                      )}

                      <Tooltip>
                        <Button
                          isIconOnly
                          size="sm"
                          variant="ghost"
                          aria-label="更多操作"
                          onPress={(e) => {
                            const rect = (e.target as HTMLElement).getBoundingClientRect();
                            setContextMenu({ x: rect.left, y: rect.bottom + 4, item });
                          }}
                          className="size-7 min-w-7 text-muted hover:text-foreground [&_svg]:size-3.5"
                        >
                          <MoreHorizontal />
                        </Button>
                        <Tooltip.Content>更多操作</Tooltip.Content>
                      </Tooltip>
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            /* Compact Inset Grid inside Primary Card (Surface variant="secondary", zero card-in-card!) */
            <div className="grid grid-cols-[repeat(auto-fill,minmax(240px,1fr))] gap-2.5 p-3.5 pb-4">
              {displayApps.map((item) => {
                const { app, runtime, gitBuild, probeStatus, iconDataUrl, isBuilding } = item;
                const isRunning = runtime.state !== 'stopped';
                const st = runStateHeroMeta(runtime.state);
                const sync = buildSyncHeroMeta(gitBuild.syncState);
                const peer = androidByWinId.get(app.id) ?? null;
                const selected = selectedAppId === app.id;
                const isDragging = activeId === app.id;
                const isElevated = isDragging || settlingId === app.id;
                const busy = busyAppId === app.id;

                return (
                  <div
                    key={app.id}
                    ref={registerItem(app.id)}
                    onPointerDown={(e) => handlePointerDown(app.id, e)}
                    onClick={() => {
                      if (shouldSuppressClick()) return;
                      onSelectApp(app.id);
                    }}
                    onContextMenu={(e) => openContextMenu(e, item)}
                    className={`relative will-change-transform ${isElevated ? 'z-30' : 'z-0'}`}
                  >
                    <Surface
                      variant="secondary"
                      className={`flex flex-col justify-between gap-3 rounded-xl border p-3.5 transition-colors select-none ${
                        isDragging
                          ? 'cursor-grabbing border-accent bg-surface shadow-lg'
                          : selected
                            ? 'border-accent bg-accent-soft/45'
                            : canReorder
                              ? 'cursor-grab border-transparent hover:border-border hover:bg-surface-tertiary/75'
                              : 'cursor-pointer border-transparent hover:border-border hover:bg-surface-tertiary/75'
                      }`}
                    >
                      <div className="flex items-start gap-2.5">
                        <div className="relative flex size-9 shrink-0 items-center justify-center rounded-xl bg-surface">
                          {iconDataUrl ? (
                            <img src={iconDataUrl} alt={app.name} className="size-6 object-contain" draggable={false} />
                          ) : (
                            <AppWindow className="size-4.5 text-accent" />
                          )}
                          <span
                            className={`absolute -right-0.5 -bottom-0.5 size-2.5 rounded-full ring-2 ring-surface-secondary ${st.dotClass}`}
                          />
                        </div>

                        <div className="min-w-0 flex-1">
                          <div className="flex h-5.5 items-center gap-1.5">
                            <span className="min-w-0 truncate text-[13.5px] font-semibold text-foreground">
                              {app.name}
                            </span>
                            {gitBuild.version && (
                              <span className="shrink-0 font-mono text-[10.5px] text-muted tabular-nums">
                                v{gitBuild.version}
                              </span>
                            )}
                          </div>
                          <div className="mt-0.5 flex h-5 flex-nowrap items-center gap-1.5 overflow-hidden whitespace-nowrap">
                            <Chip size="sm" variant="soft" color={st.color}>
                              {st.label}
                            </Chip>
                            {sync && sync.needsAction && (
                              <Chip size="sm" variant="soft" color={sync.color}>
                                {sync.label}
                              </Chip>
                            )}
                            {gitBuild.dirtyCount > 0 && (
                              <Chip size="sm" variant="soft" color="warning" className="font-mono">
                                +{gitBuild.dirtyCount}
                              </Chip>
                            )}
                          </div>
                        </div>
                      </div>

                      <div className="flex h-4.5 items-center justify-between gap-2 text-[11px] text-muted tabular-nums">
                        <span className="min-w-0 truncate font-mono">
                          {isRunning
                            ? `${formatBytes(runtime.memoryBytes)}${runtime.uptimeSecs !== null ? ` · ${formatUptime(runtime.uptimeSecs)}` : ''}${gitBuild.branch ? ` · ${gitBuild.branch}` : ''}`
                            : gitBuild.branch
                              ? `${gitBuild.branch}${gitBuild.commitShort ? ` · ${gitBuild.commitShort}` : ''}`
                              : '就绪'}
                        </span>
                        <div className="flex shrink-0 items-center gap-1.5">
                          {probeStatus.configured && probeStatus.port && (
                            <span className={`font-mono ${probeStatus.online ? 'text-success' : ''}`}>
                              :{probeStatus.port}
                            </span>
                          )}
                          {peer && (
                            <Tooltip>
                              <Tooltip.Trigger
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onJumpToAndroid(peer.app.id);
                                }}
                                className="inline-flex cursor-pointer items-center gap-0.5 text-accent hover:underline"
                              >
                                <Smartphone className="size-3" />
                                <span>Android</span>
                              </Tooltip.Trigger>
                              <Tooltip.Content>切换到关联 Android 端 ({peer.app.name})</Tooltip.Content>
                            </Tooltip>
                          )}
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5" onClick={(e) => e.stopPropagation()}>
                        {isBuilding ? (
                          <Button size="sm" variant="secondary" fullWidth onPress={onOpenBuildLog} className="h-7 text-xs">
                            <Loader2 className="size-3 animate-spin text-accent" />
                            查看构建日志
                          </Button>
                        ) : isRunning ? (
                          <>
                            <Button
                              size="sm"
                              variant="secondary"
                              isDisabled={busy}
                              onPress={() => onLaunchOrFocus(app.id, false)}
                              className="h-7 flex-1 text-xs"
                            >
                              {runtime.state === 'runningTray' ? '唤醒' : '置顶'}
                            </Button>
                            <Button
                              size="sm"
                              variant="danger-soft"
                              isDisabled={busy}
                              onPress={() => onCloseApp(app.id)}
                              className="h-7 px-2.5 text-xs"
                            >
                              关闭
                            </Button>
                          </>
                        ) : (
                          <Button
                            size="sm"
                            variant="secondary"
                            fullWidth
                            isDisabled={busy}
                            onPress={() => onLaunchOrFocus(app.id, false)}
                            className="h-7 text-xs [&_svg]:size-3"
                          >
                            <Play className="fill-current" />
                            打开
                          </Button>
                        )}
                      </div>
                    </Surface>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </Card>

      {/* Right Secondary Pane: Pinned Inspector OR Fleet Action Center */}
      <Card className="flex w-[356px] shrink-0 flex-col overflow-hidden p-0 xl:w-[404px]">
        {selectedItem ? (
          <HeroWindowsInspector
            item={selectedItem}
            pairedAndroid={androidByWinId.get(selectedItem.app.id) ?? null}
            hasOnlineAndroidDevice={hasOnlineAndroidDevice}
            onClose={() => onSelectApp(null)}
            onLaunchOrFocus={onLaunchOrFocus}
            onCloseApp={onCloseApp}
            onForceKill={onForceKill}
            onDeployNow={onDeployNow}
            onMarkUpToDate={onMarkUpToDate}
            onBuildAndDeploy={onBuildAndDeploy}
            onPairedLaunch={onPairedLaunch}
            onPairedClose={onPairedClose}
            onPairedBuild={onPairedBuild}
            onJumpToAndroid={onJumpToAndroid}
            onOpenGitCommit={onOpenGitCommit}
            onToggleAutostart={onToggleAutostart}
            onSaveApp={onSaveApp}
            onRemoveApp={onRemoveApp}
            onOpenPath={onOpenPath}
            onOpenUrl={onOpenUrl}
          />
        ) : (
          <HeroWindowsActionCenter
            staleApps={staleApps}
            dirtyApps={dirtyApps}
            groups={groups}
            allApps={allApps}
            onSelectApp={onSelectApp}
            onDeployNow={onDeployNow}
            onBuildAndDeploy={onBuildAndDeploy}
            onOpenGitCommit={onOpenGitCommit}
            onCreateGroup={onCreateGroup}
            onLaunchGroup={onLaunchGroup}
            onCloseGroup={onCloseGroup}
          />
        )}
      </Card>

      <HeroContextMenu
        anchor={contextMenu ? { x: contextMenu.x, y: contextMenu.y } : null}
        entries={menuEntries}
        onClose={() => setContextMenu(null)}
      />
    </div>
  );
}

// ============================================================================
// Pinned Right Inspector for Selected Windows App
// ============================================================================

function HeroWindowsInspector({
  item,
  pairedAndroid,
  hasOnlineAndroidDevice,
  onClose,
  onLaunchOrFocus,
  onCloseApp,
  onForceKill,
  onDeployNow,
  onMarkUpToDate,
  onBuildAndDeploy,
  onPairedLaunch,
  onPairedClose,
  onPairedBuild,
  onJumpToAndroid,
  onOpenGitCommit,
  onToggleAutostart,
  onSaveApp,
  onRemoveApp,
  onOpenPath,
  onOpenUrl,
}: {
  item: ManagedAppView;
  pairedAndroid: AndroidAppView | null;
  hasOnlineAndroidDevice: boolean;
  onClose: () => void;
  onLaunchOrFocus: (appId: string, silent?: boolean) => void;
  onCloseApp: (appId: string) => void;
  onForceKill: (appId: string) => void;
  onDeployNow: (appId: string) => void;
  onMarkUpToDate: (appId: string) => void;
  onBuildAndDeploy: (appId: string) => void;
  onPairedLaunch: (winAppId: string, androidAppId: string) => void;
  onPairedClose: (winAppId: string, androidAppId: string) => void;
  onPairedBuild: (winAppId: string, androidAppId: string) => void;
  onJumpToAndroid: (androidAppId: string) => void;
  onOpenGitCommit: (item: ManagedAppView) => void;
  onToggleAutostart: (appId: string, enabled: boolean) => void;
  onSaveApp: (input: UpdateAppInput) => Promise<void>;
  onRemoveApp: (item: ManagedAppView) => void;
  onOpenPath: (path: string) => void;
  onOpenUrl: (url: string) => void;
}) {
  const [inspectorTab, setInspectorTab] = useState<'overview' | 'config'>('overview');
  const [name, setName] = useState('');
  const [customExe, setCustomExe] = useState('');
  const [buildCommand, setBuildCommand] = useState('');
  const [launchArgs, setLaunchArgs] = useState('');
  const [silentArgs, setSilentArgs] = useState('');
  const [trayResident, setTrayResident] = useState(false);
  const [probeKind, setProbeKind] = useState<ProbeKind>('none');
  const [probePort, setProbePort] = useState('');
  const [probeLabel, setProbeLabel] = useState('');
  const [saving, setSaving] = useState(false);

  const { app, runtime, gitBuild, probeStatus, hengDoc, iconDataUrl, autostartEnabled } = item;

  useLayoutEffect(() => {
    setName(app.name);
    setCustomExe(app.customExe ?? '');
    setBuildCommand(app.buildCommand ?? '');
    setLaunchArgs(app.launchArgs.join(' '));
    setSilentArgs(app.silentArgs.join(' '));
    setTrayResident(app.trayResident);
    setProbeKind(app.probe.kind);
    setProbePort(app.probe.port ? String(app.probe.port) : '');
    setProbeLabel(app.probe.label ?? '');
  }, [app.id]);

  const isRunning = runtime.state !== 'stopped';
  const st = runStateHeroMeta(runtime.state);
  const sync = buildSyncHeroMeta(gitBuild.syncState);

  const handleSave = async () => {
    setSaving(true);
    try {
      const parsedPort = probePort.trim() ? Number.parseInt(probePort.trim(), 10) : null;
      await onSaveApp({
        id: app.id,
        name: name.trim() || app.name,
        customExe: customExe.trim() || null,
        deployedExe: app.deployedExe,
        repoDir: app.repoDir,
        buildCommand: buildCommand.trim() || null,
        launchArgs: splitArgsInput(launchArgs),
        silentArgs: splitArgsInput(silentArgs),
        workingDir: app.workingDir,
        trayResident,
        hengDocDirName: app.hengDocDirName,
        probe: {
          kind: probeKind,
          host: app.probe.host || '127.0.0.1',
          port: parsedPort && Number.isFinite(parsedPort) ? parsedPort : null,
          label: probeLabel.trim() || null,
        },
      });
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      {/* Inspector Header */}
      <div className="shrink-0 space-y-3 border-b border-separator px-4 py-3.5">
        <div className="flex items-start gap-2.5">
          <div className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-surface-secondary">
            {iconDataUrl ? (
              <img src={iconDataUrl} alt={app.name} className="size-7 object-contain" />
            ) : (
              <AppWindow className="size-5 text-accent" />
            )}
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex h-6 items-center gap-1.5">
              <h3 className="min-w-0 truncate text-[14.5px] font-semibold text-foreground">
                {app.name}
              </h3>
              <Chip size="sm" variant="soft" color={st.color} className="shrink-0">
                {st.label}
              </Chip>
            </div>
            <Tooltip>
              <Tooltip.Trigger className="mt-0.5 block max-w-full truncate text-left font-mono text-[11px] text-muted">
                {item.effectiveExePath ?? '尚未配置可执行路径'}
              </Tooltip.Trigger>
              <Tooltip.Content>{item.effectiveExePath ?? '尚未配置可执行路径'}</Tooltip.Content>
            </Tooltip>
          </div>
          <Tooltip>
            <Button
              isIconOnly
              size="sm"
              variant="ghost"
              aria-label="返回待办总览"
              onPress={onClose}
              className="size-7 min-w-7 shrink-0 text-muted hover:text-foreground [&_svg]:size-3.5"
            >
              <X />
            </Button>
            <Tooltip.Content>返回待办总览</Tooltip.Content>
          </Tooltip>
        </div>

        {/* Direct Action Row */}
        <div className="flex flex-wrap items-center gap-1.5">
          <Button
            size="sm"
            variant="primary"
            onPress={() => onLaunchOrFocus(app.id, false)}
            className="[&_svg]:size-3.5"
          >
            {isRunning ? <AppWindow /> : <Play className="fill-current" />}
            {isRunning ? '唤醒窗口' : '打开'}
          </Button>
          {isRunning && (
            <>
              <Button
                size="sm"
                variant="danger-soft"
                onPress={() => onCloseApp(app.id)}
                className="[&_svg]:size-3.5"
              >
                <Power />
                关闭
              </Button>
              <Tooltip>
                <Button
                  isIconOnly
                  size="sm"
                  variant="danger-soft"
                  aria-label="强制终止"
                  onPress={() => onForceKill(app.id)}
                  className="[&_svg]:size-3.5"
                >
                  <Skull />
                </Button>
                <Tooltip.Content>强制终止进程</Tooltip.Content>
              </Tooltip>
            </>
          )}
          {item.effectiveExePath && (
            <Tooltip>
              <Button
                isIconOnly
                size="sm"
                variant="secondary"
                aria-label="定位可执行文件"
                onPress={() => onOpenPath(item.effectiveExePath!)}
                className="[&_svg]:size-3.5"
              >
                <FolderOpen />
              </Button>
              <Tooltip.Content>在资源管理器定位程序</Tooltip.Content>
            </Tooltip>
          )}
        </div>

        {/* Inspector Sub-Tabs */}
        <Tabs
          selectedKey={inspectorTab}
          onSelectionChange={(k) => {
            if (k === 'overview' || k === 'config') setInspectorTab(k);
          }}
          className="w-full"
        >
          <Tabs.ListContainer>
            <Tabs.List aria-label="检视器页签" className="w-full p-0.5">
              <Tabs.Tab id="overview" className="h-7 flex-1 text-xs">
                概览与联动
                <Tabs.Indicator />
              </Tabs.Tab>
              <Tabs.Tab id="config" className="h-7 flex-1 text-xs">
                参数配置
                <Tabs.Indicator />
              </Tabs.Tab>
            </Tabs.List>
          </Tabs.ListContainer>
        </Tabs>
      </div>

      {/* Scrollable Inspector Content */}
      <div className="scroll-stable min-h-0 flex-1 space-y-3.5 overflow-x-hidden overflow-y-auto p-4 pb-5">
        {inspectorTab === 'overview' ? (
          <>
            {/* Runtime Telemetry Matrix */}
            <div className="space-y-2">
              <div className="grid grid-cols-3 gap-2">
                <Surface variant="secondary" className="rounded-xl px-2.5 py-2">
                  <div className="text-[10.5px] text-muted">PID</div>
                  <div className="mt-0.5 truncate font-mono text-xs font-semibold text-foreground tabular-nums">
                    {runtime.pids.length > 0 ? runtime.pids.join(', ') : '—'}
                  </div>
                </Surface>
                <Surface variant="secondary" className="rounded-xl px-2.5 py-2">
                  <div className="text-[10.5px] text-muted">内存</div>
                  <div className="mt-0.5 truncate font-mono text-xs font-semibold text-foreground tabular-nums">
                    {isRunning ? formatBytes(runtime.memoryBytes) : '—'}
                  </div>
                </Surface>
                <Surface variant="secondary" className="rounded-xl px-2.5 py-2">
                  <div className="text-[10.5px] text-muted">时长</div>
                  <div className="mt-0.5 truncate font-mono text-xs font-semibold text-foreground tabular-nums">
                    {runtime.uptimeSecs !== null ? formatUptime(runtime.uptimeSecs) : '—'}
                  </div>
                </Surface>
              </div>

              {runtime.runningFromNonDeployed && runtime.runningExePath && (
                <Alert status="warning">
                  <Alert.Indicator />
                  <Alert.Content>
                    <Alert.Description className="break-all font-mono text-[11px]">
                      运行于非部署路径：{runtime.runningExePath}
                    </Alert.Description>
                  </Alert.Content>
                </Alert>
              )}

              {probeStatus.configured && (
                <Surface
                  variant="secondary"
                  className="flex items-center justify-between gap-2 rounded-xl px-3 py-2 text-xs"
                >
                  <span className="inline-flex min-w-0 items-center gap-1.5 font-medium text-foreground">
                    <Radio className={`size-3.5 shrink-0 ${probeStatus.online ? 'text-success' : 'text-muted'}`} />
                    <span className="truncate">{probeStatus.label}</span>
                    {probeStatus.port && (
                      <span className="font-mono text-muted">:{probeStatus.port}</span>
                    )}
                  </span>
                  <span
                    className={`shrink-0 font-mono tabular-nums ${
                      probeStatus.online ? 'font-medium text-success' : 'text-muted'
                    }`}
                  >
                    {probeStatus.online
                      ? `在线 ${probeStatus.latencyMs ?? 0}ms`
                      : isRunning
                        ? '未就绪'
                        : '未运行'}
                  </span>
                </Surface>
              )}
            </div>

            {/* Git & Build Sync */}
            {gitBuild.hasRepo && (
              <Surface variant="secondary" className="space-y-2.5 rounded-xl p-3.5">
                <div className="flex min-h-6 items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-foreground">
                    <GitBranch className="size-3.5 text-accent" />
                    源码与构建同步
                  </span>
                  {sync && (
                    <Chip size="sm" variant="soft" color={sync.color}>
                      {sync.label}
                    </Chip>
                  )}
                </div>

                <div className="space-y-1 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-muted">分支 / 提交</span>
                    <span className="truncate font-mono text-foreground">
                      {gitBuild.branch ?? '—'} · {gitBuild.commitShort ?? '—'}
                      {gitBuild.dirtyCount > 0 ? ` (+${gitBuild.dirtyCount})` : ''}
                    </span>
                  </div>
                  {gitBuild.commitMessage && (
                    <div className="truncate text-[11.5px] text-muted">{gitBuild.commitMessage}</div>
                  )}
                  <div className="flex items-center justify-between text-[11px] text-muted tabular-nums">
                    <span>部署产物</span>
                    <span className="font-mono">{formatTimestamp(gitBuild.deployedMtime)}</span>
                  </div>
                  <div className="flex items-center justify-between text-[11px] text-muted tabular-nums">
                    <span>Build 产物</span>
                    <span className="font-mono">{formatTimestamp(gitBuild.buildMtime)}</span>
                  </div>
                </div>

                <div className="flex flex-wrap gap-1.5 pt-0.5">
                  <Button
                    size="sm"
                    variant="secondary"
                    isDisabled={item.isBuilding}
                    onPress={() => onBuildAndDeploy(app.id)}
                    className="h-7 px-2.5 text-xs [&_svg]:size-3"
                  >
                    <Hammer />
                    {item.isBuilding ? '构建中...' : '重编部署'}
                  </Button>
                  {gitBuild.buildExeExists && (
                    <Button
                      size="sm"
                      variant="secondary"
                      onPress={() => onDeployNow(app.id)}
                      className="h-7 px-2.5 text-xs [&_svg]:size-3"
                    >
                      <Upload />
                      同步部署
                    </Button>
                  )}
                  {gitBuild.syncState === 'buildBehind' && (
                    <Button
                      size="sm"
                      variant="tertiary"
                      isDisabled={item.isBuilding}
                      onPress={() => onMarkUpToDate(app.id)}
                      className="h-7 px-2.5 text-xs [&_svg]:size-3"
                    >
                      <CheckCircle2 />
                      标记最新
                    </Button>
                  )}
                  {gitBuild.dirtyCount > 0 && (
                    <Button
                      size="sm"
                      variant="secondary"
                      onPress={() => onOpenGitCommit(item)}
                      className="h-7 px-2.5 text-xs text-warning [&_svg]:size-3"
                    >
                      <GitCommitHorizontal />
                      提交 ({gitBuild.dirtyCount})
                    </Button>
                  )}
                  {app.repoDir && (
                    <Tooltip>
                      <Button
                        isIconOnly
                        size="sm"
                        variant="secondary"
                        aria-label="打开源码目录"
                        onPress={() => onOpenPath(app.repoDir!)}
                        className="size-7 min-w-7 [&_svg]:size-3.5"
                      >
                        <FolderCode />
                      </Button>
                      <Tooltip.Content>打开源码目录</Tooltip.Content>
                    </Tooltip>
                  )}
                  {gitBuild.remoteUrl && (
                    <Tooltip>
                      <Button
                        isIconOnly
                        size="sm"
                        variant="secondary"
                        aria-label="打开 GitHub 仓库"
                        onPress={() => onOpenUrl(gitBuild.remoteUrl!)}
                        className="size-7 min-w-7 [&_svg]:size-3.5"
                      >
                        <ExternalLink />
                      </Button>
                      <Tooltip.Content>打开 GitHub 仓库</Tooltip.Content>
                    </Tooltip>
                  )}
                </div>
              </Surface>
            )}

            {/* Paired Android Section */}
            {pairedAndroid && (() => {
              const peerSync = androidSyncHeroMeta(pairedAndroid.gitBuild.syncState);
              const peerInstalled = Boolean(pairedAndroid.deviceState?.installed);
              const peerRunning = Boolean(pairedAndroid.deviceState?.running);
              const canPairedLaunch = hasOnlineAndroidDevice && peerInstalled;
              const canPairedClose = hasOnlineAndroidDevice && (isRunning || peerRunning);
              const canPairedBuild = gitBuild.hasRepo && Boolean(pairedAndroid.app.projectDir);
              return (
                <Surface variant="secondary" className="space-y-2.5 rounded-xl p-3.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex min-w-0 items-center gap-1.5 text-xs font-semibold text-foreground">
                      <Smartphone className="size-3.5 shrink-0 text-success" />
                      <span className="truncate">关联 Android 端</span>
                      {pairedAndroid.gitBuild.versionName && (
                        <span className="font-mono text-[10.5px] font-normal text-muted">
                          v{pairedAndroid.gitBuild.versionName}
                        </span>
                      )}
                    </span>
                    <div className="flex shrink-0 items-center gap-1.5">
                      <Chip size="sm" variant="soft" color={peerRunning ? 'success' : peerSync.color}>
                        {peerRunning ? '运行中' : peerSync.label}
                      </Chip>
                      <Button
                        size="sm"
                        variant="ghost"
                        onPress={() => onJumpToAndroid(pairedAndroid.app.id)}
                        className="h-6 px-2 text-[11px] text-accent [&_svg]:size-3"
                      >
                        切换
                        <ArrowUpRight />
                      </Button>
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    <Button
                      size="sm"
                      variant="secondary"
                      isDisabled={!canPairedLaunch}
                      onPress={() => onPairedLaunch(app.id, pairedAndroid.app.id)}
                      className="h-7 px-2.5 text-xs [&_svg]:size-3"
                    >
                      <Play className="fill-current" />
                      双端联启
                    </Button>
                    {canPairedClose && (
                      <Button
                        size="sm"
                        variant="danger-soft"
                        onPress={() => onPairedClose(app.id, pairedAndroid.app.id)}
                        className="h-7 px-2.5 text-xs [&_svg]:size-3"
                      >
                        <Power />
                        双端关闭
                      </Button>
                    )}
                    {canPairedBuild && (
                      <Button
                        size="sm"
                        variant="tertiary"
                        isDisabled={item.isBuilding || pairedAndroid.isBuilding}
                        onPress={() => onPairedBuild(app.id, pairedAndroid.app.id)}
                        className="h-7 px-2.5 text-xs [&_svg]:size-3"
                      >
                        <Hammer />
                        双端重编
                      </Button>
                    )}
                  </div>
                </Surface>
              );
            })()}

            {/* Autostart Card */}
            <Surface variant="secondary" className="rounded-xl p-3.5">
              <SettingSwitchRow
                label="Windows 开机自启"
                description={
                  autostartEnabled
                    ? `注册表项：${item.autostartEntryName ?? app.name}`
                    : '写入 HKCU\\...\\Run（带静默参数）'
                }
                checked={autostartEnabled}
                onChange={(checked) => onToggleAutostart(app.id, checked)}
              />
            </Surface>

            {/* HengSwDoc Card */}
            {hengDoc && (
              <Surface variant="secondary" className="space-y-2 rounded-xl p-3.5">
                <div className="text-[11px] font-medium text-muted">应用配置数据</div>
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="truncate font-mono text-xs font-medium text-foreground">
                      HengSwDoc\{hengDoc.dirName}
                    </div>
                    <div className="mt-0.5 font-mono text-[11px] text-muted tabular-nums">
                      {hengDoc.fileCount} 文件 · {formatBytes(hengDoc.totalBytes)}
                    </div>
                  </div>
                  <Button
                    size="sm"
                    variant="secondary"
                    onPress={() => onOpenPath(hengDoc.fullPath)}
                    className="h-7 shrink-0 px-2.5 text-xs [&_svg]:size-3.5"
                  >
                    <FolderCog />
                    打开
                  </Button>
                </div>
              </Surface>
            )}
          </>
        ) : (
          /* Parameter Config Tab */
          <div className="space-y-3.5">
            <TextField fullWidth variant="secondary" value={name} onChange={setName}>
              <Label className="text-xs text-muted">显示名称</Label>
              <Input variant="secondary" className="h-8.5 text-[13px]" />
            </TextField>

            <div className="flex items-end gap-2">
              <TextField fullWidth variant="secondary" value={customExe} onChange={setCustomExe}>
                <Label className="text-xs text-muted">自定义程序（留空走独立部署）</Label>
                <Input
                  variant="secondary"
                  placeholder={app.deployedExe ?? '选择 .exe 路径'}
                  className="h-8.5 font-mono text-xs"
                />
              </TextField>
              <Button
                size="sm"
                variant="secondary"
                onPress={async () => {
                  const picked = await pickExeFile();
                  if (picked) setCustomExe(picked);
                }}
                className="h-8.5 shrink-0"
              >
                选择
              </Button>
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <TextField fullWidth variant="secondary" value={launchArgs} onChange={setLaunchArgs}>
                <Label className="text-xs text-muted">普通启动参数</Label>
                <Input variant="secondary" placeholder="可选" className="h-8.5 font-mono text-xs" />
              </TextField>
              <TextField fullWidth variant="secondary" value={silentArgs} onChange={setSilentArgs}>
                <Label className="text-xs text-muted">静默后台参数</Label>
                <Input variant="secondary" placeholder="--minimized" className="h-8.5 font-mono text-xs" />
              </TextField>
            </div>

            {app.repoDir && (
              <TextField fullWidth variant="secondary" value={buildCommand} onChange={setBuildCommand}>
                <Label className="text-xs text-muted">构建命令</Label>
                <Input
                  variant="secondary"
                  placeholder="npm.cmd run tauri -- build --no-bundle"
                  className="h-8.5 font-mono text-xs"
                />
              </TextField>
            )}

            <Surface variant="secondary" className="rounded-xl px-3 py-2.5">
              <SettingSwitchRow
                label="托盘常驻软件"
                description="关闭超时后自动终止托盘进程"
                checked={trayResident}
                onChange={setTrayResident}
              />
            </Surface>

            <div className="space-y-2">
              <Label className="text-xs text-muted">服务探针</Label>
              <HeroSelect
                aria-label="探针类型"
                value={probeKind}
                onValueChange={setProbeKind}
                options={PROBE_OPTIONS}
              />
              {probeKind !== 'none' && (
                <div className="grid grid-cols-2 gap-2.5">
                  <TextField fullWidth variant="secondary" value={probePort} onChange={setProbePort}>
                    <Label className="text-xs text-muted">端口</Label>
                    <Input variant="secondary" placeholder="23456" className="h-8.5 font-mono text-xs tabular-nums" />
                  </TextField>
                  <TextField fullWidth variant="secondary" value={probeLabel} onChange={setProbeLabel}>
                    <Label className="text-xs text-muted">标签</Label>
                    <Input variant="secondary" placeholder="桥接服务" className="h-8.5 text-xs" />
                  </TextField>
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Pinned Footer for Config Tab */}
      {inspectorTab === 'config' && (
        <div className="flex shrink-0 items-center justify-between gap-2 border-t border-separator bg-surface px-4 py-3">
          <Button
            size="sm"
            variant="danger-soft"
            onPress={() => onRemoveApp(item)}
            className="[&_svg]:size-3.5"
          >
            <Trash2 />
            移除
          </Button>
          <Button
            size="sm"
            variant="primary"
            isPending={saving}
            onPress={() => void handleSave()}
            className="[&_svg]:size-3.5"
          >
            <Save />
            保存更改
          </Button>
        </div>
      )}
    </>
  );
}

// ============================================================================
// Right Pane Default View: Fleet Action Center (Zero wasted empty state)
// ============================================================================

function HeroWindowsActionCenter({
  staleApps,
  dirtyApps,
  groups,
  allApps,
  onSelectApp,
  onDeployNow,
  onBuildAndDeploy,
  onOpenGitCommit,
  onCreateGroup,
  onLaunchGroup,
  onCloseGroup,
}: {
  staleApps: ManagedAppView[];
  dirtyApps: ManagedAppView[];
  groups: AppGroup[];
  allApps: ManagedAppView[];
  onSelectApp: (id: string) => void;
  onDeployNow: (id: string) => void;
  onBuildAndDeploy: (id: string) => void;
  onOpenGitCommit: (item: ManagedAppView) => void;
  onCreateGroup: () => void;
  onLaunchGroup: (groupId: string) => void;
  onCloseGroup: (groupId: string) => void;
}) {
  return (
    <>
      <div className="flex h-12 shrink-0 items-center justify-between border-b border-separator px-4">
        <span className="text-[14px] font-semibold text-foreground">控制台待办与快捷组</span>
        <span className="text-[11px] text-muted">点选左侧应用查看详情</span>
      </div>

      <div className="scroll-stable min-h-0 flex-1 space-y-4 overflow-x-hidden overflow-y-auto p-4 pb-5">
        {/* Pending Sync Queue */}
        <div className="space-y-2">
          <div className="flex items-center justify-between text-xs font-medium text-muted">
            <span>待同步构建</span>
            <span className="font-mono tabular-nums">{staleApps.length}</span>
          </div>
          {staleApps.length === 0 ? (
            <Surface variant="secondary" className="flex items-center gap-2 rounded-xl px-3 py-2.5 text-xs text-muted">
              <CheckCircle2 className="size-4 text-success" />
              <span>所有项目均与最新产物同步</span>
            </Surface>
          ) : (
            <div className="space-y-1.5">
              {staleApps.map((item) => {
                const sync = buildSyncHeroMeta(item.gitBuild.syncState);
                return (
                  <Surface
                    key={item.app.id}
                    variant="secondary"
                    className="flex items-center justify-between gap-2 rounded-xl px-3 py-2 transition-colors hover:bg-surface-tertiary/75"
                  >
                    <button
                      type="button"
                      onClick={() => onSelectApp(item.app.id)}
                      className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 text-left"
                    >
                      <span className="truncate text-[13px] font-medium text-foreground">
                        {item.app.name}
                      </span>
                      {sync && (
                        <Chip size="sm" variant="soft" color={sync.color} className="shrink-0">
                          {sync.label}
                        </Chip>
                      )}
                    </button>
                    <Button
                      size="sm"
                      variant="secondary"
                      isDisabled={item.isBuilding}
                      onPress={() =>
                        item.gitBuild.syncState === 'notDeployed'
                          ? onDeployNow(item.app.id)
                          : onBuildAndDeploy(item.app.id)
                      }
                      className="h-6.5 shrink-0 px-2.5 text-[11px]"
                    >
                      {item.gitBuild.syncState === 'notDeployed' ? '部署' : '重编'}
                    </Button>
                  </Surface>
                );
              })}
            </div>
          )}
        </div>

        {/* Dirty Git Working Trees */}
        {dirtyApps.length > 0 && (
          <div className="space-y-2">
            <div className="flex items-center justify-between text-xs font-medium text-muted">
              <span>未提交源码改动</span>
              <span className="font-mono tabular-nums">{dirtyApps.length}</span>
            </div>
            <div className="space-y-1.5">
              {dirtyApps.map((item) => (
                <Surface
                  key={item.app.id}
                  variant="secondary"
                  className="flex items-center justify-between gap-2 rounded-xl px-3 py-2"
                >
                  <button
                    type="button"
                    onClick={() => onSelectApp(item.app.id)}
                    className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 text-left"
                  >
                    <span className="truncate text-[13px] font-medium text-foreground">
                      {item.app.name}
                    </span>
                    <span className="shrink-0 font-mono text-[11px] text-warning tabular-nums">
                      +{item.gitBuild.dirtyCount}
                    </span>
                  </button>
                  <Button
                    size="sm"
                    variant="secondary"
                    onPress={() => onOpenGitCommit(item)}
                    className="h-6.5 shrink-0 px-2.5 text-[11px]"
                  >
                    提交
                  </Button>
                </Surface>
              ))}
            </div>
          </div>
        )}

        <Separator />

        {/* Scene Groups Quick Launch */}
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-muted">场景分组速控</span>
            <Button size="sm" variant="ghost" onPress={onCreateGroup} className="h-6 px-2 text-xs [&_svg]:size-3">
              <Plus />
              新建
            </Button>
          </div>
          {groups.length === 0 ? (
            <Surface
              variant="secondary"
              className="flex flex-col items-center gap-1.5 rounded-xl border border-dashed border-border py-6 text-center"
            >
              <FolderKanban className="size-5 text-muted" />
              <div className="text-xs text-muted">把常用工具编排成组，一键整组启停</div>
            </Surface>
          ) : (
            <div className="space-y-1.5">
              {groups.map((g) => {
                const running = allApps.filter(
                  (a) => g.appIds.includes(a.app.id) && a.runtime.state !== 'stopped',
                ).length;
                return (
                  <Surface
                    key={g.id}
                    variant="secondary"
                    className="flex items-center justify-between gap-2 rounded-xl px-3 py-2"
                  >
                    <div className="flex min-w-0 items-center gap-2">
                      <span
                        className="size-2.5 shrink-0 rounded-full"
                        style={{ backgroundColor: g.color || '#0074EE' }}
                      />
                      <span className="truncate text-[13px] font-medium text-foreground">{g.name}</span>
                      <span className="shrink-0 font-mono text-[11px] text-muted tabular-nums">
                        {running}/{g.appIds.length}
                      </span>
                    </div>
                    <div className="flex shrink-0 items-center gap-1">
                      <Tooltip>
                        <Button
                          isIconOnly
                          size="sm"
                          variant="ghost"
                          aria-label="启动整组"
                          onPress={() => onLaunchGroup(g.id)}
                          className="size-7 min-w-7 text-success hover:bg-success/12 [&_svg]:size-3.5"
                        >
                          <Play className="fill-current" />
                        </Button>
                        <Tooltip.Content>{g.launchSilent ? '静默启组' : '启动整组'}</Tooltip.Content>
                      </Tooltip>
                      {running > 0 && (
                        <Tooltip>
                          <Button
                            isIconOnly
                            size="sm"
                            variant="ghost"
                            aria-label="关闭整组"
                            onPress={() => onCloseGroup(g.id)}
                            className="size-7 min-w-7 text-danger hover:bg-danger/12 [&_svg]:size-3.5"
                          >
                            <Square className="fill-current" />
                          </Button>
                          <Tooltip.Content>关闭整组</Tooltip.Content>
                        </Tooltip>
                      )}
                    </div>
                  </Surface>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </>
  );
}
