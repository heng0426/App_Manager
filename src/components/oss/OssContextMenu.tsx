import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  AppWindow,
  ArrowUpCircle,
  ArrowUpRight,
  ExternalLink,
  FolderOpen,
  Link2,
  Monitor,
  Play,
  RefreshCw,
  Settings2,
  Trash2,
} from 'lucide-react';
import type { OssAppView } from '@/types/oss';

export interface OssContextMenuState {
  x: number;
  y: number;
  item: OssAppView;
}

interface OssContextMenuProps {
  menu: OssContextMenuState | null;
  onClose: () => void;
  onLaunchOrFocus: (appId: string) => void;
  onQuickUpdate: (appId: string) => void;
  onCheckSingleUpdate: (appId: string) => void;
  onLinkToWindows: (appId: string) => void;
  onJumpToWindows: (managedAppId: string) => void;
  onOpenPath: (path: string) => void;
  onOpenUrl: (url: string) => void;
  onInspect: (appId: string) => void;
  onRemoveRecord: (appId: string) => void;
}

export function OssContextMenu({
  menu,
  onClose,
  onLaunchOrFocus,
  onQuickUpdate,
  onCheckSingleUpdate,
  onLinkToWindows,
  onJumpToWindows,
  onOpenPath,
  onOpenUrl,
  onInspect,
  onRemoveRecord,
}: OssContextMenuProps) {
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
  const { app, running, exeExists, updateState, latestRelease, activeTask } = item;
  const hasUpdate = updateState === 'updateAvailable' && Boolean(latestRelease);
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
      {exeExists && (
        <button type="button" className={rowCls} onClick={() => act(() => onLaunchOrFocus(app.id))}>
          {running ? <AppWindow className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
          <span>{running ? '置顶 / 唤醒窗口' : '打开应用'}</span>
        </button>
      )}

      {hasUpdate && (
        <button
          type="button"
          disabled={Boolean(activeTask)}
          className={`${rowCls} disabled:opacity-45`}
          onClick={() => act(() => onQuickUpdate(app.id))}
        >
          <ArrowUpCircle className="h-3.5 w-3.5" />
          <span>立即更新 (v{latestRelease!.version})</span>
        </button>
      )}

      <button
        type="button"
        className={rowCls}
        onClick={() => act(() => onCheckSingleUpdate(app.id))}
      >
        <RefreshCw className="h-3.5 w-3.5" />
        <span>检查最新版本</span>
      </button>

      <div className="my-1 h-px bg-black/[0.07] dark:bg-white/[0.09]" />

      {app.linkedManagedAppId ? (
        <button
          type="button"
          className={rowCls}
          onClick={() => act(() => onJumpToWindows(app.linkedManagedAppId!))}
        >
          <Monitor className="h-3.5 w-3.5" />
          <span className="flex-1 text-left">查看关联 Windows 应用</span>
          <ArrowUpRight className="h-3 w-3 opacity-60" />
        </button>
      ) : (
        exeExists && (
          <button
            type="button"
            className={rowCls}
            onClick={() => act(() => onLinkToWindows(app.id))}
          >
            <Link2 className="h-3.5 w-3.5" />
            <span>加入 Windows 应用</span>
          </button>
        )
      )}

      {app.installDir && (
        <button
          type="button"
          className={rowCls}
          onClick={() => act(() => onOpenPath(app.installDir!))}
        >
          <FolderOpen className="h-3.5 w-3.5" />
          <span>打开安装目录</span>
        </button>
      )}

      <button
        type="button"
        className={rowCls}
        onClick={() => act(() => onOpenUrl(`https://github.com/${app.repoFullName}`))}
      >
        <ExternalLink className="h-3.5 w-3.5" />
        <span>打开 GitHub 仓库</span>
      </button>

      <div className="my-1 h-px bg-black/[0.07] dark:bg-white/[0.09]" />

      <button type="button" className={rowCls} onClick={() => act(() => onInspect(app.id))}>
        <Settings2 className="h-3.5 w-3.5" />
        <span>详情与配置</span>
      </button>

      <button
        type="button"
        className="flex w-full cursor-pointer items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-[13px] text-rose-600 transition hover:bg-rose-500 hover:text-white dark:text-rose-400"
        onClick={() => act(() => onRemoveRecord(app.id))}
      >
        <Trash2 className="h-3.5 w-3.5" />
        <span>仅从列表移出</span>
      </button>
    </div>
  );
}
