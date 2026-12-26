import { useCallback, useEffect, useMemo, useState, type MouseEvent } from 'react';
import {
  Activity,
  ArrowLeftRight,
  ArrowUpCircle,
  Boxes,
  ExternalLink,
  LayoutGrid,
  List,
  Loader2,
  Monitor,
  MoreHorizontal,
  Package,
  Plus,
  RefreshCw,
  ScanSearch,
  Search,
  ShieldCheck,
  Sparkles,
  Star,
  X,
} from 'lucide-react';
import { GlassButton } from '@/components/liquid-glass/glass-button';
import { GlassCard } from '@/components/liquid-glass/glass-card';
import { GlassInput } from '@/components/liquid-glass/glass-input';
import { GlassTabs } from '@/components/liquid-glass/glass-tabs';
import { OssAppCard } from '@/components/oss/OssAppCard';
import { OssCandidateSection } from '@/components/oss/OssCandidateSection';
import { OssContextMenu, type OssContextMenuState } from '@/components/oss/OssContextMenu';
import { OssDetailDrawer } from '@/components/oss/OssDetailDrawer';
import { OssInstallDialog } from '@/components/oss/OssInstallDialog';
import { OssTransferDialog } from '@/components/oss/OssTransferDialog';
import { useSortableDrag } from '@/hooks/useSortableDrag';
import { formatBytes } from '@/lib/format';
import {
  formatSpeed,
  formatStars,
  isOssTaskActive,
  ossApi,
  ossInstallKindLabel,
  ossInstallKindTone,
  ossTaskStageLabel,
} from '@/lib/ossApi';
import type {
  OssAppView,
  OssDashboardSnapshot,
  StartBatchImportInput,
  StartOssInstallInput,
  StartOssUpdateInput,
  UpdateOssAppInput,
} from '@/types/oss';

interface OssViewProps {
  snapshot: OssDashboardSnapshot | null;
  isDark: boolean;
  onSnapshotChange: (next: OssDashboardSnapshot) => void;
  onNotify: (kind: 'success' | 'error' | 'info', msg: string) => void;
  onJumpToWindows: (managedAppId: string) => void;
  onOpenPath: (path: string) => void;
  onOpenUrl: (url: string) => void;
}

type OssFilterTab = 'all' | 'updatable' | 'running' | 'candidates';
type KindFilter = 'all' | 'installer' | 'portable' | 'msix';

export function OssView({
  snapshot,
  isDark,
  onSnapshotChange,
  onNotify,
  onJumpToWindows,
  onOpenPath,
  onOpenUrl,
}: OssViewProps) {
  const [tab, setTab] = useState<OssFilterTab>('all');
  const [kindFilter, setKindFilter] = useState<KindFilter>('all');
  const [selectedTag, setSelectedTag] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [viewMode, setViewMode] = useState<'grid' | 'list'>('grid');
  const [selectedAppId, setSelectedAppId] = useState<string | null>(null);
  const [contextMenu, setContextMenu] = useState<OssContextMenuState | null>(null);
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

  const runningCount = useMemo(() => apps.filter((a) => a.running).length, [apps]);
  const updatableCount = snapshot?.updatableCount ?? 0;

  const allTags = useMemo(() => {
    const set = new Set<string>();
    for (const a of apps) {
      for (const t of a.app.tags) set.add(t);
    }
    return Array.from(set).sort();
  }, [apps]);

  const filteredApps = useMemo(() => {
    let list = apps;
    if (tab === 'updatable') {
      list = list.filter((a) => a.updateState === 'updateAvailable');
    } else if (tab === 'running') {
      list = list.filter((a) => a.running);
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
  }, [apps, tab, kindFilter, selectedTag, search]);

  const canReorder =
    tab === 'all' &&
    kindFilter === 'all' &&
    selectedTag === null &&
    search.trim().length === 0;

  const externalIds = useMemo(() => filteredApps.map((a) => a.app.id), [filteredApps]);
  const appById = useMemo(
    () => new Map(filteredApps.map((a) => [a.app.id, a])),
    [filteredApps],
  );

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

  const {
    orderedIds,
    activeId,
    settlingId,
    registerItem,
    handlePointerDown,
    shouldSuppressClick,
  } = useSortableDrag(externalIds, canReorder, (ids) => void handleReorder(ids));

  const displayApps = useMemo(
    () =>
      orderedIds
        .map((id) => appById.get(id))
        .filter((x): x is OssAppView => x !== undefined),
    [orderedIds, appById],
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

  const handleOpenContextMenu = useCallback((e: MouseEvent, item: OssAppView) => {
    setContextMenu({ x: e.clientX, y: e.clientY, item });
  }, []);

  const handleScan = async () => {
    try {
      const next = await ossApi.scanApps();
      onSnapshotChange(next);
      onNotify(
        'success',
        `扫描完成：已纳管 ${next.apps.length} 款开源软件，待确认 ${next.candidates.length} 款`,
      );
    } catch (e) {
      onNotify('error', `扫描失败: ${String(e)}`);
    }
  };

  const handleCheckAllUpdates = async () => {
    try {
      const next = await ossApi.checkUpdates(null);
      onSnapshotChange(next);
      if (next.updatableCount > 0) {
        onNotify('info', `发现 ${next.updatableCount} 款开源软件有新版本`);
      } else {
        onNotify('success', '全部开源软件已是最新版本');
      }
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
      onNotify('info', '未匹配到直接可下载的 Windows 资产，请在详情抽屉查看 Release');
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

  const handleStartUpdate = async (input: StartOssUpdateInput) => {
    try {
      const task = await ossApi.startUpdate(input);
      onNotify('info', `已开始更新 ${task.appName}`);
    } catch (e) {
      onNotify('error', String(e));
    }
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

  const handleClaimCandidate = async (
    candidateId: string,
    repoInput: string,
    name?: string,
  ) => {
    try {
      const next = await ossApi.claimCandidate({
        candidateId,
        repoInput,
        name: name ?? null,
      });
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

  const authBadgeText = snapshot
    ? snapshot.auth.source === 'manualPat'
      ? 'PAT'
      : snapshot.auth.source === 'ghCli'
        ? `gh · ${snapshot.auth.ghAccount ?? '已登录'}`
        : '匿名'
    : null;

  return (
    <div className="flex h-full flex-col overflow-x-hidden overflow-y-auto px-5 py-4">
      {/* Overview Strip (matches Windows AppGrid OverviewStrip geometry) */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <GlassCard className="rounded-2xl px-4 py-3">
          <div className="flex items-center justify-between">
            <span className="text-[12px] font-medium text-[#636C7A] dark:text-[#98A4B8]">
              已纳管开源
            </span>
            <Boxes className="h-4 w-4 text-[#007AFF] dark:text-[#4EA8FF]" />
          </div>
          <div className="mt-1.5 flex items-baseline gap-1.5 tabular-nums">
            <span className="text-xl font-semibold">{apps.length}</span>
            {authBadgeText && (
              <span
                data-tooltip={
                  snapshot?.auth.rateLimitRemaining != null
                    ? `GitHub API 剩余配额 ${snapshot.auth.rateLimitRemaining} / ${snapshot.auth.rateLimitLimit ?? '?'}`
                    : 'GitHub API 认证来源'
                }
                className="inline-flex items-center gap-0.5 truncate font-mono-code text-[11px] text-[#6E7787] dark:text-[#8A96AA]"
              >
                <ShieldCheck className="h-3 w-3 shrink-0 text-emerald-500" />
                {authBadgeText}
              </span>
            )}
          </div>
        </GlassCard>

        <GlassCard
          onClick={() => setTab(tab === 'running' ? 'all' : 'running')}
          className="cursor-pointer rounded-2xl px-4 py-3 transition hover:brightness-[0.98]"
        >
          <div className="flex items-center justify-between">
            <span className="text-[12px] font-medium text-[#636C7A] dark:text-[#98A4B8]">
              运行中
            </span>
            <Activity className="h-4 w-4 text-emerald-500" />
          </div>
          <div className="mt-1.5 flex items-baseline gap-1.5 tabular-nums">
            <span className="text-xl font-semibold">{runningCount}</span>
            <span className="text-xs text-[#6E7787] dark:text-[#8A96AA]">/ {apps.length}</span>
          </div>
        </GlassCard>

        <GlassCard
          onClick={() => setTab(tab === 'updatable' ? 'all' : 'updatable')}
          className="cursor-pointer rounded-2xl px-4 py-3 transition hover:brightness-[0.98]"
        >
          <div className="flex items-center justify-between">
            <span className="text-[12px] font-medium text-[#636C7A] dark:text-[#98A4B8]">
              可更新
            </span>
            <ArrowUpCircle
              className={`h-4 w-4 ${
                updatableCount > 0 ? 'text-amber-500' : 'text-neutral-400 dark:text-neutral-500'
              }`}
            />
          </div>
          <div className="mt-1.5 flex items-center justify-between gap-2 tabular-nums">
            <span className="text-xl font-semibold">{updatableCount}</span>
            <button
              type="button"
              disabled={Boolean(snapshot?.checkingUpdates) || apps.length === 0}
              onClick={(e) => {
                e.stopPropagation();
                void handleCheckAllUpdates();
              }}
              className="inline-flex cursor-pointer items-center gap-1 rounded-full bg-black/[0.05] px-2.5 py-0.5 text-[11px] font-medium text-[#4E5969] transition hover:bg-black/[0.09] disabled:opacity-45 dark:bg-white/[0.08] dark:text-[#B5C0D0]"
            >
              <RefreshCw className={`h-3 w-3 ${snapshot?.checkingUpdates ? 'animate-spin' : ''}`} />
              {snapshot?.checkingUpdates ? '检查中' : '查更新'}
            </button>
          </div>
        </GlassCard>

        <GlassCard
          onClick={() => setTab(tab === 'candidates' ? 'all' : 'candidates')}
          className="cursor-pointer rounded-2xl px-4 py-3 transition hover:brightness-[0.98]"
        >
          <div className="flex items-center justify-between">
            <span className="text-[12px] font-medium text-[#636C7A] dark:text-[#98A4B8]">
              待确认候选
            </span>
            <Sparkles
              className={`h-4 w-4 ${
                candidates.length > 0 ? 'text-[#007AFF]' : 'text-neutral-400 dark:text-neutral-500'
              }`}
            />
          </div>
          <div className="mt-1.5 flex items-center justify-between gap-2 tabular-nums">
            <span className="text-xl font-semibold">{candidates.length}</span>
            <button
              type="button"
              disabled={Boolean(snapshot?.scanning)}
              onClick={(e) => {
                e.stopPropagation();
                void handleScan();
              }}
              className="inline-flex cursor-pointer items-center gap-1 rounded-full bg-black/[0.05] px-2.5 py-0.5 text-[11px] font-medium text-[#4E5969] transition hover:bg-black/[0.09] disabled:opacity-45 dark:bg-white/[0.08] dark:text-[#B5C0D0]"
            >
              {snapshot?.scanning ? (
                <Loader2 className="h-3 w-3 animate-spin" />
              ) : (
                <ScanSearch className="h-3 w-3" />
              )}
              {snapshot?.scanning ? '扫描中' : '扫描'}
            </button>
          </div>
        </GlassCard>
      </div>

      {/* Active Tasks Banner */}
      {visibleTasks.length > 0 && (
        <div className="mt-3 space-y-2">
          {visibleTasks.map((task) => {
            const active = isOssTaskActive(task.stage);
            return (
              <GlassCard
                key={task.taskId}
                className="flex flex-col gap-1.5 rounded-2xl px-3.5 py-2.5 text-[12px]"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-2">
                    {active ? (
                      <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-[#007AFF]" />
                    ) : task.stage === 'succeeded' ? (
                      <ArrowUpCircle className="h-3.5 w-3.5 shrink-0 text-emerald-500" />
                    ) : (
                      <X className="h-3.5 w-3.5 shrink-0 text-rose-500" />
                    )}
                    <span className="truncate font-medium">{task.appName}</span>
                    <span className="rounded-full bg-black/[0.05] px-2 py-0.5 text-[10px] dark:bg-white/[0.08]">
                      {ossTaskStageLabel(task.stage)}
                    </span>
                    {(task.error || task.message) && (
                      <span
                        className={`truncate text-[11px] ${
                          task.error ? 'text-rose-600 dark:text-rose-400' : 'text-[#6E7787]'
                        }`}
                      >
                        {task.error ?? task.message}
                      </span>
                    )}
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    {task.stage === 'downloading' && (
                      <span className="font-mono-code text-[11px] text-[#6E7787] tabular-nums">
                        {formatBytes(task.downloadedBytes)} / {formatBytes(task.totalBytes)}{' '}
                        {formatSpeed(task.speedBps)}
                      </span>
                    )}
                    {active ? (
                      <button
                        type="button"
                        onClick={() =>
                          void ossApi
                            .cancelTask(task.taskId)
                            .catch((e) => onNotify('error', String(e)))
                        }
                        className="cursor-pointer rounded-md px-2 py-0.5 text-[11px] text-rose-600 hover:bg-rose-500/12 dark:text-rose-400"
                      >
                        取消
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setDismissedTaskIds((prev) => [...prev, task.taskId])}
                        className="cursor-pointer rounded-md p-0.5 text-[#6E7787] hover:bg-black/[0.06]"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                </div>
                {task.stage === 'downloading' && (
                  <div className="h-1 w-full overflow-hidden rounded-full bg-black/[0.08] dark:bg-white/[0.12]">
                    <div
                      className="h-full rounded-full bg-[#007AFF] transition-all"
                      style={{ width: `${task.percent}%` }}
                    />
                  </div>
                )}
              </GlassCard>
            );
          })}
        </div>
      )}

      {/* Toolbar (matches Windows AppGrid toolbar row) */}
      <div className="mt-4 flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <GlassTabs<OssFilterTab>
            aria-label="状态筛选"
            size="sm"
            value={tab}
            onValueChange={setTab}
            highlightClassName="bg-white dark:bg-[#232A38]"
            options={[
              { value: 'all', label: `全部 (${apps.length})` },
              {
                value: 'updatable',
                label: updatableCount > 0 ? `可更新 (${updatableCount})` : '可更新',
              },
              { value: 'running', label: `运行中 (${runningCount})` },
              {
                value: 'candidates',
                label: candidates.length > 0 ? `待确认 (${candidates.length})` : '待确认',
              },
            ]}
          />

          {tab !== 'candidates' && (
            <select
              aria-label="安装方式筛选"
              value={kindFilter}
              onChange={(e) => setKindFilter(e.target.value as KindFilter)}
              className="h-8 rounded-full border border-black/[0.08] bg-white/70 px-3 text-[12px] outline-none focus:border-[#007AFF] dark:border-white/[0.12] dark:bg-[#1B2232]/85"
            >
              <option value="all">全部方式</option>
              <option value="installer">安装器版</option>
              <option value="portable">便携绿色版</option>
              <option value="msix">商店 / MSIX</option>
            </select>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <GlassInput
            size="sm"
            clearable
            value={search}
            onValueChange={setSearch}
            placeholder="搜索开源软件…"
            start={<Search className="h-3.5 w-3.5 opacity-60" />}
            className="w-48"
          />

          {tab !== 'candidates' && (
            <GlassTabs<'grid' | 'list'>
              aria-label="视图切换"
              size="sm"
              value={viewMode}
              onValueChange={setViewMode}
              highlightClassName="bg-white dark:bg-[#232A38]"
              options={[
                { value: 'grid', label: '', icon: <LayoutGrid /> },
                { value: 'list', label: '', icon: <List /> },
              ]}
            />
          )}

          <GlassButton
            size="sm"
            onClick={() => setTransferOpen(true)}
            data-tooltip="清单导出 / 换机恢复"
            icon={<ArrowLeftRight />}
            iconPosition="start"
            className="px-3!"
          >
            清单
          </GlassButton>

          <GlassButton
            size="sm"
            material="tinted"
            onClick={() => setInstallOpen(true)}
            icon={<Plus />}
            iconPosition="start"
            className="bg-[#007AFF] px-3.5! text-white dark:bg-[#0A84FF]"
          >
            安装
          </GlassButton>
        </div>
      </div>

      {/* Custom Tags Filter Pills */}
      {tab !== 'candidates' && allTags.length > 0 && (
        <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => setSelectedTag(null)}
            className={`cursor-pointer rounded-full px-2.5 py-0.5 text-[11px] font-medium transition ${
              selectedTag === null
                ? 'bg-[#007AFF] text-white'
                : 'bg-black/[0.05] text-[#636C7A] hover:bg-black/[0.09] dark:bg-white/[0.08] dark:text-[#98A4B8]'
            }`}
          >
            全部标签
          </button>
          {allTags.map((t) => (
            <button
              key={t}
              type="button"
              onClick={() => setSelectedTag(selectedTag === t ? null : t)}
              className={`cursor-pointer rounded-full px-2.5 py-0.5 text-[11px] font-medium transition ${
                selectedTag === t
                  ? 'bg-[#007AFF] text-white'
                  : 'bg-black/[0.05] text-[#636C7A] hover:bg-black/[0.09] dark:bg-white/[0.08] dark:text-[#98A4B8]'
              }`}
            >
              {t}
            </button>
          ))}
        </div>
      )}

      {/* Main Content */}
      {loadingInit ? (
        <div className="flex flex-1 items-center justify-center gap-2 py-16 text-[13px] text-[#6E7787]">
          <Loader2 className="h-4 w-4 animate-spin" />
          <span>正在扫描本机 GitHub 开源软件…</span>
        </div>
      ) : tab === 'candidates' ? (
        <div className="mt-4 pb-6">
          <OssCandidateSection
            candidates={filteredCandidates}
            onClaim={handleClaimCandidate}
            onIgnore={handleIgnoreCandidate}
            onOpenPath={onOpenPath}
            onOpenUrl={onOpenUrl}
            onNotify={onNotify}
          />
        </div>
      ) : displayApps.length === 0 ? (
        <div className="flex flex-1 items-center justify-center py-12">
          <GlassCard className="flex flex-col items-center gap-3 rounded-3xl px-8 py-7 text-center">
            <Package className="h-9 w-9 text-[#007AFF]/70" />
            <div className="text-sm font-medium">
              {apps.length === 0 ? '尚未纳管开源软件' : '当前筛选条件下没有匹配的软件'}
            </div>
            {apps.length === 0 && (
              <div className="flex items-center gap-2">
                <GlassButton
                  size="sm"
                  onClick={() => void handleScan()}
                  icon={<ScanSearch />}
                  iconPosition="start"
                  className="px-3.5!"
                >
                  扫描本机
                </GlassButton>
                <GlassButton
                  size="sm"
                  material="tinted"
                  onClick={() => setInstallOpen(true)}
                  icon={<Plus />}
                  iconPosition="start"
                  className="bg-[#007AFF] px-4! text-white"
                >
                  从 GitHub 安装
                </GlassButton>
              </div>
            )}
          </GlassCard>
        </div>
      ) : viewMode === 'grid' ? (
        <div className="mt-4 grid grid-cols-1 gap-3.5 pb-6 sm:grid-cols-2 xl:grid-cols-3">
          {displayApps.map((item) => {
            const id = item.app.id;
            const isDragging = activeId === id;
            const isElevated = isDragging || settlingId === id;
            return (
              <div
                key={id}
                ref={registerItem(id)}
                onPointerDown={(e) => handlePointerDown(id, e)}
                className={`relative will-change-transform ${isElevated ? 'z-30' : 'z-0'}`}
              >
                <OssAppCard
                  item={item}
                  busyAction={busyAppId === id}
                  draggable={canReorder}
                  isDragging={isDragging}
                  onSelect={() => {
                    if (shouldSuppressClick()) return;
                    setSelectedAppId(id);
                  }}
                  onOpenContextMenu={handleOpenContextMenu}
                  onLaunchOrFocus={() => void handleLaunchOrFocus(id)}
                  onQuickUpdate={() => void handleQuickUpdate(id)}
                  onOpenRepo={() => onOpenUrl(`https://github.com/${item.app.repoFullName}`)}
                  onOpenInstallDir={() =>
                    item.app.installDir && onOpenPath(item.app.installDir)
                  }
                  onJumpToWindows={onJumpToWindows}
                />
              </div>
            );
          })}
        </div>
      ) : (
        <div className="mt-4 mb-6 space-y-2">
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
            const isDragging = activeId === app.id;
            const isElevated = isDragging || settlingId === app.id;
            const dotClass = running
              ? 'bg-emerald-500 shadow-[0_0_8px_rgba(16,185,129,0.7)]'
              : 'bg-neutral-400/75 dark:bg-neutral-500';

            return (
              <div
                key={app.id}
                ref={registerItem(app.id)}
                onPointerDown={(e) => handlePointerDown(app.id, e)}
                className={`relative will-change-transform ${isElevated ? 'z-30' : 'z-0'}`}
              >
                <GlassCard
                  onClick={() => {
                    if (shouldSuppressClick()) return;
                    setSelectedAppId(app.id);
                  }}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    handleOpenContextMenu(e, item);
                  }}
                  className={`flex items-center gap-3 rounded-2xl px-4 py-2.5 select-none ${
                    isDragging
                      ? 'cursor-grabbing ring-2 ring-[#007AFF]/45 shadow-xl dark:ring-[#4EA8FF]/50'
                      : canReorder
                        ? 'cursor-grab'
                        : 'cursor-pointer'
                  }`}
                >
                  <div className="relative flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-black/[0.07] bg-white/75 dark:border-white/[0.1] dark:bg-white/[0.08]">
                    {iconDataUrl ? (
                      <img
                        src={iconDataUrl}
                        alt={app.name}
                        className="h-6 w-6 object-contain"
                        draggable={false}
                      />
                    ) : (
                      <Package className="h-4 w-4 text-[#007AFF]" />
                    )}
                    <span
                      data-tooltip={running ? '运行中' : '未运行'}
                      className={`absolute -right-0.5 -bottom-0.5 h-2.5 w-2.5 rounded-full ring-2 ring-white dark:ring-[#1B202C] ${dotClass}`}
                    />
                  </div>

                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="truncate text-[14px] font-semibold">{app.name}</span>
                      {app.installedVersion && (
                        <span className="rounded-md bg-black/[0.05] px-1.5 py-0.5 font-mono-code text-[10px] text-[#636C7A] tabular-nums dark:bg-white/[0.08] dark:text-[#98A4B8]">
                          v{app.installedVersion}
                        </span>
                      )}
                      <span
                        className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${ossInstallKindTone(app.installKind)}`}
                      >
                        {ossInstallKindLabel(app.installKind)}
                      </span>
                      {hasUpdate && latestRelease && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            void handleQuickUpdate(app.id);
                          }}
                          className="inline-flex cursor-pointer items-center gap-1 rounded-full border border-amber-500/30 bg-amber-500/14 px-2 py-0.5 text-[11px] font-medium text-amber-700 dark:text-amber-300"
                        >
                          <ArrowUpCircle className="h-2.5 w-2.5" />
                          v{latestRelease.version}
                        </button>
                      )}
                      {app.linkedManagedAppId && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onJumpToWindows(app.linkedManagedAppId!);
                          }}
                          className="inline-flex cursor-pointer items-center gap-1 rounded-full bg-[#007AFF]/12 px-2 py-0.5 text-[11px] font-medium text-[#007AFF] dark:text-[#60A5FA]"
                        >
                          <Monitor className="h-2.5 w-2.5" />
                          已联动
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="hidden items-center gap-3 text-[12px] text-[#636C7A] tabular-nums md:flex dark:text-[#98A4B8]">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onOpenUrl(`https://github.com/${app.repoFullName}`);
                      }}
                      className="inline-flex cursor-pointer items-center gap-1 font-mono-code text-[11px] hover:text-[#007AFF]"
                    >
                      {app.repoFullName}
                      <ExternalLink className="h-3 w-3 opacity-60" />
                    </button>
                    {repoInfo && repoInfo.stars > 0 && (
                      <span className="inline-flex items-center gap-0.5 text-[11px]">
                        <Star className="h-3 w-3 text-amber-500" />
                        {formatStars(repoInfo.stars)}
                      </span>
                    )}
                  </div>

                  <div
                    className="flex shrink-0 items-center gap-1.5"
                    onClick={(e) => e.stopPropagation()}
                  >
                    {activeTask ? (
                      <GlassButton
                        size="sm"
                        onClick={() => setSelectedAppId(app.id)}
                        className="px-3!"
                      >
                        {ossTaskStageLabel(activeTask.stage)}…
                      </GlassButton>
                    ) : hasUpdate ? (
                      <GlassButton
                        size="sm"
                        material="tinted"
                        disabled={busyAppId === app.id}
                        onClick={() => void handleQuickUpdate(app.id)}
                        className="bg-amber-500 px-3! text-white"
                      >
                        更新
                      </GlassButton>
                    ) : exeExists ? (
                      <GlassButton
                        size="sm"
                        material="tinted"
                        disabled={busyAppId === app.id}
                        onClick={() => void handleLaunchOrFocus(app.id)}
                        className="bg-[#007AFF] px-3! text-white"
                      >
                        {running ? '唤醒' : '打开'}
                      </GlassButton>
                    ) : null}
                    <button
                      type="button"
                      data-tooltip="更多操作"
                      onClick={(e) => handleOpenContextMenu(e, item)}
                      className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-full text-[#6E7787] hover:bg-black/[0.06] dark:hover:bg-white/[0.1]"
                    >
                      <MoreHorizontal className="h-4 w-4" />
                    </button>
                  </div>
                </GlassCard>
              </div>
            );
          })}
        </div>
      )}

      {/* Right-click / More Context Menu */}
      <OssContextMenu
        menu={contextMenu}
        onClose={() => setContextMenu(null)}
        onLaunchOrFocus={(id) => void handleLaunchOrFocus(id)}
        onQuickUpdate={(id) => void handleQuickUpdate(id)}
        onCheckSingleUpdate={(id) => void handleCheckSingleUpdate(id)}
        onLinkToWindows={(id) => void handleLinkToWindows(id)}
        onJumpToWindows={onJumpToWindows}
        onOpenPath={onOpenPath}
        onOpenUrl={onOpenUrl}
        onInspect={setSelectedAppId}
        onRemoveRecord={(id) => void handleRemoveRecord(id)}
      />

      {/* Drawers & Dialogs */}
      <OssDetailDrawer
        item={selectedApp}
        isDark={isDark}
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

      <OssInstallDialog
        open={installOpen}
        isDark={isDark}
        onOpenChange={setInstallOpen}
        onStartInstall={handleStartInstall}
        onOpenUrl={onOpenUrl}
        onNotify={onNotify}
      />

      <OssTransferDialog
        open={transferOpen}
        isDark={isDark}
        defaultInstallRoot={snapshot?.settings.defaultInstallRoot ?? 'D:\\Tools'}
        managedCount={apps.length}
        onOpenChange={setTransferOpen}
        onStartBatchImport={handleStartBatchImport}
        onNotify={onNotify}
      />
    </div>
  );
}
