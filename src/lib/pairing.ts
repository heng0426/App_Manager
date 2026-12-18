import { androidSyncMeta, buildSyncMeta, runStateMeta } from '@/lib/format';
import type { AndroidAppView, ManagedAppView } from '@/types';

export function normalizeRepoKey(repoDir: string | null | undefined): string | null {
  if (!repoDir) return null;
  const normalized = repoDir.trim().replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
  return normalized.length > 0 ? normalized : null;
}

export function buildPairedMaps(
  windowsApps: ManagedAppView[],
  androidApps: AndroidAppView[],
): {
  androidByWinId: Map<string, AndroidAppView>;
  winByAndroidId: Map<string, ManagedAppView>;
} {
  const androidByRepo = new Map<string, AndroidAppView>();
  for (const item of androidApps) {
    const key = normalizeRepoKey(item.app.repoDir);
    if (key && !androidByRepo.has(key)) {
      androidByRepo.set(key, item);
    }
  }

  const winByRepo = new Map<string, ManagedAppView>();
  for (const item of windowsApps) {
    const key = normalizeRepoKey(item.app.repoDir);
    if (key && !winByRepo.has(key)) {
      winByRepo.set(key, item);
    }
  }

  const androidByWinId = new Map<string, AndroidAppView>();
  for (const w of windowsApps) {
    const key = normalizeRepoKey(w.app.repoDir);
    const peer = key ? androidByRepo.get(key) : undefined;
    if (peer) androidByWinId.set(w.app.id, peer);
  }

  const winByAndroidId = new Map<string, ManagedAppView>();
  for (const a of androidApps) {
    const key = normalizeRepoKey(a.app.repoDir);
    const peer = key ? winByRepo.get(key) : undefined;
    if (peer) winByAndroidId.set(a.app.id, peer);
  }

  return { androidByWinId, winByAndroidId };
}

export function pairedAndroidBadge(
  peer: AndroidAppView,
  hasOnlineDevice: boolean,
): { label: string; toneClass: string } {
  if (peer.isBuilding) {
    return {
      label: 'Android · 构建中',
      toneClass: 'bg-[#007AFF]/14 text-[#007AFF] dark:text-[#5AC8FA]',
    };
  }
  if (hasOnlineDevice && peer.deviceState?.running) {
    return {
      label: 'Android · 运行中',
      toneClass: 'bg-emerald-500/14 text-emerald-700 dark:text-emerald-300',
    };
  }
  const sync = androidSyncMeta(peer.gitBuild.syncState);
  if (sync.needsAction) {
    return {
      label: `Android · ${sync.label}`,
      toneClass:
        peer.gitBuild.syncState === 'deviceOutdated'
          ? 'bg-indigo-500/14 text-indigo-700 dark:text-indigo-300'
          : peer.gitBuild.syncState === 'notInstalled'
            ? 'bg-sky-500/14 text-sky-700 dark:text-sky-300'
            : 'bg-amber-500/14 text-amber-700 dark:text-amber-300',
    };
  }
  if (peer.gitBuild.versionName) {
    return {
      label: `Android v${peer.gitBuild.versionName}`,
      toneClass: 'bg-black/[0.05] text-[#4E5969] dark:bg-white/[0.08] dark:text-[#B5C0D0]',
    };
  }
  return {
    label: 'Android',
    toneClass: 'bg-black/[0.05] text-[#4E5969] dark:bg-white/[0.08] dark:text-[#B5C0D0]',
  };
}

export function pairedWindowsBadge(peer: ManagedAppView): { label: string; toneClass: string } {
  if (peer.isBuilding) {
    return {
      label: 'Windows · 构建中',
      toneClass: 'bg-[#007AFF]/14 text-[#007AFF] dark:text-[#5AC8FA]',
    };
  }
  if (peer.runtime.state !== 'stopped') {
    const st = runStateMeta(peer.runtime.state);
    return {
      label: `Windows · ${st.label}`,
      toneClass:
        peer.runtime.state === 'runningTray'
          ? 'bg-sky-500/14 text-sky-700 dark:text-sky-300'
          : 'bg-emerald-500/14 text-emerald-700 dark:text-emerald-300',
    };
  }
  const sync = buildSyncMeta(peer.gitBuild.syncState);
  if (sync && sync.needsAction) {
    return {
      label: `Windows · ${sync.label}`,
      toneClass:
        peer.gitBuild.syncState === 'notDeployed'
          ? 'bg-indigo-500/14 text-indigo-700 dark:text-indigo-300'
          : 'bg-amber-500/14 text-amber-700 dark:text-amber-300',
    };
  }
  if (peer.gitBuild.version) {
    return {
      label: `Windows v${peer.gitBuild.version}`,
      toneClass: 'bg-black/[0.05] text-[#4E5969] dark:bg-white/[0.08] dark:text-[#B5C0D0]',
    };
  }
  return {
    label: 'Windows',
    toneClass: 'bg-black/[0.05] text-[#4E5969] dark:bg-white/[0.08] dark:text-[#B5C0D0]',
  };
}
