import { useEffect, useState } from 'react';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { Copy, Minus, RefreshCw, Square, Terminal, X } from 'lucide-react';
import { GlassButton } from '@/components/liquid-glass/glass-button';
import {
  GlassButtonGroup,
  GlassButtonGroupItem,
  GlassButtonGroupSeparator,
} from '@/components/liquid-glass/glass-button-group';

interface TitleBarProps {
  hotkeyLabel?: string;
  hotkeyConflict?: string | null;
  activeBuildCount?: number;
  refreshing?: boolean;
  onRefresh?: () => void;
  onToggleBuildLogs?: () => void;
}

export function TitleBar({
  hotkeyLabel,
  hotkeyConflict,
  activeBuildCount = 0,
  refreshing = false,
  onRefresh,
  onToggleBuildLogs,
}: TitleBarProps) {
  const [maximized, setMaximized] = useState(false);

  useEffect(() => {
    const win = getCurrentWindow();
    void win.isMaximized().then(setMaximized).catch(() => {});
    let unlisten: (() => void) | undefined;
    void win
      .onResized(() => {
        void win.isMaximized().then(setMaximized).catch(() => {});
      })
      .then((fn) => {
        unlisten = fn;
      })
      .catch(() => {});
    return () => {
      unlisten?.();
    };
  }, []);

  const handleMinimize = () => void getCurrentWindow().minimize().catch(() => {});
  const handleToggleMax = () => void getCurrentWindow().toggleMaximize().catch(() => {});
  const handleClose = () => void getCurrentWindow().close().catch(() => {});

  return (
    <header className="sticky top-0 z-30 shrink-0 border-b border-black/[0.07] bg-[#EEF2F7]/80 backdrop-blur-xl dark:border-white/[0.08] dark:bg-[#0B0E14]/82">
      <div className="flex h-[50px] w-full items-center px-3.5 select-none">
        <div data-tauri-drag-region className="flex shrink-0 items-center gap-2.5">
          <div
            data-tauri-drag-region
            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-[9px] bg-gradient-to-br from-[#0A84FF] via-[#3B6EFF] to-[#5E5CE6] shadow-xs"
          >
            <svg
              viewBox="0 0 24 24"
              className="pointer-events-none h-4 w-4 text-white"
              fill="none"
            >
              <rect x="4" y="4" width="6.5" height="6.5" rx="2" fill="currentColor" fillOpacity="0.95" />
              <rect x="13.5" y="4" width="6.5" height="6.5" rx="2" fill="#7BF5D4" />
              <rect x="4" y="13.5" width="6.5" height="6.5" rx="2" fill="currentColor" fillOpacity="0.72" />
              <rect x="13.5" y="13.5" width="6.5" height="6.5" rx="2" fill="currentColor" fillOpacity="0.95" />
            </svg>
          </div>
          <span
            data-tauri-drag-region
            className="text-[14px] font-semibold tracking-tight text-[#1D1D1F] dark:text-[#F3F5F9]"
          >
            App Manager
          </span>
        </div>

        <div data-tauri-drag-region className="min-w-2 flex-1 self-stretch" />

        <div className="flex shrink-0 items-center gap-2">
          {hotkeyLabel && (
            <span
              data-tooltip={hotkeyConflict ?? `全局呼出快捷键：${hotkeyLabel}`}
              className={`hidden items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-medium tabular-nums sm:inline-flex ${
                hotkeyConflict
                  ? 'border-amber-500/35 bg-amber-500/12 text-amber-700 dark:text-amber-300'
                  : 'border-black/[0.08] bg-white/55 text-[#4E5969] dark:border-white/[0.1] dark:bg-white/[0.06] dark:text-[#A9B4C4]'
              }`}
            >
              {hotkeyConflict ? '热键冲突' : hotkeyLabel}
            </span>
          )}

          {onToggleBuildLogs && (
            <GlassButton
              size="sm"
              material={activeBuildCount > 0 ? 'tinted' : 'clear'}
              onClick={onToggleBuildLogs}
              icon={<Terminal />}
              iconPosition="start"
              className={
                activeBuildCount > 0
                  ? 'bg-[#007AFF] px-2.5! text-white dark:bg-[#0A84FF]'
                  : 'px-2.5!'
              }
            >
              {activeBuildCount > 0 ? `构建中 (${activeBuildCount})` : '日志'}
            </GlassButton>
          )}

          {onRefresh && (
            <GlassButton
              size="sm"
              onClick={onRefresh}
              icon={<RefreshCw className={refreshing ? 'animate-spin' : undefined} />}
              iconPosition="start"
              className="px-2.5!"
            >
              刷新
            </GlassButton>
          )}

          <GlassButtonGroup
            size="sm"
            material="clear"
            aria-label="窗口控制"
            className="ml-0.5"
          >
            <GlassButtonGroupItem
              onClick={handleMinimize}
              aria-label="最小化"
              data-tooltip="最小化"
              className="px-2.5!"
            >
              <Minus />
            </GlassButtonGroupItem>
            <GlassButtonGroupItem
              onClick={handleToggleMax}
              aria-label={maximized ? '还原' : '最大化'}
              data-tooltip={maximized ? '还原' : '最大化'}
              className="px-2.5!"
            >
              {maximized ? <Copy /> : <Square />}
            </GlassButtonGroupItem>
            <GlassButtonGroupSeparator />
            <GlassButtonGroupItem
              onClick={handleClose}
              aria-label="关闭"
              data-tooltip="关闭"
              className="px-2.5! text-rose-600 hover:text-rose-700 dark:text-rose-400 dark:hover:text-rose-300"
            >
              <X />
            </GlassButtonGroupItem>
          </GlassButtonGroup>
        </div>
      </div>
    </header>
  );
}
