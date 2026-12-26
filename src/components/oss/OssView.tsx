import { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeftRight,
  ArrowUpCircle,
  LayoutGrid,
  List,
  Loader2,
  Package,
  Plus,
  RefreshCw,
  ScanSearch,
  Search,
  ShieldCheck,
  X,
} from 'lucide-react';
import { GlassButton } from '@/components/liquid-glass/glass-button';
import { GlassCard } from '@/components/liquid-glass/glass-card';
import { GlassInput } from '@/components/liquid-glass/glass-input';
import { GlassTabs } from '@/components/liquid-glass/glass-tabs';
import { OssAppCard } from '@/components/oss/OssAppCard';
import { OssCandidateSection } from '@/components/oss/OssCandidateSection';
import { OssDetailDrawer } from '@/components/oss/OssDetailDrawer';
import { OssInstallDialog } from '@/components/oss/OssInstallDialog';
import { OssTransferDialog } from '@/components/oss/OssTransferDialog';
import { formatBytes } from '@/lib/format';
import {
  formatSpeed,
  isOssTaskActive,
  ossApi,
  ossTaskStageLabel,
} from '@/lib/ossApi';
import type {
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
      list = list.filter((a) =>
        ['inno', 'nsis', 'msi'].includes(a.app.installKind),
      );
    } else if (kindFilter === 'portable') {
      list = list.filter((a) =>
        ['portableDir', 'portableSingle'].includes(a.app.installKind),
      );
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
            (isOssTaskActive(t.stage) ||
              (t.finishedAt && Date.now() - t.finishedAt < 30_000)),
        )
        .slice(0, 2),
    [tasks, dismissedTaskIds],
  );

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
        : '匿名 (60/h)'
    : null;

  return (
    <div className="flex h-full flex-col overflow-hidden">
      {/* Top Toolbar */}
      <div className="shrink-0 space-y-3 px-5 pt-4 pb-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2.5">
            <h2 className="text-[18px] font-semibold tracking-tight">开源软件</h2>
            {authBadgeText && (
              <span
                data-tooltip={
                  snapshot?.auth.rateLimitRemaining != null
                    ? `GitHub API 剩余配额 ${snapshot.auth.rateLimitRemaining} / ${snapshot.auth.rateLimitLimit ?? '?'}`
                    : 'GitHub API 认证来源'
                }
                className="inline-flex items-center gap-1 rounded-full bg-black/[0.05] px-2.5 py-0.5 font-mono-code text-[11px] text-[#636C7A] dark:bg-white/[0.08] dark:text-[#98A4B8]"
              >
                <ShieldCheck className="h-3 w-3 text-emerald-500" />
                {authBadgeText}
                {snapshot?.auth.rateLimitRemaining != null && (
                  <span className="opacity-70">({snapshot.auth.rateLimitRemaining})</span>
                )}
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <GlassButton
              size="sm"
              disabled={Boolean(snapshot?.scanning)}
              onClick={() => void handleScan()}
              icon={
                snapshot?.scanning ? (
                  <Loader2 className="animate-spin" />
                ) : (
                  <ScanSearch />
                )
              }
              iconPosition="start"
              className="px-3!"
            >
              {snapshot?.scanning ? '扫描中…' : '扫描本机'}
            </GlassButton>

            <GlassButton
              size="sm"
              disabled={Boolean(snapshot?.checkingUpdates) || apps.length === 0}
              onClick={() => void handleCheckAllUpdates()}
              icon={
                <RefreshCw
                  className={snapshot?.checkingUpdates ? 'animate-spin' : ''}
                />
              }
              iconPosition="start"
              className="px-3!"
            >
              {snapshot?.checkingUpdates ? '检查中…' : '检查更新'}
            </GlassButton>

            <GlassButton
              size="sm"
              onClick={() => setTransferOpen(true)}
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
              从 GitHub 安装
            </GlassButton>
          </div>
        </div>

        {/* Active Tasks Banner */}
        {visibleTasks.length > 0 && (
          <div className="space-y-2">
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
                          onClick={() =>
                            setDismissedTaskIds((prev) => [...prev, task.taskId])
                          }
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

        {/* Search & Filter Row */}
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="relative min-w-[200px] flex-1">
            <GlassInput
              size="sm"
              clearable
              value={search}
              onValueChange={setSearch}
              placeholder="搜索软件名、owner/repo、标签或路径…"
              start={<Search className="h-3.5 w-3.5 text-[#6E7787]" />}
              className="w-full"
            />
          </div>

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
            <>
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

              <GlassTabs<'grid' | 'list'>
                aria-label="视图模式"
                size="sm"
                value={viewMode}
                onValueChange={setViewMode}
                highlightClassName="bg-white dark:bg-[#232A38]"
                options={[
                  { value: 'grid', label: '', icon: <LayoutGrid /> },
                  { value: 'list', label: '', icon: <List /> },
                ]}
              />
            </>
          )}
        </div>

        {/* Custom Tags Filter Pills */}
        {tab !== 'candidates' && allTags.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5">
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
      </div>

      {/* Main Content List */}
      <div className="flex-1 overflow-x-hidden overflow-y-auto px-5 pb-6">
        {loadingInit ? (
          <div className="flex h-48 items-center justify-center gap-2 text-[13px] text-[#6E7787]">
            <Loader2 className="h-4 w-4 animate-spin" />
            <span>正在扫描本机 GitHub 开源软件…</span>
          </div>
        ) : tab === 'candidates' ? (
          <OssCandidateSection
            candidates={filteredCandidates}
            onClaim={handleClaimCandidate}
            onIgnore={handleIgnoreCandidate}
            onOpenPath={onOpenPath}
            onOpenUrl={onOpenUrl}
            onNotify={onNotify}
          />
        ) : filteredApps.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-20 text-center text-[#6E7787] dark:text-[#8E9AB0]">
            <Package className="mb-2.5 h-9 w-9 opacity-45" />
            <div className="text-[14px] font-medium">
              {apps.length === 0 ? '尚未纳管开源软件' : '当前筛选条件下没有匹配的软件'}
            </div>
            {apps.length === 0 && (
              <div className="mt-3 flex items-center gap-2">
                <GlassButton
                  size="sm"
                  onClick={() => void handleScan()}
                  icon={<ScanSearch />}
                  iconPosition="start"
                  className="px-3.5!"
                >
                  立即扫描本机
                </GlassButton>
                <GlassButton
                  size="sm"
                  material="tinted"
                  onClick={() => setInstallOpen(true)}
                  icon={<Plus />}
                  iconPosition="start"
                  className="bg-[#007AFF] px-3.5! text-white"
                >
                  从 GitHub 安装
                </GlassButton>
              </div>
            )}
          </div>
        ) : viewMode === 'grid' ? (
          <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 xl:grid-cols-3">
            {filteredApps.map((item) => (
              <OssAppCard
                key={item.app.id}
                item={item}
                viewMode="grid"
                busy={busyAppId === item.app.id}
                onSelect={() => setSelectedAppId(item.app.id)}
                onLaunchOrFocus={() => void handleLaunchOrFocus(item.app.id)}
                onQuickUpdate={() => void handleQuickUpdate(item.app.id)}
                onOpenRepo={() => onOpenUrl(`https://github.com/${item.app.repoFullName}`)}
                onOpenInstallDir={() =>
                  item.app.installDir && onOpenPath(item.app.installDir)
                }
                onJumpToWindows={onJumpToWindows}
              />
            ))}
          </div>
        ) : (
          <div className="space-y-2.5">
            {filteredApps.map((item) => (
              <OssAppCard
                key={item.app.id}
                item={item}
                viewMode="list"
                busy={busyAppId === item.app.id}
                onSelect={() => setSelectedAppId(item.app.id)}
                onLaunchOrFocus={() => void handleLaunchOrFocus(item.app.id)}
                onQuickUpdate={() => void handleQuickUpdate(item.app.id)}
                onOpenRepo={() => onOpenUrl(`https://github.com/${item.app.repoFullName}`)}
                onOpenInstallDir={() =>
                  item.app.installDir && onOpenPath(item.app.installDir)
                }
                onJumpToWindows={onJumpToWindows}
              />
            ))}
          </div>
        )}
      </div>

      {/* Drawers & Dialogs */}
      <OssDetailDrawer
        item={selectedApp}
        isDark={isDark}
        onClose={() => setSelectedAppId(null)}
        onSaveApp={handleSaveApp}
        onCheckSingleUpdate={async (appId) => {
          try {
            const next = await ossApi.checkUpdates(appId);
            onSnapshotChange(next);
            onNotify('success', '已完成版本检查');
          } catch (e) {
            onNotify('error', String(e));
          }
        }}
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
        onLinkToWindows={async (appId) => {
          try {
            const next = await ossApi.linkToWindowsApp(appId);
            onSnapshotChange(next);
            onNotify('success', '已加入「Windows 应用」，可前往配置托盘、自启与分组');
          } catch (e) {
            onNotify('error', String(e));
          }
        }}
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
        onRemoveRecord={async (appId) => {
          try {
            const next = await ossApi.removeAppRecord(appId);
            onSnapshotChange(next);
            setSelectedAppId(null);
            onNotify('success', '已从开源软件列表移出（本地文件未删除）');
          } catch (e) {
            onNotify('error', String(e));
          }
        }}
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
