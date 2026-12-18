import { useMemo, type MouseEvent } from 'react';
import {
  AppWindow,
  GitCommitHorizontal,
  Hammer,
  LayoutGrid,
  List,
  MoreHorizontal,
  Pencil,
  Play,
  Plus,
  Power,
  Radio,
  Search,
  Smartphone,
  Square,
  Upload,
} from 'lucide-react';
import { GlassButton } from '@/components/liquid-glass/glass-button';
import { GlassCard } from '@/components/liquid-glass/glass-card';
import { GlassInput } from '@/components/liquid-glass/glass-input';
import { GlassTabs } from '@/components/liquid-glass/glass-tabs';
import { AppCard } from '@/components/AppCard';
import { OverviewStrip } from '@/components/OverviewStrip';
import { useSortableDrag } from '@/hooks/useSortableDrag';
import { buildSyncMeta, formatBytes, formatUptime, runStateMeta } from '@/lib/format';
import { pairedAndroidBadge } from '@/lib/pairing';
import type { AndroidAppView, AppGroup, ManagedAppView } from '@/types';

interface AppGridProps {
  allApps: ManagedAppView[];
  filteredApps: ManagedAppView[];
  androidByWinId: Map<string, AndroidAppView>;
  hasOnlineAndroidDevice: boolean;
  activeGroup: AppGroup | null;
  sectionTitle: string;
  canReorder: boolean;
  search: string;
  onSearchChange: (q: string) => void;
  viewMode: 'grid' | 'list';
  onViewModeChange: (mode: 'grid' | 'list') => void;
  busyAppId: string | null;
  onAddApp: () => void;
  onSelectApp: (appId: string) => void;
  onReorder: (nextIds: string[]) => void;
  onOpenContextMenu: (e: MouseEvent, item: ManagedAppView) => void;
  onLaunchOrFocus: (appId: string, silent?: boolean) => void;
  onCloseApp: (appId: string) => void;
  onDeployNow: (appId: string) => void;
  onDeployAllBuilt: () => void;
  onBuildAndDeploy: (appId: string) => void;
  onOpenGitCommit: (item: ManagedAppView) => void;
  onOpenBuildLog: () => void;
  onJumpToAndroid: (androidAppId: string) => void;
  onEditGroup?: (group: AppGroup) => void;
  onLaunchGroup?: (groupId: string) => void;
  onCloseGroup?: (groupId: string) => void;
}

export function AppGrid({
  allApps,
  filteredApps,
  androidByWinId,
  hasOnlineAndroidDevice,
  activeGroup,
  sectionTitle,
  canReorder,
  search,
  onSearchChange,
  viewMode,
  onViewModeChange,
  busyAppId,
  onAddApp,
  onSelectApp,
  onReorder,
  onOpenContextMenu,
  onLaunchOrFocus,
  onCloseApp,
  onDeployNow,
  onDeployAllBuilt,
  onBuildAndDeploy,
  onOpenGitCommit,
  onOpenBuildLog,
  onJumpToAndroid,
  onEditGroup,
  onLaunchGroup,
  onCloseGroup,
}: AppGridProps) {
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
    () =>
      orderedIds
        .map((id) => byId.get(id))
        .filter((x): x is ManagedAppView => x !== undefined),
    [orderedIds, byId],
  );
  return (
    <div className="flex h-full flex-col overflow-x-hidden overflow-y-auto px-5 py-4">
      <OverviewStrip apps={allApps} onDeployAllBuilt={onDeployAllBuilt} />

      {/* Toolbar */}
      <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          {activeGroup && (
            <span
              className="h-3 w-3 rounded-full"
              style={{ backgroundColor: activeGroup.color || '#0A84FF' }}
            />
          )}
          <h2 className="text-[16px] font-semibold tracking-tight">{sectionTitle}</h2>
          {activeGroup && (
            <div className="flex items-center gap-1.5">
              <GlassButton
                size="sm"
                material="tinted"
                onClick={() => onLaunchGroup?.(activeGroup.id)}
                icon={<Play className="fill-current" />}
                iconPosition="start"
                className="bg-emerald-600 px-3! text-white dark:bg-emerald-500"
              >
                {activeGroup.launchSilent ? '静默启组' : '整组启动'}
              </GlassButton>
              <GlassButton
                size="sm"
                onClick={() => onCloseGroup?.(activeGroup.id)}
                icon={<Square className="fill-current" />}
                iconPosition="start"
                className="px-3! text-rose-600 dark:text-rose-400"
              >
                整组关闭
              </GlassButton>
              <GlassButton
                size="sm"
                onClick={() => onEditGroup?.(activeGroup)}
                aria-label="编辑分组"
                data-tooltip="编辑分组"
                className="w-8 px-0!"
              >
                <Pencil />
              </GlassButton>
            </div>
          )}
        </div>

        <div className="flex items-center gap-2">
          <GlassInput
            size="sm"
            value={search}
            onValueChange={onSearchChange}
            placeholder="搜索应用…"
            start={<Search />}
            className="w-52"
          />

          <GlassTabs<'grid' | 'list'>
            aria-label="视图切换"
            size="sm"
            value={viewMode}
            onValueChange={onViewModeChange}
            highlightClassName="bg-white dark:bg-[#232A38]"
            options={[
              { value: 'grid', label: '', icon: <LayoutGrid /> },
              { value: 'list', label: '', icon: <List /> },
            ]}
          />

          <GlassButton
            size="sm"
            material="tinted"
            onClick={onAddApp}
            icon={<Plus />}
            iconPosition="start"
            className="bg-[#007AFF] px-3.5! text-white dark:bg-[#0A84FF]"
          >
            添加应用
          </GlassButton>
        </div>
      </div>

      {/* Empty State */}
      {displayApps.length === 0 ? (
        <div className="flex flex-1 items-center justify-center py-12">
          <GlassCard className="flex flex-col items-center gap-3 rounded-3xl px-8 py-7 text-center">
            <AppWindow className="h-9 w-9 text-[#007AFF]/70" />
            <div className="text-sm font-medium">
              {search ? '没有匹配的应用' : '当前视图暂无应用'}
            </div>
            {!search && (
              <GlassButton
                size="sm"
                material="tinted"
                onClick={onAddApp}
                icon={<Plus />}
                iconPosition="start"
                className="bg-[#007AFF] px-4! text-white"
              >
                添加本地应用
              </GlassButton>
            )}
          </GlassCard>
        </div>
      ) : viewMode === 'grid' ? (
        <div className="mt-4 grid grid-cols-1 gap-3.5 pb-6 sm:grid-cols-2 xl:grid-cols-3">
          {displayApps.map((item) => {
            const isDragging = activeId === item.app.id;
            const isElevated = isDragging || settlingId === item.app.id;
            return (
              <div
                key={item.app.id}
                ref={registerItem(item.app.id)}
                onPointerDown={(e) => handlePointerDown(item.app.id, e)}
                className={`relative will-change-transform ${isElevated ? 'z-30' : 'z-0'}`}
              >
                <AppCard
                  item={item}
                  pairedAndroid={androidByWinId.get(item.app.id) ?? null}
                  hasOnlineAndroidDevice={hasOnlineAndroidDevice}
                  busyAction={busyAppId === item.app.id}
                  draggable={canReorder}
                  isDragging={isDragging}
                  onSelect={() => {
                    if (shouldSuppressClick()) return;
                    onSelectApp(item.app.id);
                  }}
                  onOpenContextMenu={onOpenContextMenu}
                  onLaunchOrFocus={(silent) => onLaunchOrFocus(item.app.id, silent)}
                  onCloseApp={() => onCloseApp(item.app.id)}
                  onDeployNow={() => onDeployNow(item.app.id)}
                  onBuildAndDeploy={() => onBuildAndDeploy(item.app.id)}
                  onOpenGitCommit={() => onOpenGitCommit(item)}
                  onOpenBuildLog={onOpenBuildLog}
                  onJumpToAndroid={onJumpToAndroid}
                />
              </div>
            );
          })}
        </div>
      ) : (
        <div className="mt-4 mb-6 space-y-2">
          {displayApps.map((item) => {
            const { app, runtime, gitBuild, probeStatus, iconDataUrl, isBuilding } = item;
            const isRunning = runtime.state !== 'stopped';
            const st = runStateMeta(runtime.state);
            const sync = buildSyncMeta(gitBuild.syncState);
            const pairedAndroid = androidByWinId.get(app.id) ?? null;
            const androidBadge = pairedAndroid
              ? pairedAndroidBadge(pairedAndroid, hasOnlineAndroidDevice)
              : null;
            const isDragging = activeId === app.id;
            const isElevated = isDragging || settlingId === app.id;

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
                    onSelectApp(app.id);
                  }}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    onOpenContextMenu(e, item);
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
                      <AppWindow className="h-4 w-4 text-[#007AFF]" />
                    )}
                    <span
                      data-tooltip={st.label}
                      className={`absolute -right-0.5 -bottom-0.5 h-2.5 w-2.5 rounded-full ring-2 ring-white dark:ring-[#1B202C] ${st.dotClass}`}
                    />
                  </div>

                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="truncate text-[14px] font-semibold">{app.name}</span>
                      <span
                        className={`rounded-full border px-2 py-0.5 text-[11px] font-medium ${st.badgeClass}`}
                      >
                        {st.label}
                      </span>
                      {sync && sync.needsAction && (
                        <button
                          type="button"
                          data-tooltip={
                            gitBuild.syncState === 'notDeployed'
                              ? '点击直接同步产物到独立运行目录'
                              : '点击重新构建并部署最新版本'
                          }
                          onClick={(e) => {
                            e.stopPropagation();
                            if (gitBuild.syncState === 'notDeployed') onDeployNow(app.id);
                            else onBuildAndDeploy(app.id);
                          }}
                          className={`inline-flex cursor-pointer items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium ${sync.toneClass}`}
                        >
                          {gitBuild.syncState === 'notDeployed' ? (
                            <Upload className="h-2.5 w-2.5" />
                          ) : (
                            <Hammer className="h-2.5 w-2.5" />
                          )}
                          {sync.label}
                        </button>
                      )}
                      {gitBuild.hasRepo && gitBuild.dirtyCount > 0 && (
                        <button
                          type="button"
                          data-tooltip={`有 ${gitBuild.dirtyCount} 处未提交改动，点击快速提交`}
                          onClick={(e) => {
                            e.stopPropagation();
                            onOpenGitCommit(item);
                          }}
                          className="inline-flex cursor-pointer items-center gap-1 rounded-full border border-orange-500/30 bg-orange-500/14 px-2 py-0.5 text-[11px] font-medium text-orange-700 transition hover:brightness-95 dark:text-orange-300"
                        >
                          <GitCommitHorizontal className="h-2.5 w-2.5" />
                          未提交
                        </button>
                      )}
                      {pairedAndroid && androidBadge && (
                        <button
                          type="button"
                          data-tooltip={`点击切换到关联 Android 端 (${pairedAndroid.app.name})`}
                          onClick={(e) => {
                            e.stopPropagation();
                            onJumpToAndroid(pairedAndroid.app.id);
                          }}
                          className={`inline-flex cursor-pointer items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium transition hover:brightness-95 ${androidBadge.toneClass}`}
                        >
                          <Smartphone className="h-2.5 w-2.5" />
                          {androidBadge.label}
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="hidden items-center gap-3 text-[12px] text-[#636C7A] tabular-nums md:flex dark:text-[#98A4B8]">
                    {isRunning && <span>{formatBytes(runtime.memoryBytes)}</span>}
                    {isRunning && runtime.uptimeSecs !== null && (
                      <span>{formatUptime(runtime.uptimeSecs)}</span>
                    )}
                    {probeStatus.configured && probeStatus.port && (
                      <span
                        className={`inline-flex items-center gap-1 ${
                          probeStatus.online ? 'text-emerald-600 dark:text-emerald-400' : ''
                        }`}
                      >
                        <Radio className="h-3 w-3" />:{probeStatus.port}
                      </span>
                    )}
                  </div>

                  <div className="flex shrink-0 items-center gap-1.5" onClick={(e) => e.stopPropagation()}>
                    {isBuilding ? (
                      <GlassButton size="sm" onClick={onOpenBuildLog} className="px-3!">
                        构建中…
                      </GlassButton>
                    ) : isRunning ? (
                      <>
                        <GlassButton
                          size="sm"
                          material="tinted"
                          onClick={() => onLaunchOrFocus(app.id, false)}
                          className="bg-[#007AFF] px-3! text-white"
                        >
                          唤醒
                        </GlassButton>
                        <GlassButton
                          size="sm"
                          onClick={() => onCloseApp(app.id)}
                          className="w-8 px-0! text-rose-600 dark:text-rose-400"
                          aria-label="关闭"
                          data-tooltip="关闭应用"
                        >
                          <Power />
                        </GlassButton>
                      </>
                    ) : (
                      <GlassButton
                        size="sm"
                        material="tinted"
                        onClick={() => onLaunchOrFocus(app.id, false)}
                        className="bg-[#007AFF] px-3! text-white"
                      >
                        打开
                      </GlassButton>
                    )}
                    <button
                      type="button"
                      data-tooltip="更多操作"
                      onClick={(e) => onOpenContextMenu(e, item)}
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
    </div>
  );
}
