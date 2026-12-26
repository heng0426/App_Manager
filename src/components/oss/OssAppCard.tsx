import type { MouseEvent } from 'react';
import {
  AppWindow,
  ArrowUpCircle,
  ExternalLink,
  FolderOpen,
  Loader2,
  Monitor,
  MoreHorizontal,
  Package,
  Play,
  Star,
} from 'lucide-react';
import { GlassButton } from '@/components/liquid-glass/glass-button';
import { GlassCard } from '@/components/liquid-glass/glass-card';
import {
  formatStars,
  ossInstallKindLabel,
  ossTaskStageLabel,
} from '@/lib/ossApi';
import type { OssAppView, OssInstallKind } from '@/types/oss';

interface OssAppCardProps {
  item: OssAppView;
  busyAction?: boolean;
  draggable?: boolean;
  isDragging?: boolean;
  onSelect: () => void;
  onOpenContextMenu: (e: MouseEvent, item: OssAppView) => void;
  onLaunchOrFocus: () => void;
  onQuickUpdate: () => void;
  onOpenRepo: () => void;
  onOpenInstallDir: () => void;
  onJumpToWindows?: (managedAppId: string) => void;
}

function installKindBorderedBadge(kind: OssInstallKind): string {
  switch (kind) {
    case 'inno':
    case 'nsis':
    case 'msi':
      return 'border-sky-500/28 bg-sky-500/12 text-sky-700 dark:text-sky-300';
    case 'msix':
      return 'border-violet-500/28 bg-violet-500/12 text-violet-700 dark:text-violet-300';
    case 'portableDir':
    case 'portableSingle':
      return 'border-emerald-500/28 bg-emerald-500/12 text-emerald-700 dark:text-emerald-300';
    default:
      return 'border-black/[0.08] bg-black/[0.04] text-[#636C7A] dark:border-white/[0.1] dark:bg-white/[0.06] dark:text-[#98A4B8]';
  }
}

export function OssAppCard({
  item,
  busyAction = false,
  draggable = false,
  isDragging = false,
  onSelect,
  onOpenContextMenu,
  onLaunchOrFocus,
  onQuickUpdate,
  onOpenRepo,
  onOpenInstallDir,
  onJumpToWindows,
}: OssAppCardProps) {
  const { app, iconDataUrl, running, exeExists, repoInfo, latestRelease, updateState, activeTask } =
    item;
  const hasUpdate = updateState === 'updateAvailable' && Boolean(latestRelease);
  const kindLabel = ossInstallKindLabel(app.installKind);
  const kindBadgeClass = installKindBorderedBadge(app.installKind);

  const dotClass = running
    ? 'bg-emerald-500 shadow-[0_0_8px_rgba(16,185,129,0.7)]'
    : 'bg-neutral-400/75 dark:bg-neutral-500';
  const dotTooltip = running ? '运行中' : exeExists ? '未运行' : '未定位主程序';

  return (
    <GlassCard
      onClick={onSelect}
      onContextMenu={(e) => {
        e.preventDefault();
        e.stopPropagation();
        onOpenContextMenu(e, item);
      }}
      className={`group relative flex flex-col justify-between rounded-[22px] p-4 select-none ${
        isDragging
          ? 'cursor-grabbing ring-2 ring-[#007AFF]/45 shadow-[0_24px_48px_rgba(15,23,42,0.22)] dark:ring-[#4EA8FF]/50 dark:shadow-[0_24px_54px_rgba(0,0,0,0.58)]'
          : draggable
            ? 'cursor-grab transition-transform duration-150 hover:-translate-y-0.5'
            : 'cursor-pointer transition-transform duration-150 hover:-translate-y-0.5'
      }`}
    >
      {/* Top row: Icon, Name + inline Version, Status Badges & Menu (matches AppCard / AndroidAppCard) */}
      <div className="flex items-start gap-3">
        <div className="relative flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-2xl border border-black/[0.07] bg-white/75 shadow-xs dark:border-white/[0.12] dark:bg-white/[0.08]">
          {iconDataUrl ? (
            <img
              src={iconDataUrl}
              alt={app.name}
              className="h-9 w-9 object-contain"
              draggable={false}
            />
          ) : (
            <Package className="h-6 w-6 text-[#007AFF] dark:text-[#4EA8FF]" />
          )}
          <span
            data-tooltip={dotTooltip}
            className={`absolute right-1 bottom-1 h-2.5 w-2.5 rounded-full ring-2 ring-white dark:ring-[#1B202C] ${dotClass}`}
          />
        </div>

        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <h3 className="truncate text-[15px] font-semibold tracking-tight">{app.name}</h3>
            {app.installedVersion && (
              <span className="shrink-0 rounded-md bg-black/[0.05] px-1.5 py-0.5 text-[10px] font-medium text-[#636C7A] tabular-nums dark:bg-white/[0.08] dark:text-[#98A4B8]">
                v{app.installedVersion}
              </span>
            )}
          </div>

          <div className="mt-1 flex flex-wrap items-center gap-1.5">
            <span
              className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-medium ${kindBadgeClass}`}
            >
              {kindLabel}
            </span>

            {hasUpdate && latestRelease && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onQuickUpdate();
                }}
                data-tooltip={`发现新版 v${latestRelease.version}，点击立即更新`}
                className="inline-flex cursor-pointer items-center gap-1 rounded-full border border-amber-500/30 bg-amber-500/14 px-2 py-0.5 text-[11px] font-medium text-amber-700 tabular-nums transition hover:brightness-95 dark:text-amber-300"
              >
                <ArrowUpCircle className="h-2.5 w-2.5" />
                v{latestRelease.version}
              </button>
            )}
          </div>
        </div>

        <button
          type="button"
          aria-label="更多操作"
          data-tooltip="更多操作"
          onClick={(e) => {
            e.stopPropagation();
            onOpenContextMenu(e, item);
          }}
          className="flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-full text-[#6E7787] transition hover:bg-black/[0.07] hover:text-[#1D1D1F] dark:text-[#8D99AE] dark:hover:bg-white/[0.1] dark:hover:text-white"
        >
          <MoreHorizontal className="h-4 w-4" />
        </button>
      </div>

      {/* Compact telemetry pills (unified rounded-lg style, identical to AppCard / AndroidAppCard) */}
      <div className="mt-3.5 flex min-h-[24px] flex-wrap items-center gap-1.5 text-[11px] tabular-nums">
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onOpenRepo();
          }}
          data-tooltip={`打开 GitHub 仓库 ${app.repoFullName}`}
          className="inline-flex max-w-[190px] cursor-pointer items-center gap-1 truncate rounded-lg bg-black/[0.04] px-2 py-0.5 font-mono-code text-[#6E7787] transition hover:bg-[#007AFF]/12 hover:text-[#007AFF] dark:bg-white/[0.06] dark:text-[#8E9AB0] dark:hover:text-[#4EA8FF]"
        >
          <span className="truncate">{app.repoFullName}</span>
          <ExternalLink className="h-2.5 w-2.5 shrink-0 opacity-70" />
        </button>

        {repoInfo && repoInfo.stars > 0 && (
          <span className="inline-flex items-center gap-1 rounded-lg bg-black/[0.04] px-2 py-0.5 text-[#5A6475] dark:bg-white/[0.06] dark:text-[#9AA6BA]">
            <Star className="h-3 w-3 text-amber-500" />
            {formatStars(repoInfo.stars)}
          </span>
        )}

        {repoInfo?.license && (
          <span className="rounded-lg bg-black/[0.04] px-2 py-0.5 font-mono-code text-[#6E7787] dark:bg-white/[0.06] dark:text-[#8E9AB0]">
            {repoInfo.license}
          </span>
        )}

        {app.linkedManagedAppId && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onJumpToWindows?.(app.linkedManagedAppId!);
            }}
            data-tooltip="已加入 Windows 应用，点击跳转"
            className="inline-flex cursor-pointer items-center gap-1 rounded-lg bg-[#007AFF]/12 px-2 py-0.5 font-medium text-[#007AFF] transition hover:brightness-95 dark:bg-[#0A84FF]/18 dark:text-[#60A5FA]"
          >
            <Monitor className="h-3 w-3 shrink-0" />
            <span>已联动</span>
          </button>
        )}

        {app.tags.slice(0, 2).map((tag) => (
          <span
            key={tag}
            className="rounded-lg bg-black/[0.05] px-2 py-0.5 text-[#4E5969] dark:bg-white/[0.08] dark:text-[#B5C0D0]"
          >
            {tag}
          </span>
        ))}
        {app.tags.length > 2 && (
          <span className="rounded-lg bg-black/[0.04] px-1.5 py-0.5 text-[#6E7787] dark:bg-white/[0.06]">
            +{app.tags.length - 2}
          </span>
        )}
      </div>

      {/* Action footer (identical height & button geometry to AppCard / AndroidAppCard) */}
      <div className="mt-4 flex items-center gap-2" onClick={(e) => e.stopPropagation()}>
        {activeTask ? (
          <GlassButton
            size="sm"
            material="tinted"
            onClick={onSelect}
            icon={<Loader2 className="animate-spin" />}
            iconPosition="start"
            className="w-full bg-[#007AFF] text-white dark:bg-[#0A84FF]"
          >
            {ossTaskStageLabel(activeTask.stage)}
            {activeTask.stage === 'downloading' ? ` ${activeTask.percent}%` : ''}
          </GlassButton>
        ) : hasUpdate ? (
          <>
            <GlassButton
              size="sm"
              material="tinted"
              disabled={busyAction}
              onClick={onQuickUpdate}
              icon={<ArrowUpCircle />}
              iconPosition="start"
              className="flex-1 bg-amber-500 px-3! text-white"
            >
              更新
            </GlassButton>
            {exeExists && (
              <GlassButton
                size="sm"
                disabled={busyAction}
                onClick={onLaunchOrFocus}
                data-tooltip={running ? '唤醒窗口' : '启动软件'}
                className="w-9 px-0!"
              >
                {running ? <AppWindow /> : <Play className="fill-current" />}
              </GlassButton>
            )}
          </>
        ) : exeExists ? (
          <>
            <GlassButton
              size="sm"
              material="tinted"
              disabled={busyAction}
              onClick={onLaunchOrFocus}
              icon={running ? <AppWindow /> : <Play className="fill-current" />}
              iconPosition="start"
              className="flex-1 bg-[#007AFF] px-3! text-white dark:bg-[#0A84FF]"
            >
              {running ? '唤醒' : '打开'}
            </GlassButton>
            {app.installDir && (
              <GlassButton
                size="sm"
                onClick={onOpenInstallDir}
                data-tooltip="打开安装目录"
                className="w-9 px-0!"
              >
                <FolderOpen />
              </GlassButton>
            )}
          </>
        ) : (
          <GlassButton
            size="sm"
            onClick={onSelect}
            icon={<FolderOpen />}
            iconPosition="start"
            className="w-full"
          >
            查看详情
          </GlassButton>
        )}
      </div>
    </GlassCard>
  );
}
