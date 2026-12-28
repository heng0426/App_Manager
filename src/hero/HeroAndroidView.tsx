import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type Dispatch,
  type MouseEvent,
  type SetStateAction,
} from 'react';
import {
  ArrowUpRight,
  Battery,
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
  LayoutGrid,
  List,
  Loader2,
  Monitor,
  MoreHorizontal,
  Play,
  Plus,
  Power,
  RefreshCw,
  Save,
  Settings2,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
  Square,
  Trash2,
  Unplug,
  Usb,
  Wifi,
  X,
  XCircle,
} from 'lucide-react';
import {
  Button,
  Card,
  Chip,
  Input,
  Label,
  Meter,
  SearchField,
  Separator,
  Surface,
  Tabs,
  TextField,
  Tooltip,
} from '@heroui/react';
import {
  HeroAddAndroidDialog,
  HeroAndroidCrashLogDialog,
  HeroWifiAdbDialog,
} from '@/hero/HeroAndroidDialogs';
import { HeroConfirmDialog } from '@/hero/HeroDialogs';
import {
  HeroContextMenu,
  androidSyncHeroMeta,
  buildSyncHeroMeta,
  runStateHeroMeta,
  type HeroMenuEntry,
} from '@/hero/HeroShared';
import { useSortableDrag } from '@/hooks/useSortableDrag';
import { api, pickApkFile } from '@/lib/api';
import { formatBytes, formatTimestamp } from '@/lib/format';
import type {
  AndroidAppView,
  AndroidBuildVariant,
  AndroidDashboardSnapshot,
  AndroidLogcatSnapshot,
  GitCommitTarget,
  ManagedAppView,
  UpdateAndroidAppInput,
} from '@/types';

interface HeroAndroidViewProps {
  snapshot: AndroidDashboardSnapshot | null;
  winByAndroidId: Map<string, ManagedAppView>;
  initialSelectedAppId?: string | null;
  onInitialSelectedConsumed?: () => void;
  viewMode: 'grid' | 'list';
  onViewModeChange: (mode: 'grid' | 'list') => void;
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

export function HeroAndroidView({
  snapshot: snap,
  winByAndroidId,
  initialSelectedAppId = null,
  onInitialSelectedConsumed,
  viewMode,
  onViewModeChange,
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
}: HeroAndroidViewProps) {
  const [refreshing, setRefreshing] = useState(false);
  const [search, setSearch] = useState('');
  const [busyAppId, setBusyAppId] = useState<string | null>(null);
  const [switchingSerial, setSwitchingSerial] = useState<string | null>(null);
  const [adhocInstalling, setAdhocInstalling] = useState(false);
  const [selectedAppId, setSelectedAppId] = useState<string | null>(null);
  const [contextMenu, setContextMenu] = useState<{ x: number; y: number; item: AndroidAppView } | null>(
    null,
  );
  const [addOpen, setAddOpen] = useState(false);
  const [wifiOpen, setWifiOpen] = useState(false);
  const [crashLog, setCrashLog] = useState<{ appName: string; snapshot: AndroidLogcatSnapshot } | null>(
    null,
  );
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
        const next = await api.getAndroidDashboard(null, rescan);
        if (selectionGenRef.current === startGen) setSnap(next);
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
    void loadSnapshot(false, hasInitialSnapRef.current);
    let lastFocusRefresh = 0;
    const onFocus = () => {
      const now = Date.now();
      if (now - lastFocusRefresh < 3000) return;
      lastFocusRefresh = now;
      void loadSnapshot(false, true);
    };
    window.addEventListener('focus', onFocus);
    const timer = window.setInterval(() => void loadSnapshot(false, true), 5000);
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
    [onNotify, setSnap],
  );

  const drag = useSortableDrag(externalIds, canReorder, (ids) => void handleReorder(ids));
  const orderedApps = useMemo(
    () => drag.orderedIds.map((id) => appMap.get(id)).filter((x): x is AndroidAppView => Boolean(x)),
    [drag.orderedIds, appMap],
  );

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
      if (selectionGenRef.current === myGen) setSnap(next);
    } catch (e) {
      if (selectionGenRef.current === myGen) onNotify('error', String(e));
    } finally {
      if (selectionGenRef.current === myGen) setSwitchingSerial(null);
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
        setConflictPrompt({ kind: 'app', appId, appName: item?.app.name ?? '应用', detail: res.message });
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

  const toGitTarget = (item: AndroidAppView): GitCommitTarget => ({
    id: item.app.id,
    name: item.app.name,
    repoDir: item.app.repoDir,
  });

  const openContextMenu = useCallback((e: MouseEvent, item: AndroidAppView) => {
    e.preventDefault();
    e.stopPropagation();
    setContextMenu({ x: e.clientX, y: e.clientY, item });
  }, []);

  const menuEntries = useMemo<HeroMenuEntry[]>(() => {
    if (!contextMenu) return [];
    const { item } = contextMenu;
    const { app, gitBuild, deviceState } = item;
    const hasProject = Boolean(app.projectDir);
    const installed = Boolean(deviceState?.installed);
    const hasApk = Boolean(
      gitBuild.effectiveApkPath &&
        (gitBuild.builtApkExists || gitBuild.archivedApkExists || app.sourceKind === 'manualApk'),
    );
    const peer = winByAndroidId.get(app.id) ?? null;
    const list: HeroMenuEntry[] = [];

    if (hasOnlineDevice && installed) {
      list.push(
        { kind: 'item', id: 'launch', label: '在真机打开', icon: <Play />, onAction: () => void handleLaunch(app.id) },
        { kind: 'item', id: 'stop', label: '强制停止', icon: <Square />, onAction: () => void handleForceStop(app.id) },
      );
    }
    if (hasProject) {
      if (hasOnlineDevice) {
        list.push({
          kind: 'item',
          id: 'build-install',
          label: '编译并安装',
          icon: <Hammer />,
          disabled: item.isBuilding,
          onAction: () => void handleBuild(app.id, true),
        });
      }
      list.push({
        kind: 'item',
        id: 'build-only',
        label: '仅编译并归档 APK',
        icon: <Hammer />,
        disabled: item.isBuilding,
        onAction: () => void handleBuild(app.id, false),
      });
      if (gitBuild.hasRepo && gitBuild.syncState === 'buildBehind') {
        list.push({
          kind: 'item',
          id: 'uptodate',
          label: '标记为最新',
          icon: <CheckCircle2 />,
          disabled: item.isBuilding,
          onAction: () => void handleMarkUpToDate(app.id),
        });
      }
    }
    if (hasOnlineDevice && hasApk) {
      list.push({
        kind: 'item',
        id: 'install',
        label: installed ? '覆盖安装现有 APK' : '安装现有 APK',
        icon: <Download />,
        onAction: () => void handleInstallExisting(app.id, false),
      });
    }
    if (hasOnlineDevice && installed) {
      list.push(
        { kind: 'divider', id: 'div-dev' },
        { kind: 'item', id: 'crash', label: '抓取最近崩溃日志', icon: <Bug />, onAction: () => void handleCaptureCrashLog(item) },
        { kind: 'item', id: 'clear', label: '清除应用数据', icon: <Eraser />, onAction: () => setDangerConfirm({ kind: 'clearData', item }) },
        { kind: 'item', id: 'uninstall', label: '从真机卸载', icon: <Unplug />, danger: true, onAction: () => setDangerConfirm({ kind: 'uninstall', item }) },
      );
    }
    if (peer) {
      list.push({ kind: 'divider', id: 'div-peer' });
      if (hasOnlineDevice && installed) {
        list.push({
          kind: 'item',
          id: 'paired-launch',
          label: '双端联启 (PC + 手机)',
          icon: <Play />,
          onAction: () => onPairedLaunch(peer.app.id, app.id),
        });
      }
      if (hasOnlineDevice && (peer.runtime.state !== 'stopped' || Boolean(deviceState?.running))) {
        list.push({
          kind: 'item',
          id: 'paired-close',
          label: '双端关闭',
          icon: <Power />,
          onAction: () => onPairedClose(peer.app.id, app.id),
        });
      }
      if (hasProject && peer.gitBuild.hasRepo) {
        list.push({
          kind: 'item',
          id: 'paired-build',
          label: '双端重编部署',
          icon: <Hammer />,
          disabled: item.isBuilding || peer.isBuilding,
          onAction: () => onPairedBuild(peer.app.id, app.id),
        });
      }
      list.push({
        kind: 'item',
        id: 'jump-win',
        label: '查看关联 Windows 端',
        icon: <Monitor />,
        trailing: <ArrowUpRight className="size-3.5" />,
        onAction: () => onJumpToWindows(peer.app.id),
      });
    }
    if (gitBuild.hasRepo || gitBuild.effectiveApkPath || app.repoDir) {
      list.push({ kind: 'divider', id: 'div-path' });
      if (gitBuild.hasRepo && gitBuild.dirtyCount > 0) {
        list.push({
          kind: 'item',
          id: 'commit',
          label: `提交改动 (${gitBuild.dirtyCount})`,
          icon: <GitCommitHorizontal />,
          onAction: () => onOpenGitCommit(toGitTarget(item)),
        });
      }
      if (gitBuild.effectiveApkPath) {
        list.push({
          kind: 'item',
          id: 'open-apk',
          label: '定位 APK 文件',
          icon: <FolderOpen />,
          onAction: () => onOpenPath(gitBuild.effectiveApkPath!),
        });
      }
      if (app.repoDir) {
        list.push({
          kind: 'item',
          id: 'open-repo',
          label: '打开源码仓库目录',
          icon: <FolderCode />,
          onAction: () => onOpenPath(app.repoDir!),
        });
      }
      if (gitBuild.remoteUrl) {
        list.push({
          kind: 'item',
          id: 'open-url',
          label: '打开 GitHub 仓库',
          icon: <ExternalLink />,
          onAction: () => onOpenUrl(gitBuild.remoteUrl!),
        });
      }
    }
    list.push(
      { kind: 'divider', id: 'div-end' },
      { kind: 'item', id: 'inspect', label: '检视与配置', icon: <Settings2 />, onAction: () => setSelectedAppId(app.id) },
      { kind: 'item', id: 'remove', label: '从列表移除', icon: <Trash2 />, danger: true, onAction: () => setDangerConfirm({ kind: 'remove', item }) },
    );
    return list;
  }, [contextMenu, hasOnlineDevice, winByAndroidId]);

  return (
    <div className="flex h-full w-full gap-4 overflow-hidden">
      {/* Left Primary Pane: ADB Device Strip + Android App Console */}
      <Card className="flex min-w-0 flex-1 flex-col overflow-hidden p-0">
        <div className="shrink-0 space-y-3 border-b border-separator px-4 py-3.5">
          {/* Active Hardware Device Strip */}
          <Surface variant="secondary" className="flex min-h-10 flex-wrap items-center justify-between gap-2 rounded-xl px-3 py-2">
            <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
              <div className="flex shrink-0 items-center gap-1.5 text-xs font-semibold text-foreground">
                <span
                  className={`size-2 rounded-full ${
                    hasOnlineDevice ? 'bg-success' : devices.length > 0 ? 'bg-warning' : 'bg-muted/45'
                  }`}
                />
                <span>ADB 真机</span>
              </div>

              {devices.length === 0 ? (
                <span className="text-xs text-muted">
                  {snap && !snap.toolchain.adbOk
                    ? '未找到 adb.exe（请在设置检查 Android SDK）'
                    : '未检测到在线设备，支持 USB 或无线调试'}
                </span>
              ) : (
                <div className="flex flex-wrap items-center gap-1.5">
                  {devices.map((dev) => {
                    const selected = dev.serial === selectedSerial;
                    const online = dev.state === 'device';
                    const displayName = dev.deviceName ?? dev.model ?? dev.serial;
                    return (
                      <Tooltip key={dev.serial}>
                        <Tooltip.Trigger
                          onClick={() => void handleSelectDevice(dev.serial)}
                          className={`inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-full border px-2.5 text-xs font-medium whitespace-nowrap transition-colors ${
                            selected
                              ? 'border-accent/45 bg-accent-soft text-accent'
                              : 'border-border bg-surface text-foreground/80 hover:bg-surface-tertiary/75'
                          }`}
                        >
                          {switchingSerial === dev.serial ? (
                            <Loader2 className="size-3.5 animate-spin" />
                          ) : dev.transport === 'wifi' ? (
                            <Wifi className="size-3.5" />
                          ) : (
                            <Usb className="size-3.5" />
                          )}
                          <span>{displayName}</span>
                          {dev.androidVersion && (
                            <span className="font-mono text-[10.5px] opacity-75">A{dev.androidVersion}</span>
                          )}
                          {dev.batteryLevel !== null && (
                            <span className="inline-flex items-center gap-0.5 font-mono text-[10.5px] tabular-nums opacity-75">
                              <Battery className="size-3" />
                              {dev.batteryLevel}%
                            </span>
                          )}
                          {!online && (
                            <Chip size="sm" variant="soft" color="warning">
                              {dev.state}
                            </Chip>
                          )}
                        </Tooltip.Trigger>
                        <Tooltip.Content>
                          {dev.model ? `${dev.model} · ` : ''}
                          {dev.serial}
                        </Tooltip.Content>
                      </Tooltip>
                    );
                  })}
                </div>
              )}
            </div>

            <div className="flex shrink-0 items-center gap-1.5">
              <Tooltip>
                <Button
                  isIconOnly
                  size="sm"
                  variant="secondary"
                  isDisabled={refreshing}
                  aria-label="刷新设备与项目"
                  onPress={() => void loadSnapshot(true, false)}
                  className="size-7 min-w-7 [&_svg]:size-3.5"
                >
                  <RefreshCw className={refreshing ? 'animate-spin' : undefined} />
                </Button>
                <Tooltip.Content>刷新设备与项目状态</Tooltip.Content>
              </Tooltip>
              <Button
                size="sm"
                variant="secondary"
                onPress={() => setWifiOpen(true)}
                className="h-7 px-2.5 text-xs [&_svg]:size-3.5"
              >
                <Wifi />
                无线调试
              </Button>
            </div>
          </Surface>

          {/* Search & Global Actions */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <SearchField
              variant="secondary"
              aria-label="搜索 Android 应用"
              value={search}
              onChange={setSearch}
              className="w-full max-w-[260px]"
            >
              <SearchField.Group className="h-8.5">
                <SearchField.SearchIcon />
                <SearchField.Input placeholder="搜索应用、包名或分支..." className="text-xs" />
                <SearchField.ClearButton />
              </SearchField.Group>
            </SearchField>

            <div className="flex shrink-0 items-center gap-2">
              <Tabs
                selectedKey={viewMode}
                onSelectionChange={(k) => {
                  if (k === 'list' || k === 'grid') onViewModeChange(k);
                }}
                className="w-auto"
              >
                <Tabs.ListContainer>
                  <Tabs.List aria-label="视图模式" className="p-0.5">
                    <Tabs.Tab id="list" className="h-7 px-2.5 text-xs">
                      <List className="size-3.5" />
                      <Tabs.Indicator />
                    </Tabs.Tab>
                    <Tabs.Tab id="grid" className="h-7 px-2.5 text-xs">
                      <LayoutGrid className="size-3.5" />
                      <Tabs.Indicator />
                    </Tabs.Tab>
                  </Tabs.List>
                </Tabs.ListContainer>
              </Tabs>

              <Button
                size="sm"
                variant="secondary"
                isDisabled={!hasOnlineDevice || adhocInstalling}
                onPress={() => void handleAdhocInstall()}
                className="[&_svg]:size-3.5"
              >
                {adhocInstalling ? <Loader2 className="animate-spin" /> : <Download />}
                临时装 APK
              </Button>
              <Button
                size="sm"
                variant="primary"
                onPress={() => setAddOpen(true)}
                className="[&_svg]:size-3.5"
              >
                <Plus />
                添加应用
              </Button>
            </div>
          </div>
        </div>

        {/* Scrollable Android App Rows */}
        <div className="scroll-stable min-h-0 flex-1 overflow-x-hidden overflow-y-auto">
          {loading ? (
            <div className="flex h-full items-center justify-center gap-2 text-xs text-muted">
              <Loader2 className="size-4 animate-spin" />
              <span>正在扫描 Android 项目与 ADB 设备…</span>
            </div>
          ) : orderedApps.length === 0 ? (
            <div className="flex h-full items-center justify-center p-6">
              <Surface
                variant="secondary"
                className="flex flex-col items-center gap-2.5 rounded-2xl border border-dashed border-border px-10 py-10 text-center"
              >
                <Smartphone className="size-7 text-muted" />
                <div className="text-[13.5px] font-medium text-foreground">
                  {search ? '未找到匹配的 Android 应用' : '尚未发现 Android 应用'}
                </div>
                {!search && (
                  <div className="mt-1 flex items-center gap-2">
                    <Button size="sm" variant="secondary" onPress={() => void loadSnapshot(true, false)}>
                      重扫工作区
                    </Button>
                    <Button size="sm" variant="primary" onPress={() => setAddOpen(true)}>
                      手动添加
                    </Button>
                  </div>
                )}
              </Surface>
            </div>
          ) : viewMode === 'list' ? (
            <div className="divide-y divide-separator pb-3">
              {orderedApps.map((item) => {
                const { app, iconDataUrl, gitBuild, deviceState, isBuilding } = item;
                const sync = androidSyncHeroMeta(gitBuild.syncState);
                const peer = winByAndroidId.get(app.id) ?? null;
                const isManualApk = app.sourceKind === 'manualApk';
                const hasProject = Boolean(app.projectDir);
                const installed = Boolean(deviceState?.installed);
                const running = Boolean(deviceState?.running);
                const hasApk = Boolean(
                  gitBuild.effectiveApkPath &&
                    (gitBuild.builtApkExists || gitBuild.archivedApkExists || isManualApk),
                );
                const needsBuild =
                  gitBuild.syncState === 'notBuilt' || gitBuild.syncState === 'buildBehind';
                const needsInstall =
                  hasOnlineDevice &&
                  (gitBuild.syncState === 'notInstalled' || gitBuild.syncState === 'deviceOutdated');
                const selected = selectedAppId === app.id;
                const isDragging = drag.activeId === app.id;
                const isElevated = isDragging || drag.settlingId === app.id;
                const busy = busyAppId === app.id;
                const dotClass = running ? 'bg-success' : installed ? 'bg-accent' : 'bg-muted/45';

                return (
                  <div
                    key={app.id}
                    ref={drag.registerItem(app.id)}
                    onPointerDown={(e) => drag.handlePointerDown(app.id, e)}
                    onClick={() => {
                      if (!drag.shouldSuppressClick()) setSelectedAppId(app.id);
                    }}
                    onContextMenu={(e) => openContextMenu(e, item)}
                    className={`group relative flex items-center gap-3 px-4 py-2.5 transition-colors select-none will-change-transform ${
                      isElevated ? 'z-30' : 'z-0'
                    } ${
                      isDragging
                        ? 'cursor-grabbing rounded-xl bg-surface shadow-lg ring-2 ring-accent/50'
                        : selected
                          ? 'bg-accent-soft/55'
                          : canReorder
                            ? 'cursor-grab hover:bg-surface-secondary/70'
                            : 'cursor-pointer hover:bg-surface-secondary/70'
                    }`}
                  >
                    {selected && (
                      <span className="absolute top-2 bottom-2 left-0 w-[3px] rounded-r-full bg-accent" />
                    )}

                    <div className="relative flex size-9 shrink-0 items-center justify-center rounded-xl bg-surface-secondary">
                      {iconDataUrl ? (
                        <img
                          src={iconDataUrl}
                          alt={app.name}
                          className="size-6 rounded-lg object-contain"
                          draggable={false}
                        />
                      ) : (
                        <Smartphone className="size-4.5 text-success" />
                      )}
                      <span
                        className={`absolute -right-0.5 -bottom-0.5 size-2.5 rounded-full ring-2 ring-surface ${dotClass}`}
                      />
                    </div>

                    <div className="min-w-0 flex-1">
                      <div className="flex h-6 min-w-0 flex-nowrap items-center gap-1.5 overflow-hidden whitespace-nowrap">
                        <span className="min-w-0 truncate text-[13.5px] font-medium text-foreground">
                          {app.name}
                        </span>
                        {gitBuild.versionName && (
                          <span className="shrink-0 font-mono text-[11px] text-muted tabular-nums">
                            v{gitBuild.versionName}
                          </span>
                        )}
                        {!isManualApk && (
                          <Chip
                            size="sm"
                            variant="soft"
                            color={app.buildVariant === 'release' ? 'success' : 'default'}
                            className="shrink-0 uppercase"
                          >
                            {app.buildVariant}
                          </Chip>
                        )}
                        <Chip size="sm" variant="soft" color={sync.color} className="shrink-0">
                          {sync.label}
                        </Chip>
                        {gitBuild.hasRepo && gitBuild.dirtyCount > 0 && (
                          <Tooltip>
                            <Tooltip.Trigger
                              onClick={(e) => {
                                e.stopPropagation();
                                onOpenGitCommit(toGitTarget(item));
                              }}
                              className="shrink-0 cursor-pointer"
                            >
                              <Chip size="sm" variant="soft" color="warning" className="gap-1 font-mono tabular-nums">
                                <GitCommitHorizontal className="size-2.5" />
                                +{gitBuild.dirtyCount}
                              </Chip>
                            </Tooltip.Trigger>
                            <Tooltip.Content>有 {gitBuild.dirtyCount} 处未提交改动</Tooltip.Content>
                          </Tooltip>
                        )}
                      </div>

                      <div className="flex h-4.5 min-w-0 flex-nowrap items-center gap-2 overflow-hidden whitespace-nowrap text-[11.5px] text-muted">
                        <span className="min-w-0 truncate font-mono text-[11px]">{app.packageName}</span>
                        {installed && deviceState?.versionName && (
                          <span className="shrink-0 font-mono text-foreground/75 tabular-nums">
                            真机 v{deviceState.versionName}
                          </span>
                        )}
                        {peer && (
                          <Tooltip>
                            <Tooltip.Trigger
                              onClick={(e) => {
                                e.stopPropagation();
                                onJumpToWindows(peer.app.id);
                              }}
                              className="inline-flex shrink-0 cursor-pointer items-center gap-1 text-accent hover:underline"
                            >
                              <Monitor className="size-3" />
                              <span>Windows</span>
                            </Tooltip.Trigger>
                            <Tooltip.Content>切换到关联 Windows 端 ({peer.app.name})</Tooltip.Content>
                          </Tooltip>
                        )}
                      </div>
                    </div>

                    {/* Right Primary Quick Action */}
                    <div
                      className="flex shrink-0 items-center gap-1.5"
                      onClick={(e) => e.stopPropagation()}
                    >
                      {isBuilding ? (
                        <Button size="sm" variant="secondary" onPress={onOpenBuildLog} className="h-7 px-2.5 text-xs [&_svg]:size-3">
                          <Loader2 className="animate-spin text-accent" />
                          构建中
                        </Button>
                      ) : needsBuild && hasProject ? (
                        <Button
                          size="sm"
                          variant="secondary"
                          isDisabled={busy}
                          onPress={() => void handleBuild(app.id, hasOnlineDevice)}
                          className="h-7 px-2.5 text-xs [&_svg]:size-3"
                        >
                          <Hammer />
                          {hasOnlineDevice ? '编译装机' : '编译 APK'}
                        </Button>
                      ) : needsInstall && hasApk ? (
                        <Button
                          size="sm"
                          variant="secondary"
                          isDisabled={busy}
                          onPress={() => void handleInstallExisting(app.id, false)}
                          className="h-7 px-2.5 text-xs [&_svg]:size-3"
                        >
                          <Download />
                          {installed ? '更新安装' : '装到真机'}
                        </Button>
                      ) : installed && hasOnlineDevice ? (
                        <>
                          <Button
                            size="sm"
                            variant="secondary"
                            isDisabled={busy}
                            onPress={() => void handleLaunch(app.id)}
                            className="h-7 px-2.5 text-xs [&_svg]:size-3"
                          >
                            <Play className="fill-current" />
                            打开
                          </Button>
                          {running && (
                            <Tooltip>
                              <Button
                                isIconOnly
                                size="sm"
                                variant="ghost"
                                isDisabled={busy}
                                aria-label="强停应用"
                                onPress={() => void handleForceStop(app.id)}
                                className="size-7 min-w-7 text-muted hover:bg-danger/12 hover:text-danger [&_svg]:size-3.5"
                              >
                                <Square className="fill-current" />
                              </Button>
                              <Tooltip.Content>强制停止</Tooltip.Content>
                            </Tooltip>
                          )}
                        </>
                      ) : hasProject ? (
                        <Button
                          size="sm"
                          variant="secondary"
                          isDisabled={busy}
                          onPress={() => void handleBuild(app.id, false)}
                          className="h-7 px-2.5 text-xs [&_svg]:size-3"
                        >
                          <Hammer />
                          编译 APK
                        </Button>
                      ) : null}

                      <Tooltip>
                        <Button
                          isIconOnly
                          size="sm"
                          variant="ghost"
                          aria-label="更多操作"
                          onPress={(e) => {
                            const rect = (e.target as HTMLElement).getBoundingClientRect();
                            setContextMenu({ x: rect.left, y: rect.bottom + 4, item });
                          }}
                          className="size-7 min-w-7 text-muted hover:text-foreground [&_svg]:size-3.5"
                        >
                          <MoreHorizontal />
                        </Button>
                        <Tooltip.Content>更多操作</Tooltip.Content>
                      </Tooltip>
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="grid grid-cols-[repeat(auto-fill,minmax(240px,1fr))] gap-2.5 p-3.5 pb-4">
              {orderedApps.map((item) => {
                const { app, iconDataUrl, gitBuild, deviceState, isBuilding } = item;
                const sync = androidSyncHeroMeta(gitBuild.syncState);
                const peer = winByAndroidId.get(app.id) ?? null;
                const isManualApk = app.sourceKind === 'manualApk';
                const hasProject = Boolean(app.projectDir);
                const installed = Boolean(deviceState?.installed);
                const running = Boolean(deviceState?.running);
                const hasApk = Boolean(
                  gitBuild.effectiveApkPath &&
                    (gitBuild.builtApkExists || gitBuild.archivedApkExists || isManualApk),
                );
                const needsBuild =
                  gitBuild.syncState === 'notBuilt' || gitBuild.syncState === 'buildBehind';
                const needsInstall =
                  hasOnlineDevice &&
                  (gitBuild.syncState === 'notInstalled' || gitBuild.syncState === 'deviceOutdated');
                const selected = selectedAppId === app.id;
                const isDragging = drag.activeId === app.id;
                const isElevated = isDragging || drag.settlingId === app.id;
                const busy = busyAppId === app.id;
                const dotClass = running ? 'bg-success' : installed ? 'bg-accent' : 'bg-muted/45';

                return (
                  <div
                    key={app.id}
                    ref={drag.registerItem(app.id)}
                    onPointerDown={(e) => drag.handlePointerDown(app.id, e)}
                    onClick={() => {
                      if (!drag.shouldSuppressClick()) setSelectedAppId(app.id);
                    }}
                    onContextMenu={(e) => openContextMenu(e, item)}
                    className={`relative will-change-transform ${isElevated ? 'z-30' : 'z-0'}`}
                  >
                    <Surface
                      variant="secondary"
                      className={`flex flex-col justify-between gap-3 rounded-xl border p-3.5 transition-colors select-none ${
                        isDragging
                          ? 'cursor-grabbing border-accent bg-surface shadow-lg'
                          : selected
                            ? 'border-accent bg-accent-soft/45'
                            : canReorder
                              ? 'cursor-grab border-transparent hover:border-border hover:bg-surface-tertiary/75'
                              : 'cursor-pointer border-transparent hover:border-border hover:bg-surface-tertiary/75'
                      }`}
                    >
                      <div className="flex items-start gap-2.5">
                        <div className="relative flex size-9 shrink-0 items-center justify-center rounded-xl bg-surface">
                          {iconDataUrl ? (
                            <img
                              src={iconDataUrl}
                              alt={app.name}
                              className="size-6 rounded-lg object-contain"
                              draggable={false}
                            />
                          ) : (
                            <Smartphone className="size-4.5 text-success" />
                          )}
                          <span
                            className={`absolute -right-0.5 -bottom-0.5 size-2.5 rounded-full ring-2 ring-surface-secondary ${dotClass}`}
                          />
                        </div>

                        <div className="min-w-0 flex-1">
                          <div className="flex h-5.5 items-center gap-1.5">
                            <span className="min-w-0 truncate text-[13.5px] font-semibold text-foreground">
                              {app.name}
                            </span>
                            {gitBuild.versionName && (
                              <span className="shrink-0 font-mono text-[10.5px] text-muted tabular-nums">
                                v{gitBuild.versionName}
                              </span>
                            )}
                          </div>
                          <div className="mt-0.5 flex h-5 flex-nowrap items-center gap-1.5 overflow-hidden whitespace-nowrap">
                            {!isManualApk && (
                              <Chip
                                size="sm"
                                variant="soft"
                                color={app.buildVariant === 'release' ? 'success' : 'default'}
                                className="shrink-0 uppercase"
                              >
                                {app.buildVariant}
                              </Chip>
                            )}
                            <Chip size="sm" variant="soft" color={sync.color} className="shrink-0">
                              {sync.label}
                            </Chip>
                            {gitBuild.hasRepo && gitBuild.dirtyCount > 0 && (
                              <Tooltip>
                                <Tooltip.Trigger
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    onOpenGitCommit(toGitTarget(item));
                                  }}
                                  className="shrink-0 cursor-pointer"
                                >
                                  <Chip size="sm" variant="soft" color="warning" className="font-mono">
                                    +{gitBuild.dirtyCount}
                                  </Chip>
                                </Tooltip.Trigger>
                                <Tooltip.Content>有 {gitBuild.dirtyCount} 处未提交改动</Tooltip.Content>
                              </Tooltip>
                            )}
                          </div>
                        </div>
                      </div>

                      <div className="flex h-4.5 items-center justify-between gap-2 text-[11px] text-muted tabular-nums">
                        <span className="min-w-0 truncate font-mono">
                          {installed && deviceState?.versionName
                            ? `真机 v${deviceState.versionName} · ${app.packageName}`
                            : app.packageName}
                        </span>
                        {peer && (
                          <Tooltip>
                            <Tooltip.Trigger
                              onClick={(e) => {
                                e.stopPropagation();
                                onJumpToWindows(peer.app.id);
                              }}
                              className="inline-flex shrink-0 cursor-pointer items-center gap-0.5 text-accent hover:underline"
                            >
                              <Monitor className="size-3" />
                              <span>Windows</span>
                            </Tooltip.Trigger>
                            <Tooltip.Content>切换到关联 Windows 端 ({peer.app.name})</Tooltip.Content>
                          </Tooltip>
                        )}
                      </div>

                      <div className="flex items-center gap-1.5" onClick={(e) => e.stopPropagation()}>
                        {isBuilding ? (
                          <Button size="sm" variant="secondary" fullWidth onPress={onOpenBuildLog} className="h-7 text-xs">
                            <Loader2 className="size-3 animate-spin text-accent" />
                            查看构建日志
                          </Button>
                        ) : needsBuild && hasProject ? (
                          <Button
                            size="sm"
                            variant="secondary"
                            fullWidth
                            isDisabled={busy}
                            onPress={() => void handleBuild(app.id, hasOnlineDevice)}
                            className="h-7 text-xs [&_svg]:size-3"
                          >
                            <Hammer />
                            {hasOnlineDevice ? '编译装机' : '编译 APK'}
                          </Button>
                        ) : needsInstall && hasApk ? (
                          <Button
                            size="sm"
                            variant="secondary"
                            fullWidth
                            isDisabled={busy}
                            onPress={() => void handleInstallExisting(app.id, false)}
                            className="h-7 text-xs [&_svg]:size-3"
                          >
                            <Download />
                            {installed ? '更新安装' : '装到真机'}
                          </Button>
                        ) : installed && hasOnlineDevice ? (
                          <>
                            <Button
                              size="sm"
                              variant="secondary"
                              isDisabled={busy}
                              onPress={() => void handleLaunch(app.id)}
                              className="h-7 flex-1 text-xs [&_svg]:size-3"
                            >
                              <Play className="fill-current" />
                              打开
                            </Button>
                            {running && (
                              <Button
                                size="sm"
                                variant="danger-soft"
                                isDisabled={busy}
                                onPress={() => void handleForceStop(app.id)}
                                className="h-7 px-2.5 text-xs"
                              >
                                强停
                              </Button>
                            )}
                          </>
                        ) : hasProject ? (
                          <Button
                            size="sm"
                            variant="secondary"
                            fullWidth
                            isDisabled={busy}
                            onPress={() => void handleBuild(app.id, false)}
                            className="h-7 text-xs [&_svg]:size-3"
                          >
                            <Hammer />
                            编译 APK
                          </Button>
                        ) : (
                          <Button size="sm" variant="secondary" fullWidth isDisabled className="h-7 text-xs">
                            等待连接真机
                          </Button>
                        )}
                      </div>
                    </Surface>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </Card>

      {/* Right Secondary Pane: Pinned Android Inspector OR Toolchain/Device Diagnostics */}
      <Card className="flex w-[356px] shrink-0 flex-col overflow-hidden p-0 xl:w-[404px]">
        {selectedApp ? (
          <HeroAndroidInspector
            item={selectedApp}
            pairedWindows={winByAndroidId.get(selectedApp.app.id) ?? null}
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
            onCaptureCrashLog={(it) => void handleCaptureCrashLog(it)}
            onClearData={(it) => setDangerConfirm({ kind: 'clearData', item: it })}
            onUninstall={(it) => setDangerConfirm({ kind: 'uninstall', item: it })}
            onOpenGitCommit={(it) => onOpenGitCommit(toGitTarget(it))}
            onSaveApp={handleSaveApp}
            onRemoveApp={(it) => setDangerConfirm({ kind: 'remove', item: it })}
            onOpenPath={onOpenPath}
            onOpenUrl={onOpenUrl}
          />
        ) : (
          <HeroAndroidOverviewPane
            snapshot={snap}
            activeDevice={activeDevice}
            onSelectApp={setSelectedAppId}
            onOpenWifi={() => setWifiOpen(true)}
            onBuild={(id, install) => void handleBuild(id, install)}
            onInstall={(id) => void handleInstallExisting(id, false)}
          />
        )}
      </Card>

      <HeroContextMenu
        anchor={contextMenu ? { x: contextMenu.x, y: contextMenu.y } : null}
        entries={menuEntries}
        onClose={() => setContextMenu(null)}
      />

      <HeroAddAndroidDialog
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

      <HeroWifiAdbDialog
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
          onNotify('success', label ? `已连接 ${label} (${connected?.serial ?? ep})` : `已连接 ${ep}`);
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
          onNotify('success', label ? `已切换 ${label} 为无线调试` : '已切换为无线调试');
        }}
        onRemoveRecent={async (endpoints) => {
          const updated = await api.removeRecentWifiDevices(endpoints);
          setSnap((prev) => (prev ? { ...prev, recentWifiDevices: updated } : prev));
        }}
      />

      <HeroAndroidCrashLogDialog
        snapshot={crashLog?.snapshot ?? null}
        appName={crashLog?.appName ?? ''}
        onClose={() => setCrashLog(null)}
      />

      <HeroConfirmDialog
        open={Boolean(conflictPrompt)}
        status="warning"
        title="签名不一致或版本降级"
        description="手机上已装版本与当前 APK 签名不兼容，无法直接覆盖。是否先卸载旧版再重新安装？（将清除该应用在手机上的本地数据）"
        extraBody={
          conflictPrompt?.detail ? (
            <Surface variant="secondary" className="max-h-24 overflow-y-auto rounded-xl p-2.5 font-mono text-[11px] text-muted">
              {conflictPrompt.detail}
            </Surface>
          ) : undefined
        }
        confirmLabel="卸载旧版并重装"
        onClose={() => setConflictPrompt(null)}
        onConfirm={() => {
          const target = conflictPrompt;
          setConflictPrompt(null);
          if (!target) return;
          if (target.kind === 'app') void handleInstallExisting(target.appId, true);
          else void handleAdhocInstall(target.apkPath, true);
        }}
      />

      <HeroConfirmDialog
        open={Boolean(dangerConfirm)}
        status="danger"
        title={
          dangerConfirm?.kind === 'clearData'
            ? '清除应用数据'
            : dangerConfirm?.kind === 'uninstall'
              ? '从真机卸载应用'
              : '从列表移除'
        }
        description={
          dangerConfirm?.kind === 'clearData'
            ? `确定清除真机上「${dangerConfirm.item.app.name}」的全部本地数据与登录状态？`
            : dangerConfirm?.kind === 'uninstall'
              ? `确定从当前真机卸载「${dangerConfirm.item.app.name}」(${dangerConfirm.item.app.packageName})？`
              : `确定从列表移除「${dangerConfirm?.item.app.name ?? ''}」？不会删除硬盘源码或 APK。`
        }
        confirmLabel="确认执行"
        onClose={() => setDangerConfirm(null)}
        onConfirm={() => void handleConfirmDanger()}
      />
    </div>
  );
}

// ============================================================================
// Pinned Android Inspector
// ============================================================================

function HeroAndroidInspector({
  item,
  pairedWindows,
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
}: {
  item: AndroidAppView;
  pairedWindows: ManagedAppView | null;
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
}) {
  const [tab, setTab] = useState<'overview' | 'config'>('overview');
  const [name, setName] = useState('');
  const [packageName, setPackageName] = useState('');
  const [launchActivity, setLaunchActivity] = useState('');
  const [buildVariant, setBuildVariant] = useState<AndroidBuildVariant>('debug');
  const [customGradleTask, setCustomGradleTask] = useState('');
  const [customApkPath, setCustomApkPath] = useState('');
  const [archivedApkPath, setArchivedApkPath] = useState('');
  const [saving, setSaving] = useState(false);

  const { app, iconDataUrl, gitBuild, deviceState, isBuilding } = item;

  useLayoutEffect(() => {
    setName(app.name);
    setPackageName(app.packageName);
    setLaunchActivity(app.launchActivity ?? '');
    setBuildVariant(app.buildVariant);
    setCustomGradleTask(app.customGradleTask ?? '');
    setCustomApkPath(app.customApkPath ?? '');
    setArchivedApkPath(app.archivedApkPath ?? '');
  }, [app.id, app.buildVariant, app.archivedApkPath]);

  const sync = androidSyncHeroMeta(gitBuild.syncState);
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
    <>
      <div className="shrink-0 space-y-3 border-b border-separator px-4 py-3.5">
        <div className="flex items-start gap-2.5">
          <div className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-surface-secondary">
            {iconDataUrl ? (
              <img src={iconDataUrl} alt={app.name} className="size-7 rounded-lg object-contain" />
            ) : (
              <Smartphone className="size-5 text-success" />
            )}
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex h-6 items-center gap-1.5">
              <h3 className="min-w-0 truncate text-[14.5px] font-semibold text-foreground">{app.name}</h3>
              <Chip size="sm" variant="soft" color={sync.color} className="shrink-0">
                {sync.label}
              </Chip>
            </div>
            <div className="mt-0.5 truncate font-mono text-[11px] text-muted">{app.packageName}</div>
          </div>
          <Tooltip>
            <Button
              isIconOnly
              size="sm"
              variant="ghost"
              aria-label="返回设备概览"
              onPress={onClose}
              className="size-7 min-w-7 shrink-0 text-muted hover:text-foreground [&_svg]:size-3.5"
            >
              <X />
            </Button>
            <Tooltip.Content>返回工具链与设备概览</Tooltip.Content>
          </Tooltip>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {hasProject && (
            <Button
              size="sm"
              variant="primary"
              isDisabled={isBuilding}
              onPress={() => (hasOnlineDevice ? onBuildAndInstall(app.id) : onBuildOnly(app.id))}
              className="[&_svg]:size-3.5"
            >
              <Hammer />
              {hasOnlineDevice ? '编译并安装' : '编译 APK'}
            </Button>
          )}
          {hasOnlineDevice && hasApk && (
            <Button size="sm" variant="secondary" onPress={() => onInstallExisting(app.id)} className="[&_svg]:size-3.5">
              <Download />
              安装现有
            </Button>
          )}
          {hasProject && hasOnlineDevice && (
            <Button size="sm" variant="tertiary" isDisabled={isBuilding} onPress={() => onBuildOnly(app.id)}>
              仅编译
            </Button>
          )}
          {gitBuild.hasRepo && gitBuild.syncState === 'buildBehind' && (
            <Button size="sm" variant="tertiary" isDisabled={isBuilding} onPress={() => onMarkUpToDate(app.id)}>
              标记最新
            </Button>
          )}
        </div>

        <Tabs
          selectedKey={tab}
          onSelectionChange={(k) => {
            if (k === 'overview' || k === 'config') setTab(k);
          }}
          className="w-full"
        >
          <Tabs.ListContainer>
            <Tabs.List aria-label="Android 检视页签" className="w-full p-0.5">
              <Tabs.Tab id="overview" className="h-7 flex-1 text-xs">
                概览与真机
                <Tabs.Indicator />
              </Tabs.Tab>
              <Tabs.Tab id="config" className="h-7 flex-1 text-xs">
                构建配置
                <Tabs.Indicator />
              </Tabs.Tab>
            </Tabs.List>
          </Tabs.ListContainer>
        </Tabs>
      </div>

      <div className="scroll-stable min-h-0 flex-1 space-y-3.5 overflow-x-hidden overflow-y-auto p-4 pb-5">
        {tab === 'overview' ? (
          <>
            {/* Version Compare Matrix */}
            <div className="grid grid-cols-2 gap-2">
              <Surface variant="secondary" className="rounded-xl px-3 py-2.5">
                <div className="text-[10.5px] text-muted">本地版本</div>
                <div className="mt-0.5 truncate font-mono text-xs font-semibold text-foreground tabular-nums">
                  {gitBuild.versionName ? `v${gitBuild.versionName}` : '—'}
                  {gitBuild.versionCode !== null ? ` (${gitBuild.versionCode})` : ''}
                </div>
              </Surface>
              <Surface variant="secondary" className="rounded-xl px-3 py-2.5">
                <div className="text-[10.5px] text-muted">真机已装</div>
                <div className="mt-0.5 truncate font-mono text-xs font-semibold text-foreground tabular-nums">
                  {!hasOnlineDevice
                    ? '未连接'
                    : deviceState?.installed
                      ? `v${deviceState.versionName ?? '?'}${deviceState.running ? ' · 运行中' : ''}`
                      : '未安装'}
                </div>
              </Surface>
            </div>

            {/* Device Runtime Controls */}
            {hasOnlineDevice && installed && (
              <Surface variant="secondary" className="space-y-2.5 rounded-xl p-3.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-foreground">真机操控</span>
                  {deviceState?.lastUpdateTime && (
                    <span className="font-mono text-[11px] text-muted tabular-nums">
                      更新于 {formatTimestamp(deviceState.lastUpdateTime)}
                    </span>
                  )}
                </div>
                <div className="flex flex-wrap gap-1.5">
                  <Button size="sm" variant="secondary" onPress={() => onLaunch(app.id)} className="h-7 px-2.5 text-xs [&_svg]:size-3">
                    <Play className="fill-current" />
                    打开
                  </Button>
                  <Button size="sm" variant="danger-soft" onPress={() => onForceStop(app.id)} className="h-7 px-2.5 text-xs [&_svg]:size-3">
                    <Square className="fill-current" />
                    强停
                  </Button>
                  <Button size="sm" variant="secondary" onPress={() => onCaptureCrashLog(item)} className="h-7 px-2.5 text-xs [&_svg]:size-3">
                    <Bug />
                    崩溃日志
                  </Button>
                  <Button size="sm" variant="tertiary" onPress={() => onClearData(item)} className="h-7 px-2.5 text-xs [&_svg]:size-3">
                    <Eraser />
                    清数据
                  </Button>
                  <Button size="sm" variant="danger-soft" onPress={() => onUninstall(item)} className="h-7 px-2.5 text-xs [&_svg]:size-3">
                    <Unplug />
                    卸载
                  </Button>
                </div>
              </Surface>
            )}

            {/* Paired Windows Section */}
            {pairedWindows && (() => {
              const winState = runStateHeroMeta(pairedWindows.runtime.state);
              const winSync = buildSyncHeroMeta(pairedWindows.gitBuild.syncState);
              const winRunning = pairedWindows.runtime.state !== 'stopped';
              const canPairedLaunch = hasOnlineDevice && installed;
              const canPairedClose = hasOnlineDevice && (winRunning || Boolean(deviceState?.running));
              const canPairedBuild = hasProject && pairedWindows.gitBuild.hasRepo;
              return (
                <Surface variant="secondary" className="space-y-2.5 rounded-xl p-3.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex min-w-0 items-center gap-1.5 text-xs font-semibold text-foreground">
                      <Monitor className="size-3.5 shrink-0 text-accent" />
                      <span className="truncate">关联 Windows 端</span>
                      {pairedWindows.gitBuild.version && (
                        <span className="font-mono text-[10.5px] font-normal text-muted">
                          v{pairedWindows.gitBuild.version}
                        </span>
                      )}
                    </span>
                    <div className="flex shrink-0 items-center gap-1.5">
                      <Chip
                        size="sm"
                        variant="soft"
                        color={winSync && winSync.needsAction ? winSync.color : winState.color}
                      >
                        {winSync && winSync.needsAction ? winSync.label : winState.label}
                      </Chip>
                      <Button
                        size="sm"
                        variant="ghost"
                        onPress={() => onJumpToWindows(pairedWindows.app.id)}
                        className="h-6 px-2 text-[11px] text-accent [&_svg]:size-3"
                      >
                        切换
                        <ArrowUpRight />
                      </Button>
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    <Button
                      size="sm"
                      variant="secondary"
                      isDisabled={!canPairedLaunch}
                      onPress={() => onPairedLaunch(pairedWindows.app.id, app.id)}
                      className="h-7 px-2.5 text-xs [&_svg]:size-3"
                    >
                      <Play className="fill-current" />
                      双端联启
                    </Button>
                    {canPairedClose && (
                      <Button
                        size="sm"
                        variant="danger-soft"
                        onPress={() => onPairedClose(pairedWindows.app.id, app.id)}
                        className="h-7 px-2.5 text-xs [&_svg]:size-3"
                      >
                        <Power />
                        双端关闭
                      </Button>
                    )}
                    {canPairedBuild && (
                      <Button
                        size="sm"
                        variant="tertiary"
                        isDisabled={isBuilding || pairedWindows.isBuilding}
                        onPress={() => onPairedBuild(pairedWindows.app.id, app.id)}
                        className="h-7 px-2.5 text-xs [&_svg]:size-3"
                      >
                        <Hammer />
                        双端重编
                      </Button>
                    )}
                  </div>
                </Surface>
              );
            })()}

            {/* APK & Git Info */}
            <Surface variant="secondary" className="space-y-2 rounded-xl p-3.5 text-xs">
              {gitBuild.effectiveApkPath && (
                <div className="flex items-center justify-between gap-2">
                  <span className="text-muted">当前 APK</span>
                  <button
                    type="button"
                    onClick={() => onOpenPath(gitBuild.effectiveApkPath!)}
                    className="inline-flex cursor-pointer items-center gap-1 font-mono text-accent hover:underline"
                  >
                    <FolderOpen className="size-3.5" />
                    {gitBuild.effectiveApkSize ? formatBytes(gitBuild.effectiveApkSize) : '定位文件'}
                  </button>
                </div>
              )}
              {gitBuild.hasRepo && (
                <>
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 text-muted">
                      <GitBranch className="size-3.5" />
                      源码仓库
                    </span>
                    <span className="truncate font-mono text-foreground">
                      {gitBuild.branch ?? 'HEAD'}
                      {gitBuild.commitShort ? ` · ${gitBuild.commitShort}` : ''}
                    </span>
                  </div>
                  <div className="flex flex-wrap gap-1.5 pt-1">
                    {gitBuild.dirtyCount > 0 && (
                      <Button
                        size="sm"
                        variant="secondary"
                        onPress={() => onOpenGitCommit(item)}
                        className="h-7 px-2.5 text-xs text-warning [&_svg]:size-3"
                      >
                        <GitCommitHorizontal />
                        提交 ({gitBuild.dirtyCount})
                      </Button>
                    )}
                    {app.repoDir && (
                      <Button
                        size="sm"
                        variant="secondary"
                        onPress={() => onOpenPath(app.repoDir!)}
                        className="h-7 px-2.5 text-xs [&_svg]:size-3"
                      >
                        <FolderCode />
                        源码
                      </Button>
                    )}
                    {gitBuild.remoteUrl && (
                      <Button
                        size="sm"
                        variant="secondary"
                        onPress={() => onOpenUrl(gitBuild.remoteUrl!)}
                        className="h-7 px-2.5 text-xs [&_svg]:size-3"
                      >
                        <ExternalLink />
                        GitHub
                      </Button>
                    )}
                  </div>
                </>
              )}
            </Surface>
          </>
        ) : (
          <div className="space-y-3.5">
            <TextField fullWidth variant="secondary" value={name} onChange={setName}>
              <Label className="text-xs text-muted">显示名称</Label>
              <Input variant="secondary" className="h-8.5 text-[13px]" />
            </TextField>

            <TextField fullWidth variant="secondary" value={packageName} onChange={setPackageName}>
              <Label className="text-xs text-muted">包名 (applicationId)</Label>
              <Input variant="secondary" className="h-8.5 font-mono text-xs" />
            </TextField>

            <TextField fullWidth variant="secondary" value={launchActivity} onChange={setLaunchActivity}>
              <Label className="text-xs text-muted">入口 Activity（留空自动探测）</Label>
              <Input variant="secondary" placeholder=".MainActivity" className="h-8.5 font-mono text-xs" />
            </TextField>

            {hasProject && (
              <>
                <Separator />
                <div className="space-y-2">
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-muted">构建变体</span>
                    <span
                      className={`inline-flex items-center gap-1 text-[11px] ${
                        gitBuild.hasReleaseSigning ? 'text-success' : 'text-warning'
                      }`}
                    >
                      {gitBuild.hasReleaseSigning ? (
                        <>
                          <ShieldCheck className="size-3.5" />
                          已配 Release 签名
                        </>
                      ) : (
                        <>
                          <ShieldAlert className="size-3.5" />
                          Release 无签名
                        </>
                      )}
                    </span>
                  </div>
                  <Tabs
                    selectedKey={buildVariant}
                    onSelectionChange={(k) => {
                      if (k === 'debug' || k === 'release') setBuildVariant(k);
                    }}
                    className="w-full"
                  >
                    <Tabs.ListContainer>
                      <Tabs.List aria-label="构建变体" className="w-full p-0.5">
                        <Tabs.Tab id="debug" className="h-7 flex-1 text-xs">
                          Debug
                          <Tabs.Indicator />
                        </Tabs.Tab>
                        <Tabs.Tab id="release" className="h-7 flex-1 text-xs">
                          Release
                          <Tabs.Indicator />
                        </Tabs.Tab>
                      </Tabs.List>
                    </Tabs.ListContainer>
                  </Tabs>
                </div>

                <TextField fullWidth variant="secondary" value={customGradleTask} onChange={setCustomGradleTask}>
                  <Label className="text-xs text-muted">自定义 Gradle 任务（留空默认 assemble）</Label>
                  <Input variant="secondary" placeholder="如 releaseArtifacts" className="h-8.5 font-mono text-xs" />
                </TextField>

                <TextField fullWidth variant="secondary" value={archivedApkPath} onChange={setArchivedApkPath}>
                  <Label className="text-xs text-muted">独立归档 APK 路径</Label>
                  <Input variant="secondary" className="h-8.5 font-mono text-xs" />
                </TextField>
              </>
            )}

            {app.sourceKind === 'manualApk' && (
              <div className="flex items-end gap-2">
                <TextField fullWidth variant="secondary" value={customApkPath} onChange={setCustomApkPath}>
                  <Label className="text-xs text-muted">本地 APK 路径</Label>
                  <Input variant="secondary" className="h-8.5 font-mono text-xs" />
                </TextField>
                <Button
                  size="sm"
                  variant="secondary"
                  onPress={async () => {
                    const p = await pickApkFile();
                    if (p) setCustomApkPath(p);
                  }}
                  className="h-8.5 shrink-0"
                >
                  选择
                </Button>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Pinned Footer for Config Tab */}
      {tab === 'config' && (
        <div className="flex shrink-0 items-center justify-between gap-2 border-t border-separator bg-surface px-4 py-3">
          <Button size="sm" variant="danger-soft" onPress={() => onRemoveApp(item)} className="[&_svg]:size-3.5">
            <Trash2 />
            移除
          </Button>
          <Button size="sm" variant="primary" isPending={saving} onPress={() => void handleSave()} className="[&_svg]:size-3.5">
            <Save />
            保存配置
          </Button>
        </div>
      )}
    </>
  );
}

// ============================================================================
// Right Pane Default View: Toolchain Diagnostics & Pending Device Actions
// ============================================================================

function HeroAndroidOverviewPane({
  snapshot,
  activeDevice,
  onSelectApp,
  onOpenWifi,
  onBuild,
  onInstall,
}: {
  snapshot: AndroidDashboardSnapshot | null;
  activeDevice: AndroidDashboardSnapshot['devices'][number] | null;
  onSelectApp: (id: string) => void;
  onOpenWifi: () => void;
  onBuild: (id: string, installAfter: boolean) => void;
  onInstall: (id: string) => void;
}) {
  const tc = snapshot?.toolchain;
  const pendingApps = useMemo(
    () => (snapshot?.apps ?? []).filter((a) => androidSyncHeroMeta(a.gitBuild.syncState).needsAction),
    [snapshot?.apps],
  );
  const battery = activeDevice?.batteryLevel ?? null;

  return (
    <>
      <div className="flex h-12 shrink-0 items-center justify-between border-b border-separator px-4">
        <span className="text-[14px] font-semibold text-foreground">工具链与真机诊断</span>
        <span className="text-[11px] text-muted">点选应用检视详情</span>
      </div>

      <div className="scroll-stable min-h-0 flex-1 space-y-4 overflow-x-hidden overflow-y-auto p-4 pb-5">
        {/* Active Device Hardware Card */}
        <Surface variant="secondary" className="space-y-2.5 rounded-xl p-3.5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-foreground">当前真机状态</span>
            <Button size="sm" variant="ghost" onPress={onOpenWifi} className="h-6 px-2 text-xs text-accent">
              管理连接
            </Button>
          </div>
          {activeDevice ? (
            <div className="space-y-2 text-xs">
              <div className="flex items-center justify-between">
                <span className="text-muted">设备名称</span>
                <span className="truncate font-medium text-foreground">
                  {activeDevice.deviceName ?? activeDevice.model ?? activeDevice.serial}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-muted">传输 / 序列号</span>
                <span className="truncate font-mono text-[11px] text-foreground">
                  {activeDevice.transport.toUpperCase()} · {activeDevice.serial}
                </span>
              </div>
              {battery !== null && (
                <div className="space-y-1 pt-0.5">
                  <div className="flex items-center justify-between text-[11px] text-muted">
                    <span>电量</span>
                    <span className="font-mono text-foreground tabular-nums">{battery}%</span>
                  </div>
                  <Meter
                    aria-label="真机电量"
                    size="sm"
                    color={battery <= 20 ? 'danger' : battery <= 40 ? 'warning' : 'success'}
                    value={battery}
                    className="block w-full"
                  >
                    <Meter.Track className="h-1.5 bg-border/80">
                      <Meter.Fill />
                    </Meter.Track>
                  </Meter>
                </div>
              )}
            </div>
          ) : (
            <div className="text-xs text-muted">连接 USB 数据线或点击「无线调试」配对真机</div>
          )}
        </Surface>

        {/* Toolchain Matrix */}
        {tc && (
          <div className="space-y-2">
            <div className="text-xs font-medium text-muted">本机 Android 工具链</div>
            <div className="grid grid-cols-2 gap-2">
              {[
                { label: 'ADB', ok: tc.adbOk },
                { label: 'JDK', ok: tc.javaOk },
                { label: 'Android SDK', ok: tc.sdkOk },
                { label: 'aapt2', ok: Boolean(tc.aapt2Path) },
              ].map((item) => (
                <Surface
                  key={item.label}
                  variant="secondary"
                  className="flex items-center justify-between rounded-xl px-3 py-2 text-xs"
                >
                  <span className="font-medium text-foreground">{item.label}</span>
                  {item.ok ? (
                    <CheckCircle2 className="size-4 text-success" />
                  ) : (
                    <XCircle className="size-4 text-danger" />
                  )}
                </Surface>
              ))}
            </div>
          </div>
        )}

        <Separator />

        {/* Pending Builds / Installs */}
        <div className="space-y-2">
          <div className="flex items-center justify-between text-xs font-medium text-muted">
            <span>待编译 / 待装机队列</span>
            <span className="font-mono tabular-nums">{pendingApps.length}</span>
          </div>
          {pendingApps.length === 0 ? (
            <Surface variant="secondary" className="flex items-center gap-2 rounded-xl px-3 py-2.5 text-xs text-muted">
              <CheckCircle2 className="size-4 text-success" />
              <span>所有 Android 应用均为最新状态</span>
            </Surface>
          ) : (
            <div className="space-y-1.5">
              {pendingApps.map((item) => {
                const sync = androidSyncHeroMeta(item.gitBuild.syncState);
                const needsBuild =
                  item.gitBuild.syncState === 'notBuilt' || item.gitBuild.syncState === 'buildBehind';
                return (
                  <Surface
                    key={item.app.id}
                    variant="secondary"
                    className="flex items-center justify-between gap-2 rounded-xl px-3 py-2"
                  >
                    <button
                      type="button"
                      onClick={() => onSelectApp(item.app.id)}
                      className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 text-left"
                    >
                      <span className="truncate text-[13px] font-medium text-foreground">
                        {item.app.name}
                      </span>
                      <Chip size="sm" variant="soft" color={sync.color} className="shrink-0">
                        {sync.label}
                      </Chip>
                    </button>
                    {needsBuild && item.app.projectDir ? (
                      <Button
                        size="sm"
                        variant="secondary"
                        isDisabled={item.isBuilding}
                        onPress={() => onBuild(item.app.id, Boolean(activeDevice?.state === 'device'))}
                        className="h-6.5 shrink-0 px-2.5 text-[11px]"
                      >
                        编译
                      </Button>
                    ) : activeDevice?.state === 'device' ? (
                      <Button
                        size="sm"
                        variant="secondary"
                        onPress={() => onInstall(item.app.id)}
                        className="h-6.5 shrink-0 px-2.5 text-[11px]"
                      >
                        安装
                      </Button>
                    ) : null}
                  </Surface>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </>
  );
}
