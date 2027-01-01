import { useCallback, useEffect, useMemo, useState, type MouseEvent } from 'react';
import {
  AppWindow,
  ArrowLeftRight,
  ArrowUpCircle,
  ArrowUpRight,
  Check,
  CheckCircle2,
  ExternalLink,
  EyeOff,
  FolderOpen,
  LayoutGrid,
  Link2,
  List,
  Loader2,
  Monitor,
  MoreHorizontal,
  Package,
  Play,
  Plus,
  RefreshCw,
  Save,
  ScanSearch,
  Search,
  Settings2,
  ShieldCheck,
  SkipForward,
  Sparkles,
  Star,
  Trash2,
  X,
} from 'lucide-react';
import {
  Button,
  Card,
  Checkbox,
  Chip,
  Input,
  Label,
  Meter,
  ProgressBar,
  ScrollShadow,
  SearchField,
  Separator,
  Surface,
  Tabs,
  TextField,
  Tooltip,
} from '@heroui/react';
import { HeroConfirmDialog } from '@/hero/HeroDialogs';
import { HeroOssInstallDialog, HeroOssTransferDialog } from '@/hero/HeroOssDialogs';
import { HeroSelect } from '@/hero/HeroSelect';
import {
  HeroContextMenu,
  ReleaseNotesView,
  SettingSwitchRow,
  ossInstallKindHeroColor,
  type HeroMenuEntry,
} from '@/hero/HeroShared';
import { useSortableDrag } from '@/hooks/useSortableDrag';
import { pickExeFile, pickFolder } from '@/lib/api';
import { formatBytes } from '@/lib/format';
import {
  formatSpeed,
  formatStars,
  isOssTaskActive,
  ossApi,
  ossInstallKindLabel,
  ossTaskStageLabel,
} from '@/lib/ossApi';
import type {
  OssAppView,
  OssAssetInfo,
  OssCandidateView,
  OssDashboardSnapshot,
  OssInstallKind,
  OssRepoSuggestion,
  StartBatchImportInput,
  StartOssInstallInput,
  StartOssUpdateInput,
  UpdateOssAppInput,
} from '@/types/oss';

export type HeroOssSubTab = 'all' | 'updatable' | 'candidates';
type KindFilter = 'all' | 'installer' | 'portable' | 'msix';

const KIND_FILTER_OPTIONS: Array<{ value: KindFilter; label: string }> = [
  { value: 'all', label: '全部方式' },
  { value: 'installer', label: '安装器版' },
  { value: 'portable', label: '便携绿色版' },
  { value: 'msix', label: '商店 / MSIX' },
];

const INSTALL_KIND_OPTIONS: Array<{ value: OssInstallKind; label: string }> = [
  { value: 'inno', label: 'Inno 安装' },
  { value: 'nsis', label: 'NSIS 安装' },
  { value: 'msi', label: 'MSI 安装' },
  { value: 'msix', label: '商店 / MSIX' },
  { value: 'portableDir', label: '绿色解压版' },
  { value: 'portableSingle', label: '单文件绿色版' },
  { value: 'unknown', label: '未知方式' },
];

interface HeroOssViewProps {
  snapshot: OssDashboardSnapshot | null;
  subTab: HeroOssSubTab;
  onSubTabChange: (tab: HeroOssSubTab) => void;
  viewMode: 'grid' | 'list';
  onViewModeChange: (mode: 'grid' | 'list') => void;
  onSnapshotChange: (next: OssDashboardSnapshot) => void;
  onNotify: (kind: 'success' | 'error' | 'info', msg: string) => void;
  onJumpToWindows: (managedAppId: string) => void;
  onOpenPath: (path: string) => void;
  onOpenUrl: (url: string) => void;
}

export function HeroOssView({
  snapshot,
  subTab,
  viewMode,
  onViewModeChange,
  onSnapshotChange,
  onNotify,
  onJumpToWindows,
  onOpenPath,
  onOpenUrl,
}: HeroOssViewProps) {
  const [kindFilter, setKindFilter] = useState<KindFilter>('all');
  const [selectedTag, setSelectedTag] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [selectedAppId, setSelectedAppId] = useState<string | null>(null);
  const [contextMenu, setContextMenu] = useState<{ x: number; y: number; item: OssAppView } | null>(
    null,
  );
  const [installOpen, setInstallOpen] = useState(false);
  const [transferOpen, setTransferOpen] = useState(false);
  const [busyAppId, setBusyAppId] = useState<string | null>(null);
  const [loadingInit, setLoadingInit] = useState(!snapshot);
  const [dismissedTaskIds, setDismissedTaskIds] = useState<string[]>([]);

  useEffect(() => {
    let active = true;
    setLoadingInit(!snapshot);
    void ossApi
      .getDashboard(true)
      .then((next) => {
        if (active) onSnapshotChange(next);
      })
      .catch((e) => {
        if (active) onNotify('error', `加载开源软件失败: ${String(e)}`);
      })
      .finally(() => {
        if (active) setLoadingInit(false);
      });

    let lastFocusRefresh = 0;
    const onFocus = () => {
      const now = Date.now();
      if (now - lastFocusRefresh < 4_000) return;
      lastFocusRefresh = now;
      void ossApi
        .getDashboard(true)
        .then((next) => {
          if (active) onSnapshotChange(next);
        })
        .catch(() => {});
    };
    window.addEventListener('focus', onFocus);
    return () => {
      active = false;
      window.removeEventListener('focus', onFocus);
    };
  }, []);

  const apps = snapshot?.apps ?? [];
  const candidates = snapshot?.candidates ?? [];
  const tasks = snapshot?.activeTasks ?? [];

  const allTags = useMemo(() => {
    const set = new Set<string>();
    for (const a of apps) {
      for (const t of a.app.tags) set.add(t);
    }
    return Array.from(set).sort();
  }, [apps]);

  const filteredApps = useMemo(() => {
    let list = apps;
    if (subTab === 'updatable') {
      list = list.filter((a) => a.updateState === 'updateAvailable');
    }
    if (kindFilter === 'installer') {
      list = list.filter((a) => ['inno', 'nsis', 'msi'].includes(a.app.installKind));
    } else if (kindFilter === 'portable') {
      list = list.filter((a) => ['portableDir', 'portableSingle'].includes(a.app.installKind));
    } else if (kindFilter === 'msix') {
      list = list.filter((a) => a.app.installKind === 'msix');
    }
    if (selectedTag) {
      list = list.filter((a) => a.app.tags.includes(selectedTag));
    }
    const q = search.trim().toLowerCase();
    if (q) {
      list = list.filter(
        (a) =>
          a.app.name.toLowerCase().includes(q) ||
          a.app.repoFullName.toLowerCase().includes(q) ||
          (a.app.installDir?.toLowerCase().includes(q) ?? false) ||
          a.app.note.toLowerCase().includes(q) ||
          a.app.tags.some((t) => t.toLowerCase().includes(q)),
      );
    }
    return list;
  }, [apps, subTab, kindFilter, selectedTag, search]);

  const canReorder =
    subTab === 'all' && kindFilter === 'all' && selectedTag === null && search.trim().length === 0;

  const externalIds = useMemo(() => filteredApps.map((a) => a.app.id), [filteredApps]);
  const appById = useMemo(() => new Map(filteredApps.map((a) => [a.app.id, a])), [filteredApps]);

  const handleReorder = useCallback(
    async (nextIds: string[]) => {
      if (snapshot) {
        const rank = new Map(nextIds.map((id, idx) => [id, idx]));
        onSnapshotChange({
          ...snapshot,
          apps: snapshot.apps
            .slice()
            .sort((a, b) => (rank.get(a.app.id) ?? 9999) - (rank.get(b.app.id) ?? 9999)),
        });
      }
      try {
        const next = await ossApi.reorderApps(nextIds);
        onSnapshotChange(next);
      } catch (e) {
        onNotify('error', `保存排序失败: ${String(e)}`);
      }
    },
    [snapshot, onSnapshotChange, onNotify],
  );

  const drag = useSortableDrag(externalIds, canReorder, (ids) => void handleReorder(ids));
  const displayApps = useMemo(
    () => drag.orderedIds.map((id) => appById.get(id)).filter((x): x is OssAppView => Boolean(x)),
    [drag.orderedIds, appById],
  );

  const filteredCandidates = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return candidates;
    return candidates.filter(
      (c) =>
        c.candidate.name.toLowerCase().includes(q) ||
        (c.candidate.installDir?.toLowerCase().includes(q) ?? false) ||
        (c.candidate.publisher?.toLowerCase().includes(q) ?? false),
    );
  }, [candidates, search]);

  const selectedApp = useMemo(
    () => apps.find((a) => a.app.id === selectedAppId) ?? null,
    [apps, selectedAppId],
  );

  const visibleTasks = useMemo(
    () =>
      tasks
        .filter(
          (t) =>
            !dismissedTaskIds.includes(t.taskId) &&
            (isOssTaskActive(t.stage) || (t.finishedAt && Date.now() - t.finishedAt < 30_000)),
        )
        .slice(0, 2),
    [tasks, dismissedTaskIds],
  );

  const handleScan = async () => {
    try {
      const next = await ossApi.scanApps();
      onSnapshotChange(next);
      onNotify('success', `扫描完成：已纳管 ${next.apps.length} 款，待确认 ${next.candidates.length} 款`);
    } catch (e) {
      onNotify('error', `扫描失败: ${String(e)}`);
    }
  };

  const handleCheckAllUpdates = async () => {
    try {
      const next = await ossApi.checkUpdates(null);
      onSnapshotChange(next);
      if (next.updatableCount > 0) onNotify('info', `发现 ${next.updatableCount} 款开源软件有新版本`);
      else onNotify('success', '全部开源软件已是最新版本');
    } catch (e) {
      onNotify('error', `检查更新失败: ${String(e)}`);
    }
  };

  const handleCheckSingleUpdate = async (appId: string) => {
    try {
      const next = await ossApi.checkUpdates(appId);
      onSnapshotChange(next);
      onNotify('success', '已完成版本检查');
    } catch (e) {
      onNotify('error', String(e));
    }
  };

  const handleLaunchOrFocus = async (appId: string) => {
    setBusyAppId(appId);
    try {
      const res = await ossApi.launchOrFocusApp(appId);
      const name = apps.find((a) => a.app.id === appId)?.app.name ?? '软件';
      if (res === 'focused') onNotify('info', `已唤醒 ${name}`);
      else if (res === 'already_running') onNotify('info', `${name} 已在后台运行`);
      else onNotify('success', `已启动 ${name}`);
    } catch (e) {
      onNotify('error', String(e));
    } finally {
      setBusyAppId(null);
    }
  };

  const handleStartUpdate = async (input: StartOssUpdateInput) => {
    try {
      const task = await ossApi.startUpdate(input);
      onNotify('info', `已开始更新 ${task.appName}`);
    } catch (e) {
      onNotify('error', String(e));
    }
  };

  const handleQuickUpdate = async (appId: string) => {
    const view = apps.find((a) => a.app.id === appId);
    if (!view) return;
    const assets = view.latestRelease?.assets ?? [];
    const best = assets.find((a) => a.recommended) ?? assets[0] ?? null;
    if (!best && view.canWingetUpdate) {
      await handleStartUpdate({
        appId,
        assetName: null,
        assetUrl: null,
        assetSize: null,
        assetKind: null,
        useWinget: true,
        preserveConfigs: true,
      });
      return;
    }
    if (!best) {
      setSelectedAppId(appId);
      onNotify('info', '未匹配到直接可下载的 Windows 资产，请在右侧查看 Release');
      return;
    }
    await handleStartUpdate({
      appId,
      assetName: best.name,
      assetUrl: best.downloadUrl,
      assetSize: best.sizeBytes,
      assetKind: best.inferredKind,
      useWinget: false,
      preserveConfigs: true,
    });
  };

  const handleStartInstall = async (input: StartOssInstallInput) => {
    const task = await ossApi.startInstall(input);
    onNotify('info', `已开始安装 ${task.appName}`);
  };

  const handleStartBatchImport = async (input: StartBatchImportInput) => {
    const task = await ossApi.startBatchImport(input);
    onNotify('info', task.message ?? '已开始批量安装');
  };

  const handleSaveApp = async (input: UpdateOssAppInput) => {
    try {
      const next = await ossApi.updateApp(input);
      onSnapshotChange(next);
      onNotify('success', `已保存 ${input.name}`);
    } catch (e) {
      onNotify('error', String(e));
    }
  };

  const handleLinkToWindows = async (appId: string) => {
    try {
      const next = await ossApi.linkToWindowsApp(appId);
      onSnapshotChange(next);
      onNotify('success', '已加入「Windows 应用」，可前往配置托盘、自启与分组');
    } catch (e) {
      onNotify('error', String(e));
    }
  };

  const handleRemoveRecord = async (appId: string) => {
    try {
      const next = await ossApi.removeAppRecord(appId);
      onSnapshotChange(next);
      if (selectedAppId === appId) setSelectedAppId(null);
      onNotify('success', '已从开源软件列表移出（本地文件未删除）');
    } catch (e) {
      onNotify('error', String(e));
    }
  };

  const handleClaimCandidate = async (candidateId: string, repoInput: string, name?: string) => {
    try {
      const next = await ossApi.claimCandidate({ candidateId, repoInput, name: name ?? null });
      onSnapshotChange(next);
      onNotify('success', '已认领并纳入开源软件管理');
    } catch (e) {
      onNotify('error', String(e));
    }
  };

  const handleIgnoreCandidate = async (candidateId: string) => {
    try {
      const next = await ossApi.ignoreCandidate(candidateId, '已忽略');
      onSnapshotChange(next);
      onNotify('info', '已移入忽略列表（可在设置中恢复）');
    } catch (e) {
      onNotify('error', String(e));
    }
  };

  const openContextMenu = useCallback((e: MouseEvent, item: OssAppView) => {
    e.preventDefault();
    e.stopPropagation();
    setContextMenu({ x: e.clientX, y: e.clientY, item });
  }, []);

  const menuEntries = useMemo<HeroMenuEntry[]>(() => {
    if (!contextMenu) return [];
    const { item } = contextMenu;
    const { app, running, exeExists, updateState, latestRelease, activeTask } = item;
    const hasUpdate = updateState === 'updateAvailable' && Boolean(latestRelease);
    const list: HeroMenuEntry[] = [];
    if (exeExists) {
      list.push({
        kind: 'item',
        id: 'launch',
        label: running ? '置顶 / 唤醒窗口' : '打开应用',
        icon: running ? <AppWindow /> : <Play />,
        onAction: () => void handleLaunchOrFocus(app.id),
      });
    }
    if (hasUpdate) {
      list.push({
        kind: 'item',
        id: 'update',
        label: `立即更新 (v${latestRelease!.version})`,
        icon: <ArrowUpCircle />,
        disabled: Boolean(activeTask),
        onAction: () => void handleQuickUpdate(app.id),
      });
    }
    list.push({
      kind: 'item',
      id: 'check',
      label: '检查最新版本',
      icon: <RefreshCw />,
      onAction: () => void handleCheckSingleUpdate(app.id),
    });
    list.push({ kind: 'divider', id: 'd1' });
    if (app.linkedManagedAppId) {
      list.push({
        kind: 'item',
        id: 'jump-win',
        label: '查看关联 Windows 应用',
        icon: <Monitor />,
        trailing: <ArrowUpRight className="size-3.5" />,
        onAction: () => onJumpToWindows(app.linkedManagedAppId!),
      });
    } else if (exeExists) {
      list.push({
        kind: 'item',
        id: 'link-win',
        label: '加入 Windows 应用',
        icon: <Link2 />,
        onAction: () => void handleLinkToWindows(app.id),
      });
    }
    if (app.installDir) {
      list.push({
        kind: 'item',
        id: 'dir',
        label: '打开安装目录',
        icon: <FolderOpen />,
        onAction: () => onOpenPath(app.installDir!),
      });
    }
    list.push({
      kind: 'item',
      id: 'repo',
      label: '打开 GitHub 仓库',
      icon: <ExternalLink />,
      onAction: () => onOpenUrl(`https://github.com/${app.repoFullName}`),
    });
    list.push(
      { kind: 'divider', id: 'd2' },
      { kind: 'item', id: 'inspect', label: '检视与配置', icon: <Settings2 />, onAction: () => setSelectedAppId(app.id) },
      { kind: 'item', id: 'remove', label: '仅从列表移出', icon: <Trash2 />, danger: true, onAction: () => void handleRemoveRecord(app.id) },
    );
    return list;
  }, [contextMenu]);

  return (
    <div className="flex h-full w-full flex-col gap-3 overflow-hidden">
      {/* Active Tasks Strip (appears cleanly above split console when running) */}
      {visibleTasks.length > 0 && (
        <div className="shrink-0 space-y-2">
          {visibleTasks.map((task) => {
            const active = isOssTaskActive(task.stage);
            return (
              <Card key={task.taskId} className="space-y-2 p-3">
                <div className="flex items-center justify-between gap-2 text-xs">
                  <div className="flex min-w-0 items-center gap-2">
                    {active ? (
                      <Loader2 className="size-3.5 shrink-0 animate-spin text-accent" />
                    ) : task.stage === 'succeeded' ? (
                      <CheckCircle2 className="size-3.5 shrink-0 text-success" />
                    ) : (
                      <X className="size-3.5 shrink-0 text-danger" />
                    )}
                    <span className="truncate font-medium text-foreground">{task.appName}</span>
                    <Chip size="sm" variant="soft" color={active ? 'accent' : task.stage === 'succeeded' ? 'success' : 'danger'}>
                      {ossTaskStageLabel(task.stage)}
                    </Chip>
                    {(task.error || task.message) && (
                      <span className={`truncate text-xs ${task.error ? 'text-danger' : 'text-muted'}`}>
                        {task.error ?? task.message}
                      </span>
                    )}
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    {task.stage === 'downloading' && (
                      <span className="font-mono text-[11px] text-muted tabular-nums">
                        {formatBytes(task.downloadedBytes)} / {formatBytes(task.totalBytes)}{' '}
                        {formatSpeed(task.speedBps)}
                      </span>
                    )}
                    {active ? (
                      <Button
                        size="sm"
                        variant="danger-soft"
                        onPress={() =>
                          void ossApi.cancelTask(task.taskId).catch((e) => onNotify('error', String(e)))
                        }
                        className="h-6 px-2 text-[11px]"
                      >
                        取消
                      </Button>
                    ) : (
                      <Button
                        isIconOnly
                        size="sm"
                        variant="ghost"
                        aria-label="关闭任务通知"
                        onPress={() => setDismissedTaskIds((prev) => [...prev, task.taskId])}
                        className="size-6 min-w-6 [&_svg]:size-3.5"
                      >
                        <X />
                      </Button>
                    )}
                  </div>
                </div>
                {task.stage === 'downloading' && (
                  <ProgressBar aria-label="下载进度" value={task.percent} size="sm" color="accent" className="w-full">
                    <ProgressBar.Track>
                      <ProgressBar.Fill />
                    </ProgressBar.Track>
                  </ProgressBar>
                )}
              </Card>
            );
          })}
        </div>
      )}

      {/* Candidate Review View OR Split Master-Detail Console */}
      {subTab === 'candidates' ? (
        <div className="scroll-stable min-h-0 flex-1 overflow-x-hidden overflow-y-auto px-1">
          <div className="mx-auto max-w-[1140px] space-y-4 pb-4">
            <Card className="p-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <SearchField
                  variant="secondary"
                  aria-label="搜索待确认候选"
                  value={search}
                  onChange={setSearch}
                  className="w-full max-w-[280px]"
                >
                  <SearchField.Group className="h-8.5">
                    <SearchField.SearchIcon />
                    <SearchField.Input placeholder="搜索候选项名称或路径..." className="text-xs" />
                    <SearchField.ClearButton />
                  </SearchField.Group>
                </SearchField>
                <div className="flex items-center gap-2">
                  <Button
                    size="sm"
                    variant="secondary"
                    isDisabled={Boolean(snapshot?.scanning)}
                    onPress={() => void handleScan()}
                    className="[&_svg]:size-3.5"
                  >
                    {snapshot?.scanning ? <Loader2 className="animate-spin" /> : <ScanSearch />}
                    重新扫描本机
                  </Button>
                  <Button size="sm" variant="primary" onPress={() => setInstallOpen(true)} className="[&_svg]:size-3.5">
                    <Plus />
                    从 GitHub 安装
                  </Button>
                </div>
              </div>
            </Card>

            <HeroOssCandidateList
              candidates={filteredCandidates}
              onClaim={handleClaimCandidate}
              onIgnore={handleIgnoreCandidate}
              onOpenPath={onOpenPath}
              onOpenUrl={onOpenUrl}
              onNotify={onNotify}
            />
          </div>
        </div>
      ) : (
        <div className="flex min-h-0 flex-1 gap-4 overflow-hidden">
          {/* Left Primary Pane */}
          <Card className="flex min-w-0 flex-1 flex-col overflow-hidden p-0">
            <div className="shrink-0 space-y-2.5 border-b border-separator px-4 py-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <SearchField
                  variant="secondary"
                  aria-label="搜索开源软件"
                  value={search}
                  onChange={setSearch}
                  className="min-w-[160px] flex-1 sm:max-w-[260px]"
                >
                  <SearchField.Group className="h-8.5">
                    <SearchField.SearchIcon />
                    <SearchField.Input placeholder="搜索开源软件..." className="text-xs" />
                    <SearchField.ClearButton />
                  </SearchField.Group>
                </SearchField>

                <div className="flex shrink-0 items-center gap-1.5">
                  <Tooltip>
                    <Button
                      size="sm"
                      variant="secondary"
                      isDisabled={Boolean(snapshot?.scanning)}
                      onPress={() => void handleScan()}
                      className="px-2.5 [&_svg]:size-3.5"
                    >
                      {snapshot?.scanning ? <Loader2 className="animate-spin" /> : <ScanSearch />}
                      扫描
                    </Button>
                    <Tooltip.Content>扫描本机开源软件</Tooltip.Content>
                  </Tooltip>
                  <Button
                    size="sm"
                    variant="secondary"
                    isDisabled={Boolean(snapshot?.checkingUpdates) || apps.length === 0}
                    onPress={() => void handleCheckAllUpdates()}
                    className="px-2.5 [&_svg]:size-3.5"
                  >
                    <RefreshCw className={snapshot?.checkingUpdates ? 'animate-spin' : undefined} />
                    查更新
                  </Button>
                  <Button
                    size="sm"
                    variant="secondary"
                    onPress={() => setTransferOpen(true)}
                    className="px-2.5 [&_svg]:size-3.5"
                  >
                    <ArrowLeftRight />
                    清单
                  </Button>
                  <Button
                    size="sm"
                    variant="primary"
                    onPress={() => setInstallOpen(true)}
                    className="px-2.5 [&_svg]:size-3.5"
                  >
                    <Plus />
                    安装
                  </Button>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
                  <div className="w-[112px] shrink-0">
                    <HeroSelect
                      aria-label="安装方式筛选"
                      value={kindFilter}
                      onValueChange={setKindFilter}
                      options={KIND_FILTER_OPTIONS}
                    />
                  </div>
                  {allTags.length > 0 && (
                    <>
                      <button
                        type="button"
                        onClick={() => setSelectedTag(null)}
                        className={`h-6 cursor-pointer rounded-full px-2.5 text-[11px] font-medium transition-colors ${
                          selectedTag === null
                            ? 'bg-accent text-accent-foreground'
                            : 'bg-surface-secondary text-muted hover:bg-surface-tertiary hover:text-foreground'
                        }`}
                      >
                        全部标签
                      </button>
                      {allTags.map((t) => (
                        <button
                          key={t}
                          type="button"
                          onClick={() => setSelectedTag(selectedTag === t ? null : t)}
                          className={`h-6 cursor-pointer rounded-full px-2.5 text-[11px] font-medium transition-colors ${
                            selectedTag === t
                              ? 'bg-accent text-accent-foreground'
                              : 'bg-surface-secondary text-muted hover:bg-surface-tertiary hover:text-foreground'
                          }`}
                        >
                          {t}
                        </button>
                      ))}
                    </>
                  )}
                </div>

                <Tabs
                  selectedKey={viewMode}
                  onSelectionChange={(k) => {
                    if (k === 'list' || k === 'grid') onViewModeChange(k);
                  }}
                  className="w-auto shrink-0"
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
              </div>
            </div>

            <div className="scroll-stable min-h-0 flex-1 overflow-x-hidden overflow-y-auto">
              {loadingInit ? (
                <div className="flex h-full items-center justify-center gap-2 text-xs text-muted">
                  <Loader2 className="size-4 animate-spin" />
                  <span>正在扫描本机 GitHub 开源软件…</span>
                </div>
              ) : displayApps.length === 0 ? (
                <div className="flex h-full items-center justify-center p-6">
                  <Surface
                    variant="secondary"
                    className="flex flex-col items-center gap-2.5 rounded-2xl border border-dashed border-border px-10 py-10 text-center"
                  >
                    <Package className="size-7 text-muted" />
                    <div className="text-[13.5px] font-medium text-foreground">
                      {apps.length === 0 ? '尚未纳管开源软件' : '当前筛选条件下没有匹配的软件'}
                    </div>
                    {apps.length === 0 && (
                      <div className="mt-1 flex items-center gap-2">
                        <Button size="sm" variant="secondary" onPress={() => void handleScan()}>
                          扫描本机
                        </Button>
                        <Button size="sm" variant="primary" onPress={() => setInstallOpen(true)}>
                          从 GitHub 安装
                        </Button>
                      </div>
                    )}
                  </Surface>
                </div>
              ) : viewMode === 'list' ? (
                <div className="divide-y divide-separator pb-3">
                  {displayApps.map((item) => {
                    const {
                      app,
                      iconDataUrl,
                      running,
                      exeExists,
                      repoInfo,
                      latestRelease,
                      updateState,
                      activeTask,
                    } = item;
                    const hasUpdate = updateState === 'updateAvailable' && Boolean(latestRelease);
                    const selected = selectedAppId === app.id;
                    const isDragging = drag.activeId === app.id;
                    const isElevated = isDragging || drag.settlingId === app.id;
                    const busy = busyAppId === app.id;

                    return (
                      <div
                        key={app.id}
                        ref={drag.registerItem(app.id)}
                        onPointerDown={(e) => drag.handlePointerDown(app.id, e)}
                        onClick={() => {
                          if (!drag.shouldSuppressClick()) setSelectedAppId(app.id);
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
                        {selected && (
                          <span className="absolute top-2 bottom-2 left-0 w-[3px] rounded-r-full bg-accent" />
                        )}

                        <div className="relative flex size-9 shrink-0 items-center justify-center rounded-xl bg-surface-secondary">
                          {iconDataUrl ? (
                            <img src={iconDataUrl} alt={app.name} className="size-6 object-contain" draggable={false} />
                          ) : (
                            <Package className="size-4.5 text-accent" />
                          )}
                          <span
                            className={`absolute -right-0.5 -bottom-0.5 size-2.5 rounded-full ring-2 ring-surface ${
                              running ? 'bg-success' : 'bg-muted/45'
                            }`}
                          />
                        </div>

                        <div className="min-w-0 flex-1">
                          <div className="flex h-6 min-w-0 flex-nowrap items-center gap-1.5 overflow-hidden whitespace-nowrap">
                            <span className="min-w-0 truncate text-[13.5px] font-medium text-foreground">
                              {app.name}
                            </span>
                            {app.installedVersion && (
                              <span className="shrink-0 font-mono text-[11px] text-muted tabular-nums">
                                v{app.installedVersion}
                              </span>
                            )}
                            <Chip
                              size="sm"
                              variant="soft"
                              color={ossInstallKindHeroColor(app.installKind)}
                              className="shrink-0"
                            >
                              {ossInstallKindLabel(app.installKind)}
                            </Chip>
                            {hasUpdate && latestRelease && (
                              <Chip size="sm" variant="soft" color="warning" className="shrink-0 gap-1 font-mono tabular-nums">
                                <ArrowUpCircle className="size-2.5" />
                                v{latestRelease.version}
                              </Chip>
                            )}
                          </div>

                          <div className="flex h-4.5 min-w-0 flex-nowrap items-center gap-2 overflow-hidden whitespace-nowrap text-[11.5px] text-muted">
                            <Tooltip>
                              <Tooltip.Trigger
                                data-no-drag="true"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onOpenUrl(`https://github.com/${app.repoFullName}`);
                                }}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter' || e.key === ' ') {
                                    e.preventDefault();
                                    e.stopPropagation();
                                    onOpenUrl(`https://github.com/${app.repoFullName}`);
                                  }
                                }}
                                className="inline-flex min-w-0 max-w-full cursor-pointer items-center gap-1 font-mono text-[11px] transition-colors hover:text-accent hover:underline"
                              >
                                <span className="min-w-0 truncate">{app.repoFullName}</span>
                                <ExternalLink className="size-2.5 shrink-0 opacity-65" />
                              </Tooltip.Trigger>
                              <Tooltip.Content>打开 GitHub 仓库 {app.repoFullName}</Tooltip.Content>
                            </Tooltip>
                            {repoInfo && repoInfo.stars > 0 && (
                              <span className="inline-flex shrink-0 items-center gap-0.5 font-mono tabular-nums">
                                <Star className="size-3 text-warning" />
                                {formatStars(repoInfo.stars)}
                              </span>
                            )}
                            {repoInfo?.license && (
                              <span className="hidden shrink-0 font-mono text-[10.5px] xl:inline">
                                {repoInfo.license}
                              </span>
                            )}
                            {app.linkedManagedAppId && (
                              <Tooltip>
                                <Tooltip.Trigger
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    onJumpToWindows(app.linkedManagedAppId!);
                                  }}
                                  className="inline-flex shrink-0 cursor-pointer items-center gap-0.5 text-accent hover:underline"
                                >
                                  <Monitor className="size-3" />
                                  <span>已联动</span>
                                </Tooltip.Trigger>
                                <Tooltip.Content>已联动至 Windows 应用，点击跳转</Tooltip.Content>
                              </Tooltip>
                            )}
                          </div>
                        </div>

                        <div
                          className="flex shrink-0 items-center gap-1.5"
                          onClick={(e) => e.stopPropagation()}
                        >
                          {activeTask ? (
                            <Button size="sm" variant="secondary" onPress={() => setSelectedAppId(app.id)} className="h-7 px-2.5 text-xs [&_svg]:size-3">
                              <Loader2 className="animate-spin text-accent" />
                              {ossTaskStageLabel(activeTask.stage)}
                              {activeTask.stage === 'downloading' ? ` ${activeTask.percent}%` : ''}
                            </Button>
                          ) : hasUpdate ? (
                            <Button
                              size="sm"
                              variant="secondary"
                              isDisabled={busy}
                              onPress={() => void handleQuickUpdate(app.id)}
                              className="h-7 px-2.5 text-xs text-warning [&_svg]:size-3"
                            >
                              <ArrowUpCircle />
                              更新
                            </Button>
                          ) : exeExists ? (
                            <Button
                              size="sm"
                              variant="secondary"
                              isDisabled={busy}
                              onPress={() => void handleLaunchOrFocus(app.id)}
                              className="h-7 px-2.5 text-xs [&_svg]:size-3"
                            >
                              {running ? <AppWindow /> : <Play className="fill-current" />}
                              {running ? '唤醒' : '打开'}
                            </Button>
                          ) : null}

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
                <div className="grid grid-cols-[repeat(auto-fill,minmax(240px,1fr))] gap-2.5 p-3.5 pb-4">
                  {displayApps.map((item) => {
                    const {
                      app,
                      iconDataUrl,
                      running,
                      exeExists,
                      repoInfo,
                      latestRelease,
                      updateState,
                      activeTask,
                    } = item;
                    const hasUpdate = updateState === 'updateAvailable' && Boolean(latestRelease);
                    const selected = selectedAppId === app.id;
                    const isDragging = drag.activeId === app.id;
                    const isElevated = isDragging || drag.settlingId === app.id;
                    const busy = busyAppId === app.id;

                    return (
                      <div
                        key={app.id}
                        ref={drag.registerItem(app.id)}
                        onPointerDown={(e) => drag.handlePointerDown(app.id, e)}
                        onClick={() => {
                          if (!drag.shouldSuppressClick()) setSelectedAppId(app.id);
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
                                <img
                                  src={iconDataUrl}
                                  alt={app.name}
                                  className="size-6 object-contain"
                                  draggable={false}
                                />
                              ) : (
                                <Package className="size-4.5 text-accent" />
                              )}
                              <span
                                className={`absolute -right-0.5 -bottom-0.5 size-2.5 rounded-full ring-2 ring-surface-secondary ${
                                  running ? 'bg-success' : 'bg-muted/45'
                                }`}
                              />
                            </div>

                            <div className="min-w-0 flex-1">
                              <div className="flex h-5.5 items-center gap-1.5">
                                <span className="min-w-0 truncate text-[13.5px] font-semibold text-foreground">
                                  {app.name}
                                </span>
                                {app.installedVersion && (
                                  <span className="shrink-0 font-mono text-[10.5px] text-muted tabular-nums">
                                    v{app.installedVersion}
                                  </span>
                                )}
                              </div>
                              <div className="mt-0.5 flex h-5 flex-nowrap items-center gap-1.5 overflow-hidden whitespace-nowrap">
                                <Chip
                                  size="sm"
                                  variant="soft"
                                  color={ossInstallKindHeroColor(app.installKind)}
                                  className="shrink-0"
                                >
                                  {ossInstallKindLabel(app.installKind)}
                                </Chip>
                                {hasUpdate && latestRelease && (
                                  <Chip size="sm" variant="soft" color="warning" className="shrink-0 gap-1 font-mono tabular-nums">
                                    <ArrowUpCircle className="size-2.5" />
                                    v{latestRelease.version}
                                  </Chip>
                                )}
                              </div>
                            </div>
                          </div>

                          <div className="flex h-4.5 items-center justify-between gap-2 text-[11px] text-muted tabular-nums">
                            <Tooltip>
                              <Tooltip.Trigger
                                data-no-drag="true"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onOpenUrl(`https://github.com/${app.repoFullName}`);
                                }}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter' || e.key === ' ') {
                                    e.preventDefault();
                                    e.stopPropagation();
                                    onOpenUrl(`https://github.com/${app.repoFullName}`);
                                  }
                                }}
                                className="inline-flex min-w-0 max-w-full cursor-pointer items-center gap-1 font-mono transition-colors hover:text-accent hover:underline"
                              >
                                <span className="min-w-0 truncate">{app.repoFullName}</span>
                                <ExternalLink className="size-2.5 shrink-0 opacity-65" />
                              </Tooltip.Trigger>
                              <Tooltip.Content>打开 GitHub 仓库 {app.repoFullName}</Tooltip.Content>
                            </Tooltip>
                            <div className="flex shrink-0 items-center gap-1.5">
                              {repoInfo && repoInfo.stars > 0 && (
                                <span className="inline-flex items-center gap-0.5 font-mono">
                                  <Star className="size-3 text-warning" />
                                  {formatStars(repoInfo.stars)}
                                </span>
                              )}
                              {app.linkedManagedAppId && (
                                <Tooltip>
                                  <Tooltip.Trigger
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      onJumpToWindows(app.linkedManagedAppId!);
                                    }}
                                    className="inline-flex cursor-pointer items-center gap-0.5 text-accent hover:underline"
                                  >
                                    <Monitor className="size-3" />
                                    <span>已联动</span>
                                  </Tooltip.Trigger>
                                  <Tooltip.Content>已联动至 Windows 应用，点击跳转</Tooltip.Content>
                                </Tooltip>
                              )}
                            </div>
                          </div>

                          <div className="flex items-center gap-1.5" onClick={(e) => e.stopPropagation()}>
                            {activeTask ? (
                              <Button
                                size="sm"
                                variant="secondary"
                                fullWidth
                                onPress={() => setSelectedAppId(app.id)}
                                className="h-7 text-xs [&_svg]:size-3"
                              >
                                <Loader2 className="animate-spin text-accent" />
                                {ossTaskStageLabel(activeTask.stage)}
                                {activeTask.stage === 'downloading' ? ` ${activeTask.percent}%` : ''}
                              </Button>
                            ) : hasUpdate ? (
                              <Button
                                size="sm"
                                variant="secondary"
                                fullWidth
                                isDisabled={busy}
                                onPress={() => void handleQuickUpdate(app.id)}
                                className="h-7 text-xs text-warning [&_svg]:size-3"
                              >
                                <ArrowUpCircle />
                                更新
                              </Button>
                            ) : exeExists ? (
                              <Button
                                size="sm"
                                variant="secondary"
                                fullWidth
                                isDisabled={busy}
                                onPress={() => void handleLaunchOrFocus(app.id)}
                                className="h-7 text-xs [&_svg]:size-3"
                              >
                                {running ? <AppWindow /> : <Play className="fill-current" />}
                                {running ? '唤醒' : '打开'}
                              </Button>
                            ) : (
                              <Button
                                size="sm"
                                variant="secondary"
                                fullWidth
                                onPress={() => setSelectedAppId(app.id)}
                                className="h-7 text-xs"
                              >
                                查看详情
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

          {/* Right Secondary Pane: Pinned OSS Inspector OR Asset Overview */}
          <Card className="flex w-[356px] shrink-0 flex-col overflow-hidden p-0 xl:w-[404px]">
            {selectedApp ? (
              <HeroOssInspector
                item={selectedApp}
                onClose={() => setSelectedAppId(null)}
                onSaveApp={handleSaveApp}
                onCheckSingleUpdate={handleCheckSingleUpdate}
                onStartUpdate={handleStartUpdate}
                onCancelTask={async (taskId) => {
                  try {
                    await ossApi.cancelTask(taskId);
                    onNotify('info', '正在取消任务…');
                  } catch (e) {
                    onNotify('error', String(e));
                  }
                }}
                onSkipVersion={async (appId, version) => {
                  try {
                    const next = await ossApi.skipAppVersion(appId, version);
                    onSnapshotChange(next);
                    onNotify('info', version ? `已跳过 v${version}` : '已取消跳过版本');
                  } catch (e) {
                    onNotify('error', String(e));
                  }
                }}
                onLaunchOrFocus={handleLaunchOrFocus}
                onLinkToWindows={handleLinkToWindows}
                onJumpToWindows={onJumpToWindows}
                onUninstall={async (appId, alsoRemoveLinked) => {
                  try {
                    const task = await ossApi.uninstallApp(appId, alsoRemoveLinked);
                    setSelectedAppId(null);
                    onNotify('info', `已开始卸载 ${task.appName}`);
                  } catch (e) {
                    onNotify('error', String(e));
                  }
                }}
                onRemoveRecord={handleRemoveRecord}
                onOpenPath={onOpenPath}
                onOpenUrl={onOpenUrl}
              />
            ) : (
              <HeroOssOverviewPane
                snapshot={snapshot}
                onSelectApp={setSelectedAppId}
                onQuickUpdate={(id) => void handleQuickUpdate(id)}
                onCheckAll={() => void handleCheckAllUpdates()}
              />
            )}
          </Card>
        </div>
      )}

      <HeroContextMenu
        anchor={contextMenu ? { x: contextMenu.x, y: contextMenu.y } : null}
        entries={menuEntries}
        onClose={() => setContextMenu(null)}
      />

      <HeroOssInstallDialog
        open={installOpen}
        onOpenChange={setInstallOpen}
        onStartInstall={handleStartInstall}
        onOpenUrl={onOpenUrl}
        onNotify={onNotify}
      />

      <HeroOssTransferDialog
        open={transferOpen}
        defaultInstallRoot={snapshot?.settings.defaultInstallRoot ?? 'D:\\Tools'}
        managedCount={apps.length}
        onOpenChange={setTransferOpen}
        onStartBatchImport={handleStartBatchImport}
        onNotify={onNotify}
      />
    </div>
  );
}

// ============================================================================
// Pinned OSS Inspector
// ============================================================================

function HeroOssInspector({
  item,
  onClose,
  onSaveApp,
  onCheckSingleUpdate,
  onStartUpdate,
  onCancelTask,
  onSkipVersion,
  onLaunchOrFocus,
  onLinkToWindows,
  onJumpToWindows,
  onUninstall,
  onRemoveRecord,
  onOpenPath,
  onOpenUrl,
}: {
  item: OssAppView;
  onClose: () => void;
  onSaveApp: (input: UpdateOssAppInput) => Promise<void>;
  onCheckSingleUpdate: (appId: string) => Promise<void>;
  onStartUpdate: (input: StartOssUpdateInput) => Promise<void>;
  onCancelTask: (taskId: string) => Promise<void>;
  onSkipVersion: (appId: string, version: string | null) => Promise<void>;
  onLaunchOrFocus: (appId: string) => Promise<void>;
  onLinkToWindows: (appId: string) => Promise<void>;
  onJumpToWindows: (managedAppId: string) => void;
  onUninstall: (appId: string, alsoRemoveLinked: boolean) => Promise<void>;
  onRemoveRecord: (appId: string) => Promise<void>;
  onOpenPath: (path: string) => void;
  onOpenUrl: (url: string) => void;
}) {
  const [tab, setTab] = useState<'release' | 'config'>('release');
  const [name, setName] = useState('');
  const [repoFullName, setRepoFullName] = useState('');
  const [installKind, setInstallKind] = useState<OssInstallKind>('unknown');
  const [installDir, setInstallDir] = useState('');
  const [exePath, setExePath] = useState('');
  const [installedVersion, setInstalledVersion] = useState('');
  const [wingetId, setWingetId] = useState('');
  const [includePrerelease, setIncludePrerelease] = useState(false);
  const [allowSilentUpdate, setAllowSilentUpdate] = useState(false);
  const [tags, setTags] = useState<string[]>([]);
  const [tagInput, setTagInput] = useState('');
  const [note, setNote] = useState('');
  const [selectedAssetName, setSelectedAssetName] = useState('');
  const [preserveConfigs, setPreserveConfigs] = useState(true);
  const [saving, setSaving] = useState(false);
  const [checking, setChecking] = useState(false);
  const [uninstallConfirmOpen, setUninstallConfirmOpen] = useState(false);
  const [removeLinkedOnUninstall, setRemoveLinkedOnUninstall] = useState(true);

  useEffect(() => {
    setName(item.app.name);
    setRepoFullName(item.app.repoFullName);
    setInstallKind(item.app.installKind);
    setInstallDir(item.app.installDir ?? '');
    setExePath(item.app.exePath ?? '');
    setInstalledVersion(item.app.installedVersion ?? '');
    setWingetId(item.app.wingetId ?? '');
    setIncludePrerelease(item.app.includePrerelease);
    setAllowSilentUpdate(item.app.allowSilentUpdate);
    setTags(item.app.tags);
    setTagInput('');
    setNote(item.app.note);
    setPreserveConfigs(true);
    setUninstallConfirmOpen(false);
    setRemoveLinkedOnUninstall(true);
  }, [item.app.id]);

  useEffect(() => {
    if (!item.latestRelease?.assets.length) {
      setSelectedAssetName('');
      return;
    }
    const rec =
      item.latestRelease.assets.find((a) => a.recommended) ?? item.latestRelease.assets[0];
    setSelectedAssetName(rec?.name ?? '');
  }, [item.app.id, item.latestRelease?.tagName]);

  const assets: OssAssetInfo[] = item.latestRelease?.assets ?? [];
  const selectedAsset = assets.find((a) => a.name === selectedAssetName) ?? assets[0] ?? null;
  const isPortable = installKind === 'portableDir' || installKind === 'portableSingle';

  const assetOptions = useMemo(
    () =>
      assets.map((a) => ({
        value: a.name,
        label: `${a.recommended ? '★ ' : ''}${a.name} (${formatBytes(a.sizeBytes)})`,
      })),
    [assets],
  );

  const handleSave = async () => {
    if (!name.trim() || !repoFullName.trim()) return;
    setSaving(true);
    try {
      await onSaveApp({
        id: item.app.id,
        name: name.trim(),
        repoFullName: repoFullName.trim(),
        installKind,
        installDir: installDir.trim() || null,
        exePath: exePath.trim() || null,
        installedVersion: installedVersion.trim() || null,
        wingetId: wingetId.trim() || null,
        includePrerelease,
        allowSilentUpdate,
        skippedVersion: item.app.skippedVersion,
        tags,
        note: note.trim(),
      });
    } finally {
      setSaving(false);
    }
  };

  const handleAddTag = () => {
    const clean = tagInput.trim();
    if (clean && !tags.includes(clean)) setTags([...tags, clean]);
    setTagInput('');
  };

  return (
    <>
      <div className="shrink-0 space-y-3 border-b border-separator px-4 py-3.5">
        <div className="flex items-start gap-2.5">
          <div className="relative flex size-10 shrink-0 items-center justify-center rounded-xl bg-surface-secondary">
            {item.iconDataUrl ? (
              <img src={item.iconDataUrl} alt={item.app.name} className="size-7 object-contain" />
            ) : (
              <Package className="size-5 text-accent" />
            )}
            {item.running && (
              <span className="absolute -right-0.5 -bottom-0.5 size-2.5 rounded-full bg-success ring-2 ring-surface" />
            )}
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex h-6 items-center gap-1.5">
              <h3 className="min-w-0 truncate text-[14.5px] font-semibold text-foreground">
                {item.app.name}
              </h3>
              <Chip
                size="sm"
                variant="soft"
                color={ossInstallKindHeroColor(item.app.installKind)}
                className="shrink-0"
              >
                {ossInstallKindLabel(item.app.installKind)}
              </Chip>
            </div>
            <div className="mt-0.5 flex items-center gap-2 text-[11px] text-muted">
              <button
                type="button"
                onClick={() => onOpenUrl(`https://github.com/${item.app.repoFullName}`)}
                className="inline-flex min-w-0 cursor-pointer items-center gap-1 truncate font-mono hover:text-accent"
              >
                <span className="truncate">{item.app.repoFullName}</span>
                <ExternalLink className="size-3 shrink-0" />
              </button>
              {item.repoInfo && item.repoInfo.stars > 0 && (
                <span className="inline-flex shrink-0 items-center gap-0.5 font-mono tabular-nums">
                  <Star className="size-3 text-warning" />
                  {formatStars(item.repoInfo.stars)}
                </span>
              )}
            </div>
          </div>
          <Tooltip>
            <Button
              isIconOnly
              size="sm"
              variant="ghost"
              aria-label="返回资产概览"
              onPress={onClose}
              className="size-7 min-w-7 shrink-0 text-muted hover:text-foreground [&_svg]:size-3.5"
            >
              <X />
            </Button>
            <Tooltip.Content>返回资产概览</Tooltip.Content>
          </Tooltip>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {item.exeExists && (
            <Button
              size="sm"
              variant="primary"
              onPress={() => void onLaunchOrFocus(item.app.id)}
              className="[&_svg]:size-3.5"
            >
              {item.running ? <AppWindow /> : <Play className="fill-current" />}
              {item.running ? '唤醒窗口' : '启动'}
            </Button>
          )}
          {item.app.installDir && (
            <Button
              size="sm"
              variant="secondary"
              onPress={() => onOpenPath(item.app.installDir!)}
              className="[&_svg]:size-3.5"
            >
              <FolderOpen />
              目录
            </Button>
          )}
          {item.app.linkedManagedAppId ? (
            <Button
              size="sm"
              variant="tertiary"
              onPress={() => onJumpToWindows(item.app.linkedManagedAppId!)}
              className="text-accent [&_svg]:size-3.5"
            >
              <Link2 />
              Windows 应用
            </Button>
          ) : (
            item.exeExists && (
              <Button
                size="sm"
                variant="secondary"
                onPress={() => void onLinkToWindows(item.app.id)}
                className="[&_svg]:size-3.5"
              >
                <Link2 />
                联动 Windows
              </Button>
            )
          )}
        </div>

        <Tabs
          selectedKey={tab}
          onSelectionChange={(k) => {
            if (k === 'release' || k === 'config') setTab(k);
          }}
          className="w-full"
        >
          <Tabs.ListContainer>
            <Tabs.List aria-label="开源软件检视页签" className="w-full p-0.5">
              <Tabs.Tab id="release" className="h-7 flex-1 text-xs">
                版本与更新
                <Tabs.Indicator />
              </Tabs.Tab>
              <Tabs.Tab id="config" className="h-7 flex-1 text-xs">
                配置与标签
                <Tabs.Indicator />
              </Tabs.Tab>
            </Tabs.List>
          </Tabs.ListContainer>
        </Tabs>
      </div>

      <div className="scroll-stable min-h-0 flex-1 space-y-3.5 overflow-x-hidden overflow-y-auto p-4 pb-5">
        {tab === 'release' ? (
          <>
            {item.repoInfo?.description && (
              <p className="text-xs leading-relaxed text-muted">{item.repoInfo.description}</p>
            )}

            {item.activeTask && (
              <Surface variant="secondary" className="space-y-2 rounded-xl border border-accent/30 p-3">
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="inline-flex items-center gap-1.5 font-medium text-accent">
                    <Loader2 className="size-3.5 animate-spin" />
                    {ossTaskStageLabel(item.activeTask.stage)}
                  </span>
                  <Button
                    size="sm"
                    variant="danger-soft"
                    onPress={() => void onCancelTask(item.activeTask!.taskId)}
                    className="h-6 px-2 text-[11px]"
                  >
                    取消
                  </Button>
                </div>
                {item.activeTask.stage === 'downloading' && (
                  <>
                    <ProgressBar aria-label="任务进度" value={item.activeTask.percent} size="sm" color="accent">
                      <ProgressBar.Track>
                        <ProgressBar.Fill />
                      </ProgressBar.Track>
                    </ProgressBar>
                    <div className="flex justify-between font-mono text-[11px] text-muted tabular-nums">
                      <span>
                        {formatBytes(item.activeTask.downloadedBytes)} / {formatBytes(item.activeTask.totalBytes)}
                      </span>
                      <span>
                        {item.activeTask.percent}% {formatSpeed(item.activeTask.speedBps)}
                      </span>
                    </div>
                  </>
                )}
              </Surface>
            )}

            <Surface variant="secondary" className="space-y-3 rounded-xl p-3.5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  {item.app.installedVersion && (
                    <Chip size="sm" variant="soft" color="default" className="font-mono">
                      当前 v{item.app.installedVersion}
                    </Chip>
                  )}
                  {item.latestRelease && (
                    <Chip
                      size="sm"
                      variant="soft"
                      color={item.updateState === 'updateAvailable' ? 'warning' : 'success'}
                      className="font-mono"
                    >
                      最新 v{item.latestRelease.version}
                    </Chip>
                  )}
                </div>
                <Button
                  size="sm"
                  variant="secondary"
                  isDisabled={checking}
                  onPress={async () => {
                    setChecking(true);
                    try {
                      await onCheckSingleUpdate(item.app.id);
                    } finally {
                      setChecking(false);
                    }
                  }}
                  className="h-7 shrink-0 px-2.5 text-xs [&_svg]:size-3"
                >
                  <RefreshCw className={checking ? 'animate-spin' : undefined} />
                  检查
                </Button>
              </div>

              {item.latestRelease && (
                <>
                  {assetOptions.length > 0 && (
                    <div className="space-y-1">
                      <span className="text-[11px] text-muted">更新资产</span>
                      <HeroSelect
                        aria-label="选择更新资产"
                        value={selectedAsset?.name ?? ''}
                        onValueChange={setSelectedAssetName}
                        options={assetOptions}
                      />
                    </div>
                  )}

                  {isPortable && (
                    <Checkbox isSelected={preserveConfigs} onChange={setPreserveConfigs}>
                      <Checkbox.Content className="flex items-center gap-2 text-xs text-foreground">
                        <Checkbox.Control className="shrink-0">
                          <Checkbox.Indicator />
                        </Checkbox.Control>
                        <span>原地替换时自动保留配置文件与数据目录</span>
                      </Checkbox.Content>
                    </Checkbox>
                  )}

                  <div className="flex flex-wrap gap-1.5">
                    {selectedAsset && (
                      <Button
                        size="sm"
                        variant="primary"
                        isDisabled={Boolean(item.activeTask)}
                        onPress={() =>
                          void onStartUpdate({
                            appId: item.app.id,
                            assetName: selectedAsset.name,
                            assetUrl: selectedAsset.downloadUrl,
                            assetSize: selectedAsset.sizeBytes,
                            assetKind: selectedAsset.inferredKind,
                            useWinget: false,
                            preserveConfigs,
                          })
                        }
                        className="h-7 px-2.5 text-xs [&_svg]:size-3"
                      >
                        <ArrowUpCircle />
                        {item.updateState === 'updateAvailable' ? '立即更新' : '重下安装'}
                      </Button>
                    )}
                    {item.canWingetUpdate && (
                      <Button
                        size="sm"
                        variant="secondary"
                        isDisabled={Boolean(item.activeTask)}
                        onPress={() =>
                          void onStartUpdate({
                            appId: item.app.id,
                            assetName: null,
                            assetUrl: null,
                            assetSize: null,
                            assetKind: null,
                            useWinget: true,
                            preserveConfigs,
                          })
                        }
                        className="h-7 px-2.5 text-xs"
                      >
                        winget 更新
                      </Button>
                    )}
                    {item.updateState === 'updateAvailable' && (
                      <Button
                        size="sm"
                        variant="tertiary"
                        onPress={() => void onSkipVersion(item.app.id, item.latestRelease!.version)}
                        className="h-7 px-2.5 text-xs [&_svg]:size-3"
                      >
                        <SkipForward />
                        跳过此版
                      </Button>
                    )}
                    {item.app.skippedVersion && (
                      <Button
                        size="sm"
                        variant="tertiary"
                        onPress={() => void onSkipVersion(item.app.id, null)}
                        className="h-7 px-2.5 text-xs"
                      >
                        取消跳过 (v{item.app.skippedVersion})
                      </Button>
                    )}
                    <Button
                      size="sm"
                      variant="secondary"
                      onPress={() => onOpenUrl(item.latestRelease!.htmlUrl)}
                      className="h-7 px-2.5 text-xs [&_svg]:size-3"
                    >
                      <ExternalLink />
                      Release
                    </Button>
                  </div>

                  {item.latestRelease.body && (
                    <ScrollShadow className="max-h-48 rounded-xl bg-surface p-3">
                      <ReleaseNotesView body={item.latestRelease.body} onOpenUrl={onOpenUrl} />
                    </ScrollShadow>
                  )}
                </>
              )}
            </Surface>
          </>
        ) : (
          <div className="space-y-3">
            <div className="grid grid-cols-2 gap-2.5">
              <TextField fullWidth variant="secondary" value={name} onChange={setName}>
                <Label className="text-xs text-muted">软件名称</Label>
                <Input variant="secondary" className="h-8.5 text-xs" />
              </TextField>
              <div className="space-y-1">
                <Label className="text-xs text-muted">安装方式</Label>
                <HeroSelect
                  aria-label="安装方式"
                  value={installKind}
                  onValueChange={setInstallKind}
                  options={INSTALL_KIND_OPTIONS}
                />
              </div>
            </div>

            <TextField fullWidth variant="secondary" value={repoFullName} onChange={setRepoFullName}>
              <Label className="text-xs text-muted">GitHub 仓库 (owner/repo)</Label>
              <Input variant="secondary" className="h-8.5 font-mono text-xs" />
            </TextField>

            <div className="flex items-end gap-2">
              <TextField fullWidth variant="secondary" value={installDir} onChange={setInstallDir}>
                <Label className="text-xs text-muted">安装目录</Label>
                <Input variant="secondary" className="h-8.5 font-mono text-xs" />
              </TextField>
              <Button
                size="sm"
                variant="secondary"
                onPress={async () => {
                  const d = await pickFolder(installDir || undefined);
                  if (d) setInstallDir(d);
                }}
                className="h-8.5 shrink-0"
              >
                选择
              </Button>
            </div>

            <div className="flex items-end gap-2">
              <TextField fullWidth variant="secondary" value={exePath} onChange={setExePath}>
                <Label className="text-xs text-muted">主程序 (.exe)</Label>
                <Input variant="secondary" className="h-8.5 font-mono text-xs" />
              </TextField>
              <Button
                size="sm"
                variant="secondary"
                onPress={async () => {
                  const f = await pickExeFile();
                  if (f) setExePath(f);
                }}
                className="h-8.5 shrink-0"
              >
                选择
              </Button>
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <TextField fullWidth variant="secondary" value={installedVersion} onChange={setInstalledVersion}>
                <Label className="text-xs text-muted">已装版本</Label>
                <Input variant="secondary" className="h-8.5 font-mono text-xs" />
              </TextField>
              <TextField fullWidth variant="secondary" value={wingetId} onChange={setWingetId}>
                <Label className="text-xs text-muted">winget ID</Label>
                <Input variant="secondary" placeholder="可选" className="h-8.5 font-mono text-xs" />
              </TextField>
            </div>

            <div className="space-y-1.5">
              <Label className="text-xs text-muted">自定义标签</Label>
              {tags.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {tags.map((t) => (
                    <Chip key={t} size="sm" variant="soft" color="accent" className="gap-1">
                      {t}
                      <button
                        type="button"
                        onClick={() => setTags(tags.filter((x) => x !== t))}
                        className="cursor-pointer opacity-75 hover:opacity-100"
                      >
                        <X className="size-3" />
                      </button>
                    </Chip>
                  ))}
                </div>
              )}
              <div className="flex gap-2">
                <Input
                  variant="secondary"
                  value={tagInput}
                  onChange={(e) => setTagInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      handleAddTag();
                    }
                  }}
                  placeholder="输入标签后回车"
                  className="h-8.5 flex-1 text-xs"
                />
                <Button isIconOnly size="sm" variant="secondary" aria-label="添加标签" onPress={handleAddTag} className="h-8.5 w-8.5 min-w-8.5">
                  <Plus className="size-3.5" />
                </Button>
              </div>
            </div>

            <TextField fullWidth variant="secondary" value={note} onChange={setNote}>
              <Label className="text-xs text-muted">备注</Label>
              <Input variant="secondary" placeholder="简短备注" className="h-8.5 text-xs" />
            </TextField>

            <Surface variant="secondary" className="divide-y divide-separator rounded-xl px-3 py-2.5">
              <SettingSwitchRow
                label="跟踪预发布版（Pre-release）"
                checked={includePrerelease}
                onChange={setIncludePrerelease}
              />
              {!isPortable && (
                <SettingSwitchRow
                  label="更新安装器时允许静默模式"
                  checked={allowSilentUpdate}
                  onChange={setAllowSilentUpdate}
                />
              )}
            </Surface>
          </div>
        )}
      </div>

      {/* Pinned Footer for Config Tab */}
      {tab === 'config' && (
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-separator bg-surface px-4 py-3">
          <div className="flex items-center gap-1.5">
            <Button size="sm" variant="tertiary" onPress={() => void onRemoveRecord(item.app.id)}>
              移出列表
            </Button>
            <Button
              size="sm"
              variant="danger-soft"
              isDisabled={Boolean(item.activeTask)}
              onPress={() => setUninstallConfirmOpen(true)}
              className="[&_svg]:size-3.5"
            >
              <Trash2 />
              卸载
            </Button>
          </div>
          <Button size="sm" variant="primary" isPending={saving} onPress={() => void handleSave()} className="[&_svg]:size-3.5">
            <Save />
            保存
          </Button>
        </div>
      )}

      <HeroConfirmDialog
        open={uninstallConfirmOpen}
        status="danger"
        title={`确认卸载 ${item.app.name}？`}
        description={
          isPortable
            ? `便携版目录 ${item.app.installDir ?? ''} 将安全移入 Windows 回收站（可撤回）。`
            : item.app.uninstallString
              ? `将拉起系统卸载程序：${item.app.uninstallString}`
              : item.app.wingetId
                ? `将通过 winget uninstall --id ${item.app.wingetId} 卸载。`
                : '将尝试卸载该软件并移除记录。'
        }
        extraBody={
          item.app.linkedManagedAppId ? (
            <Checkbox isSelected={removeLinkedOnUninstall} onChange={setRemoveLinkedOnUninstall}>
              <Checkbox.Content className="flex items-center gap-2 text-xs text-foreground">
                <Checkbox.Control className="shrink-0">
                  <Checkbox.Indicator />
                </Checkbox.Control>
                <span>同步从「Windows 应用」与场景分组中移除</span>
              </Checkbox.Content>
            </Checkbox>
          ) : undefined
        }
        confirmLabel="确认卸载"
        onClose={() => setUninstallConfirmOpen(false)}
        onConfirm={() => {
          setUninstallConfirmOpen(false);
          void onUninstall(item.app.id, removeLinkedOnUninstall);
        }}
      />
    </>
  );
}

// ============================================================================
// Right Pane Default View: OSS Asset & API Quota Overview
// ============================================================================

function HeroOssOverviewPane({
  snapshot,
  onSelectApp,
  onQuickUpdate,
  onCheckAll,
}: {
  snapshot: OssDashboardSnapshot | null;
  onSelectApp: (id: string) => void;
  onQuickUpdate: (id: string) => void;
  onCheckAll: () => void;
}) {
  const apps = snapshot?.apps ?? [];
  const updatable = useMemo(() => apps.filter((a) => a.updateState === 'updateAvailable'), [apps]);
  const installerCount = apps.filter((a) => ['inno', 'nsis', 'msi'].includes(a.app.installKind)).length;
  const portableCount = apps.filter((a) => ['portableDir', 'portableSingle'].includes(a.app.installKind)).length;
  const msixCount = apps.filter((a) => a.app.installKind === 'msix').length;

  const auth = snapshot?.auth;
  const quotaPct =
    auth && auth.rateLimitLimit && auth.rateLimitRemaining !== null
      ? Math.round((auth.rateLimitRemaining / auth.rateLimitLimit) * 100)
      : null;

  return (
    <>
      <div className="flex h-12 shrink-0 items-center justify-between border-b border-separator px-4">
        <span className="text-[14px] font-semibold text-foreground">开源资产概览</span>
        <span className="text-[11px] text-muted">点选软件查看 Release</span>
      </div>

      <div className="scroll-stable min-h-0 flex-1 space-y-4 overflow-x-hidden overflow-y-auto p-4 pb-5">
        <div className="grid grid-cols-3 gap-2">
          <Surface variant="secondary" className="rounded-xl px-2.5 py-2">
            <div className="text-[10.5px] text-muted">安装器版</div>
            <div className="mt-0.5 font-mono text-[15px] font-semibold text-foreground tabular-nums">
              {installerCount}
            </div>
          </Surface>
          <Surface variant="secondary" className="rounded-xl px-2.5 py-2">
            <div className="text-[10.5px] text-muted">便携版</div>
            <div className="mt-0.5 font-mono text-[15px] font-semibold text-foreground tabular-nums">
              {portableCount}
            </div>
          </Surface>
          <Surface variant="secondary" className="rounded-xl px-2.5 py-2">
            <div className="text-[10.5px] text-muted">MSIX</div>
            <div className="mt-0.5 font-mono text-[15px] font-semibold text-foreground tabular-nums">
              {msixCount}
            </div>
          </Surface>
        </div>

        {auth && (
          <Surface variant="secondary" className="space-y-2 rounded-xl p-3.5">
            <div className="flex items-center justify-between text-xs">
              <span className="inline-flex items-center gap-1.5 font-semibold text-foreground">
                <ShieldCheck className="size-3.5 text-success" />
                GitHub API 认证
              </span>
              <Chip size="sm" variant="soft" color={auth.source === 'anonymous' ? 'warning' : 'success'}>
                {auth.source === 'manualPat'
                  ? '手动 PAT'
                  : auth.source === 'ghCli'
                    ? `gh · ${auth.ghAccount ?? '已登录'}`
                    : '匿名 (60/h)'}
              </Chip>
            </div>
            {quotaPct !== null && (
              <div className="space-y-1">
                <div className="flex items-center justify-between text-[11px] text-muted">
                  <span>API 剩余配额</span>
                  <span className="font-mono text-foreground tabular-nums">
                    {auth.rateLimitRemaining} / {auth.rateLimitLimit}
                  </span>
                </div>
                <Meter
                  aria-label="GitHub API 剩余配额"
                  size="sm"
                  color={quotaPct < 15 ? 'danger' : quotaPct < 35 ? 'warning' : 'accent'}
                  value={quotaPct}
                  className="block w-full"
                >
                  <Meter.Track className="h-1.5 bg-border/80">
                    <Meter.Fill />
                  </Meter.Track>
                </Meter>
              </div>
            )}
          </Surface>
        )}

        <Separator />

        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-muted">可用更新 ({updatable.length})</span>
            <Button size="sm" variant="ghost" onPress={onCheckAll} className="h-6 px-2 text-xs text-accent">
              立即检查
            </Button>
          </div>
          {updatable.length === 0 ? (
            <Surface variant="secondary" className="flex items-center gap-2 rounded-xl px-3 py-2.5 text-xs text-muted">
              <CheckCircle2 className="size-4 text-success" />
              <span>所有已纳管开源软件均为最新版本</span>
            </Surface>
          ) : (
            <div className="space-y-1.5">
              {updatable.map((item) => (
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
                    {item.latestRelease && (
                      <Chip size="sm" variant="soft" color="warning" className="shrink-0 font-mono">
                        v{item.latestRelease.version}
                      </Chip>
                    )}
                  </button>
                  <Button
                    size="sm"
                    variant="secondary"
                    isDisabled={Boolean(item.activeTask)}
                    onPress={() => onQuickUpdate(item.app.id)}
                    className="h-6.5 shrink-0 px-2.5 text-[11px]"
                  >
                    更新
                  </Button>
                </Surface>
              ))}
            </div>
          )}
        </div>
      </div>
    </>
  );
}

// ============================================================================
// Candidate Review Section (Pure HeroUI Cards + Surface Insets)
// ============================================================================

function HeroOssCandidateList({
  candidates,
  onClaim,
  onIgnore,
  onOpenPath,
  onOpenUrl,
  onNotify,
}: {
  candidates: OssCandidateView[];
  onClaim: (candidateId: string, repoInput: string, name?: string) => Promise<void>;
  onIgnore: (candidateId: string) => Promise<void>;
  onOpenPath: (path: string) => void;
  onOpenUrl: (url: string) => void;
  onNotify: (kind: 'success' | 'error' | 'info', msg: string) => void;
}) {
  const [searchingId, setSearchingId] = useState<string | null>(null);
  const [claimingId, setClaimingId] = useState<string | null>(null);
  const [suggestionsById, setSuggestionsById] = useState<Record<string, OssRepoSuggestion[]>>({});
  const [manualRepoById, setManualRepoById] = useState<Record<string, string>>({});
  const [expandedManualId, setExpandedManualId] = useState<string | null>(null);

  if (candidates.length === 0) {
    return (
      <Card className="p-8">
        <Surface
          variant="secondary"
          className="flex flex-col items-center justify-center gap-2 rounded-2xl border border-dashed border-border py-12 text-center"
        >
          <Package className="size-7 text-muted" />
          <div className="text-sm font-medium text-foreground">没有待确认的候选项</div>
        </Surface>
      </Card>
    );
  }

  const handleSuggest = async (view: OssCandidateView) => {
    const id = view.candidate.id;
    setSearchingId(id);
    try {
      const items = await ossApi.searchRepoSuggestions(view.candidate.name);
      setSuggestionsById((prev) => ({ ...prev, [id]: items }));
      if (items.length === 0) {
        onNotify('info', `未搜到与「${view.candidate.name}」相关的 GitHub 仓库，可手动粘贴链接`);
        setExpandedManualId(id);
      }
    } catch (e) {
      onNotify('error', String(e));
    } finally {
      setSearchingId(null);
    }
  };

  const handleClaimNow = async (id: string, repo: string, name?: string) => {
    if (!repo.trim()) return;
    setClaimingId(id);
    try {
      await onClaim(id, repo.trim(), name);
    } finally {
      setClaimingId(null);
    }
  };

  return (
    <div className="space-y-3">
      {candidates.map((view) => {
        const c = view.candidate;
        const suggestions = suggestionsById[c.id];
        const isSearching = searchingId === c.id;
        const isClaiming = claimingId === c.id;
        const manualVal = manualRepoById[c.id] ?? '';
        const showManual = expandedManualId === c.id;

        return (
          <Card key={c.id} className="space-y-3 p-4">
            <div className="flex flex-wrap items-center gap-3">
              <div className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-surface-secondary">
                {view.iconDataUrl ? (
                  <img src={view.iconDataUrl} alt={c.name} className="size-7 object-contain" />
                ) : (
                  <Package className="size-5 text-muted" />
                )}
              </div>

              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="truncate text-[14px] font-semibold text-foreground">{c.name}</span>
                  {c.installedVersion && (
                    <span className="font-mono text-xs text-muted tabular-nums">v{c.installedVersion}</span>
                  )}
                  <Chip size="sm" variant="soft" color={ossInstallKindHeroColor(c.installKind)}>
                    {ossInstallKindLabel(c.installKind)}
                  </Chip>
                </div>
                <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-muted">
                  {c.installDir && (
                    <button
                      type="button"
                      onClick={() => onOpenPath(c.installDir!)}
                      className="inline-flex max-w-[380px] cursor-pointer items-center gap-1 truncate font-mono hover:text-accent"
                    >
                      <FolderOpen className="size-3 shrink-0" />
                      <span className="truncate">{c.installDir}</span>
                    </button>
                  )}
                  {c.installDir && c.publisher && <span className="opacity-50">·</span>}
                  {c.publisher && <span className="truncate">{c.publisher}</span>}
                </div>
              </div>

              <div className="flex shrink-0 items-center gap-2">
                <Button
                  size="sm"
                  variant="primary"
                  isPending={isSearching}
                  isDisabled={isClaiming}
                  onPress={() => void handleSuggest(view)}
                  className="[&_svg]:size-3.5"
                >
                  <Sparkles />
                  搜 GitHub 建议
                </Button>
                <Button
                  size="sm"
                  variant="secondary"
                  isDisabled={isClaiming}
                  onPress={() => setExpandedManualId(showManual ? null : c.id)}
                  className="[&_svg]:size-3.5"
                >
                  <Search />
                  手填链接
                </Button>
                <Button
                  size="sm"
                  variant="tertiary"
                  isDisabled={isClaiming}
                  onPress={() => void onIgnore(c.id)}
                  className="[&_svg]:size-3.5"
                >
                  <EyeOff />
                  忽略
                </Button>
              </div>
            </div>

            {showManual && (
              <div className="flex items-center gap-2 border-t border-separator pt-3">
                <Input
                  variant="secondary"
                  value={manualVal}
                  onChange={(e) => setManualRepoById((prev) => ({ ...prev, [c.id]: e.target.value }))}
                  placeholder="输入 GitHub 仓库地址或 owner/repo"
                  className="h-8.5 flex-1 font-mono text-xs"
                />
                <Button
                  size="sm"
                  variant="primary"
                  isPending={isClaiming}
                  isDisabled={!manualVal.trim()}
                  onPress={() => void handleClaimNow(c.id, manualVal, c.name)}
                  className="[&_svg]:size-3.5"
                >
                  <Check />
                  绑定
                </Button>
              </div>
            )}

            {suggestions && suggestions.length > 0 && (
              <div className="space-y-1.5 border-t border-separator pt-3">
                {suggestions.map((s) => (
                  <Surface
                    key={s.repoFullName}
                    variant="secondary"
                    className="flex items-center justify-between gap-3 rounded-xl px-3.5 py-2.5"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => onOpenUrl(s.htmlUrl)}
                          className="inline-flex cursor-pointer items-center gap-1 font-mono text-xs font-semibold text-accent hover:underline"
                        >
                          {s.repoFullName}
                          <ExternalLink className="size-3" />
                        </button>
                        <span className="inline-flex items-center gap-0.5 font-mono text-[11px] text-muted tabular-nums">
                          <Star className="size-3 text-warning" />
                          {formatStars(s.stars)}
                        </span>
                        {s.license && (
                          <Chip size="sm" variant="soft" color="default" className="font-mono">
                            {s.license}
                          </Chip>
                        )}
                      </div>
                      {s.description && <div className="mt-0.5 truncate text-xs text-muted">{s.description}</div>}
                    </div>
                    <Button
                      size="sm"
                      variant="secondary"
                      isDisabled={isClaiming}
                      onPress={() => void handleClaimNow(c.id, s.repoFullName, c.name)}
                      className="shrink-0 [&_svg]:size-3.5"
                    >
                      <Check />
                      认领
                    </Button>
                  </Surface>
                ))}
              </div>
            )}
          </Card>
        );
      })}
    </div>
  );
}
