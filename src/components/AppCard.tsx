import type { MouseEvent } from 'react';
import {
  AppWindow,
  EyeOff,
  GitCommitHorizontal,
  Hammer,
  Loader2,
  MoreHorizontal,
  Play,
  Power,
  Radio,
  Smartphone,
  Upload,
  Zap,
} from 'lucide-react';
import { GlassButton } from '@/components/liquid-glass/glass-button';
import { GlassCard } from '@/components/liquid-glass/glass-card';
import { buildSyncMeta, formatBytes, formatUptime, runStateMeta } from '@/lib/format';
import { pairedAndroidBadge } from '@/lib/pairing';
import type { AndroidAppView, ManagedAppView } from '@/types';

interface AppCardProps {
  item: ManagedAppView;
  pairedAndroid?: AndroidAppView | null;
  hasOnlineAndroidDevice?: boolean;
  busyAction?: boolean;
  draggable?: boolean;
  isDragging?: boolean;
  onSelect: () => void;
  onOpenContextMenu: (e: MouseEvent, item: ManagedAppView) => void;
  onLaunchOrFocus: (silent?: boolean) => void;
  onCloseApp: () => void;
  onDeployNow: () => void;
  onBuildAndDeploy: () => void;
  onOpenGitCommit: () => void;
  onOpenBuildLog: () => void;
  onJumpToAndroid?: (androidAppId: string) => void;
}

export function AppCard({
  item,
  pairedAndroid = null,
  hasOnlineAndroidDevice = false,
  busyAction = false,
  draggable = false,
  isDragging = false,
  onSelect,
  onOpenContextMenu,
  onLaunchOrFocus,
  onCloseApp,
  onDeployNow,
  onBuildAndDeploy,
  onOpenGitCommit,
  onOpenBuildLog,
  onJumpToAndroid,
}: AppCardProps) {
  const { app, runtime, gitBuild, probeStatus, iconDataUrl, autostartEnabled, isBuilding } = item;
  const isRunning = runtime.state !== 'stopped';
  const status = runStateMeta(runtime.state);
  const syncBadge = buildSyncMeta(gitBuild.syncState);
  const androidBadge = pairedAndroid
    ? pairedAndroidBadge(pairedAndroid, hasOnlineAndroidDevice)
    : null;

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
      {/* Top row: Icon, Name, Status Dot & Menu */}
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
            <AppWindow className="h-6 w-6 text-[#007AFF] dark:text-[#4EA8FF]" />
          )}
          <span
            data-tooltip={status.label}
            className={`absolute right-1 bottom-1 h-2.5 w-2.5 rounded-full ring-2 ring-white dark:ring-[#1B202C] ${status.dotClass}`}
          />
        </div>

        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <h3 className="truncate text-[15px] font-semibold tracking-tight">{app.name}</h3>
            {gitBuild.version && (
              <span className="shrink-0 rounded-md bg-black/[0.05] px-1.5 py-0.5 text-[10px] font-medium text-[#636C7A] tabular-nums dark:bg-white/[0.08] dark:text-[#98A4B8]">
                v{gitBuild.version}
              </span>
            )}
            {autostartEnabled && (
              <span
                data-tooltip="已开启开机自启"
                className="shrink-0 text-amber-500"
              >
                <Zap className="h-3.5 w-3.5 fill-current" />
              </span>
            )}
          </div>

          <div className="mt-1 flex flex-wrap items-center gap-1.5">
            <span
              className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium ${status.badgeClass}`}
            >
              {status.label}
            </span>

            {syncBadge && syncBadge.needsAction && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  if (gitBuild.syncState === 'notDeployed') {
                    onDeployNow();
                  } else {
                    onBuildAndDeploy();
                  }
                }}
                data-tooltip={
                  gitBuild.syncState === 'notDeployed'
                    ? '点击直接同步产物到独立运行目录'
                    : '点击重新构建并部署最新版本'
                }
                className={`inline-flex cursor-pointer items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium transition hover:brightness-95 ${syncBadge.toneClass}`}
              >
                {gitBuild.syncState === 'notDeployed' ? (
                  <Upload className="h-2.5 w-2.5" />
                ) : (
                  <Hammer className="h-2.5 w-2.5" />
                )}
                {syncBadge.label}
              </button>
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

      {/* Live telemetry pills (compact, zero prose) */}
      <div className="mt-3.5 flex min-h-[24px] flex-wrap items-center gap-1.5 text-[11px] tabular-nums">
        {isRunning && (
          <>
            <span className="rounded-lg bg-black/[0.05] px-2 py-0.5 text-[#4E5969] dark:bg-white/[0.08] dark:text-[#B5C0D0]">
              {formatBytes(runtime.memoryBytes)}
            </span>
            {runtime.uptimeSecs !== null && (
              <span className="rounded-lg bg-black/[0.05] px-2 py-0.5 text-[#4E5969] dark:bg-white/[0.08] dark:text-[#B5C0D0]">
                {formatUptime(runtime.uptimeSecs)}
              </span>
            )}
          </>
        )}

        {probeStatus.configured && probeStatus.port && (
          <span
            className={`inline-flex items-center gap-1 rounded-lg px-2 py-0.5 ${
              probeStatus.online
                ? 'bg-emerald-500/14 text-emerald-700 dark:text-emerald-300'
                : 'bg-black/[0.04] text-[#7D8796] dark:bg-white/[0.06] dark:text-[#8692A6]'
            }`}
          >
            <Radio className="h-3 w-3" />:{probeStatus.port}
          </span>
        )}

        {gitBuild.branch && (
          <span className="truncate rounded-lg bg-black/[0.04] px-2 py-0.5 font-mono-code text-[#6E7787] dark:bg-white/[0.06] dark:text-[#8E9AB0]">
            {gitBuild.branch}
            {gitBuild.commitShort ? ` · ${gitBuild.commitShort}` : ''}
          </span>
        )}

        {pairedAndroid && androidBadge && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onJumpToAndroid?.(pairedAndroid.app.id);
            }}
            data-tooltip={`点击切换到关联 Android 端 (${pairedAndroid.app.name}${pairedAndroid.gitBuild.versionName ? ` v${pairedAndroid.gitBuild.versionName}` : ''})`}
            className={`inline-flex cursor-pointer items-center gap-1 rounded-lg px-2 py-0.5 font-medium transition hover:brightness-95 ${androidBadge.toneClass}`}
          >
            <Smartphone className="h-3 w-3 shrink-0" />
            <span className="truncate">{androidBadge.label}</span>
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
        ) : isRunning ? (
          <>
            <GlassButton
              size="sm"
              material="tinted"
              disabled={busyAction}
              onClick={() => onLaunchOrFocus(false)}
              icon={<AppWindow />}
              iconPosition="start"
              className="flex-1 bg-[#007AFF] px-3! text-white dark:bg-[#0A84FF]"
            >
              {runtime.state === 'runningTray' ? '唤醒' : '置顶'}
            </GlassButton>
            <GlassButton
              size="sm"
              disabled={busyAction}
              onClick={onCloseApp}
              icon={<Power />}
              iconPosition="start"
              className="px-3! text-rose-600 dark:text-rose-400"
            >
              关闭
            </GlassButton>
          </>
        ) : (
          <>
            <GlassButton
              size="sm"
              material="tinted"
              disabled={busyAction}
              onClick={() => onLaunchOrFocus(false)}
              icon={<Play className="fill-current" />}
              iconPosition="start"
              className="flex-1 bg-[#007AFF] px-3! text-white dark:bg-[#0A84FF]"
            >
              打开
            </GlassButton>
            {app.silentArgs.length > 0 && (
              <GlassButton
                size="sm"
                disabled={busyAction}
                onClick={() => onLaunchOrFocus(true)}
                aria-label="静默后台启动"
                data-tooltip={`后台启动 (${app.silentArgs.join(' ')})`}
                className="w-9 px-0!"
              >
                <EyeOff />
              </GlassButton>
            )}
          </>
        )}
      </div>
    </GlassCard>
  );
}
