import type { AndroidSyncState, BuildStage, BuildSyncState, RunState } from '@/types';

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  let idx = 0;
  let val = bytes;
  while (val >= 1024 && idx < units.length - 1) {
    val /= 1024;
    idx += 1;
  }
  return idx === 0 ? `${Math.round(val)} B` : `${val.toFixed(val >= 100 ? 0 : 1)} ${units[idx]}`;
}

export function formatUptime(secs: number | null): string {
  if (secs === null || secs < 0) return '';
  if (secs < 60) return `${secs}s`;
  const mins = Math.floor(secs / 60);
  if (mins < 60) return `${mins}m`;
  const hours = Math.floor(mins / 60);
  const remMins = mins % 60;
  if (hours < 24) return remMins > 0 ? `${hours}h ${remMins}m` : `${hours}h`;
  const days = Math.floor(hours / 24);
  const remHours = hours % 24;
  return remHours > 0 ? `${days}d ${remHours}h` : `${days}d`;
}

export function formatTimestamp(unixSecs: number | null): string {
  if (!unixSecs) return '—';
  const d = new Date(unixSecs * 1000);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function runStateMeta(state: RunState): {
  label: string;
  dotClass: string;
  badgeClass: string;
} {
  switch (state) {
    case 'runningForeground':
      return {
        label: '运行中',
        dotClass: 'bg-emerald-500 shadow-[0_0_8px_rgba(16,185,129,0.7)]',
        badgeClass:
          'border-emerald-500/25 bg-emerald-500/12 text-emerald-700 dark:text-emerald-300',
      };
    case 'runningTray':
      return {
        label: '后台托盘',
        dotClass: 'bg-sky-500 shadow-[0_0_8px_rgba(14,165,233,0.7)]',
        badgeClass: 'border-sky-500/25 bg-sky-500/12 text-sky-700 dark:text-sky-300',
      };
    default:
      return {
        label: '未运行',
        dotClass: 'bg-neutral-400/75 dark:bg-neutral-500',
        badgeClass:
          'border-black/[0.08] bg-black/[0.04] text-neutral-600 dark:border-white/[0.1] dark:bg-white/[0.06] dark:text-neutral-400',
      };
  }
}

export function buildSyncMeta(state: BuildSyncState): {
  label: string;
  toneClass: string;
  needsAction: boolean;
} | null {
  switch (state) {
    case 'buildBehind':
      return {
        label: '待重编',
        toneClass: 'border-amber-500/30 bg-amber-500/14 text-amber-700 dark:text-amber-300',
        needsAction: true,
      };
    case 'notDeployed':
      return {
        label: '待部署',
        toneClass: 'border-indigo-500/30 bg-indigo-500/14 text-indigo-700 dark:text-indigo-300',
        needsAction: true,
      };
    case 'notBuilt':
      return {
        label: '未构建',
        toneClass: 'border-rose-500/30 bg-rose-500/14 text-rose-700 dark:text-rose-300',
        needsAction: true,
      };
    case 'upToDate':
      return {
        label: '最新',
        toneClass:
          'border-black/[0.07] bg-black/[0.03] text-neutral-500 dark:border-white/[0.08] dark:bg-white/[0.05] dark:text-neutral-400',
        needsAction: false,
      };
    default:
      return null;
  }
}

export function buildStageLabel(stage: BuildStage): string {
  switch (stage) {
    case 'queued':
      return '排队中';
    case 'stopping':
      return '停止旧进程';
    case 'building':
      return '编译中';
    case 'deploying':
      return '归档/部署中';
    case 'installing':
      return '真机安装中';
    case 'restarting':
      return '启动应用中';
    case 'succeeded':
      return '已完成';
    case 'failed':
      return '构建失败';
    case 'cancelled':
      return '已取消';
  }
}

export function isBuildActive(stage: BuildStage): boolean {
  return (
    stage === 'queued' ||
    stage === 'stopping' ||
    stage === 'building' ||
    stage === 'deploying' ||
    stage === 'installing' ||
    stage === 'restarting'
  );
}

export function androidSyncMeta(state: AndroidSyncState): {
  label: string;
  toneClass: string;
  needsAction: boolean;
} {
  switch (state) {
    case 'synced':
      return {
        label: '已同步',
        toneClass:
          'border-emerald-500/25 bg-emerald-500/12 text-emerald-700 dark:text-emerald-300',
        needsAction: false,
      };
    case 'deviceOutdated':
      return {
        label: '手机待更新',
        toneClass: 'border-indigo-500/30 bg-indigo-500/14 text-indigo-700 dark:text-indigo-300',
        needsAction: true,
      };
    case 'notInstalled':
      return {
        label: '手机未装',
        toneClass: 'border-sky-500/30 bg-sky-500/14 text-sky-700 dark:text-sky-300',
        needsAction: true,
      };
    case 'buildBehind':
      return {
        label: '待重编',
        toneClass: 'border-amber-500/30 bg-amber-500/14 text-amber-700 dark:text-amber-300',
        needsAction: true,
      };
    case 'notBuilt':
      return {
        label: '未构建',
        toneClass: 'border-rose-500/30 bg-rose-500/14 text-rose-700 dark:text-rose-300',
        needsAction: true,
      };
    default:
      return {
        label: '未连真机',
        toneClass:
          'border-black/[0.08] bg-black/[0.04] text-neutral-600 dark:border-white/[0.1] dark:bg-white/[0.06] dark:text-neutral-400',
        needsAction: false,
      };
  }
}

export function splitArgsInput(raw: string): string[] {
  const trimmed = raw.trim();
  if (!trimmed) return [];
  return trimmed.split(/\s+/).filter(Boolean);
}
