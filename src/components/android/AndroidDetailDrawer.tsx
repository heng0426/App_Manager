import { useLayoutEffect, useRef, useState } from 'react';
import {
  ArrowUpRight,
  Bug,
  CheckCircle2,
  Download,
  Eraser,
  ExternalLink,
  FolderCode,
  FolderOpen,
  GitBranch,
  GitCommitHorizontal,
  Hammer,
  Monitor,
  Play,
  Power,
  Save,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
  Square,
  Trash2,
  Unplug,
  X,
} from 'lucide-react';
import { SlideOverDrawer } from '@/components/SlideOverDrawer';
import { GlassButton } from '@/components/liquid-glass/glass-button';
import { GlassInput } from '@/components/liquid-glass/glass-input';
import { GlassTabs } from '@/components/liquid-glass/glass-tabs';
import { pickApkFile } from '@/lib/api';
import {
  androidSyncMeta,
  buildSyncMeta,
  formatBytes,
  formatTimestamp,
  runStateMeta,
} from '@/lib/format';
import type {
  AndroidAppView,
  AndroidBuildVariant,
  ManagedAppView,
  UpdateAndroidAppInput,
} from '@/types';

interface AndroidDetailDrawerProps {
  item: AndroidAppView | null;
  pairedWindows?: ManagedAppView | null;
  hasOnlineDevice: boolean;
  onClose: () => void;
  onBuildAndInstall: (appId: string) => void;
  onBuildOnly: (appId: string) => void;
  onMarkUpToDate: (appId: string) => void;
  onInstallExisting: (appId: string) => void;
  onLaunch: (appId: string) => void;
  onForceStop: (appId: string) => void;
  onPairedLaunch: (winAppId: string, androidAppId: string) => void;
  onPairedClose: (winAppId: string, androidAppId: string) => void;
  onPairedBuild: (winAppId: string, androidAppId: string) => void;
  onJumpToWindows: (winAppId: string) => void;
  onCaptureCrashLog: (item: AndroidAppView) => void;
  onClearData: (item: AndroidAppView) => void;
  onUninstall: (item: AndroidAppView) => void;
  onOpenGitCommit: (item: AndroidAppView) => void;
  onSaveApp: (input: UpdateAndroidAppInput) => Promise<void>;
  onRemoveApp: (item: AndroidAppView) => void;
  onOpenPath: (path: string) => void;
  onOpenUrl: (url: string) => void;
}

export function AndroidDetailDrawer({
  item,
  pairedWindows = null,
  hasOnlineDevice,
  onClose,
  onBuildAndInstall,
  onBuildOnly,
  onMarkUpToDate,
  onInstallExisting,
  onLaunch,
  onForceStop,
  onPairedLaunch,
  onPairedClose,
  onPairedBuild,
  onJumpToWindows,
  onCaptureCrashLog,
  onClearData,
  onUninstall,
  onOpenGitCommit,
  onSaveApp,
  onRemoveApp,
  onOpenPath,
  onOpenUrl,
}: AndroidDetailDrawerProps) {
  const [name, setName] = useState('');
  const [packageName, setPackageName] = useState('');
  const [launchActivity, setLaunchActivity] = useState('');
  const [buildVariant, setBuildVariant] = useState<AndroidBuildVariant>('debug');
  const [customGradleTask, setCustomGradleTask] = useState('');
  const [customApkPath, setCustomApkPath] = useState('');
  const [archivedApkPath, setArchivedApkPath] = useState('');
  const [saving, setSaving] = useState(false);

  const lastItemRef = useRef<AndroidAppView | null>(null);
  const lastPairedRef = useRef<ManagedAppView | null>(null);
  if (item) {
    lastItemRef.current = item;
    lastPairedRef.current = pairedWindows;
  }
  const displayItem = item ?? lastItemRef.current;
  const displayPairedWindows = item ? pairedWindows : lastPairedRef.current;

  const appId = item?.app.id ?? null;

  useLayoutEffect(() => {
    if (!item) return;
    const { app } = item;
    setName(app.name);
    setPackageName(app.packageName);
    setLaunchActivity(app.launchActivity ?? '');
    setBuildVariant(app.buildVariant);
    setCustomGradleTask(app.customGradleTask ?? '');
    setCustomApkPath(app.customApkPath ?? '');
    setArchivedApkPath(app.archivedApkPath ?? '');
  }, [appId, item?.app.buildVariant, item?.app.archivedApkPath]);

  if (!displayItem) return null;

  const { app, iconDataUrl, gitBuild, deviceState, isBuilding } = displayItem;
  const sync = androidSyncMeta(gitBuild.syncState);
  const hasProject = Boolean(app.projectDir);
  const installed = Boolean(deviceState?.installed);
  const hasApk = Boolean(
    gitBuild.effectiveApkPath &&
      (gitBuild.builtApkExists || gitBuild.archivedApkExists || app.sourceKind === 'manualApk'),
  );

  const handleSave = async () => {
    setSaving(true);
    try {
      await onSaveApp({
        id: app.id,
        name: name.trim() || app.name,
        packageName: packageName.trim() || app.packageName,
        launchActivity: launchActivity.trim() || null,
        buildVariant,
        customGradleTask: customGradleTask.trim() || null,
        customApkPath: customApkPath.trim() || null,
        archivedApkPath: archivedApkPath.trim() || null,
      });
    } finally {
      setSaving(false);
    }
  };

  return (
    <SlideOverDrawer
      open={Boolean(item)}
      onClose={onClose}
      widthClassName="w-[460px] max-w-[92vw]"
    >
        {/* Header */}
        <div className="flex items-center gap-3 border-b border-black/[0.07] px-5 py-4 dark:border-white/[0.08]">
          <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl border border-black/[0.07] bg-white/80 dark:border-white/[0.12] dark:bg-white/[0.08]">
            {iconDataUrl ? (
              <img src={iconDataUrl} alt={app.name} className="h-8 w-8 rounded-lg object-contain" />
            ) : (
              <Smartphone className="h-5 w-5 text-emerald-600 dark:text-emerald-400" />
            )}
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <h3 className="truncate text-[16px] font-semibold">{app.name}</h3>
              <span className={`rounded-full border px-2 py-0.5 text-[11px] font-medium ${sync.toneClass}`}>
                {sync.label}
              </span>
            </div>
            <div className="mt-0.5 truncate font-mono-code text-[11px] text-[#6E7787] dark:text-[#8E9AB0]">
              {app.packageName}
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-full text-[#6E7787] hover:bg-black/[0.07] dark:hover:bg-white/[0.1]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Scrollable body */}
        <div className="flex-1 space-y-4 overflow-x-hidden overflow-y-auto px-5 py-4">
          {/* Quick Actions */}
          <div className="flex flex-wrap gap-2">
            {hasProject && (
              <GlassButton
                size="sm"
                material="tinted"
                disabled={isBuilding}
                onClick={() => (hasOnlineDevice ? onBuildAndInstall(app.id) : onBuildOnly(app.id))}
                icon={<Hammer />}
                iconPosition="start"
                className="bg-[#007AFF] px-3.5! text-white"
              >
                {hasOnlineDevice ? '编译并安装' : '编译 APK'}
              </GlassButton>
            )}
            {hasOnlineDevice && hasApk && (
              <GlassButton
                size="sm"
                onClick={() => onInstallExisting(app.id)}
                icon={<Download />}
                iconPosition="start"
                className="px-3!"
              >
                安装现有 APK
              </GlassButton>
            )}
            {hasProject && hasOnlineDevice && (
              <GlassButton
                size="sm"
                disabled={isBuilding}
                onClick={() => onBuildOnly(app.id)}
                className="px-3!"
              >
                仅编译
              </GlassButton>
            )}
            {gitBuild.hasRepo && gitBuild.syncState === 'buildBehind' && (
              <GlassButton
                size="sm"
                disabled={isBuilding}
                onClick={() => onMarkUpToDate(app.id)}
                icon={<CheckCircle2 />}
                iconPosition="start"
                className="px-3!"
              >
                标记为最新
              </GlassButton>
            )}
            {hasOnlineDevice && installed && (
              <>
                <GlassButton
                  size="sm"
                  onClick={() => onLaunch(app.id)}
                  icon={<Play className="fill-current" />}
                  iconPosition="start"
                  className="px-3!"
                >
                  打开
                </GlassButton>
                <GlassButton
                  size="sm"
                  onClick={() => onForceStop(app.id)}
                  icon={<Square className="fill-current" />}
                  iconPosition="start"
                  className="px-3! text-rose-600 dark:text-rose-400"
                >
                  强停
                </GlassButton>
                <GlassButton
                  size="sm"
                  onClick={() => onCaptureCrashLog(displayItem)}
                  icon={<Bug />}
                  iconPosition="start"
                  className="px-3!"
                >
                  崩溃日志
                </GlassButton>
                <GlassButton
                  size="sm"
                  onClick={() => onClearData(displayItem)}
                  icon={<Eraser />}
                  iconPosition="start"
                  className="px-3!"
                >
                  清数据
                </GlassButton>
                <GlassButton
                  size="sm"
                  onClick={() => onUninstall(displayItem)}
                  icon={<Unplug />}
                  iconPosition="start"
                  className="px-3! text-rose-600 dark:text-rose-400"
                >
                  卸载
                </GlassButton>
              </>
            )}
          </div>

          {/* Paired Windows Section */}
          {displayPairedWindows && (() => {
            const peer = displayPairedWindows;
            const winState = runStateMeta(peer.runtime.state);
            const winSync = buildSyncMeta(peer.gitBuild.syncState);
            const winRunning = peer.runtime.state !== 'stopped';
            const canPairedLaunch = hasOnlineDevice && installed;
            const canPairedClose = hasOnlineDevice && (winRunning || Boolean(deviceState?.running));
            const canPairedBuild = hasProject && peer.gitBuild.hasRepo;
            return (
              <section className="space-y-2.5 rounded-2xl border border-black/[0.07] bg-white/60 p-3.5 dark:border-white/[0.08] dark:bg-white/[0.04]">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex min-w-0 items-center gap-1.5 text-[12px] font-semibold text-[#636C7A] dark:text-[#98A4B8]">
                    <Monitor className="h-3.5 w-3.5 shrink-0 text-[#007AFF] dark:text-[#4EA8FF]" />
                    <span className="truncate">关联 Windows 端</span>
                    {peer.gitBuild.version && (
                      <span className="shrink-0 rounded-md bg-black/[0.05] px-1.5 py-0.5 text-[10px] font-medium tabular-nums dark:bg-white/[0.08]">
                        v{peer.gitBuild.version}
                      </span>
                    )}
                  </span>
                  <div className="flex shrink-0 items-center gap-1.5">
                    <span
                      className={`rounded-full border px-2 py-0.5 text-[11px] font-medium ${
                        winSync && winSync.needsAction ? winSync.toneClass : winState.badgeClass
                      }`}
                    >
                      {winSync && winSync.needsAction ? winSync.label : winState.label}
                    </span>
                    <button
                      type="button"
                      onClick={() => onJumpToWindows(peer.app.id)}
                      className="inline-flex cursor-pointer items-center gap-0.5 rounded-full bg-black/[0.05] px-2 py-0.5 text-[11px] font-medium text-[#007AFF] transition hover:bg-black/[0.1] dark:bg-white/[0.08] dark:text-[#4EA8FF] dark:hover:bg-white/[0.14]"
                    >
                      切换
                      <ArrowUpRight className="h-3 w-3" />
                    </button>
                  </div>
                </div>

                <div className="flex flex-wrap gap-2">
                  <GlassButton
                    size="sm"
                    material={canPairedLaunch ? 'tinted' : undefined}
                    disabled={!canPairedLaunch}
                    onClick={() => onPairedLaunch(peer.app.id, app.id)}
                    icon={<Play className="fill-current" />}
                    iconPosition="start"
                    data-tooltip={
                      !hasOnlineDevice
                        ? '需先连接在线 Android 真机'
                        : !installed
                          ? '真机尚未安装该应用'
                          : '同时拉起 PC 端与手机端'
                    }
                    className={
                      canPairedLaunch
                        ? 'bg-emerald-600 px-3! text-white dark:bg-emerald-500'
                        : 'px-3! opacity-50'
                    }
                  >
                    双端启动
                  </GlassButton>
                  {canPairedClose && (
                    <GlassButton
                      size="sm"
                      onClick={() => onPairedClose(peer.app.id, app.id)}
                      icon={<Power />}
                      iconPosition="start"
                      className="px-3! text-rose-600 dark:text-rose-400"
                    >
                      双端关闭
                    </GlassButton>
                  )}
                  {canPairedBuild && (
                    <GlassButton
                      size="sm"
                      disabled={isBuilding || peer.isBuilding}
                      onClick={() => onPairedBuild(peer.app.id, app.id)}
                      icon={<Hammer />}
                      iconPosition="start"
                      className="px-3!"
                    >
                      {isBuilding || peer.isBuilding ? '构建中…' : '双端重编'}
                    </GlassButton>
                  )}
                </div>
              </section>
            );
          })()}

          {/* Device & APK telemetry card */}
          <div className="space-y-2 rounded-2xl border border-black/[0.07] bg-white/60 p-3.5 text-[12px] dark:border-white/[0.08] dark:bg-white/[0.04]">
            <div className="flex items-center justify-between">
              <span className="text-[#6E7787]">本地版本</span>
              <span className="font-mono-code font-medium tabular-nums">
                {gitBuild.versionName ? `v${gitBuild.versionName}` : '—'}
                {gitBuild.versionCode !== null ? ` (${gitBuild.versionCode})` : ''}
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-[#6E7787]">真机已装版本</span>
              <span className="font-mono-code font-medium tabular-nums">
                {!hasOnlineDevice
                  ? '未连接真机'
                  : deviceState?.installed
                    ? `v${deviceState.versionName ?? '?'}${
                        deviceState.versionCode !== null ? ` (${deviceState.versionCode})` : ''
                      }${deviceState.running ? ' · 运行中' : ''}`
                    : '未安装'}
              </span>
            </div>
            {deviceState?.lastUpdateTime && (
              <div className="flex items-center justify-between">
                <span className="text-[#6E7787]">真机更新时间</span>
                <span className="tabular-nums">{formatTimestamp(deviceState.lastUpdateTime)}</span>
              </div>
            )}
            {gitBuild.effectiveApkPath && (
              <div className="flex items-center justify-between gap-2">
                <span className="shrink-0 text-[#6E7787]">当前 APK</span>
                <button
                  type="button"
                  onClick={() => onOpenPath(gitBuild.effectiveApkPath!)}
                  className="inline-flex min-w-0 cursor-pointer items-center gap-1 truncate font-mono-code text-[#007AFF] hover:underline dark:text-[#4EA8FF]"
                >
                  <FolderOpen className="h-3.5 w-3.5 shrink-0" />
                  <span className="truncate">
                    {gitBuild.effectiveApkSize ? formatBytes(gitBuild.effectiveApkSize) : '定位文件'}
                  </span>
                </button>
              </div>
            )}
            {gitBuild.hasRepo && (
              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-black/[0.06] pt-2 dark:border-white/[0.07]">
                <span className="inline-flex items-center gap-1.5 font-mono-code text-[#4E5969] dark:text-[#B5C0D0]">
                  <GitBranch className="h-3.5 w-3.5" />
                  {gitBuild.branch ?? 'HEAD'}
                  {gitBuild.commitShort ? ` · ${gitBuild.commitShort}` : ''}
                </span>
                <div className="flex items-center gap-1.5">
                  {gitBuild.dirtyCount > 0 && (
                    <button
                      type="button"
                      onClick={() => onOpenGitCommit(displayItem)}
                      className="inline-flex cursor-pointer items-center gap-1 rounded-full bg-orange-500/14 px-2 py-0.5 text-[11px] font-medium text-orange-700 hover:brightness-95 dark:text-orange-300"
                    >
                      <GitCommitHorizontal className="h-3 w-3" />
                      提交 ({gitBuild.dirtyCount})
                    </button>
                  )}
                  {app.repoDir && (
                    <button
                      type="button"
                      onClick={() => onOpenPath(app.repoDir!)}
                      className="inline-flex cursor-pointer items-center gap-1 rounded-full bg-black/[0.05] px-2 py-0.5 text-[11px] hover:bg-black/[0.1] dark:bg-white/[0.08] dark:hover:bg-white/[0.14]"
                    >
                      <FolderCode className="h-3 w-3" />
                      源码
                    </button>
                  )}
                  {gitBuild.remoteUrl && (
                    <button
                      type="button"
                      onClick={() => onOpenUrl(gitBuild.remoteUrl!)}
                      className="inline-flex cursor-pointer items-center gap-1 rounded-full bg-black/[0.05] px-2 py-0.5 text-[11px] hover:bg-black/[0.1] dark:bg-white/[0.08] dark:hover:bg-white/[0.14]"
                    >
                      <ExternalLink className="h-3 w-3" />
                      GitHub
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Editable configuration */}
          <div className="space-y-3 rounded-2xl border border-black/[0.07] bg-white/55 p-3.5 text-[13px] dark:border-white/[0.08] dark:bg-white/[0.04]">
            <label className="block space-y-1">
              <span className="block text-[12px] text-[#636C7A] dark:text-[#98A4B8]">显示名称</span>
              <GlassInput size="sm" value={name} onValueChange={setName} className="w-full" />
            </label>

            <label className="block space-y-1">
              <span className="block text-[12px] text-[#636C7A] dark:text-[#98A4B8]">
                包名 (applicationId)
              </span>
              <GlassInput
                size="sm"
                value={packageName}
                onValueChange={setPackageName}
                className="w-full font-mono-code"
              />
            </label>

            <label className="block space-y-1">
              <span className="block text-[12px] text-[#636C7A] dark:text-[#98A4B8]">
                入口 Activity（留空自动探测）
              </span>
              <GlassInput
                size="sm"
                value={launchActivity}
                onValueChange={setLaunchActivity}
                placeholder=".MainActivity"
                className="w-full font-mono-code"
              />
            </label>

            {hasProject && (
              <>
                <div className="space-y-1.5 border-t border-black/[0.06] pt-3 dark:border-white/[0.07]">
                  <div className="flex items-center justify-between">
                    <span className="text-[12px] text-[#636C7A] dark:text-[#98A4B8]">
                      构建变体
                    </span>
                    <span
                      className={`inline-flex items-center gap-1 text-[11px] ${
                        gitBuild.hasReleaseSigning
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : 'text-amber-600 dark:text-amber-400'
                      }`}
                    >
                      {gitBuild.hasReleaseSigning ? (
                        <>
                          <ShieldCheck className="h-3.5 w-3.5" />
                          已配 Release 签名
                        </>
                      ) : (
                        <>
                          <ShieldAlert className="h-3.5 w-3.5" />
                          Release 无签名（建议 Debug）
                        </>
                      )}
                    </span>
                  </div>
                  <GlassTabs<AndroidBuildVariant>
                    aria-label="构建变体"
                    size="sm"
                    value={buildVariant}
                    onValueChange={setBuildVariant}
                    highlightClassName="bg-white dark:bg-[#232A38]"
                    options={[
                      { value: 'debug', label: 'Debug' },
                      { value: 'release', label: 'Release' },
                    ]}
                  />
                </div>

                <label className="block space-y-1">
                  <span className="block text-[12px] text-[#636C7A] dark:text-[#98A4B8]">
                    自定义 Gradle 任务（留空默认 assembleDebug / assembleRelease）
                  </span>
                  <GlassInput
                    size="sm"
                    value={customGradleTask}
                    onValueChange={setCustomGradleTask}
                    placeholder="如 releaseArtifacts"
                    className="w-full font-mono-code"
                  />
                </label>

                <label className="block space-y-1">
                  <span className="block text-[12px] text-[#636C7A] dark:text-[#98A4B8]">
                    独立归档 APK 路径
                  </span>
                  <GlassInput
                    size="sm"
                    value={archivedApkPath}
                    onValueChange={setArchivedApkPath}
                    className="w-full font-mono-code"
                  />
                </label>
              </>
            )}

            {app.sourceKind === 'manualApk' && (
              <label className="block space-y-1">
                <span className="block text-[12px] text-[#636C7A] dark:text-[#98A4B8]">本地 APK 路径</span>
                <div className="flex gap-2">
                  <GlassInput
                    size="sm"
                    value={customApkPath}
                    onValueChange={setCustomApkPath}
                    className="flex-1 font-mono-code"
                  />
                  <GlassButton
                    size="sm"
                    onClick={async () => {
                      const p = await pickApkFile();
                      if (p) setCustomApkPath(p);
                    }}
                    className="px-3!"
                  >
                    选择
                  </GlassButton>
                </div>
              </label>
            )}
          </div>
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between border-t border-black/[0.07] px-5 py-3.5 dark:border-white/[0.08]">
          <GlassButton
            size="sm"
            onClick={() => onRemoveApp(displayItem)}
            icon={<Trash2 />}
            iconPosition="start"
            className="px-3! text-rose-600 dark:text-rose-400"
          >
            移除
          </GlassButton>
          <GlassButton
            size="sm"
            material="tinted"
            disabled={saving}
            onClick={() => void handleSave()}
            icon={<Save />}
            iconPosition="start"
            className="bg-[#007AFF] px-4! text-white"
          >
            {saving ? '保存中…' : '保存配置'}
          </GlassButton>
        </div>
    </SlideOverDrawer>
  );
}
