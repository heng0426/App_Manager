import { useLayoutEffect, useRef, useState } from 'react';
import {
  AppWindow,
  ArrowUpRight,
  CheckCircle2,
  ExternalLink,
  FolderCode,
  FolderCog,
  FolderOpen,
  GitBranch,
  GitCommitHorizontal,
  Hammer,
  Play,
  Power,
  Radio,
  Save,
  Skull,
  Smartphone,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { SlideOverDrawer } from '@/components/SlideOverDrawer';
import { Switch } from '@/components/liquid-glass/controls/Switch';
import { GlassButton } from '@/components/liquid-glass/glass-button';
import { GlassInput } from '@/components/liquid-glass/glass-input';
import { pickExeFile } from '@/lib/api';
import {
  androidSyncMeta,
  buildSyncMeta,
  formatBytes,
  formatTimestamp,
  formatUptime,
  runStateMeta,
  splitArgsInput,
} from '@/lib/format';
import type { AndroidAppView, ManagedAppView, ProbeKind, UpdateAppInput } from '@/types';

interface AppDetailDrawerProps {
  item: ManagedAppView | null;
  pairedAndroid?: AndroidAppView | null;
  hasOnlineAndroidDevice?: boolean;
  isDark: boolean;
  onClose: () => void;
  onLaunchOrFocus: (appId: string, silent?: boolean) => void;
  onCloseApp: (appId: string) => void;
  onForceKill: (appId: string) => void;
  onDeployNow: (appId: string) => void;
  onMarkUpToDate: (appId: string) => void;
  onBuildAndDeploy: (appId: string) => void;
  onPairedLaunch: (winAppId: string, androidAppId: string) => void;
  onPairedClose: (winAppId: string, androidAppId: string) => void;
  onPairedBuild: (winAppId: string, androidAppId: string) => void;
  onJumpToAndroid: (androidAppId: string) => void;
  onOpenGitCommit: (item: ManagedAppView) => void;
  onToggleAutostart: (appId: string, enabled: boolean) => void;
  onSaveApp: (input: UpdateAppInput) => Promise<void>;
  onRemoveApp: (item: ManagedAppView) => void;
  onOpenPath: (path: string) => void;
  onOpenUrl: (url: string) => void;
}

export function AppDetailDrawer({
  item,
  pairedAndroid = null,
  hasOnlineAndroidDevice = false,
  isDark,
  onClose,
  onLaunchOrFocus,
  onCloseApp,
  onForceKill,
  onDeployNow,
  onMarkUpToDate,
  onBuildAndDeploy,
  onPairedLaunch,
  onPairedClose,
  onPairedBuild,
  onJumpToAndroid,
  onOpenGitCommit,
  onToggleAutostart,
  onSaveApp,
  onRemoveApp,
  onOpenPath,
  onOpenUrl,
}: AppDetailDrawerProps) {
  const [name, setName] = useState('');
  const [customExe, setCustomExe] = useState('');
  const [buildCommand, setBuildCommand] = useState('');
  const [launchArgs, setLaunchArgs] = useState('');
  const [silentArgs, setSilentArgs] = useState('');
  const [trayResident, setTrayResident] = useState(false);
  const [probeKind, setProbeKind] = useState<ProbeKind>('none');
  const [probePort, setProbePort] = useState('');
  const [probeLabel, setProbeLabel] = useState('');
  const [saving, setSaving] = useState(false);

  const lastItemRef = useRef<ManagedAppView | null>(null);
  const lastPairedRef = useRef<AndroidAppView | null>(null);
  if (item) {
    lastItemRef.current = item;
    lastPairedRef.current = pairedAndroid;
  }
  const displayItem = item ?? lastItemRef.current;
  const displayPairedAndroid = item ? pairedAndroid : lastPairedRef.current;

  const appId = item?.app.id ?? null;

  useLayoutEffect(() => {
    if (!item) return;
    const { app } = item;
    setName(app.name);
    setCustomExe(app.customExe ?? '');
    setBuildCommand(app.buildCommand ?? '');
    setLaunchArgs(app.launchArgs.join(' '));
    setSilentArgs(app.silentArgs.join(' '));
    setTrayResident(app.trayResident);
    setProbeKind(app.probe.kind);
    setProbePort(app.probe.port ? String(app.probe.port) : '');
    setProbeLabel(app.probe.label ?? '');
  }, [appId]);

  if (!displayItem) return null;

  const { app, runtime, gitBuild, probeStatus, hengDoc, iconDataUrl, autostartEnabled } = displayItem;
  const isRunning = runtime.state !== 'stopped';
  const st = runStateMeta(runtime.state);
  const sync = buildSyncMeta(gitBuild.syncState);
  const switchTheme = isDark ? 'dark' : 'light';

  const handleSave = async () => {
    setSaving(true);
    try {
      const parsedPort = probePort.trim() ? Number.parseInt(probePort.trim(), 10) : null;
      await onSaveApp({
        id: app.id,
        name: name.trim() || app.name,
        customExe: customExe.trim() || null,
        deployedExe: app.deployedExe,
        repoDir: app.repoDir,
        buildCommand: buildCommand.trim() || null,
        launchArgs: splitArgsInput(launchArgs),
        silentArgs: splitArgsInput(silentArgs),
        workingDir: app.workingDir,
        trayResident,
        hengDocDirName: app.hengDocDirName,
        probe: {
          kind: probeKind,
          host: app.probe.host || '127.0.0.1',
          port: parsedPort && Number.isFinite(parsedPort) ? parsedPort : null,
          label: probeLabel.trim() || null,
        },
      });
    } finally {
      setSaving(false);
    }
  };

  return (
    <SlideOverDrawer
      open={Boolean(item)}
      onClose={onClose}
      widthClassName="w-[450px] max-w-[92vw]"
    >
        {/* Header */}
        <div className="flex items-center gap-3 border-b border-black/[0.07] px-5 py-4 dark:border-white/[0.08]">
          <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl border border-black/[0.07] bg-white/80 dark:border-white/[0.12] dark:bg-white/[0.08]">
            {iconDataUrl ? (
              <img src={iconDataUrl} alt={app.name} className="h-8 w-8 object-contain" />
            ) : (
              <AppWindow className="h-5 w-5 text-[#007AFF]" />
            )}
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <h3 className="truncate text-[16px] font-semibold">{app.name}</h3>
              <span
                className={`rounded-full border px-2 py-0.5 text-[11px] font-medium ${st.badgeClass}`}
              >
                {st.label}
              </span>
            </div>
            <div className="mt-0.5 truncate font-mono-code text-[11px] text-[#6E7787] dark:text-[#8E9AB0]">
              {displayItem.effectiveExePath ?? '尚未配置路径'}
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

        {/* Scrollable Body */}
        <div className="flex-1 space-y-4 overflow-x-hidden overflow-y-auto px-5 py-4">
          {/* Quick Actions */}
          <div className="flex flex-wrap gap-2">
            <GlassButton
              size="sm"
              material="tinted"
              onClick={() => onLaunchOrFocus(app.id, false)}
              icon={isRunning ? <AppWindow /> : <Play className="fill-current" />}
              iconPosition="start"
              className="bg-[#007AFF] px-3.5! text-white"
            >
              {isRunning ? '唤醒窗口' : '打开'}
            </GlassButton>
            {isRunning && (
              <>
                <GlassButton
                  size="sm"
                  onClick={() => onCloseApp(app.id)}
                  icon={<Power />}
                  iconPosition="start"
                  className="px-3! text-rose-600 dark:text-rose-400"
                >
                  关闭
                </GlassButton>
                <GlassButton
                  size="sm"
                  onClick={() => onForceKill(app.id)}
                  icon={<Skull />}
                  iconPosition="start"
                  className="px-3! text-rose-600 dark:text-rose-400"
                >
                  强杀
                </GlassButton>
              </>
            )}
            {displayItem.effectiveExePath && (
              <GlassButton
                size="sm"
                onClick={() => onOpenPath(displayItem.effectiveExePath!)}
                icon={<FolderOpen />}
                iconPosition="start"
                className="px-3!"
              >
                定位程序
              </GlassButton>
            )}
          </div>

          {/* Runtime & Probe Telemetry */}
          <section className="space-y-2 rounded-2xl border border-black/[0.07] bg-white/60 p-3.5 dark:border-white/[0.08] dark:bg-white/[0.04]">
            <div className="text-[12px] font-semibold text-[#636C7A] dark:text-[#98A4B8]">
              运行状态
            </div>
            <div className="grid grid-cols-3 gap-2 text-[12px] tabular-nums">
              <div className="rounded-xl bg-black/[0.03] px-2.5 py-2 dark:bg-white/[0.04]">
                <div className="text-[11px] text-[#7D8796]">PID</div>
                <div className="mt-0.5 font-mono-code font-medium">
                  {runtime.pids.length > 0 ? runtime.pids.join(', ') : '—'}
                </div>
              </div>
              <div className="rounded-xl bg-black/[0.03] px-2.5 py-2 dark:bg-white/[0.04]">
                <div className="text-[11px] text-[#7D8796]">内存</div>
                <div className="mt-0.5 font-medium">
                  {isRunning ? formatBytes(runtime.memoryBytes) : '—'}
                </div>
              </div>
              <div className="rounded-xl bg-black/[0.03] px-2.5 py-2 dark:bg-white/[0.04]">
                <div className="text-[11px] text-[#7D8796]">运行时长</div>
                <div className="mt-0.5 font-medium">
                  {runtime.uptimeSecs !== null ? formatUptime(runtime.uptimeSecs) : '—'}
                </div>
              </div>
            </div>

            {runtime.runningFromNonDeployed && runtime.runningExePath && (
              <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-800 dark:text-amber-200">
                当前运行实例来自非部署路径：<span className="font-mono-code">{runtime.runningExePath}</span>
              </div>
            )}

            {probeStatus.configured && (
              <div className="flex items-center justify-between rounded-xl bg-black/[0.03] px-3 py-2 text-[12px] dark:bg-white/[0.04]">
                <span className="inline-flex items-center gap-1.5 font-medium">
                  <Radio
                    className={`h-3.5 w-3.5 ${
                      probeStatus.online ? 'text-emerald-500' : 'text-neutral-400'
                    }`}
                  />
                  {probeStatus.label}
                  {probeStatus.port ? ` (:${probeStatus.port})` : ''}
                </span>
                <span
                  className={
                    probeStatus.online
                      ? 'font-medium text-emerald-600 dark:text-emerald-400'
                      : 'text-[#7D8796]'
                  }
                >
                  {probeStatus.online
                    ? `在线 ${probeStatus.latencyMs ?? 0}ms`
                    : isRunning
                      ? '未就绪'
                      : '未运行'}
                </span>
              </div>
            )}
          </section>

          {/* Paired Android Section */}
          {displayPairedAndroid && (() => {
            const peer = displayPairedAndroid;
            const peerSync = androidSyncMeta(peer.gitBuild.syncState);
            const peerInstalled = Boolean(peer.deviceState?.installed);
            const peerRunning = Boolean(peer.deviceState?.running);
            const canPairedLaunch = hasOnlineAndroidDevice && peerInstalled;
            const canPairedClose = hasOnlineAndroidDevice && (isRunning || peerRunning);
            const canPairedBuild = gitBuild.hasRepo && Boolean(peer.app.projectDir);
            return (
              <section className="space-y-2.5 rounded-2xl border border-black/[0.07] bg-white/60 p-3.5 dark:border-white/[0.08] dark:bg-white/[0.04]">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex min-w-0 items-center gap-1.5 text-[12px] font-semibold text-[#636C7A] dark:text-[#98A4B8]">
                    <Smartphone className="h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
                    <span className="truncate">关联 Android 端</span>
                    {peer.gitBuild.versionName && (
                      <span className="shrink-0 rounded-md bg-black/[0.05] px-1.5 py-0.5 text-[10px] font-medium tabular-nums dark:bg-white/[0.08]">
                        v{peer.gitBuild.versionName}
                      </span>
                    )}
                  </span>
                  <div className="flex shrink-0 items-center gap-1.5">
                    <span
                      className={`rounded-full border px-2 py-0.5 text-[11px] font-medium ${peerSync.toneClass}`}
                    >
                      {peerRunning ? '真机运行中' : peerSync.label}
                    </span>
                    <button
                      type="button"
                      onClick={() => onJumpToAndroid(peer.app.id)}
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
                    onClick={() => onPairedLaunch(app.id, peer.app.id)}
                    icon={<Play className="fill-current" />}
                    iconPosition="start"
                    data-tooltip={
                      !hasOnlineAndroidDevice
                        ? '需先连接在线 Android 真机'
                        : !peerInstalled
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
                      onClick={() => onPairedClose(app.id, peer.app.id)}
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
                      disabled={displayItem.isBuilding || peer.isBuilding}
                      onClick={() => onPairedBuild(app.id, peer.app.id)}
                      icon={<Hammer />}
                      iconPosition="start"
                      className="px-3!"
                    >
                      {displayItem.isBuilding || peer.isBuilding ? '构建中…' : '双端重编'}
                    </GlassButton>
                  )}
                </div>
              </section>
            );
          })()}

          {/* Git & Build Section */}
          {gitBuild.hasRepo && (
            <section className="space-y-2.5 rounded-2xl border border-black/[0.07] bg-white/60 p-3.5 dark:border-white/[0.08] dark:bg-white/[0.04]">
              <div className="flex items-center justify-between">
                <span className="inline-flex items-center gap-1.5 text-[12px] font-semibold text-[#636C7A] dark:text-[#98A4B8]">
                  <GitBranch className="h-3.5 w-3.5" />
                  源码与构建同步
                </span>
                {sync && (
                  <span
                    className={`rounded-full border px-2 py-0.5 text-[11px] font-medium ${sync.toneClass}`}
                  >
                    {sync.label}
                  </span>
                )}
              </div>

              <div className="space-y-1 text-[12px]">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[#7D8796]">分支 / 提交</span>
                  <span className="truncate font-mono-code">
                    {gitBuild.branch ?? '—'} · {gitBuild.commitShort ?? '—'}
                    {gitBuild.dirtyCount > 0 ? ` (+${gitBuild.dirtyCount})` : ''}
                  </span>
                </div>
                {gitBuild.commitMessage && (
                  <div className="truncate text-[11px] text-[#636C7A] dark:text-[#98A4B8]">
                    {gitBuild.commitMessage}
                  </div>
                )}
                <div className="flex items-center justify-between text-[11px] text-[#7D8796] tabular-nums">
                  <span>部署产物时间</span>
                  <span>{formatTimestamp(gitBuild.deployedMtime)}</span>
                </div>
                <div className="flex items-center justify-between text-[11px] text-[#7D8796] tabular-nums">
                  <span>Build 产物时间</span>
                  <span>{formatTimestamp(gitBuild.buildMtime)}</span>
                </div>
              </div>

              <div className="flex flex-wrap gap-2 pt-1">
                <GlassButton
                  size="sm"
                  material="tinted"
                  disabled={displayItem.isBuilding}
                  onClick={() => onBuildAndDeploy(app.id)}
                  icon={<Hammer />}
                  iconPosition="start"
                  className="bg-[#007AFF] px-3! text-white"
                >
                  {displayItem.isBuilding ? '构建中…' : '重编并部署'}
                </GlassButton>
                {gitBuild.buildExeExists && (
                  <GlassButton
                    size="sm"
                    onClick={() => onDeployNow(app.id)}
                    icon={<Upload />}
                    iconPosition="start"
                    className="px-3!"
                  >
                    同步部署
                  </GlassButton>
                )}
                {gitBuild.syncState === 'buildBehind' && (
                  <GlassButton
                    size="sm"
                    disabled={displayItem.isBuilding}
                    onClick={() => onMarkUpToDate(app.id)}
                    icon={<CheckCircle2 />}
                    iconPosition="start"
                    className="px-3!"
                  >
                    标记为最新
                  </GlassButton>
                )}
                {gitBuild.dirtyCount > 0 && (
                  <GlassButton
                    size="sm"
                    onClick={() => onOpenGitCommit(displayItem)}
                    icon={<GitCommitHorizontal />}
                    iconPosition="start"
                    className="px-3! text-orange-700 dark:text-orange-300"
                  >
                    提交改动 ({gitBuild.dirtyCount})
                  </GlassButton>
                )}
                {app.repoDir && (
                  <GlassButton
                    size="sm"
                    onClick={() => onOpenPath(app.repoDir!)}
                    icon={<FolderCode />}
                    iconPosition="start"
                    className="px-2.5!"
                  >
                    源码
                  </GlassButton>
                )}
                {gitBuild.remoteUrl && (
                  <GlassButton
                    size="sm"
                    onClick={() => onOpenUrl(gitBuild.remoteUrl!)}
                    icon={<ExternalLink />}
                    iconPosition="start"
                    className="px-2.5!"
                  >
                    GitHub
                  </GlassButton>
                )}
              </div>
            </section>
          )}

          {/* Autostart & HengSwDoc */}
          <section className="space-y-3 rounded-2xl border border-black/[0.07] bg-white/60 p-3.5 dark:border-white/[0.08] dark:bg-white/[0.04]">
            <div className="flex items-center justify-between">
              <div>
                <div className="text-[13px] font-medium">Windows 开机自启</div>
                <div className="text-[11px] text-[#7D8796]">
                  {autostartEnabled
                    ? `注册表项：${displayItem.autostartEntryName ?? app.name}`
                    : '写入 HKCU\\...\\Run（带静默参数）'}
                </div>
              </div>
              <Switch
                size="sm"
                theme={switchTheme}
                label=""
                checked={autostartEnabled}
                onChange={(checked) => onToggleAutostart(app.id, checked)}
              />
            </div>

            {hengDoc && (
              <div className="flex items-center justify-between border-t border-black/[0.06] pt-3 dark:border-white/[0.07]">
                <div>
                  <div className="text-[13px] font-medium">
                    HengSwDoc\{hengDoc.dirName}
                  </div>
                  <div className="text-[11px] text-[#7D8796] tabular-nums">
                    {hengDoc.fileCount} 个文件 · {formatBytes(hengDoc.totalBytes)}
                  </div>
                </div>
                <GlassButton
                  size="sm"
                  onClick={() => onOpenPath(hengDoc.fullPath)}
                  icon={<FolderCog />}
                  iconPosition="start"
                  className="px-3!"
                >
                  打开配置
                </GlassButton>
              </div>
            )}
          </section>

          {/* Editable Config */}
          <section className="space-y-3 rounded-2xl border border-black/[0.07] bg-white/60 p-3.5 dark:border-white/[0.08] dark:bg-white/[0.04]">
            <div className="text-[12px] font-semibold text-[#636C7A] dark:text-[#98A4B8]">
              应用参数配置
            </div>

            <div className="space-y-2.5 text-[12px]">
              <label className="block space-y-1">
                <span className="text-[#636C7A] dark:text-[#98A4B8]">显示名称</span>
                <GlassInput
                  size="sm"
                  value={name}
                  onValueChange={setName}
                  className="w-full"
                />
              </label>

              <label className="block space-y-1">
                <span className="text-[#636C7A] dark:text-[#98A4B8]">
                  自定义可执行文件（留空则优先运行独立部署版）
                </span>
                <div className="flex gap-1.5">
                  <GlassInput
                    size="sm"
                    value={customExe}
                    onValueChange={setCustomExe}
                    placeholder={app.deployedExe ?? '选择 .exe 路径'}
                    className="flex-1"
                  />
                  <GlassButton
                    size="sm"
                    onClick={async () => {
                      const picked = await pickExeFile();
                      if (picked) setCustomExe(picked);
                    }}
                    className="px-3!"
                  >
                    选择
                  </GlassButton>
                </div>
              </label>

              <div className="grid grid-cols-2 gap-2">
                <label className="block space-y-1">
                  <span className="text-[#636C7A] dark:text-[#98A4B8]">普通启动参数</span>
                  <GlassInput
                    size="sm"
                    value={launchArgs}
                    onValueChange={setLaunchArgs}
                    placeholder="可选"
                    className="w-full"
                  />
                </label>
                <label className="block space-y-1">
                  <span className="text-[#636C7A] dark:text-[#98A4B8]">静默后台参数</span>
                  <GlassInput
                    size="sm"
                    value={silentArgs}
                    onValueChange={setSilentArgs}
                    placeholder="--minimized"
                    className="w-full"
                  />
                </label>
              </div>

              {app.repoDir && (
                <label className="block space-y-1">
                  <span className="text-[#636C7A] dark:text-[#98A4B8]">构建命令</span>
                  <GlassInput
                    size="sm"
                    value={buildCommand}
                    onValueChange={setBuildCommand}
                    placeholder="npm.cmd run tauri -- build --no-bundle"
                    className="w-full font-mono-code"
                  />
                </label>
              )}

              <div className="flex items-center justify-between pt-1">
                <span className="text-[13px]">托盘常驻软件（关闭超时后自动终止）</span>
                <Switch
                  size="sm"
                  theme={switchTheme}
                  label=""
                  checked={trayResident}
                  onChange={setTrayResident}
                />
              </div>

              <div className="grid grid-cols-3 gap-2 pt-1">
                <label className="block space-y-1">
                  <span className="text-[#636C7A] dark:text-[#98A4B8]">探针类型</span>
                  <select
                    value={probeKind}
                    onChange={(e) => setProbeKind(e.target.value as ProbeKind)}
                    className="h-8 w-full rounded-xl border border-black/[0.1] bg-white/75 px-2 text-[12px] outline-none dark:border-white/[0.14] dark:bg-[#1E2433]"
                  >
                    <option value="none">无</option>
                    <option value="tcp">本地 TCP</option>
                    <option value="glaRelayDynamic">GlaRelay 动态端口</option>
                  </select>
                </label>
                <label className="block space-y-1">
                  <span className="text-[#636C7A] dark:text-[#98A4B8]">端口</span>
                  <GlassInput
                    size="sm"
                    value={probePort}
                    onValueChange={setProbePort}
                    placeholder="23456"
                    disabled={probeKind === 'none'}
                    className="w-full"
                  />
                </label>
                <label className="block space-y-1">
                  <span className="text-[#636C7A] dark:text-[#98A4B8]">标签</span>
                  <GlassInput
                    size="sm"
                    value={probeLabel}
                    onValueChange={setProbeLabel}
                    placeholder="桥接服务"
                    disabled={probeKind === 'none'}
                    className="w-full"
                  />
                </label>
              </div>
            </div>

            <div className="flex items-center justify-between pt-2">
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
                {saving ? '保存中…' : '保存更改'}
              </GlassButton>
            </div>
          </section>
        </div>
    </SlideOverDrawer>
  );
}
