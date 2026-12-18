import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  AppWindow,
  ArrowUpRight,
  CheckCircle2,
  ExternalLink,
  EyeOff,
  FolderCode,
  FolderCog,
  FolderOpen,
  GitCommitHorizontal,
  Hammer,
  Play,
  Power,
  Settings2,
  Skull,
  Smartphone,
  Trash2,
  Upload,
} from 'lucide-react';
import type { AndroidAppView, ManagedAppView } from '@/types';

export interface ContextMenuState {
  x: number;
  y: number;
  item: ManagedAppView;
}

interface AppContextMenuProps {
  menu: ContextMenuState | null;
  pairedAndroid?: AndroidAppView | null;
  hasOnlineAndroidDevice?: boolean;
  onClose: () => void;
  onLaunchOrFocus: (appId: string, silent?: boolean) => void;
  onHideWindow: (appId: string) => void;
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
  onOpenPath: (path: string) => void;
  onOpenUrl: (url: string) => void;
  onInspect: (appId: string) => void;
  onRemove: (item: ManagedAppView) => void;
}

export function AppContextMenu({
  menu,
  pairedAndroid = null,
  hasOnlineAndroidDevice = false,
  onClose,
  onLaunchOrFocus,
  onHideWindow,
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
  onOpenPath,
  onOpenUrl,
  onInspect,
  onRemove,
}: AppContextMenuProps) {
  const ref = useRef<HTMLDivElement | null>(null);
  const [pos, setPos] = useState({ left: 0, top: 0 });

  useLayoutEffect(() => {
    if (!menu || !ref.current) return;
    const rect = ref.current.getBoundingClientRect();
    const pad = 10;
    const left = Math.min(menu.x, window.innerWidth - rect.width - pad);
    const top = Math.min(menu.y, window.innerHeight - rect.height - pad);
    setPos({ left: Math.max(pad, left), top: Math.max(pad, top) });
  }, [menu]);

  useEffect(() => {
    if (!menu) return;
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) {
        onClose();
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [menu, onClose]);

  if (!menu) return null;

  const { item } = menu;
  const { app, runtime, gitBuild, hengDoc, effectiveExePath } = item;
  const isRunning = runtime.state !== 'stopped';
  const rowCls =
    'flex w-full cursor-pointer items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-[13px] transition hover:bg-[#007AFF] hover:text-white';

  const act = (fn: () => void) => {
    onClose();
    fn();
  };

  return (
    <div
      ref={ref}
      style={{ left: pos.left, top: pos.top }}
      className="fixed z-50 w-52 rounded-2xl border border-black/[0.09] bg-white/88 p-1.5 text-[#1D1D1F] shadow-xl backdrop-blur-2xl dark:border-white/[0.14] dark:bg-[#1B202E]/92 dark:text-[#F3F5F9]"
    >
      <button type="button" className={rowCls} onClick={() => act(() => onLaunchOrFocus(app.id, false))}>
        {isRunning ? <AppWindow className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
        <span>{isRunning ? '置顶 / 唤醒窗口' : '打开应用'}</span>
      </button>

      {!isRunning && app.silentArgs.length > 0 && (
        <button type="button" className={rowCls} onClick={() => act(() => onLaunchOrFocus(app.id, true))}>
          <EyeOff className="h-3.5 w-3.5" />
          <span>静默后台启动</span>
        </button>
      )}

      {runtime.state === 'runningForeground' && (
        <button type="button" className={rowCls} onClick={() => act(() => onHideWindow(app.id))}>
          <EyeOff className="h-3.5 w-3.5" />
          <span>{app.trayResident ? '隐藏到托盘' : '最小化窗口'}</span>
        </button>
      )}

      {isRunning && (
        <>
          <button type="button" className={rowCls} onClick={() => act(() => onCloseApp(app.id))}>
            <Power className="h-3.5 w-3.5" />
            <span>关闭应用</span>
          </button>
          <button
            type="button"
            className="flex w-full cursor-pointer items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-[13px] text-rose-600 transition hover:bg-rose-500 hover:text-white dark:text-rose-400"
            onClick={() => act(() => onForceKill(app.id))}
          >
            <Skull className="h-3.5 w-3.5" />
            <span>强制终止进程</span>
          </button>
        </>
      )}

      {gitBuild.hasRepo && (
        <>
          <div className="my-1 h-px bg-black/[0.07] dark:bg-white/[0.09]" />
          <button
            type="button"
            disabled={item.isBuilding}
            className={`${rowCls} disabled:opacity-45`}
            onClick={() => act(() => onBuildAndDeploy(app.id))}
          >
            <Hammer className="h-3.5 w-3.5" />
            <span>重新构建并部署</span>
          </button>
          {gitBuild.buildExeExists && (
            <button type="button" className={rowCls} onClick={() => act(() => onDeployNow(app.id))}>
              <Upload className="h-3.5 w-3.5" />
              <span>部署现有 Release 产物</span>
            </button>
          )}
          {gitBuild.syncState === 'buildBehind' && (
            <button
              type="button"
              disabled={item.isBuilding}
              className={`${rowCls} disabled:opacity-45`}
              onClick={() => act(() => onMarkUpToDate(app.id))}
            >
              <CheckCircle2 className="h-3.5 w-3.5" />
              <span>标记为最新</span>
            </button>
          )}
          {gitBuild.dirtyCount > 0 && (
            <button
              type="button"
              className={rowCls}
              onClick={() => act(() => onOpenGitCommit(item))}
            >
              <GitCommitHorizontal className="h-3.5 w-3.5" />
              <span>提交改动 ({gitBuild.dirtyCount})</span>
            </button>
          )}
        </>
      )}

      {pairedAndroid && (
        <>
          <div className="my-1 h-px bg-black/[0.07] dark:bg-white/[0.09]" />
          {hasOnlineAndroidDevice && Boolean(pairedAndroid.deviceState?.installed) && (
            <button
              type="button"
              className={rowCls}
              onClick={() => act(() => onPairedLaunch(app.id, pairedAndroid.app.id))}
            >
              <Play className="h-3.5 w-3.5" />
              <span>双端联启 (PC + 手机)</span>
            </button>
          )}
          {hasOnlineAndroidDevice &&
            (isRunning || Boolean(pairedAndroid.deviceState?.running)) && (
              <button
                type="button"
                className={rowCls}
                onClick={() => act(() => onPairedClose(app.id, pairedAndroid.app.id))}
              >
                <Power className="h-3.5 w-3.5" />
                <span>双端关闭</span>
              </button>
            )}
          {gitBuild.hasRepo && Boolean(pairedAndroid.app.projectDir) && (
            <button
              type="button"
              disabled={item.isBuilding || pairedAndroid.isBuilding}
              className={`${rowCls} disabled:opacity-45`}
              onClick={() => act(() => onPairedBuild(app.id, pairedAndroid.app.id))}
            >
              <Hammer className="h-3.5 w-3.5" />
              <span>双端重编部署</span>
            </button>
          )}
          <button
            type="button"
            className={rowCls}
            onClick={() => act(() => onJumpToAndroid(pairedAndroid.app.id))}
          >
            <Smartphone className="h-3.5 w-3.5" />
            <span className="flex-1 text-left">查看关联 Android 端</span>
            <ArrowUpRight className="h-3 w-3 opacity-60" />
          </button>
        </>
      )}

      <div className="my-1 h-px bg-black/[0.07] dark:bg-white/[0.09]" />

      {effectiveExePath && (
        <button type="button" className={rowCls} onClick={() => act(() => onOpenPath(effectiveExePath))}>
          <FolderOpen className="h-3.5 w-3.5" />
          <span>定位可执行文件</span>
        </button>
      )}
      {app.repoDir && (
        <button type="button" className={rowCls} onClick={() => act(() => onOpenPath(app.repoDir!))}>
          <FolderCode className="h-3.5 w-3.5" />
          <span>打开源码仓库目录</span>
        </button>
      )}
      {hengDoc && (
        <button type="button" className={rowCls} onClick={() => act(() => onOpenPath(hengDoc.fullPath))}>
          <FolderCog className="h-3.5 w-3.5" />
          <span>打开 HengSwDoc 配置</span>
        </button>
      )}
      {gitBuild.remoteUrl && (
        <button type="button" className={rowCls} onClick={() => act(() => onOpenUrl(gitBuild.remoteUrl!))}>
          <ExternalLink className="h-3.5 w-3.5" />
          <span>打开 GitHub 仓库</span>
        </button>
      )}

      <div className="my-1 h-px bg-black/[0.07] dark:bg-white/[0.09]" />

      <button type="button" className={rowCls} onClick={() => act(() => onInspect(app.id))}>
        <Settings2 className="h-3.5 w-3.5" />
        <span>详情与配置</span>
      </button>
      <button
        type="button"
        className="flex w-full cursor-pointer items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-[13px] text-rose-600 transition hover:bg-rose-500 hover:text-white dark:text-rose-400"
        onClick={() => act(() => onRemove(item))}
      >
        <Trash2 className="h-3.5 w-3.5" />
        <span>从列表移除</span>
      </button>
    </div>
  );
}
