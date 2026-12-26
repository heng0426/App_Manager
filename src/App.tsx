import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type MouseEvent } from 'react';
import { Skull } from 'lucide-react';
import { AndroidView } from '@/components/android/AndroidView';
import { AppContextMenu, type ContextMenuState } from '@/components/AppContextMenu';
import { AppDetailDrawer } from '@/components/AppDetailDrawer';
import { AppGrid } from '@/components/AppGrid';
import { AppTooltipHost } from '@/components/AppTooltipHost';
import { BackupView } from '@/components/BackupView';
import { BuildLogDrawer } from '@/components/BuildLogDrawer';
import { OssView } from '@/components/oss/OssView';
import { SettingsView } from '@/components/SettingsView';
import { Sidebar } from '@/components/Sidebar';
import { TitleBar } from '@/components/TitleBar';
import { AddAppDialog } from '@/components/dialogs/AddAppDialog';
import { AppUpdateDialog } from '@/components/dialogs/AppUpdateDialog';
import { GitCommitDialog } from '@/components/dialogs/GitCommitDialog';
import { GroupDialog } from '@/components/dialogs/GroupDialog';
import { RestoreDialog } from '@/components/dialogs/RestoreDialog';
import { GlassButton } from '@/components/liquid-glass/glass-button';
import {
  GlassDialog,
  GlassDialogContent,
  GlassDialogDescription,
  GlassDialogFooter,
  GlassDialogTitle,
} from '@/components/liquid-glass/glass-dialog';
import { GlassToaster, toast } from '@/components/liquid-glass/glass-toast';
import { api } from '@/lib/api';
import { isBuildActive } from '@/lib/format';
import { isOssTaskActive, ossApi } from '@/lib/ossApi';
import { buildPairedMaps } from '@/lib/pairing';
import { applyThemeDom, getCachedTheme, type ThemeMode } from '@/lib/theme';
import type {
  AndroidDashboardSnapshot,
  AppGroup,
  AppSettings,
  AppUpdateStatus,
  BackupInspectResult,
  DashboardSnapshot,
  GitCommitResult,
  GitCommitTarget,
  ManagedAppView,
  ManualAppInput,
  NavSection,
  UpdateAppInput,
} from '@/types';
import type { OssDashboardSnapshot } from '@/types/oss';

export default function App() {
  const [snapshot, setSnapshot] = useState<DashboardSnapshot | null>(null);
  const [androidSnapshot, setAndroidSnapshot] = useState<AndroidDashboardSnapshot | null>(null);
  const [ossSnapshot, setOssSnapshot] = useState<OssDashboardSnapshot | null>(null);
  const [nav, setNav] = useState<NavSection>({ kind: 'all' });
  const [search, setSearch] = useState('');
  const [viewMode, setViewMode] = useState<'grid' | 'list'>('grid');
  const [themeMode, setThemeMode] = useState<ThemeMode>(() => getCachedTheme());
  const [isDark, setIsDark] = useState(false);

  const [refreshing, setRefreshing] = useState(false);
  const [busyAppId, setBusyAppId] = useState<string | null>(null);
  const [selectedAppId, setSelectedAppId] = useState<string | null>(null);
  const [androidFocusAppId, setAndroidFocusAppId] = useState<string | null>(null);
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);

  const [buildDrawerOpen, setBuildDrawerOpen] = useState(false);
  const [selectedBuildTaskId, setSelectedBuildTaskId] = useState<string | null>(null);

  const [addOpen, setAddOpen] = useState(false);
  const [groupDialog, setGroupDialog] = useState<{ open: boolean; editing: AppGroup | null }>({
    open: false,
    editing: null,
  });
  const [restoreInspect, setRestoreInspect] = useState<BackupInspectResult | null>(null);
  const [gitCommitTarget, setGitCommitTarget] = useState<GitCommitTarget | null>(null);
  const [forceKillPrompt, setForceKillPrompt] = useState<ManagedAppView | null>(null);
  const [removePrompt, setRemovePrompt] = useState<ManagedAppView | null>(null);
  const [updateStatus, setUpdateStatus] = useState<AppUpdateStatus | null>(null);
  const [updateDialogOpen, setUpdateDialogOpen] = useState(false);
  const lastForceKillRef = useRef<ManagedAppView | null>(null);
  const lastRemoveRef = useRef<ManagedAppView | null>(null);
  if (forceKillPrompt) lastForceKillRef.current = forceKillPrompt;
  if (removePrompt) lastRemoveRef.current = removePrompt;

  const notify = useCallback((kind: 'success' | 'error' | 'info', msg: string) => {
    if (kind === 'success') toast.success(msg);
    else if (kind === 'error') toast.error(msg);
    else toast.info(msg);
  }, []);

  useLayoutEffect(() => {
    setIsDark(applyThemeDom(themeMode));
    if (themeMode !== 'system') return;
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const handler = () => setIsDark(applyThemeDom('system'));
    mq.addEventListener('change', handler);
    return () => mq.removeEventListener('change', handler);
  }, [themeMode]);

  const applySnapshot = useCallback((next: DashboardSnapshot) => {
    setSnapshot((prev) => {
      if (prev && JSON.stringify(prev.settings) === JSON.stringify(next.settings)) {
        return { ...next, settings: prev.settings };
      }
      return next;
    });
    setThemeMode(next.settings.theme);
    setViewMode(next.settings.viewMode === 'list' ? 'list' : 'grid');
  }, []);

  const loadDashboard = useCallback(
    async (refreshGit = false) => {
      setRefreshing(true);
      try {
        const snap = await api.getDashboard(refreshGit);
        applySnapshot(snap);
      } catch (e) {
        notify('error', `加载应用列表失败: ${String(e)}`);
      } finally {
        setRefreshing(false);
      }
    },
    [applySnapshot, notify],
  );

  useEffect(() => {
    const onGlobalContextMenu = (e: globalThis.MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (target?.closest('input, textarea, [contenteditable="true"]')) {
        return;
      }
      e.preventDefault();
    };
    document.addEventListener('contextmenu', onGlobalContextMenu);
    return () => {
      document.removeEventListener('contextmenu', onGlobalContextMenu);
    };
  }, []);

  useEffect(() => {
    void loadDashboard(true);
    void api
      .getAndroidDashboard(null, false)
      .then((next) => setAndroidSnapshot(next))
      .catch(() => {});
    void ossApi
      .getDashboard(false)
      .then((next) => setOssSnapshot(next))
      .catch(() => {});
    let unlistenDash: (() => void) | undefined;
    let unlistenAndroid: (() => void) | undefined;
    let unlistenBuild: (() => void) | undefined;
    let unlistenUpdate: (() => void) | undefined;
    let unlistenOssDash: (() => void) | undefined;
    let unlistenOssTask: (() => void) | undefined;

    void api
      .getAppUpdateState()
      .then((st) => setUpdateStatus(st))
      .catch(() => {});
    void api
      .consumePostUpdateNotice()
      .then((notice) => {
        if (notice) notify('success', notice);
      })
      .catch(() => {});
    void api.onAppUpdateState((st) => setUpdateStatus(st)).then((fn) => {
      unlistenUpdate = fn;
    });

    void api.onDashboardUpdated((next) => applySnapshot(next)).then((fn) => {
      unlistenDash = fn;
    });

    void api.onAndroidUpdated((next) => setAndroidSnapshot(next)).then((fn) => {
      unlistenAndroid = fn;
    });

    void api
      .onBuildLog((ev) => {
        setSnapshot((prev) => {
          if (!prev) return prev;
          const tasks = prev.activeBuilds.map((t) => {
            if (t.taskId !== ev.taskId) return t;
            const nextLogs = ev.line ? [...t.logs, ev.line].slice(-1500) : t.logs;
            return {
              ...t,
              stage: ev.stage,
              error: ev.error ?? t.error,
              logs: nextLogs,
            };
          });
          return { ...prev, activeBuilds: tasks };
        });
      })
      .then((fn) => {
        unlistenBuild = fn;
      });

    void ossApi.onDashboardUpdated((next) => setOssSnapshot(next)).then((fn) => {
      unlistenOssDash = fn;
    });

    void ossApi
      .onTaskEvent((ev) => {
        const task = ev.task;
        setOssSnapshot((prev) => {
          if (!prev) return prev;
          const exists = prev.activeTasks.some((t) => t.taskId === task.taskId);
          const nextTasks = exists
            ? prev.activeTasks.map((t) => (t.taskId === task.taskId ? task : t))
            : [task, ...prev.activeTasks].slice(0, 25);
          const nextApps = prev.apps.map((a) =>
            task.appId && a.app.id === task.appId
              ? { ...a, activeTask: isOssTaskActive(task.stage) ? task : null }
              : a,
          );
          return { ...prev, activeTasks: nextTasks, apps: nextApps };
        });
      })
      .then((fn) => {
        unlistenOssTask = fn;
      });

    return () => {
      unlistenDash?.();
      unlistenAndroid?.();
      unlistenBuild?.();
      unlistenUpdate?.();
      unlistenOssDash?.();
      unlistenOssTask?.();
    };
  }, [applySnapshot, loadDashboard, notify]);

  const navKindRef = useRef(nav.kind);
  navKindRef.current = nav.kind;

  useEffect(() => {
    let lastFocusAndroidRefresh = 0;
    const onFocus = () => {
      if (navKindRef.current === 'android') return;
      const now = Date.now();
      if (now - lastFocusAndroidRefresh < 10_000) return;
      lastFocusAndroidRefresh = now;
      void api
        .getAndroidDashboard(null, false)
        .then((next) => setAndroidSnapshot(next))
        .catch(() => {});
    };
    window.addEventListener('focus', onFocus);
    return () => {
      window.removeEventListener('focus', onFocus);
    };
  }, []);

  const apps = snapshot?.apps ?? [];
  const androidApps = androidSnapshot?.apps ?? [];
  const groups = snapshot?.groups ?? [];
  const builds = snapshot?.activeBuilds ?? [];
  const activeBuildCount = builds.filter((b) => isBuildActive(b.stage)).length;

  const { androidByWinId, winByAndroidId } = useMemo(
    () => buildPairedMaps(apps, androidApps),
    [apps, androidApps],
  );
  const selectedAndroidSerial = androidSnapshot?.selectedSerial ?? null;
  const hasOnlineAndroidDevice = useMemo(() => {
    if (!androidSnapshot || !selectedAndroidSerial) return false;
    return androidSnapshot.devices.some(
      (d) => d.serial === selectedAndroidSerial && d.state === 'device',
    );
  }, [androidSnapshot, selectedAndroidSerial]);

  const activeGroup = useMemo(() => {
    if (nav.kind !== 'group') return null;
    return groups.find((g) => g.id === nav.groupId) ?? null;
  }, [nav, groups]);

  const filteredApps = useMemo(() => {
    let list = apps;
    if (nav.kind === 'running') {
      list = list.filter((a) => a.runtime.state !== 'stopped');
    } else if (nav.kind === 'group' && activeGroup) {
      const orderMap = new Map(activeGroup.appIds.map((id, idx) => [id, idx]));
      list = list
        .filter((a) => orderMap.has(a.app.id))
        .slice()
        .sort((a, b) => (orderMap.get(a.app.id) ?? 0) - (orderMap.get(b.app.id) ?? 0));
    }
    const q = search.trim().toLowerCase();
    if (q) {
      list = list.filter(
        (a) =>
          a.app.name.toLowerCase().includes(q) ||
          (a.gitBuild.branch?.toLowerCase().includes(q) ?? false) ||
          (a.effectiveExePath?.toLowerCase().includes(q) ?? false),
      );
    }
    return list;
  }, [apps, nav, activeGroup, search]);

  const canReorder =
    search.trim().length === 0 && (nav.kind === 'all' || (nav.kind === 'group' && !!activeGroup));

  const selectedApp = useMemo(
    () => apps.find((a) => a.app.id === selectedAppId) ?? null,
    [apps, selectedAppId],
  );

  const sectionTitle =
    nav.kind === 'running'
      ? '运行中的应用'
      : nav.kind === 'group' && activeGroup
        ? activeGroup.name
        : 'Windows 应用';

  const handleLaunchOrFocus = useCallback(
    async (appId: string, silent = false) => {
      setBusyAppId(appId);
      try {
        const res = await api.launchOrFocusApp(appId, silent);
        const appName = apps.find((a) => a.app.id === appId)?.app.name ?? '应用';
        if (res === 'focused') notify('info', `已唤醒 ${appName}`);
        else if (res === 'launched_silent') notify('success', `已静默启动 ${appName}`);
        else if (res === 'already_running') notify('info', `${appName} 已在后台运行`);
        else notify('success', `已启动 ${appName}`);
      } catch (e) {
        notify('error', String(e));
      } finally {
        setBusyAppId(null);
      }
    },
    [apps, notify],
  );

  const handleHideWindow = useCallback(
    async (appId: string) => {
      try {
        await api.hideAppWindow(appId);
      } catch (e) {
        notify('error', String(e));
      }
    },
    [notify],
  );

  const handleCloseApp = useCallback(
    async (appId: string) => {
      setBusyAppId(appId);
      try {
        const res = await api.closeApp(appId);
        const item = apps.find((a) => a.app.id === appId) ?? null;
        const appName = item?.app.name ?? '应用';
        if (res === 'still_running' && item) {
          setForceKillPrompt(item);
        } else if (res === 'tray_terminated' || res === 'graceful') {
          notify('success', `已关闭 ${appName}`);
        }
      } catch (e) {
        notify('error', String(e));
      } finally {
        setBusyAppId(null);
      }
    },
    [apps, notify],
  );

  const handleForceKill = useCallback(
    async (appId: string) => {
      setBusyAppId(appId);
      try {
        await api.forceKillApp(appId);
        const appName = apps.find((a) => a.app.id === appId)?.app.name ?? '应用';
        notify('success', `已终止 ${appName}`);
      } catch (e) {
        notify('error', String(e));
      } finally {
        setBusyAppId(null);
      }
    },
    [apps, notify],
  );

  const handleDeployNow = useCallback(
    async (appId: string) => {
      setBusyAppId(appId);
      try {
        const snap = await api.deployAppNow(appId);
        applySnapshot(snap);
        const appName = snap.apps.find((a) => a.app.id === appId)?.app.name ?? '应用';
        notify('success', `已部署 ${appName} 到独立运行目录`);
      } catch (e) {
        notify('error', String(e));
      } finally {
        setBusyAppId(null);
      }
    },
    [applySnapshot, notify],
  );

  const handleMarkUpToDate = useCallback(
    async (appId: string) => {
      setBusyAppId(appId);
      try {
        const snap = await api.markAppUpToDate(appId);
        applySnapshot(snap);
        const appName = snap.apps.find((a) => a.app.id === appId)?.app.name ?? '应用';
        notify('success', `已将 ${appName} 标记为最新`);
      } catch (e) {
        notify('error', String(e));
      } finally {
        setBusyAppId(null);
      }
    },
    [applySnapshot, notify],
  );

  const handleDeployAllBuilt = useCallback(async () => {
    try {
      const report = await api.deployAllBuilt();
      if (report.failed.length > 0) {
        notify('error', `部署完成 ${report.succeeded.length} 项，失败 ${report.failed.length} 项`);
      } else {
        notify('success', `已将 ${report.succeeded.length} 个应用同步到独立运行目录`);
      }
    } catch (e) {
      notify('error', String(e));
    }
  }, [notify]);

  const handleBuildAndDeploy = useCallback(
    async (appId: string) => {
      try {
        const task = await api.startBuildAndDeploy(appId);
        setSelectedBuildTaskId(task.taskId);
        setBuildDrawerOpen(true);
        notify('info', `已开始构建并部署 ${task.appName}`);
      } catch (e) {
        notify('error', String(e));
      }
    },
    [notify],
  );

  const handleCancelBuild = useCallback(
    async (taskId: string) => {
      try {
        await api.cancelBuild(taskId);
        notify('info', '正在取消构建…');
      } catch (e) {
        notify('error', String(e));
      }
    },
    [notify],
  );

  const handleJumpToAndroid = useCallback((androidAppId: string) => {
    setSelectedAppId(null);
    setContextMenu(null);
    setNav({ kind: 'android' });
    setAndroidFocusAppId(androidAppId);
  }, []);

  const handleJumpToWindows = useCallback((winAppId: string) => {
    setContextMenu(null);
    setNav({ kind: 'all' });
    setSelectedAppId(winAppId);
  }, []);

  const handlePairedLaunch = useCallback(
    async (winAppId: string, androidAppId: string) => {
      setBusyAppId(winAppId);
      try {
        await api.launchPairedApps(winAppId, androidAppId, selectedAndroidSerial);
        const appName = apps.find((a) => a.app.id === winAppId)?.app.name ?? '应用';
        notify('success', `已联启 ${appName}（Windows + Android）`);
      } catch (e) {
        notify('error', String(e));
      } finally {
        setBusyAppId(null);
      }
    },
    [apps, notify, selectedAndroidSerial],
  );

  const handlePairedClose = useCallback(
    async (winAppId: string, androidAppId: string) => {
      setBusyAppId(winAppId);
      try {
        const res = await api.closePairedApps(winAppId, androidAppId, selectedAndroidSerial);
        const item = apps.find((a) => a.app.id === winAppId) ?? null;
        const appName = item?.app.name ?? '应用';
        if (res === 'windows_still_running' && item) {
          notify('info', `${appName} Android 端已强停，Windows 端尚未退出`);
          setForceKillPrompt(item);
        } else if (res === 'windows_only') {
          notify('info', `已关闭 ${appName} Windows 端（未检测到在线真机）`);
        } else {
          notify('success', `已双端关闭 ${appName}`);
        }
      } catch (e) {
        notify('error', String(e));
      } finally {
        setBusyAppId(null);
      }
    },
    [apps, notify, selectedAndroidSerial],
  );

  const handlePairedBuild = useCallback(
    async (winAppId: string, androidAppId: string) => {
      try {
        const res = await api.startPairedBuild(
          winAppId,
          androidAppId,
          hasOnlineAndroidDevice,
          selectedAndroidSerial,
        );
        if (res.tasks.length > 0) {
          setSelectedBuildTaskId(res.tasks[0].taskId);
          setBuildDrawerOpen(true);
        }
        const appName = apps.find((a) => a.app.id === winAppId)?.app.name ?? '应用';
        if (res.warnings.length > 0) {
          notify('info', `${appName} 已启动部分构建（${res.warnings.join('；')}）`);
        } else {
          notify(
            'info',
            `已启动 ${appName} 双端构建（Windows 部署 + Android ${hasOnlineAndroidDevice ? '编译装机' : '编译归档'}）`,
          );
        }
      } catch (e) {
        notify('error', String(e));
      }
    },
    [apps, hasOnlineAndroidDevice, notify, selectedAndroidSerial],
  );

  const handleGitCommitted = useCallback(
    (appName: string, result: GitCommitResult) => {
      applySnapshot(result.snapshot);
      if (result.pushed) {
        notify('success', `${appName} 已提交并推送 (${result.commitShort})`);
      } else if (result.pushError) {
        notify('error', `${appName} 已本地提交 (${result.commitShort})，推送失败: ${result.pushError}`);
      } else {
        notify('success', `${appName} 已提交 (${result.commitShort})`);
      }
    },
    [applySnapshot, notify],
  );

  const handleAddManualApp = useCallback(
    async (input: ManualAppInput) => {
      const snap = await api.addManualApp(input);
      applySnapshot(snap);
      notify('success', `已添加 ${input.name}`);
    },
    [applySnapshot, notify],
  );

  const handleSaveApp = useCallback(
    async (input: UpdateAppInput) => {
      try {
        const snap = await api.updateApp(input);
        applySnapshot(snap);
        notify('success', `已保存 ${input.name} 的配置`);
      } catch (e) {
        notify('error', String(e));
      }
    },
    [applySnapshot, notify],
  );

  const handleConfirmRemove = useCallback(
    async (item: ManagedAppView) => {
      try {
        const snap = await api.removeApp(item.app.id);
        applySnapshot(snap);
        if (selectedAppId === item.app.id) setSelectedAppId(null);
        notify('success', `已移除 ${item.app.name}`);
      } catch (e) {
        notify('error', String(e));
      } finally {
        setRemovePrompt(null);
      }
    },
    [applySnapshot, notify, selectedAppId],
  );

  const handleSaveGroup = useCallback(
    async (group: AppGroup) => {
      try {
        const snap = await api.saveGroup(group);
        applySnapshot(snap);
        notify('success', `已保存分组「${group.name}」`);
      } catch (e) {
        notify('error', String(e));
      }
    },
    [applySnapshot, notify],
  );

  const handleDeleteGroup = useCallback(
    async (groupId: string) => {
      try {
        const snap = await api.deleteGroup(groupId);
        applySnapshot(snap);
        if (nav.kind === 'group' && nav.groupId === groupId) {
          setNav({ kind: 'all' });
        }
        notify('success', '已删除分组');
      } catch (e) {
        notify('error', String(e));
      }
    },
    [applySnapshot, nav, notify],
  );

  const handleLaunchGroup = useCallback(
    async (groupId: string) => {
      try {
        const report = await api.launchGroup(groupId);
        if (report.failed.length > 0) {
          notify('error', `已启动 ${report.succeeded.length} 项，失败 ${report.failed.length} 项`);
        } else {
          notify('success', `已启动分组内 ${report.succeeded.length} 个应用`);
        }
      } catch (e) {
        notify('error', String(e));
      }
    },
    [notify],
  );

  const handleCloseGroup = useCallback(
    async (groupId: string) => {
      try {
        const report = await api.closeGroup(groupId);
        notify('success', `已关闭分组内 ${report.succeeded.length} 个应用`);
      } catch (e) {
        notify('error', String(e));
      }
    },
    [notify],
  );

  const handleToggleAutostart = useCallback(
    async (appId: string, enabled: boolean) => {
      try {
        const snap = await api.toggleAppAutostart(appId, enabled);
        applySnapshot(snap);
        notify('success', enabled ? '已开启开机自启' : '已关闭开机自启');
      } catch (e) {
        notify('error', String(e));
      }
    },
    [applySnapshot, notify],
  );

  const handleSaveSettings = useCallback(
    async (next: AppSettings) => {
      try {
        const snap = await api.updateSettings(next);
        applySnapshot(snap);
        void api
          .getAndroidDashboard(null, false)
          .then(setAndroidSnapshot)
          .catch(() => {});
        notify('success', '设置已保存');
      } catch (e) {
        notify('error', String(e));
      }
    },
    [androidSnapshot?.selectedSerial, applySnapshot, notify],
  );

  const handleViewModeChange = useCallback(
    (mode: 'grid' | 'list') => {
      setViewMode(mode);
      if (snapshot) {
        void api.updateSettings({ ...snapshot.settings, viewMode: mode }).catch(() => {});
      }
    },
    [snapshot],
  );

  const handleOpenPath = useCallback(
    (path: string) => {
      void api.openPathInExplorer(path).catch((e) => notify('error', String(e)));
    },
    [notify],
  );

  const handleOpenUrl = useCallback(
    (url: string) => {
      void api.openExternalUrl(url).catch((e) => notify('error', String(e)));
    },
    [notify],
  );

  const handleOpenContextMenu = useCallback((e: MouseEvent, item: ManagedAppView) => {
    setContextMenu({ x: e.clientX, y: e.clientY, item });
  }, []);

  const handleReorderVisible = useCallback(
    async (nextIds: string[]) => {
      if (nav.kind === 'group' && activeGroup) {
        const updatedGroup: AppGroup = { ...activeGroup, appIds: nextIds };
        setSnapshot((prev) =>
          prev
            ? {
                ...prev,
                groups: prev.groups.map((g) => (g.id === updatedGroup.id ? updatedGroup : g)),
              }
            : prev,
        );
        try {
          const snap = await api.saveGroup(updatedGroup);
          applySnapshot(snap);
        } catch (e) {
          notify('error', `保存分组排序失败: ${String(e)}`);
        }
        return;
      }

      if (nav.kind === 'all') {
        const rank = new Map(nextIds.map((id, idx) => [id, idx]));
        setSnapshot((prev) => {
          if (!prev) return prev;
          const reordered = prev.apps
            .slice()
            .sort((a, b) => (rank.get(a.app.id) ?? 9999) - (rank.get(b.app.id) ?? 9999));
          return { ...prev, apps: reordered };
        });
        try {
          const snap = await api.reorderApps(nextIds);
          applySnapshot(snap);
        } catch (e) {
          notify('error', `保存排序失败: ${String(e)}`);
        }
      }
    },
    [nav, activeGroup, applySnapshot, notify],
  );

  return (
    <div className="app-ambient-bg flex h-screen w-screen flex-col overflow-hidden">
      <TitleBar
        hotkeyLabel={snapshot?.settings.globalHotkey || undefined}
        hotkeyConflict={snapshot?.hotkeyConflict}
        activeBuildCount={activeBuildCount}
        refreshing={refreshing}
        onRefresh={() => {
          void loadDashboard(true);
          void api
            .getAndroidDashboard(null, false)
            .then(setAndroidSnapshot)
            .catch(() => {});
        }}
        onToggleBuildLogs={() => setBuildDrawerOpen((v) => !v)}
      />

      <div className="flex min-h-0 flex-1 overflow-hidden">
        <Sidebar
          nav={nav}
          onNavigate={setNav}
          apps={apps}
          androidAppCount={androidSnapshot ? androidSnapshot.apps.length : (snapshot?.androidAppCount ?? 0)}
          ossAppCount={ossSnapshot?.apps.length ?? 0}
          ossUpdatableCount={ossSnapshot?.updatableCount ?? 0}
          groups={groups}
          hasUpdateBadge={Boolean(
            updateStatus?.latestWindows &&
              (!updateStatus.skipped || updateStatus.phase === 'ready_to_install'),
          )}
          onCreateGroup={() => setGroupDialog({ open: true, editing: null })}
          onLaunchGroup={(id) => void handleLaunchGroup(id)}
          onCloseGroup={(id) => void handleCloseGroup(id)}
        />

        <main className="relative min-w-0 flex-1 overflow-hidden">
          {nav.kind === 'android' ? (
            <AndroidView
              snapshot={androidSnapshot}
              winByAndroidId={winByAndroidId}
              initialSelectedAppId={androidFocusAppId}
              onInitialSelectedConsumed={() => setAndroidFocusAppId(null)}
              onSnapshotChange={setAndroidSnapshot}
              onNotify={notify}
              onBuildStarted={(taskId) => {
                setSelectedBuildTaskId(taskId);
                setBuildDrawerOpen(true);
              }}
              onPairedLaunch={(winId, androidId) => void handlePairedLaunch(winId, androidId)}
              onPairedClose={(winId, androidId) => void handlePairedClose(winId, androidId)}
              onPairedBuild={(winId, androidId) => void handlePairedBuild(winId, androidId)}
              onJumpToWindows={handleJumpToWindows}
              onOpenBuildLog={() => setBuildDrawerOpen(true)}
              onOpenGitCommit={setGitCommitTarget}
              onOpenPath={handleOpenPath}
              onOpenUrl={handleOpenUrl}
            />
          ) : nav.kind === 'oss' ? (
            <OssView
              snapshot={ossSnapshot}
              isDark={isDark}
              onSnapshotChange={setOssSnapshot}
              onNotify={notify}
              onJumpToWindows={handleJumpToWindows}
              onOpenPath={handleOpenPath}
              onOpenUrl={handleOpenUrl}
            />
          ) : nav.kind === 'backup' && snapshot ? (
            <BackupView
              hengDocRoot={snapshot.hengDocRoot}
              isDark={isDark}
              onNotify={notify}
              onOpenPath={handleOpenPath}
              onOpenRestoreDialog={setRestoreInspect}
            />
          ) : nav.kind === 'settings' && snapshot ? (
            <SettingsView
              appVersion={snapshot.appVersion || '1.6.0'}
              settings={snapshot.settings}
              androidToolchain={snapshot.androidToolchain}
              ossSnapshot={ossSnapshot}
              hotkeyConflict={snapshot.hotkeyConflict}
              selfDataDir={snapshot.selfDataDir}
              isDark={isDark}
              updateStatus={updateStatus}
              onSaveSettings={handleSaveSettings}
              onOssSnapshotChange={setOssSnapshot}
              onCheckUpdate={async () => {
                try {
                  const st = await api.checkAppUpdate();
                  setUpdateStatus(st);
                  if (st.phase === 'available' || st.phase === 'ready_to_install') {
                    setUpdateDialogOpen(true);
                  } else if (st.phase === 'up_to_date') {
                    notify('info', `当前已是最新版本 V${st.currentVersion}`);
                  } else if (st.phase === 'error') {
                    notify('error', st.error ?? '检查更新失败');
                  }
                } catch (e) {
                  notify('error', String(e));
                }
              }}
              onOpenUpdateDialog={() => setUpdateDialogOpen(true)}
              onSaveUpdateSettings={async (autoCheck) => {
                try {
                  await api.saveUpdateSettings(autoCheck);
                  setSnapshot((prev) =>
                    prev
                      ? {
                          ...prev,
                          settings: {
                            ...prev.settings,
                            update: {
                              autoCheck,
                              skippedVersion: prev.settings.update?.skippedVersion ?? '',
                              lastCheckedAt: prev.settings.update?.lastCheckedAt ?? 0,
                            },
                          },
                        }
                      : prev,
                  );
                } catch (e) {
                  notify('error', String(e));
                }
              }}
              onNotify={notify}
              onRescan={async () => {
                const snap = await api.rescanWorkspace();
                applySnapshot(snap);
                void api
                  .getAndroidDashboard(null, false)
                  .then(setAndroidSnapshot)
                  .catch(() => {});
                notify(
                  'success',
                  `扫描完成：桌面 ${snap.apps.length} 项 · Android ${snap.androidAppCount} 项`,
                );
              }}
              onRestoreHidden={async () => {
                const snap = await api.restoreHiddenApps();
                applySnapshot(snap);
                void api
                  .getAndroidDashboard(null, false)
                  .then(setAndroidSnapshot)
                  .catch(() => {});
                notify('success', '已恢复所有隐藏的自动发现项目');
              }}
              onOpenPath={handleOpenPath}
            />
          ) : (
            <AppGrid
              allApps={apps}
              filteredApps={filteredApps}
              androidByWinId={androidByWinId}
              hasOnlineAndroidDevice={hasOnlineAndroidDevice}
              activeGroup={activeGroup}
              sectionTitle={sectionTitle}
              canReorder={canReorder}
              search={search}
              onSearchChange={setSearch}
              viewMode={viewMode}
              onViewModeChange={handleViewModeChange}
              busyAppId={busyAppId}
              onAddApp={() => setAddOpen(true)}
              onSelectApp={setSelectedAppId}
              onReorder={(ids) => void handleReorderVisible(ids)}
              onOpenContextMenu={handleOpenContextMenu}
              onLaunchOrFocus={(id, silent) => void handleLaunchOrFocus(id, silent)}
              onCloseApp={(id) => void handleCloseApp(id)}
              onDeployNow={(id) => void handleDeployNow(id)}
              onDeployAllBuilt={() => void handleDeployAllBuilt()}
              onBuildAndDeploy={(id) => void handleBuildAndDeploy(id)}
              onOpenGitCommit={(item) =>
                setGitCommitTarget({ id: item.app.id, name: item.app.name, repoDir: item.app.repoDir })
              }
              onOpenBuildLog={() => setBuildDrawerOpen(true)}
              onJumpToAndroid={handleJumpToAndroid}
              onEditGroup={(g) => setGroupDialog({ open: true, editing: g })}
              onLaunchGroup={(id) => void handleLaunchGroup(id)}
              onCloseGroup={(id) => void handleCloseGroup(id)}
            />
          )}
        </main>
      </div>

      {/* Right-click context menu */}
      <AppContextMenu
        menu={contextMenu}
        pairedAndroid={contextMenu ? (androidByWinId.get(contextMenu.item.app.id) ?? null) : null}
        hasOnlineAndroidDevice={hasOnlineAndroidDevice}
        onClose={() => setContextMenu(null)}
        onLaunchOrFocus={(id, silent) => void handleLaunchOrFocus(id, silent)}
        onHideWindow={(id) => void handleHideWindow(id)}
        onCloseApp={(id) => void handleCloseApp(id)}
        onForceKill={(id) => void handleForceKill(id)}
        onDeployNow={(id) => void handleDeployNow(id)}
        onMarkUpToDate={(id) => void handleMarkUpToDate(id)}
        onBuildAndDeploy={(id) => void handleBuildAndDeploy(id)}
        onPairedLaunch={(winId, androidId) => void handlePairedLaunch(winId, androidId)}
        onPairedClose={(winId, androidId) => void handlePairedClose(winId, androidId)}
        onPairedBuild={(winId, androidId) => void handlePairedBuild(winId, androidId)}
        onJumpToAndroid={handleJumpToAndroid}
        onOpenGitCommit={(item) =>
          setGitCommitTarget({ id: item.app.id, name: item.app.name, repoDir: item.app.repoDir })
        }
        onOpenPath={handleOpenPath}
        onOpenUrl={handleOpenUrl}
        onInspect={setSelectedAppId}
        onRemove={setRemovePrompt}
      />

      {/* Drawers */}
      <AppDetailDrawer
        item={selectedApp}
        pairedAndroid={selectedApp ? (androidByWinId.get(selectedApp.app.id) ?? null) : null}
        hasOnlineAndroidDevice={hasOnlineAndroidDevice}
        isDark={isDark}
        onClose={() => setSelectedAppId(null)}
        onLaunchOrFocus={(id, silent) => void handleLaunchOrFocus(id, silent)}
        onCloseApp={(id) => void handleCloseApp(id)}
        onForceKill={(id) => void handleForceKill(id)}
        onDeployNow={(id) => void handleDeployNow(id)}
        onMarkUpToDate={(id) => void handleMarkUpToDate(id)}
        onBuildAndDeploy={(id) => void handleBuildAndDeploy(id)}
        onPairedLaunch={(winId, androidId) => void handlePairedLaunch(winId, androidId)}
        onPairedClose={(winId, androidId) => void handlePairedClose(winId, androidId)}
        onPairedBuild={(winId, androidId) => void handlePairedBuild(winId, androidId)}
        onJumpToAndroid={handleJumpToAndroid}
        onOpenGitCommit={(item) =>
          setGitCommitTarget({ id: item.app.id, name: item.app.name, repoDir: item.app.repoDir })
        }
        onToggleAutostart={(id, enabled) => void handleToggleAutostart(id, enabled)}
        onSaveApp={handleSaveApp}
        onRemoveApp={setRemovePrompt}
        onOpenPath={handleOpenPath}
        onOpenUrl={handleOpenUrl}
      />

      <BuildLogDrawer
        open={buildDrawerOpen}
        tasks={builds}
        selectedTaskId={selectedBuildTaskId}
        onSelectTask={setSelectedBuildTaskId}
        onCancelBuild={(id) => void handleCancelBuild(id)}
        onClose={() => setBuildDrawerOpen(false)}
      />

      {/* Dialogs */}
      <AddAppDialog
        open={addOpen}
        isDark={isDark}
        onOpenChange={setAddOpen}
        onSubmit={handleAddManualApp}
      />

      <GroupDialog
        open={groupDialog.open}
        editing={groupDialog.editing}
        apps={apps}
        isDark={isDark}
        onOpenChange={(o) => setGroupDialog((prev) => ({ ...prev, open: o }))}
        onSave={handleSaveGroup}
        onDelete={handleDeleteGroup}
      />

      <RestoreDialog
        inspect={restoreInspect}
        isDark={isDark}
        onClose={() => setRestoreInspect(null)}
        onRefreshInspect={setRestoreInspect}
        onRestored={(msg) => notify('success', msg)}
        onError={(msg) => notify('error', msg)}
      />

      <GitCommitDialog
        item={gitCommitTarget}
        isDark={isDark}
        onClose={() => setGitCommitTarget(null)}
        onOpenPath={handleOpenPath}
        onCommitted={handleGitCommitted}
      />

      {/* Force kill fallback dialog for non-tray apps that didn't exit on WM_CLOSE */}
      <GlassDialog
        alert
        open={Boolean(forceKillPrompt)}
        onOpenChange={(o) => !o && setForceKillPrompt(null)}
      >
        <GlassDialogContent className="w-[400px] max-w-[90vw]">
          <GlassDialogTitle>应用尚未退出</GlassDialogTitle>
          <GlassDialogDescription>
            {lastForceKillRef.current?.app.name} 收到关闭信号后仍未退出（可能有未保存弹窗）。是否强制终止进程？
          </GlassDialogDescription>
          <GlassDialogFooter className="mt-4">
            <GlassButton size="sm" onClick={() => setForceKillPrompt(null)}>
              取消
            </GlassButton>
            <GlassButton
              size="sm"
              material="tinted"
              icon={<Skull />}
              iconPosition="start"
              className="bg-rose-600 px-4! text-white"
              onClick={() => {
                const target = forceKillPrompt;
                setForceKillPrompt(null);
                if (target) void handleForceKill(target.app.id);
              }}
            >
              强制终止
            </GlassButton>
          </GlassDialogFooter>
        </GlassDialogContent>
      </GlassDialog>

      {/* Remove confirmation dialog */}
      <GlassDialog
        alert
        open={Boolean(removePrompt)}
        onOpenChange={(o) => !o && setRemovePrompt(null)}
      >
        <GlassDialogContent className="w-[400px] max-w-[90vw]">
          <GlassDialogTitle>移除应用</GlassDialogTitle>
          <GlassDialogDescription>
            确定从列表移除「{lastRemoveRef.current?.app.name}」？此操作不会删除硬盘上的程序文件或源码。
          </GlassDialogDescription>
          <GlassDialogFooter className="mt-4">
            <GlassButton size="sm" onClick={() => setRemovePrompt(null)}>
              取消
            </GlassButton>
            <GlassButton
              size="sm"
              material="tinted"
              className="bg-rose-600 px-4! text-white"
              onClick={() => {
                if (removePrompt) void handleConfirmRemove(removePrompt);
              }}
            >
              确认移除
            </GlassButton>
          </GlassDialogFooter>
        </GlassDialogContent>
      </GlassDialog>

      <AppUpdateDialog
        open={updateDialogOpen}
        status={updateStatus}
        onOpenChange={setUpdateDialogOpen}
        onStartDownload={async () => {
          try {
            await api.startAppUpdateDownload();
          } catch (e) {
            notify('error', String(e));
          }
        }}
        onCancelDownload={async () => {
          try {
            const st = await api.cancelAppUpdate();
            setUpdateStatus(st);
          } catch (e) {
            notify('error', String(e));
          }
        }}
        onApplyUpdate={async () => {
          try {
            await api.applyAppUpdate();
          } catch (e) {
            notify('error', String(e));
          }
        }}
        onSkipVersion={async (version) => {
          try {
            const st = await api.skipAppUpdateVersion(version);
            setUpdateStatus(st);
            notify('info', `已跳过 V${version}`);
          } catch (e) {
            notify('error', String(e));
          }
        }}
        onExportManual={async () => {
          try {
            const dest = await api.exportStagedWindowsUpdate();
            notify('success', `已导出至 ${dest}`);
          } catch (e) {
            notify('error', String(e));
          }
        }}
        onRelaunchAdmin={async () => {
          try {
            await api.relaunchAsAdmin();
          } catch (e) {
            notify('error', String(e));
          }
        }}
        onRetryCheck={async () => {
          try {
            const st = await api.checkAppUpdate();
            setUpdateStatus(st);
            if (st.phase === 'up_to_date') {
              notify('info', `当前已是最新版本 V${st.currentVersion}`);
              setUpdateDialogOpen(false);
            }
          } catch (e) {
            notify('error', String(e));
          }
        }}
      />

      <AppTooltipHost />
      <GlassToaster side="bottom" align="end" title="通知" />
    </div>
  );
}
