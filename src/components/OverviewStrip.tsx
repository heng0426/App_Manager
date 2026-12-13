import { Activity, Cpu, GitBranch, Radio } from 'lucide-react';
import { GlassCard } from '@/components/liquid-glass/glass-card';
import { formatBytes } from '@/lib/format';
import type { ManagedAppView } from '@/types';

interface OverviewStripProps {
  apps: ManagedAppView[];
  onDeployAllBuilt?: () => void;
}

export function OverviewStrip({ apps, onDeployAllBuilt }: OverviewStripProps) {
  const runningApps = apps.filter((a) => a.runtime.state !== 'stopped');
  const totalMemory = runningApps.reduce((sum, a) => sum + a.runtime.memoryBytes, 0);
  const notDeployedCount = apps.filter((a) => a.gitBuild.syncState === 'notDeployed').length;
  const staleCount = apps.filter(
    (a) =>
      a.gitBuild.syncState === 'buildBehind' ||
      a.gitBuild.syncState === 'workingTreeDirty' ||
      a.gitBuild.syncState === 'notDeployed' ||
      a.gitBuild.syncState === 'notBuilt',
  ).length;

  const probes = apps.filter((a) => a.probeStatus.configured);
  const onlineProbes = probes.filter((a) => a.probeStatus.online);

  return (
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      <GlassCard className="rounded-2xl px-4 py-3">
        <div className="flex items-center justify-between">
          <span className="text-[12px] font-medium text-[#636C7A] dark:text-[#98A4B8]">运行中</span>
          <Activity className="h-4 w-4 text-emerald-500" />
        </div>
        <div className="mt-1.5 flex items-baseline gap-1.5 tabular-nums">
          <span className="text-xl font-semibold">{runningApps.length}</span>
          <span className="text-xs text-[#6E7787] dark:text-[#8A96AA]">/ {apps.length}</span>
        </div>
      </GlassCard>

      <GlassCard className="rounded-2xl px-4 py-3">
        <div className="flex items-center justify-between">
          <span className="text-[12px] font-medium text-[#636C7A] dark:text-[#98A4B8]">内存占用</span>
          <Cpu className="h-4 w-4 text-[#007AFF] dark:text-[#4EA8FF]" />
        </div>
        <div className="mt-1.5 text-xl font-semibold tabular-nums">
          {totalMemory > 0 ? formatBytes(totalMemory) : '0 MB'}
        </div>
      </GlassCard>

      <GlassCard className="rounded-2xl px-4 py-3">
        <div className="flex items-center justify-between">
          <span className="text-[12px] font-medium text-[#636C7A] dark:text-[#98A4B8]">待同步构建</span>
          <GitBranch
            className={`h-4 w-4 ${
              staleCount > 0 ? 'text-amber-500' : 'text-neutral-400 dark:text-neutral-500'
            }`}
          />
        </div>
        <div className="mt-1.5 flex items-center justify-between gap-2">
          <span className="text-xl font-semibold tabular-nums">{staleCount}</span>
          {notDeployedCount > 0 && onDeployAllBuilt && (
            <button
              type="button"
              onClick={onDeployAllBuilt}
              className="cursor-pointer rounded-full bg-indigo-500/14 px-2.5 py-0.5 text-[11px] font-medium text-indigo-700 transition hover:bg-indigo-500/24 dark:text-indigo-300"
            >
              一键部署 ({notDeployedCount})
            </button>
          )}
        </div>
      </GlassCard>

      <GlassCard className="rounded-2xl px-4 py-3">
        <div className="flex items-center justify-between">
          <span className="text-[12px] font-medium text-[#636C7A] dark:text-[#98A4B8]">服务探针</span>
          <Radio
            className={`h-4 w-4 ${
              onlineProbes.length > 0 ? 'text-emerald-500' : 'text-neutral-400 dark:text-neutral-500'
            }`}
          />
        </div>
        <div className="mt-1.5 flex items-baseline gap-1.5 tabular-nums">
          <span className="text-xl font-semibold">{onlineProbes.length}</span>
          <span className="text-xs text-[#6E7787] dark:text-[#8A96AA]">
            / {probes.length} 在线
          </span>
        </div>
      </GlassCard>
    </div>
  );
}
