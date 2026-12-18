import type { MouseEvent } from 'react';
import {
  Download,
  GitCommitHorizontal,
  Hammer,
  Loader2,
  Monitor,
  MoreHorizontal,
  Play,
  Smartphone,
  Square,
} from 'lucide-react';
import { GlassButton } from '@/components/liquid-glass/glass-button';
import { GlassCard } from '@/components/liquid-glass/glass-card';
import { androidSyncMeta } from '@/lib/format';
import { pairedWindowsBadge } from '@/lib/pairing';
import type { AndroidAppView, ManagedAppView } from '@/types';

interface AndroidAppCardProps {
  item: AndroidAppView;
  pairedWindows?: ManagedAppView | null;
  hasOnlineDevice: boolean;
  busyAction?: boolean;
  draggable?: boolean;
  isDragging?: boolean;
  onSelect: () => void;
  onOpenContextMenu: (e: MouseEvent, item: AndroidAppView) => void;
  onBuildAndInstall: () => void;
  onBuildOnly: () => void;
  onInstallExisting: () => void;
  onLaunch: () => void;
  onForceStop: () => void;
  onOpenGitCommit: () => void;
  onOpenBuildLog: () => void;
  onJumpToWindows?: (winAppId: string) => void;
}

export function AndroidAppCard({
  item,
  pairedWindows = null,
  hasOnlineDevice,
  busyAction = false,
  draggable = false,
  isDragging = false,
  onSelect,
  onOpenContextMenu,
  onBuildAndInstall,
  onBuildOnly,
  onInstallExisting,
  onLaunch,
  onForceStop,
  onOpenGitCommit,
  onOpenBuildLog,
  onJumpToWindows,
}: AndroidAppCardProps) {
  const { app, iconDataUrl, gitBuild, deviceState, isBuilding } = item;
  const sync = androidSyncMeta(gitBuild.syncState);
  const winBadge = pairedWindows ? pairedWindowsBadge(pairedWindows) : null;
  const isManualApk = app.sourceKind === 'manualApk';
  const hasProject = Boolean(app.projectDir);
  const installed = Boolean(deviceState?.installed);
  const running = Boolean(deviceState?.running);
  const hasApk = Boolean(gitBuild.effectiveApkPath && (gitBuild.builtApkExists || gitBuild.archivedApkExists || isManualApk));

  const dotClass = running
    ? 'bg-emerald-500 shadow-[0_0_8px_rgba(16,185,129,0.7)]'
    : installed
      ? 'bg-sky-500 shadow-[0_0_6px_rgba(14,165,233,0.55)]'
      : 'bg-neutral-400/75 dark:bg-neutral-500';
  const dotTooltip = running ? '真机运行中' : installed ? '已安装到真机' : hasOnlineDevice ? '真机未安装' : '未连接真机';

  const needsBuild = gitBuild.syncState === 'notBuilt' || gitBuild.syncState === 'buildBehind';
  const needsInstall =
    hasOnlineDevice &&
    (gitBuild.syncState === 'notInstalled' || gitBuild.syncState === 'deviceOutdated');

  const handleSyncBadgeClick = () => {
    if (isBuilding) {
      onOpenBuildLog();
      return;
    }
    if (needsBuild && hasProject) {
      if (hasOnlineDevice) onBuildAndInstall();
      else onBuildOnly();
    } else if (needsInstall && hasApk) {
      onInstallExisting();
    }
  };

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
      {/* Top Row */}
      <div className="flex items-start gap-3">
        <div className="relative flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-2xl border border-black/[0.07] bg-white/75 shadow-xs dark:border-white/[0.12] dark:bg-white/[0.08]">
          {iconDataUrl ? (
            <img
              src={iconDataUrl}
              alt={app.name}
              className="h-9 w-9 rounded-xl object-contain"
              draggable={false}
            />
          ) : (
            <Smartphone className="h-6 w-6 text-emerald-600 dark:text-emerald-400" />
          )}
          <span
            data-tooltip={dotTooltip}
            className={`absolute right-1 bottom-1 h-2.5 w-2.5 rounded-full ring-2 ring-white dark:ring-[#1B202C] ${dotClass}`}
          />
        </div>

        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <h3 className="truncate text-[15px] font-semibold tracking-tight">{app.name}</h3>
            {gitBuild.versionName && (
              <span className="shrink-0 rounded-md bg-black/[0.05] px-1.5 py-0.5 text-[10px] font-medium text-[#636C7A] tabular-nums dark:bg-white/[0.08] dark:text-[#98A4B8]">
                v{gitBuild.versionName}
              </span>
            )}
            {!isManualApk && (
              <span
                className={`shrink-0 rounded-md px-1.5 py-0.5 text-[10px] font-medium uppercase ${
                  app.buildVariant === 'release'
                    ? 'bg-emerald-500/14 text-emerald-700 dark:text-emerald-300'
                    : 'bg-sky-500/14 text-sky-700 dark:text-sky-300'
                }`}
              >
                {app.buildVariant}
              </span>
            )}
          </div>

          <div className="mt-1 flex flex-wrap items-center gap-1.5">
            {sync.needsAction ? (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  handleSyncBadgeClick();
                }}
                data-tooltip={
                  needsBuild
                    ? hasOnlineDevice
                      ? '点击编译并安装到当前真机'
                      : '点击编译 APK'
                    : '点击覆盖安装到当前真机'
                }
                className={`inline-flex cursor-pointer items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium transition hover:brightness-95 ${sync.toneClass}`}
              >
                {needsBuild ? (
                  <Hammer className="h-2.5 w-2.5" />
                ) : (
                  <Download className="h-2.5 w-2.5" />
                )}
                {sync.label}
              </button>
            ) : (
              <span
                className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium ${sync.toneClass}`}
              >
                {sync.label}
              </span>
            )}

            {gitBuild.hasRepo && gitBuild.dirtyCount > 0 && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onOpenGitCommit();
                }}
                data-tooltip={`有 ${gitBuild.dirtyCount} 处未提交改动，点击快速提交`}
                className="inline-flex cursor-pointer items-center gap-1 rounded-full border border-orange-500/30 bg-orange-500/14 px-2 py-0.5 text-[11px] font-medium text-orange-700 transition hover:brightness-95 dark:text-orange-300"
              >
                <GitCommitHorizontal className="h-2.5 w-2.5" />
                未提交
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

      {/* Compact telemetry pills */}
      <div className="mt-3.5 flex min-h-[24px] flex-wrap items-center gap-1.5 text-[11px] tabular-nums">
        {installed && deviceState?.versionName && (
          <span className="rounded-lg bg-black/[0.05] px-2 py-0.5 text-[#4E5969] dark:bg-white/[0.08] dark:text-[#B5C0D0]">
            真机 v{deviceState.versionName}
          </span>
        )}
        <span className="truncate rounded-lg bg-black/[0.04] px-2 py-0.5 font-mono-code text-[#6E7787] dark:bg-white/[0.06] dark:text-[#8E9AB0]">
          {app.packageName}
        </span>
        {gitBuild.branch && (
          <span className="truncate rounded-lg bg-black/[0.04] px-2 py-0.5 font-mono-code text-[#6E7787] dark:bg-white/[0.06] dark:text-[#8E9AB0]">
            {gitBuild.branch}
            {gitBuild.commitShort ? ` · ${gitBuild.commitShort}` : ''}
          </span>
        )}
        {pairedWindows && winBadge && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onJumpToWindows?.(pairedWindows.app.id);
            }}
            data-tooltip={`点击切换到关联 Windows 端 (${pairedWindows.app.name}${pairedWindows.gitBuild.version ? ` v${pairedWindows.gitBuild.version}` : ''})`}
            className={`inline-flex cursor-pointer items-center gap-1 rounded-lg px-2 py-0.5 font-medium transition hover:brightness-95 ${winBadge.toneClass}`}
          >
            <Monitor className="h-3 w-3 shrink-0" />
            <span className="truncate">{winBadge.label}</span>
          </button>
        )}
      </div>

      {/* Action footer */}
      <div
        className="mt-4 flex items-center gap-2"
        onClick={(e) => e.stopPropagation()}
      >
        {isBuilding ? (
          <GlassButton
            size="sm"
            material="tinted"
            onClick={onOpenBuildLog}
            icon={<Loader2 className="animate-spin" />}
            iconPosition="start"
            className="w-full bg-[#007AFF] text-white dark:bg-[#0A84FF]"
          >
            构建中 · 查看日志
          </GlassButton>
        ) : needsBuild && hasProject ? (
          <>
            <GlassButton
              size="sm"
              material="tinted"
              disabled={busyAction}
              onClick={hasOnlineDevice ? onBuildAndInstall : onBuildOnly}
              icon={<Hammer />}
              iconPosition="start"
              className="flex-1 bg-[#007AFF] px-3! text-white dark:bg-[#0A84FF]"
            >
              {hasOnlineDevice ? '编译并安装' : '编译 APK'}
            </GlassButton>
            {installed && hasOnlineDevice && (
              <GlassButton
                size="sm"
                disabled={busyAction}
                onClick={onLaunch}
                data-tooltip="在真机打开"
                className="w-9 px-0!"
              >
                <Play className="h-3.5 w-3.5 fill-current" />
              </GlassButton>
            )}
          </>
        ) : needsInstall && hasApk ? (
          <>
            <GlassButton
              size="sm"
              material="tinted"
              disabled={busyAction}
              onClick={onInstallExisting}
              icon={<Download />}
              iconPosition="start"
              className="flex-1 bg-[#007AFF] px-3! text-white dark:bg-[#0A84FF]"
            >
              {installed ? '更新安装' : '安装到真机'}
            </GlassButton>
            {hasProject && (
              <GlassButton
                size="sm"
                disabled={busyAction}
                onClick={onBuildAndInstall}
                data-tooltip="重新编译并安装"
                className="w-9 px-0!"
              >
                <Hammer className="h-3.5 w-3.5" />
              </GlassButton>
            )}
          </>
        ) : installed && hasOnlineDevice ? (
          <>
            <GlassButton
              size="sm"
              material="tinted"
              disabled={busyAction}
              onClick={onLaunch}
              icon={<Play className="fill-current" />}
              iconPosition="start"
              className="flex-1 bg-[#007AFF] px-3! text-white dark:bg-[#0A84FF]"
            >
              打开
            </GlassButton>
            {running ? (
              <GlassButton
                size="sm"
                disabled={busyAction}
                onClick={onForceStop}
                icon={<Square className="fill-current" />}
                iconPosition="start"
                className="px-3! text-rose-600 dark:text-rose-400"
              >
                强停
              </GlassButton>
            ) : hasProject ? (
              <GlassButton
                size="sm"
                disabled={busyAction}
                onClick={onBuildAndInstall}
                data-tooltip="重编并覆盖安装"
                className="w-9 px-0!"
              >
                <Hammer className="h-3.5 w-3.5" />
              </GlassButton>
            ) : null}
          </>
        ) : hasProject ? (
          <GlassButton
            size="sm"
            material="tinted"
            disabled={busyAction}
            onClick={onBuildOnly}
            icon={<Hammer />}
            iconPosition="start"
            className="w-full bg-[#007AFF] px-3! text-white dark:bg-[#0A84FF]"
          >
            编译 APK
          </GlassButton>
        ) : (
          <GlassButton
            size="sm"
            disabled
            className="w-full opacity-55"
          >
            等待连接真机
          </GlassButton>
        )}
      </div>
    </GlassCard>
  );
}
