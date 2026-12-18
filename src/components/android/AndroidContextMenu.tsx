import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  ArrowUpRight,
  Bug,
  CheckCircle2,
  Download,
  Eraser,
  ExternalLink,
  FolderCode,
  FolderOpen,
  GitCommitHorizontal,
  Hammer,
  Monitor,
  Play,
  Power,
  Settings2,
  Square,
  Trash2,
  Unplug,
} from 'lucide-react';
import type { AndroidAppView, ManagedAppView } from '@/types';

export interface AndroidContextMenuState {
  x: number;
  y: number;
  item: AndroidAppView;
}

interface AndroidContextMenuProps {
  menu: AndroidContextMenuState | null;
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
  onOpenPath: (path: string) => void;
  onOpenUrl: (url: string) => void;
  onInspect: (appId: string) => void;
  onRemove: (item: AndroidAppView) => void;
}

export function AndroidContextMenu({
  menu,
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
  onOpenPath,
  onOpenUrl,
  onInspect,
  onRemove,
}: AndroidContextMenuProps) {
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
      if (ref.current && !ref.current.contains(e.target as Node)) onClose();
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
  const { app, gitBuild, deviceState } = item;
  const hasProject = Boolean(app.projectDir);
  const installed = Boolean(deviceState?.installed);
  const hasApk = Boolean(
    gitBuild.effectiveApkPath &&
      (gitBuild.builtApkExists || gitBuild.archivedApkExists || app.sourceKind === 'manualApk'),
  );

  const rowCls =
    'flex w-full cursor-pointer items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-[13px] transition hover:bg-[#007AFF] hover:text-white disabled:opacity-45';
  const dangerRowCls =
    'flex w-full cursor-pointer items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-[13px] text-rose-600 transition hover:bg-rose-500 hover:text-white dark:text-rose-400';

  const act = (fn: () => void) => {
    onClose();
    fn();
  };

  return (
    <div
      ref={ref}
      style={{ left: pos.left, top: pos.top }}
      className="fixed z-50 w-56 rounded-2xl border border-black/[0.09] bg-white/88 p-1.5 text-[#1D1D1F] shadow-xl backdrop-blur-2xl dark:border-white/[0.14] dark:bg-[#1B202E]/92 dark:text-[#F3F5F9]"
    >
      {hasOnlineDevice && installed && (
        <>
          <button type="button" className={rowCls} onClick={() => act(() => onLaunch(app.id))}>
            <Play className="h-3.5 w-3.5" />
            <span>在真机打开</span>
          </button>
          <button type="button" className={rowCls} onClick={() => act(() => onForceStop(app.id))}>
            <Square className="h-3.5 w-3.5" />
            <span>强制停止</span>
          </button>
        </>
      )}

      {hasProject && (
        <>
          {hasOnlineDevice && (
            <button
              type="button"
              disabled={item.isBuilding}
              className={rowCls}
              onClick={() => act(() => onBuildAndInstall(app.id))}
            >
              <Hammer className="h-3.5 w-3.5" />
              <span>编译并安装</span>
            </button>
          )}
          <button
            type="button"
            disabled={item.isBuilding}
            className={rowCls}
            onClick={() => act(() => onBuildOnly(app.id))}
          >
            <Hammer className="h-3.5 w-3.5" />
            <span>仅编译并归档 APK</span>
          </button>
          {gitBuild.hasRepo && gitBuild.syncState === 'buildBehind' && (
            <button
              type="button"
              disabled={item.isBuilding}
              className={rowCls}
              onClick={() => act(() => onMarkUpToDate(app.id))}
            >
              <CheckCircle2 className="h-3.5 w-3.5" />
              <span>标记为最新</span>
            </button>
          )}
        </>
      )}

      {hasOnlineDevice && hasApk && (
        <button type="button" className={rowCls} onClick={() => act(() => onInstallExisting(app.id))}>
          <Download className="h-3.5 w-3.5" />
          <span>{installed ? '覆盖安装现有 APK' : '安装现有 APK'}</span>
        </button>
      )}

      {hasOnlineDevice && installed && (
        <>
          <div className="my-1 h-px bg-black/[0.07] dark:bg-white/[0.09]" />
          <button
            type="button"
            className={rowCls}
            onClick={() => act(() => onCaptureCrashLog(item))}
          >
            <Bug className="h-3.5 w-3.5" />
            <span>抓取最近崩溃日志</span>
          </button>
          <button type="button" className={rowCls} onClick={() => act(() => onClearData(item))}>
            <Eraser className="h-3.5 w-3.5" />
            <span>清除应用数据</span>
          </button>
          <button type="button" className={dangerRowCls} onClick={() => act(() => onUninstall(item))}>
            <Unplug className="h-3.5 w-3.5" />
            <span>从真机卸载</span>
          </button>
        </>
      )}

      {pairedWindows && (
        <>
          <div className="my-1 h-px bg-black/[0.07] dark:bg-white/[0.09]" />
          {hasOnlineDevice && installed && (
            <button
              type="button"
              className={rowCls}
              onClick={() => act(() => onPairedLaunch(pairedWindows.app.id, app.id))}
            >
              <Play className="h-3.5 w-3.5" />
              <span>双端联启 (PC + 手机)</span>
            </button>
          )}
          {hasOnlineDevice &&
            (pairedWindows.runtime.state !== 'stopped' || Boolean(deviceState?.running)) && (
              <button
                type="button"
                className={rowCls}
                onClick={() => act(() => onPairedClose(pairedWindows.app.id, app.id))}
              >
                <Power className="h-3.5 w-3.5" />
                <span>双端关闭</span>
              </button>
            )}
          {hasProject && pairedWindows.gitBuild.hasRepo && (
            <button
              type="button"
              disabled={item.isBuilding || pairedWindows.isBuilding}
              className={rowCls}
              onClick={() => act(() => onPairedBuild(pairedWindows.app.id, app.id))}
            >
              <Hammer className="h-3.5 w-3.5" />
              <span>双端重编部署</span>
            </button>
          )}
          <button
            type="button"
            className={rowCls}
            onClick={() => act(() => onJumpToWindows(pairedWindows.app.id))}
          >
            <Monitor className="h-3.5 w-3.5" />
            <span className="flex-1 text-left">查看关联 Windows 端</span>
            <ArrowUpRight className="h-3 w-3 opacity-60" />
          </button>
        </>
      )}

      {(gitBuild.hasRepo || gitBuild.effectiveApkPath || app.repoDir) && (
        <>
          <div className="my-1 h-px bg-black/[0.07] dark:bg-white/[0.09]" />
          {gitBuild.hasRepo && gitBuild.dirtyCount > 0 && (
            <button
              type="button"
              className={rowCls}
              onClick={() => act(() => onOpenGitCommit(item))}
            >
              <GitCommitHorizontal className="h-3.5 w-3.5" />
              <span>提交改动 ({gitBuild.dirtyCount})</span>
            </button>
          )}
          {gitBuild.effectiveApkPath && (
            <button
              type="button"
              className={rowCls}
              onClick={() => act(() => onOpenPath(gitBuild.effectiveApkPath!))}
            >
              <FolderOpen className="h-3.5 w-3.5" />
              <span>定位 APK 文件</span>
            </button>
          )}
          {app.repoDir && (
            <button
              type="button"
              className={rowCls}
              onClick={() => act(() => onOpenPath(app.repoDir!))}
            >
              <FolderCode className="h-3.5 w-3.5" />
              <span>打开源码仓库目录</span>
            </button>
          )}
          {gitBuild.remoteUrl && (
            <button
              type="button"
              className={rowCls}
              onClick={() => act(() => onOpenUrl(gitBuild.remoteUrl!))}
            >
              <ExternalLink className="h-3.5 w-3.5" />
              <span>打开 GitHub 仓库</span>
            </button>
          )}
        </>
      )}

      <div className="my-1 h-px bg-black/[0.07] dark:bg-white/[0.09]" />
      <button type="button" className={rowCls} onClick={() => act(() => onInspect(app.id))}>
        <Settings2 className="h-3.5 w-3.5" />
        <span>详情与配置</span>
      </button>
      <button type="button" className={dangerRowCls} onClick={() => act(() => onRemove(item))}>
        <Trash2 className="h-3.5 w-3.5" />
        <span>从列表移除</span>
      </button>
    </div>
  );
}
