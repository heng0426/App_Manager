import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type Dispatch,
  type MouseEvent,
  type SetStateAction,
} from 'react';
import {
  AlertTriangle,
  Battery,
  Download,
  Loader2,
  Plus,
  RefreshCw,
  Search,
  Smartphone,
  Usb,
  Wifi,
} from 'lucide-react';
import { AndroidAppCard } from '@/components/android/AndroidAppCard';
import {
  AndroidContextMenu,
  type AndroidContextMenuState,
} from '@/components/android/AndroidContextMenu';
import { AndroidDetailDrawer } from '@/components/android/AndroidDetailDrawer';
import {
  AddAndroidDialog,
  AndroidCrashLogDialog,
  WifiAdbDialog,
} from '@/components/android/AndroidDialogs';
import { GlassButton } from '@/components/liquid-glass/glass-button';
import { GlassCard } from '@/components/liquid-glass/glass-card';
import {
  GlassDialog,
  GlassDialogContent,
  GlassDialogDescription,
  GlassDialogFooter,
  GlassDialogTitle,
} from '@/components/liquid-glass/glass-dialog';
import { GlassInput } from '@/components/liquid-glass/glass-input';
import { useSortableDrag } from '@/hooks/useSortableDrag';
import { api, pickApkFile } from '@/lib/api';
import type {
  AndroidAppView,
  AndroidDashboardSnapshot,
  AndroidLogcatSnapshot,
  GitCommitTarget,
  ManagedAppView,
  UpdateAndroidAppInput,
} from '@/types';

interface AndroidViewProps {
  snapshot: AndroidDashboardSnapshot | null;
  winByAndroidId: Map<string, ManagedAppView>;
  initialSelectedAppId?: string | null;
  onInitialSelectedConsumed?: () => void;
  onSnapshotChange: Dispatch<SetStateAction<AndroidDashboardSnapshot | null>>;
  onNotify: (kind: 'success' | 'error' | 'info', msg: string) => void;
  onBuildStarted: (taskId: string, appName: string) => void;
  onPairedLaunch: (winAppId: string, androidAppId: string) => void;
  onPairedClose: (winAppId: string, androidAppId: string) => void;
  onPairedBuild: (winAppId: string, androidAppId: string) => void;
  onJumpToWindows: (winAppId: string) => void;
  onOpenBuildLog: () => void;
  onOpenGitCommit: (target: GitCommitTarget) => void;
  onOpenPath: (path: string) => void;
  onOpenUrl: (url: string) => void;
}

type ConflictPrompt =
  | { kind: 'app'; appId: string; appName: string; detail: string }
  | { kind: 'adhoc'; apkPath: string; detail: string };

type DangerConfirm =
  | { kind: 'clearData'; item: AndroidAppView }
  | { kind: 'uninstall'; item: AndroidAppView }
  | { kind: 'remove'; item: AndroidAppView };

export function AndroidView({
  snapshot: snap,
  winByAndroidId,
  initialSelectedAppId = null,
  onInitialSelectedConsumed,
  onSnapshotChange: setSnap,
  onNotify,
  onBuildStarted,
  onPairedLaunch,
  onPairedClose,
  onPairedBuild,
  onJumpToWindows,
  onOpenBuildLog,
  onOpenGitCommit,
  onOpenPath,
  onOpenUrl,
}: AndroidViewProps) {
  const [refreshing, setRefreshing] = useState(false);
  const [search, setSearch] = useState('');
  const [busyAppId, setBusyAppId] = useState<string | null>(null);
  const [switchingSerial, setSwitchingSerial] = useState<string | null>(null);
  const [adhocInstalling, setAdhocInstalling] = useState(false);

  const [selectedAppId, setSelectedAppId] = useState<string | null>(null);
  const [contextMenu, setContextMenu] = useState<AndroidContextMenuState | null>(null);
  const [addOpen, setAddOpen] = useState(false);
  const [wifiOpen, setWifiOpen] = useState(false);

  const [crashLog, setCrashLog] = useState<{
    appName: string;
    snapshot: AndroidLogcatSnapshot;
  } | null>(null);
  const [conflictPrompt, setConflictPrompt] = useState<ConflictPrompt | null>(null);
  const [dangerConfirm, setDangerConfirm] = useState<DangerConfirm | null>(null);

  const inFlightRef = useRef(false);
  const selectionGenRef = useRef(0);
  const hasInitialSnapRef = useRef(snap !== null);

  useEffect(() => {
    if (!initialSelectedAppId) return;
    setSelectedAppId(initialSelectedAppId);
    onInitialSelectedConsumed?.();
  }, [initialSelectedAppId, onInitialSelectedConsumed]);

  const loadSnapshot = useCallback(
    async (rescan = false, silent = false) => {
      if (inFlightRef.current) return;
      inFlightRef.current = true;
      const startGen = selectionGenRef.current;
      if (!silent) setRefreshing(true);
      try {
        // Always let backend use its persisted selected_device_serial as single source of truth.
        const next = await api.getAndroidDashboard(null, rescan);
        // Discard stale poll results if the user switched devices while this poll was in flight.
        if (selectionGenRef.current === startGen) {
          setSnap(next);
        }
      } catch (e) {
        if (!silent) onNotify('error', `刷新 Android 状态失败: ${String(e)}`);
      } finally {
        inFlightRef.current = false;
        if (!silent) setRefreshing(false);
      }
    },
    [onNotify, setSnap],
  );

  useEffect(() => {
    // Already preloaded in App.tsx: refresh silently in background without showing a scanning screen.
    void loadSnapshot(false, hasInitialSnapRef.current);

    let lastFocusRefresh = 0;
    const onFocus = () => {
      const now = Date.now();
      if (now - lastFocusRefresh < 3000) return;
      lastFocusRefresh = now;
      void loadSnapshot(false, true);
    };
    window.addEventListener('focus', onFocus);

    const timer = window.setInterval(() => {
      void loadSnapshot(false, true);
    }, 5000);

    return () => {
      window.removeEventListener('focus', onFocus);
      window.clearInterval(timer);
    };
  }, [loadSnapshot]);

  const loading = snap === null;

  const devices = snap?.devices ?? [];
  const selectedSerial = snap?.selectedSerial ?? null;
  const activeDevice = useMemo(
    () => devices.find((d) => d.serial === selectedSerial) ?? null,
    [devices, selectedSerial],
  );
  const hasOnlineDevice = Boolean(activeDevice && activeDevice.state === 'device');
  const apps = snap?.apps ?? [];

  const filteredApps = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return apps;
    return apps.filter(
      (a) =>
        a.app.name.toLowerCase().includes(q) ||
        a.app.packageName.toLowerCase().includes(q) ||
        (a.gitBuild.branch?.toLowerCase().includes(q) ?? false),
    );
  }, [apps, search]);

  const canReorder = search.trim().length === 0;
  const externalIds = useMemo(() => filteredApps.map((a) => a.app.id), [filteredApps]);
  const appMap = useMemo(() => new Map(filteredApps.map((a) => [a.app.id, a])), [filteredApps]);

  const handleReorder = useCallback(
    async (nextIds: string[]) => {
      const rank = new Map(nextIds.map((id, idx) => [id, idx]));
      setSnap((prev) =>
        prev
          ? {
              ...prev,
              apps: prev.apps
                .slice()
                .sort((a, b) => (rank.get(a.app.id) ?? 9999) - (rank.get(b.app.id) ?? 9999)),
            }
          : prev,
      );
      try {
        const next = await api.reorderAndroidApps(nextIds);
        setSnap(next);
      } catch (e) {
        onNotify('error', `保存排序失败: ${String(e)}`);
      }
    },
    [onNotify],
  );

  const drag = useSortableDrag(externalIds, canReorder, (ids) => void handleReorder(ids));

  const orderedApps = useMemo(() => {
    const list: AndroidAppView[] = [];
    for (const id of drag.orderedIds) {
      const found = appMap.get(id);
      if (found) list.push(found);
    }
    return list;
  }, [drag.orderedIds, appMap]);

  const selectedApp = useMemo(
    () => apps.find((a) => a.app.id === selectedAppId) ?? null,
    [apps, selectedAppId],
  );

  const requireOnlineSerial = (): string | null => {
    if (!hasOnlineDevice || !selectedSerial) {
      onNotify('error', '请先连接并授权一台 Android 真机');
      return null;
    }
    return selectedSerial;
  };

  const handleSelectDevice = async (serial: string) => {
    if (serial === selectedSerial && switchingSerial === null) return;
    const myGen = ++selectionGenRef.current;
    setSwitchingSerial(serial);
    setSnap((prev) => (prev ? { ...prev, selectedSerial: serial } : prev));
    try {
      const next = await api.selectAndroidDevice(serial);
      if (selectionGenRef.current === myGen) {
        setSnap(next);
      }
    } catch (e) {
      if (selectionGenRef.current === myGen) {
        onNotify('error', String(e));
      }
    } finally {
      if (selectionGenRef.current === myGen) {
        setSwitchingSerial(null);
      }
    }
  };

  const handleBuild = async (appId: string, installAfter: boolean) => {
    try {
      const task = await api.startAndroidBuild(appId, installAfter, selectedSerial);
      onBuildStarted(task.taskId, task.appName);
      onNotify('info', `已开始${installAfter ? '编译并安装' : '编译'} ${task.appName}`);
    } catch (e) {
      onNotify('error', String(e));
    }
  };

  const handleMarkUpToDate = async (appId: string) => {
    setBusyAppId(appId);
    try {
      const next = await api.markAndroidAppUpToDate(appId);
      setSnap(next);
      const name = next.apps.find((a) => a.app.id === appId)?.app.name ?? '应用';
      onNotify('success', `已将 ${name} 标记为最新`);
    } catch (e) {
      onNotify('error', String(e));
    } finally {
      setBusyAppId(null);
    }
  };

  const handleInstallExisting = async (appId: string, forceReinstall = false) => {
    const serial = requireOnlineSerial();
    if (!serial) return;
    const item = apps.find((a) => a.app.id === appId);
    setBusyAppId(appId);
    try {
      const res = await api.installAndroidApp(appId, serial, forceReinstall);
      if (res.status === 'signature_conflict') {
        setConflictPrompt({
          kind: 'app',
          appId,
          appName: item?.app.name ?? '应用',
          detail: res.message,
        });
        return;
      }
      onNotify('success', res.launched ? `${res.message}并已启动` : res.message);
    } catch (e) {
      onNotify('error', String(e));
    } finally {
      setBusyAppId(null);
    }
  };

  const handleAdhocInstall = async (apkPathOverride?: string, forceReinstall = false) => {
    const serial = requireOnlineSerial();
    if (!serial) return;
    const apkPath = apkPathOverride ?? (await pickApkFile());
    if (!apkPath) return;

    setAdhocInstalling(true);
    try {
      const res = await api.installAdhocApk(apkPath, serial, forceReinstall);
      if (res.status === 'signature_conflict') {
        setConflictPrompt({ kind: 'adhoc', apkPath, detail: res.message });
        return;
      }
      onNotify('success', res.launched ? `${res.message}并已启动` : res.message);
    } catch (e) {
      onNotify('error', String(e));
    } finally {
      setAdhocInstalling(false);
    }
  };

  const handleLaunch = async (appId: string) => {
    const serial = requireOnlineSerial();
    if (!serial) return;
    setBusyAppId(appId);
    try {
      await api.launchAndroidApp(appId, serial);
      const name = apps.find((a) => a.app.id === appId)?.app.name ?? '应用';
      onNotify('success', `已在真机启动 ${name}`);
    } catch (e) {
      onNotify('error', String(e));
    } finally {
      setBusyAppId(null);
    }
  };

  const handleForceStop = async (appId: string) => {
    const serial = requireOnlineSerial();
    if (!serial) return;
    setBusyAppId(appId);
    try {
      await api.forceStopAndroidApp(appId, serial);
      const name = apps.find((a) => a.app.id === appId)?.app.name ?? '应用';
      onNotify('success', `已强停 ${name}`);
    } catch (e) {
      onNotify('error', String(e));
    } finally {
      setBusyAppId(null);
    }
  };

  const handleCaptureCrashLog = async (item: AndroidAppView) => {
    const serial = requireOnlineSerial();
    if (!serial) return;
    setBusyAppId(item.app.id);
    try {
      const snapshot = await api.captureAndroidCrashLog(item.app.id, serial);
      setCrashLog({ appName: item.app.name, snapshot });
    } catch (e) {
      onNotify('error', String(e));
    } finally {
      setBusyAppId(null);
    }
  };

  const handleConfirmDanger = async () => {
    if (!dangerConfirm) return;
    const current = dangerConfirm;
    setDangerConfirm(null);

    if (current.kind === 'remove') {
      try {
        const next = await api.removeAndroidApp(current.item.app.id);
        setSnap(next);
        if (selectedAppId === current.item.app.id) setSelectedAppId(null);
        onNotify('success', `已移除 ${current.item.app.name}`);
      } catch (e) {
        onNotify('error', String(e));
      }
      return;
    }

    const serial = requireOnlineSerial();
    if (!serial) return;
    setBusyAppId(current.item.app.id);
    try {
      if (current.kind === 'clearData') {
        await api.clearAndroidAppData(current.item.app.id, serial);
        onNotify('success', `已清除 ${current.item.app.name} 的应用数据`);
      } else {
        await api.uninstallAndroidApp(current.item.app.id, serial);
        onNotify('success', `已从真机卸载 ${current.item.app.name}`);
      }
    } catch (e) {
      onNotify('error', String(e));
    } finally {
      setBusyAppId(null);
    }
  };

  const handleSaveApp = async (input: UpdateAndroidAppInput) => {
    try {
      const next = await api.updateAndroidApp(input);
      setSnap(next);
      onNotify('success', `已保存 ${input.name} 的配置`);
    } catch (e) {
      onNotify('error', String(e));
    }
  };

  const handleOpenContextMenu = useCallback((e: MouseEvent, item: AndroidAppView) => {
    setContextMenu({ x: e.clientX, y: e.clientY, item });
  }, []);

  const toGitTarget = (item: AndroidAppView): GitCommitTarget => ({
    id: item.app.id,
    name: item.app.name,
    repoDir: item.app.repoDir,
  });

  return (
    <div className="flex h-full flex-col overflow-hidden">
      {/* Top ADB Device Bar */}
      <div className="shrink-0 space-y-3 px-5 pt-4 pb-1">
        <GlassCard className="flex flex-wrap items-center justify-between gap-2.5 rounded-2xl px-4 py-2.5">
          <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
            <div className="flex items-center gap-2">
              <span
                className={`h-2.5 w-2.5 rounded-full ${
                  hasOnlineDevice
                    ? 'bg-emerald-500 shadow-[0_0_8px_rgba(16,185,129,0.75)]'
                    : devices.length > 0
                      ? 'bg-amber-500'
                      : 'bg-neutral-400/75 dark:bg-neutral-500'
                }`}
              />
              <span className="text-[13px] font-semibold">真机</span>
            </div>

            {devices.length === 0 ? (
              <span className="rounded-full bg-black/[0.05] px-2.5 py-1 text-[12px] text-[#6E7787] dark:bg-white/[0.07] dark:text-[#8E9AB0]">
                {snap && !snap.toolchain.adbOk ? '未找到 adb.exe（请在设置检查 SDK）' : '未连接 ADB 设备'}
              </span>
            ) : (
              <div className="flex flex-wrap items-center gap-1.5">
                {devices.map((dev) => {
                  const selected = dev.serial === selectedSerial;
                  const online = dev.state === 'device';
                  const displayName = dev.deviceName ?? dev.model ?? dev.serial;
                  const tooltipText =
                    dev.model && dev.deviceName && dev.model !== dev.deviceName
                      ? `${dev.model} · ${dev.serial}`
                      : dev.serial;
                  return (
                    <button
                      key={dev.serial}
                      type="button"
                      onClick={() => void handleSelectDevice(dev.serial)}
                      data-tooltip={tooltipText}
                      className={`inline-flex cursor-pointer items-center gap-1.5 rounded-full border px-3 py-1 text-[12px] transition ${
                        selected
                          ? 'border-[#007AFF]/45 bg-[#007AFF]/14 font-medium text-[#007AFF] dark:text-[#5AC8FA]'
                          : 'border-black/[0.08] bg-white/60 text-[#4E5969] hover:bg-white/85 dark:border-white/[0.1] dark:bg-white/[0.06] dark:text-[#B5C0D0]'
                      }`}
                    >
                      {switchingSerial === dev.serial ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : dev.transport === 'wifi' ? (
                        <Wifi className="h-3.5 w-3.5" />
                      ) : (
                        <Usb className="h-3.5 w-3.5" />
                      )}
                      <span>{displayName}</span>
                      {dev.androidVersion && (
                        <span className="text-[11px] opacity-75">Android {dev.androidVersion}</span>
                      )}
                      {dev.batteryLevel !== null && (
                        <span className="inline-flex items-center gap-0.5 text-[11px] tabular-nums opacity-75">
                          <Battery className="h-3 w-3" />
                          {dev.batteryLevel}%
                        </span>
                      )}
                      {!online && (
                        <span className="rounded bg-amber-500/20 px-1 text-[10px] text-amber-700 dark:text-amber-300">
                          {dev.state}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            <GlassButton
              size="sm"
              disabled={refreshing}
              onClick={() => void loadSnapshot(true, false)}
              data-tooltip="刷新设备与项目状态"
              className="w-8 px-0!"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} />
            </GlassButton>
            <GlassButton
              size="sm"
              onClick={() => setWifiOpen(true)}
              icon={<Wifi />}
              iconPosition="start"
              className="px-3!"
            >
              无线调试
            </GlassButton>
            <GlassButton
              size="sm"
              disabled={!hasOnlineDevice || adhocInstalling}
              onClick={() => void handleAdhocInstall()}
              icon={adhocInstalling ? <Loader2 className="animate-spin" /> : <Download />}
              iconPosition="start"
              className="px-3!"
            >
              临时装 APK
            </GlassButton>
            <GlassButton
              size="sm"
              material="tinted"
              onClick={() => setAddOpen(true)}
              icon={<Plus />}
              iconPosition="start"
              className="bg-[#007AFF] px-3! text-white"
            >
              添加
            </GlassButton>
          </div>
        </GlassCard>

        {/* Section header + search */}
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <h2 className="text-[17px] font-semibold tracking-tight">Android 应用</h2>
            <span className="rounded-full bg-black/[0.06] px-2 py-0.5 text-[11px] text-[#636C7A] tabular-nums dark:bg-white/[0.1] dark:text-[#98A4B8]">
              {filteredApps.length}
            </span>
          </div>

          <div className="w-60">
            <GlassInput
              size="sm"
              value={search}
              onValueChange={setSearch}
              placeholder="搜索应用或包名…"
              start={<Search className="h-3.5 w-3.5 opacity-60" />}
              clearable
            />
          </div>
        </div>
      </div>

      {/* Scrollable Grid */}
      <div className="flex-1 overflow-x-hidden overflow-y-auto px-5 pt-3 pb-6">
        {loading ? (
          <div className="flex h-48 items-center justify-center gap-2 text-[13px] text-[#7D8796]">
            <Loader2 className="h-4 w-4 animate-spin" />
            <span>正在扫描 Android 项目与 ADB 设备…</span>
          </div>
        ) : orderedApps.length === 0 ? (
          <div className="flex h-56 flex-col items-center justify-center gap-3 text-[13px] text-[#7D8796]">
            <Smartphone className="h-9 w-9 opacity-35" />
            <span>{search ? '未找到匹配的 Android 应用' : '尚未发现 Android 应用'}</span>
            {!search && (
              <div className="flex items-center gap-2">
                <GlassButton size="sm" onClick={() => void loadSnapshot(true, false)} className="px-3!">
                  重扫工作区
                </GlassButton>
                <GlassButton
                  size="sm"
                  material="tinted"
                  onClick={() => setAddOpen(true)}
                  className="bg-[#007AFF] px-3.5! text-white"
                >
                  手动添加
                </GlassButton>
              </div>
            )}
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 xl:grid-cols-3">
            {orderedApps.map((item) => {
              const id = item.app.id;
              const isDraggingThis = drag.activeId === id;
              const isSettlingThis = drag.settlingId === id;
              return (
                <div
                  key={id}
                  ref={drag.registerItem(id)}
                  onPointerDown={(e) => drag.handlePointerDown(id, e)}
                  className={
                    isDraggingThis
                      ? 'relative z-30 will-change-transform'
                      : isSettlingThis
                        ? 'relative z-20 will-change-transform'
                        : 'relative'
                  }
                >
                  <AndroidAppCard
                    item={item}
                    pairedWindows={winByAndroidId.get(id) ?? null}
                    hasOnlineDevice={hasOnlineDevice}
                    busyAction={busyAppId === id}
                    draggable={canReorder}
                    isDragging={isDraggingThis}
                    onSelect={() => {
                      if (!drag.shouldSuppressClick()) setSelectedAppId(id);
                    }}
                    onOpenContextMenu={handleOpenContextMenu}
                    onBuildAndInstall={() => void handleBuild(id, true)}
                    onBuildOnly={() => void handleBuild(id, false)}
                    onInstallExisting={() => void handleInstallExisting(id, false)}
                    onLaunch={() => void handleLaunch(id)}
                    onForceStop={() => void handleForceStop(id)}
                    onOpenGitCommit={() => onOpenGitCommit(toGitTarget(item))}
                    onOpenBuildLog={onOpenBuildLog}
                    onJumpToWindows={onJumpToWindows}
                  />
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Overlays */}
      <AndroidContextMenu
        menu={contextMenu}
        pairedWindows={contextMenu ? (winByAndroidId.get(contextMenu.item.app.id) ?? null) : null}
        hasOnlineDevice={hasOnlineDevice}
        onClose={() => setContextMenu(null)}
        onBuildAndInstall={(id) => void handleBuild(id, true)}
        onBuildOnly={(id) => void handleBuild(id, false)}
        onMarkUpToDate={(id) => void handleMarkUpToDate(id)}
        onInstallExisting={(id) => void handleInstallExisting(id, false)}
        onLaunch={(id) => void handleLaunch(id)}
        onForceStop={(id) => void handleForceStop(id)}
        onPairedLaunch={onPairedLaunch}
        onPairedClose={onPairedClose}
        onPairedBuild={onPairedBuild}
        onJumpToWindows={onJumpToWindows}
        onCaptureCrashLog={(item) => void handleCaptureCrashLog(item)}
        onClearData={(item) => setDangerConfirm({ kind: 'clearData', item })}
        onUninstall={(item) => setDangerConfirm({ kind: 'uninstall', item })}
        onOpenGitCommit={(item) => onOpenGitCommit(toGitTarget(item))}
        onOpenPath={onOpenPath}
        onOpenUrl={onOpenUrl}
        onInspect={setSelectedAppId}
        onRemove={(item) => setDangerConfirm({ kind: 'remove', item })}
      />

      <AndroidDetailDrawer
        item={selectedApp}
        pairedWindows={selectedApp ? (winByAndroidId.get(selectedApp.app.id) ?? null) : null}
        hasOnlineDevice={hasOnlineDevice}
        onClose={() => setSelectedAppId(null)}
        onBuildAndInstall={(id) => void handleBuild(id, true)}
        onBuildOnly={(id) => void handleBuild(id, false)}
        onMarkUpToDate={(id) => void handleMarkUpToDate(id)}
        onInstallExisting={(id) => void handleInstallExisting(id, false)}
        onLaunch={(id) => void handleLaunch(id)}
        onForceStop={(id) => void handleForceStop(id)}
        onPairedLaunch={onPairedLaunch}
        onPairedClose={onPairedClose}
        onPairedBuild={onPairedBuild}
        onJumpToWindows={onJumpToWindows}
        onCaptureCrashLog={(item) => void handleCaptureCrashLog(item)}
        onClearData={(item) => setDangerConfirm({ kind: 'clearData', item })}
        onUninstall={(item) => setDangerConfirm({ kind: 'uninstall', item })}
        onOpenGitCommit={(item) => onOpenGitCommit(toGitTarget(item))}
        onSaveApp={handleSaveApp}
        onRemoveApp={(item) => setDangerConfirm({ kind: 'remove', item })}
        onOpenPath={onOpenPath}
        onOpenUrl={onOpenUrl}
      />

      <AddAndroidDialog
        open={addOpen}
        onOpenChange={setAddOpen}
        onAddProject={async (projectDir, name) => {
          const next = await api.addAndroidProject({ projectDir, name });
          setSnap(next);
          onNotify('success', '已添加 Android 源码项目');
        }}
        onAddApk={async (apkPath, name, packageName) => {
          const next = await api.addAndroidApk({ apkPath, name, packageName });
          setSnap(next);
          onNotify('success', '已添加本地 APK');
        }}
      />

      <WifiAdbDialog
        open={wifiOpen}
        devices={devices}
        recentDevices={snap?.recentWifiDevices ?? []}
        onOpenChange={setWifiOpen}
        onConnect={async (ep) => {
          selectionGenRef.current += 1;
          const next = await api.adbConnectWifi(ep);
          setSnap(next);
          const connected = next.devices.find(
            (d) => d.serial === next.selectedSerial || d.serial === ep,
          );
          const label = connected?.deviceName ?? connected?.model;
          onNotify(
            'success',
            label
              ? `已连接 ${label} (${connected?.serial ?? ep})`
              : `已连接无线设备 ${connected?.serial ?? ep}`,
          );
        }}
        onPair={(ep, code) => api.adbPairWifi(ep, code)}
        onDisconnect={async (ep) => {
          const prevDev = devices.find((d) => d.serial === ep);
          const label = prevDev?.deviceName ?? prevDev?.model;
          selectionGenRef.current += 1;
          const next = await api.adbDisconnectWifi(ep);
          setSnap(next);
          onNotify('info', label ? `已断开 ${label} (${ep})` : `已断开 ${ep}`);
        }}
        onEnableUsbWifi={async (usbSerial) => {
          selectionGenRef.current += 1;
          const next = await api.adbEnableUsbWifi(usbSerial);
          setSnap(next);
          const connected = next.devices.find((d) => d.serial === next.selectedSerial);
          const label = connected?.deviceName ?? connected?.model;
          onNotify(
            'success',
            label
              ? `已切换 ${label} 为无线调试 (${next.selectedSerial ?? '5555'})`
              : `已切换为无线调试 (${next.selectedSerial ?? '5555'})`,
          );
        }}
        onRemoveRecent={async (endpoints) => {
          const updated = await api.removeRecentWifiDevices(endpoints);
          setSnap((prev) => (prev ? { ...prev, recentWifiDevices: updated } : prev));
        }}
      />

      <AndroidCrashLogDialog
        snapshot={crashLog?.snapshot ?? null}
        appName={crashLog?.appName ?? ''}
        onClose={() => setCrashLog(null)}
      />

      {/* Signature conflict confirmation dialog */}
      <GlassDialog
        alert
        open={Boolean(conflictPrompt)}
        onOpenChange={(o) => !o && setConflictPrompt(null)}
      >
        <GlassDialogContent className="w-[430px] max-w-[92vw]">
          <GlassDialogTitle className="flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 text-amber-500" />
            <span>签名不一致或版本降级</span>
          </GlassDialogTitle>
          <GlassDialogDescription>
            手机上已装版本与当前 APK 签名不兼容，无法直接覆盖。是否先卸载旧版再重新安装？（将清除该应用在手机上的本地数据）
          </GlassDialogDescription>
          {conflictPrompt?.detail && (
            <div className="font-mono-code mt-2 max-h-20 overflow-y-auto rounded-xl bg-black/[0.05] px-2.5 py-1.5 text-[11px] text-[#6E7787] dark:bg-white/[0.06] dark:text-[#98A4B8]">
              {conflictPrompt.detail}
            </div>
          )}
          <GlassDialogFooter className="mt-4">
            <GlassButton size="sm" onClick={() => setConflictPrompt(null)}>
              取消
            </GlassButton>
            <GlassButton
              size="sm"
              material="tinted"
              className="bg-rose-600 px-4! text-white"
              onClick={() => {
                const target = conflictPrompt;
                setConflictPrompt(null);
                if (!target) return;
                if (target.kind === 'app') {
                  void handleInstallExisting(target.appId, true);
                } else {
                  void handleAdhocInstall(target.apkPath, true);
                }
              }}
            >
              卸载旧版并重装
            </GlassButton>
          </GlassDialogFooter>
        </GlassDialogContent>
      </GlassDialog>

      {/* Clear data / Uninstall / Remove confirmation */}
      <GlassDialog
        alert
        open={Boolean(dangerConfirm)}
        onOpenChange={(o) => !o && setDangerConfirm(null)}
      >
        <GlassDialogContent className="w-[410px] max-w-[92vw]">
          <GlassDialogTitle>
            {dangerConfirm?.kind === 'clearData'
              ? '清除应用数据'
              : dangerConfirm?.kind === 'uninstall'
                ? '从真机卸载应用'
                : '从列表移除'}
          </GlassDialogTitle>
          <GlassDialogDescription>
            {dangerConfirm?.kind === 'clearData'
              ? `确定清除真机上「${dangerConfirm.item.app.name}」的全部本地数据与登录状态？`
              : dangerConfirm?.kind === 'uninstall'
                ? `确定从当前真机卸载「${dangerConfirm.item.app.name}」(${dangerConfirm.item.app.packageName})？`
                : `确定从列表移除「${dangerConfirm?.item.app.name ?? ''}」？不会删除硬盘源码或 APK。`}
          </GlassDialogDescription>
          <GlassDialogFooter className="mt-4">
            <GlassButton size="sm" onClick={() => setDangerConfirm(null)}>
              取消
            </GlassButton>
            <GlassButton
              size="sm"
              material="tinted"
              className="bg-rose-600 px-4! text-white"
              onClick={() => void handleConfirmDanger()}
            >
              确认执行
            </GlassButton>
          </GlassDialogFooter>
        </GlassDialogContent>
      </GlassDialog>
    </div>
  );
}
