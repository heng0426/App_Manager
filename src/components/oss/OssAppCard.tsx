import {
  AppWindow,
  ArrowUpCircle,
  ExternalLink,
  FolderOpen,
  Link2,
  Loader2,
  Package,
  Play,
  Star,
} from 'lucide-react';
import { GlassButton } from '@/components/liquid-glass/glass-button';
import { GlassCard } from '@/components/liquid-glass/glass-card';
import {
  formatStars,
  ossInstallKindLabel,
  ossInstallKindTone,
  ossTaskStageLabel,
} from '@/lib/ossApi';
import type { OssAppView } from '@/types/oss';

interface OssAppCardProps {
  item: OssAppView;
  viewMode: 'grid' | 'list';
  busy?: boolean;
  onSelect: () => void;
  onLaunchOrFocus: () => void;
  onQuickUpdate: () => void;
  onOpenRepo: () => void;
  onOpenInstallDir: () => void;
  onJumpToWindows?: (managedAppId: string) => void;
}

export function OssAppCard({
  item,
  viewMode,
  busy = false,
  onSelect,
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
  const kindTone = ossInstallKindTone(app.installKind);

  if (viewMode === 'list') {
    return (
      <GlassCard
        onClick={onSelect}
        className="group flex cursor-pointer items-center gap-3.5 rounded-2xl px-4 py-3 transition-transform duration-150 hover:-translate-y-0.5 select-none"
      >
        <div className="relative flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-black/[0.07] bg-white/75 shadow-xs dark:border-white/[0.12] dark:bg-white/[0.08]">
          {iconDataUrl ? (
            <img src={iconDataUrl} alt={app.name} className="h-7 w-7 object-contain" draggable={false} />
          ) : (
            <Package className="h-5 w-5 text-[#007AFF] dark:text-[#4EA8FF]" />
          )}
          {running && (
            <span
              data-tooltip="运行中"
              className="absolute right-0.5 bottom-0.5 h-2.5 w-2.5 rounded-full bg-emerald-500 ring-2 ring-white dark:ring-[#1B202C]"
            />
          )}
        </div>

        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="truncate text-[14px] font-semibold tracking-tight">{app.name}</span>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onOpenRepo();
              }}
              className="inline-flex cursor-pointer items-center gap-1 truncate font-mono-code text-[11px] text-[#636C7A] transition hover:text-[#007AFF] dark:text-[#98A4B8] dark:hover:text-[#4EA8FF]"
            >
              {app.repoFullName}
              <ExternalLink className="h-2.5 w-2.5 shrink-0" />
            </button>
            <span className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${kindTone}`}>
              {kindLabel}
            </span>
            {app.linkedManagedAppId && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onJumpToWindows?.(app.linkedManagedAppId!);
                }}
                data-tooltip="已联动 Windows 应用，点击跳转"
                className="inline-flex cursor-pointer items-center gap-0.5 rounded-full bg-[#007AFF]/12 px-2 py-0.5 text-[10px] font-medium text-[#007AFF] dark:text-[#4EA8FF]"
              >
                <Link2 className="h-2.5 w-2.5" />
                已联动
              </button>
            )}
          </div>
          <div className="mt-1 flex flex-wrap items-center gap-2 text-[11px] text-[#6E7787] dark:text-[#8E9AB0]">
            {app.installedVersion && (
              <span className="font-mono-code tabular-nums">v{app.installedVersion}</span>
            )}
            {hasUpdate && latestRelease && (
              <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/16 px-2 py-0.5 font-mono-code text-[10px] font-semibold text-amber-700 dark:text-amber-300">
                <ArrowUpCircle className="h-3 w-3" />v{latestRelease.version}
              </span>
            )}
            {repoInfo && repoInfo.stars > 0 && (
              <span className="inline-flex items-center gap-0.5 tabular-nums">
                <Star className="h-3 w-3 text-amber-500" />
                {formatStars(repoInfo.stars)}
              </span>
            )}
            {app.installDir && (
              <span className="max-w-[260px] truncate font-mono-code opacity-80">
                {app.installDir}
              </span>
            )}
            {app.tags.map((t) => (
              <span
                key={t}
                className="rounded-md bg-black/[0.05] px-1.5 py-0.5 text-[10px] dark:bg-white/[0.08]"
              >
                {t}
              </span>
            ))}
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1.5" onClick={(e) => e.stopPropagation()}>
          {activeTask ? (
            <span className="inline-flex items-center gap-1.5 rounded-full bg-[#007AFF]/14 px-3 py-1 text-[11px] font-medium text-[#007AFF] dark:text-[#4EA8FF]">
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
              {ossTaskStageLabel(activeTask.stage)}
              {activeTask.stage === 'downloading' ? ` ${activeTask.percent}%` : ''}
            </span>
          ) : (
            <>
              {hasUpdate && (
                <GlassButton
                  size="sm"
                  material="tinted"
                  disabled={busy}
                  onClick={onQuickUpdate}
                  icon={<ArrowUpCircle />}
                  iconPosition="start"
                  className="bg-amber-500 px-3! text-white"
                >
                  更新
                </GlassButton>
              )}
              {exeExists && (
                <GlassButton
                  size="sm"
                  material={hasUpdate ? undefined : 'tinted'}
                  disabled={busy}
                  onClick={onLaunchOrFocus}
                  icon={running ? <AppWindow /> : <Play className="fill-current" />}
                  iconPosition="start"
                  className={
                    hasUpdate
                      ? 'px-3!'
                      : 'bg-[#007AFF] px-3! text-white dark:bg-[#0A84FF]'
                  }
                >
                  {running ? '唤醒' : '打开'}
                </GlassButton>
              )}
              {app.installDir && (
                <GlassButton
                  size="sm"
                  onClick={onOpenInstallDir}
                  data-tooltip="打开安装目录"
                  className="w-8 px-0!"
                >
                  <FolderOpen />
                </GlassButton>
              )}
            </>
          )}
        </div>
      </GlassCard>
    );
  }

  return (
    <GlassCard
      onClick={onSelect}
      className="group relative flex cursor-pointer flex-col justify-between rounded-[22px] p-4 transition-transform duration-150 hover:-translate-y-0.5 select-none"
    >
      {/* Top: Icon + Title + Repo */}
      <div className="flex items-start gap-3">
        <div className="relative flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-2xl border border-black/[0.07] bg-white/75 shadow-xs dark:border-white/[0.12] dark:bg-white/[0.08]">
          {iconDataUrl ? (
            <img src={iconDataUrl} alt={app.name} className="h-9 w-9 object-contain" draggable={false} />
          ) : (
            <Package className="h-6 w-6 text-[#007AFF] dark:text-[#4EA8FF]" />
          )}
          {running && (
            <span
              data-tooltip="运行中"
              className="absolute right-1 bottom-1 h-2.5 w-2.5 rounded-full bg-emerald-500 ring-2 ring-white dark:ring-[#1B202C]"
            />
          )}
        </div>

        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <h3 className="truncate text-[15px] font-semibold tracking-tight">{app.name}</h3>
            {app.linkedManagedAppId && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onJumpToWindows?.(app.linkedManagedAppId!);
                }}
                data-tooltip="已加入 Windows 应用，点击跳转"
                className="shrink-0 cursor-pointer text-[#007AFF] transition hover:opacity-80 dark:text-[#4EA8FF]"
              >
                <Link2 className="h-3.5 w-3.5" />
              </button>
            )}
          </div>

          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onOpenRepo();
            }}
            className="mt-0.5 inline-flex max-w-full cursor-pointer items-center gap-1 truncate font-mono-code text-[11px] text-[#636C7A] transition hover:text-[#007AFF] dark:text-[#98A4B8] dark:hover:text-[#4EA8FF]"
          >
            <span className="truncate">{app.repoFullName}</span>
            <ExternalLink className="h-2.5 w-2.5 shrink-0" />
          </button>

          <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
            <span className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${kindTone}`}>
              {kindLabel}
            </span>
            {hasUpdate && latestRelease ? (
              <span className="inline-flex items-center gap-1 rounded-full border border-amber-500/30 bg-amber-500/16 px-2 py-0.5 font-mono-code text-[10px] font-semibold text-amber-700 tabular-nums dark:text-amber-300">
                {app.installedVersion ? `v${app.installedVersion} → ` : ''}v{latestRelease.version}
              </span>
            ) : app.installedVersion ? (
              <span className="rounded-full bg-black/[0.05] px-2 py-0.5 font-mono-code text-[10px] font-medium text-[#636C7A] tabular-nums dark:bg-white/[0.08] dark:text-[#98A4B8]">
                v{app.installedVersion}
              </span>
            ) : null}
          </div>
        </div>
      </div>

      {/* Middle metadata pills */}
      <div className="mt-3 flex min-h-[24px] flex-wrap items-center gap-1.5 text-[11px]">
        {repoInfo && repoInfo.stars > 0 && (
          <span className="inline-flex items-center gap-1 rounded-lg bg-black/[0.04] px-2 py-0.5 text-[#5A6475] tabular-nums dark:bg-white/[0.06] dark:text-[#9AA6BA]">
            <Star className="h-3 w-3 text-amber-500" />
            {formatStars(repoInfo.stars)}
          </span>
        )}
        {repoInfo?.license && (
          <span className="rounded-lg bg-black/[0.04] px-2 py-0.5 font-mono-code text-[#6E7787] dark:bg-white/[0.06] dark:text-[#8E9AB0]">
            {repoInfo.license}
          </span>
        )}
        {app.tags.slice(0, 2).map((tag) => (
          <span
            key={tag}
            className="rounded-lg bg-[#007AFF]/10 px-2 py-0.5 text-[#007AFF] dark:bg-[#0A84FF]/16 dark:text-[#60A5FA]"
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

      {/* Action footer */}
      <div className="mt-3.5 flex items-center gap-2" onClick={(e) => e.stopPropagation()}>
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
              disabled={busy}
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
                disabled={busy}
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
              disabled={busy}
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
