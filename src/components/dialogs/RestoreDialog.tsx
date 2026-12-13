import { useEffect, useState } from 'react';
import { AlertTriangle, Power, ShieldCheck } from 'lucide-react';
import { Checkbox } from '@/components/liquid-glass/controls/Checkbox';
import { GlassButton } from '@/components/liquid-glass/glass-button';
import {
  GlassDialog,
  GlassDialogContent,
  GlassDialogDescription,
  GlassDialogFooter,
  GlassDialogTitle,
} from '@/components/liquid-glass/glass-dialog';
import { api } from '@/lib/api';
import { formatBytes } from '@/lib/format';
import type { BackupInspectResult } from '@/types';

interface RestoreDialogProps {
  inspect: BackupInspectResult | null;
  isDark: boolean;
  onClose: () => void;
  onRefreshInspect: (updated: BackupInspectResult) => void;
  onRestored: (message: string) => void;
  onError: (message: string) => void;
}

export function RestoreDialog({
  inspect,
  isDark,
  onClose,
  onRefreshInspect,
  onRestored,
  onError,
}: RestoreDialogProps) {
  const [selected, setSelected] = useState<Record<string, boolean>>({});
  const [closingConflicts, setClosingConflicts] = useState(false);
  const [restoring, setRestoring] = useState(false);

  useEffect(() => {
    if (!inspect) return;
    const init: Record<string, boolean> = {};
    for (const e of inspect.entries) {
      init[e.dirName] = true;
    }
    setSelected(init);
  }, [inspect?.zipPath]);

  if (!inspect) return null;

  const selectedDirs = inspect.entries
    .filter((e) => selected[e.dirName])
    .map((e) => e.dirName);

  const activeConflicts = inspect.runningConflicts.filter((c) =>
    selectedDirs.includes(c.dirName),
  );

  const handleCloseConflicts = async () => {
    setClosingConflicts(true);
    try {
      const ids = Array.from(new Set(activeConflicts.map((c) => c.appId)));
      await api.closeAppsBatch(ids);
      const updated = await api.inspectHengBackup(inspect.zipPath);
      onRefreshInspect(updated);
    } catch (e) {
      onError(`关闭受影响应用失败: ${String(e)}`);
    } finally {
      setClosingConflicts(false);
    }
  };

  const handleRestore = async () => {
    if (selectedDirs.length === 0 || activeConflicts.length > 0) return;
    setRestoring(true);
    try {
      const res = await api.restoreHengBackup(inspect.zipPath, selectedDirs);
      onRestored(
        `已恢复 ${res.restoredDirs.length} 个目录（${res.restoredFiles} 个文件），覆盖前已自动留存保护快照`,
      );
      onClose();
    } catch (e) {
      onError(`恢复配置失败: ${String(e)}`);
    } finally {
      setRestoring(false);
    }
  };

  const theme = isDark ? 'dark' : 'light';

  return (
    <GlassDialog open={Boolean(inspect)} onOpenChange={(o) => !o && onClose()}>
      <GlassDialogContent className="w-[480px] max-w-[92vw]">
        <GlassDialogTitle>安全恢复 HengSwDoc 配置</GlassDialogTitle>
        <GlassDialogDescription>
          恢复前会自动为受影响的现有目录生成保护快照
        </GlassDialogDescription>

        <div className="mt-4 space-y-3 text-[13px]">
          <div className="truncate rounded-xl bg-black/[0.04] px-3 py-2 font-mono-code text-[11px] text-[#636C7A] dark:bg-white/[0.06] dark:text-[#98A4B8]">
            {inspect.zipPath}
          </div>

          <div className="max-h-48 space-y-1 overflow-y-auto rounded-2xl border border-black/[0.08] bg-white/50 p-2 dark:border-white/[0.1] dark:bg-white/[0.04]">
            {inspect.entries.map((entry) => (
              <div
                key={entry.dirName}
                className="flex items-center gap-2.5 rounded-xl px-2 py-1.5"
              >
                <Checkbox
                  size="sm"
                  theme={theme}
                  label=""
                  checked={!!selected[entry.dirName]}
                  onChange={(checked) =>
                    setSelected((prev) => ({ ...prev, [entry.dirName]: checked }))
                  }
                />
                <span className="flex-1 font-medium">{entry.dirName}</span>
                <span className="text-[11px] text-[#7D8796] tabular-nums">
                  {entry.fileCount} 文件 · {formatBytes(entry.totalBytes)}
                </span>
              </div>
            ))}
          </div>

          {activeConflicts.length > 0 && (
            <div className="space-y-2 rounded-2xl border border-amber-500/35 bg-amber-500/12 p-3 text-[12px] text-amber-800 dark:text-amber-200">
              <div className="flex items-center gap-1.5 font-semibold">
                <AlertTriangle className="h-4 w-4 shrink-0" />
                <span>检测到受影响应用正在运行</span>
              </div>
              <div>
                {activeConflicts.map((c) => c.appName).join('、')} 正在运行中，请先关闭后再恢复，避免写入冲突。
              </div>
              <GlassButton
                size="sm"
                material="tinted"
                disabled={closingConflicts}
                onClick={() => void handleCloseConflicts()}
                icon={<Power />}
                iconPosition="start"
                className="bg-amber-600 px-3! text-white"
              >
                {closingConflicts ? '正在关闭…' : '一键关闭受影响应用'}
              </GlassButton>
            </div>
          )}
        </div>

        <GlassDialogFooter className="mt-5">
          <GlassButton size="sm" onClick={onClose}>
            取消
          </GlassButton>
          <GlassButton
            size="sm"
            material="tinted"
            disabled={selectedDirs.length === 0 || activeConflicts.length > 0 || restoring}
            onClick={() => void handleRestore()}
            icon={<ShieldCheck />}
            iconPosition="start"
            className="bg-[#007AFF] px-4! text-white disabled:opacity-45"
          >
            {restoring ? '正在恢复…' : `安全恢复 (${selectedDirs.length})`}
          </GlassButton>
        </GlassDialogFooter>
      </GlassDialogContent>
    </GlassDialog>
  );
}
