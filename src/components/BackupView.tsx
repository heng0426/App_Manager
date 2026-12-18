import { useEffect, useState } from 'react';
import { Archive, Download, FolderOpen, RefreshCw, Upload } from 'lucide-react';
import { Checkbox } from '@/components/liquid-glass/controls/Checkbox';
import { Switch } from '@/components/liquid-glass/controls/Switch';
import { GlassButton } from '@/components/liquid-glass/glass-button';
import { GlassCard } from '@/components/liquid-glass/glass-card';
import { api, pickBackupZipOpen, pickBackupZipSave } from '@/lib/api';
import { formatBytes, formatTimestamp } from '@/lib/format';
import type { BackupInspectResult, HengDocSummary } from '@/types';

interface BackupViewProps {
  hengDocRoot: string;
  isDark: boolean;
  onNotify: (kind: 'success' | 'error' | 'info', msg: string) => void;
  onOpenPath: (path: string) => void;
  onOpenRestoreDialog: (inspect: BackupInspectResult) => void;
}

export function BackupView({
  hengDocRoot,
  isDark,
  onNotify,
  onOpenPath,
  onOpenRestoreDialog,
}: BackupViewProps) {
  const [docs, setDocs] = useState<HengDocSummary[]>([]);
  const [selected, setSelected] = useState<Record<string, boolean>>({});
  const [includeInternalBackups, setIncludeInternalBackups] = useState(false);
  const [loading, setLoading] = useState(false);
  const [exporting, setExporting] = useState(false);

  const load = async () => {
    setLoading(true);
    try {
      const list = await api.listHengDocs();
      setDocs(list);
      setSelected((prev) => {
        const next: Record<string, boolean> = {};
        for (const item of list) {
          next[item.dirName] = prev[item.dirName] ?? true;
        }
        return next;
      });
    } catch (e) {
      onNotify('error', `读取 HengSwDoc 目录失败: ${String(e)}`);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const selectedNames = docs.filter((d) => selected[d.dirName]).map((d) => d.dirName);
  const totalBytes = docs
    .filter((d) => selected[d.dirName])
    .reduce((acc, d) => acc + d.totalBytes, 0);

  const handleExport = async () => {
    if (selectedNames.length === 0) {
      onNotify('info', '请先勾选至少一个配置目录');
      return;
    }
    const now = new Date();
    const pad = (n: number) => String(n).padStart(2, '0');
    const defaultName = `HengSwDoc-backup-${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}.zip`;
    const dest = await pickBackupZipSave(defaultName);
    if (!dest) return;

    setExporting(true);
    try {
      const res = await api.exportHengDocs(selectedNames, includeInternalBackups, dest);
      onNotify(
        'success',
        `已导出 ${res.dirCount} 个软件配置（${res.fileCount} 文件 · ${formatBytes(res.totalBytes)}）`,
      );
    } catch (e) {
      onNotify('error', `导出失败: ${String(e)}`);
    } finally {
      setExporting(false);
    }
  };

  const handlePickRestore = async () => {
    const zipPath = await pickBackupZipOpen();
    if (!zipPath) return;
    try {
      const inspected = await api.inspectHengBackup(zipPath);
      onOpenRestoreDialog(inspected);
    } catch (e) {
      onNotify('error', `解析备份包失败: ${String(e)}`);
    }
  };

  const theme = isDark ? 'dark' : 'light';

  return (
    <div className="flex h-full flex-col overflow-x-hidden overflow-y-auto px-5 py-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-[17px] font-semibold tracking-tight">HengSwDoc 配置中心</h2>
          <div className="mt-0.5 font-mono-code text-[12px] text-[#6E7787] dark:text-[#8E9AB0]">
            {hengDocRoot}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <GlassButton
            size="sm"
            onClick={() => onOpenPath(hengDocRoot)}
            icon={<FolderOpen />}
            iconPosition="start"
            className="px-3!"
          >
            打开根目录
          </GlassButton>
          <GlassButton
            size="sm"
            onClick={() => void load()}
            icon={<RefreshCw className={loading ? 'animate-spin' : undefined} />}
            iconPosition="start"
            className="px-3!"
          >
            刷新
          </GlassButton>
          <GlassButton
            size="sm"
            onClick={() => void handlePickRestore()}
            icon={<Upload />}
            iconPosition="start"
            className="px-3.5!"
          >
            恢复备份…
          </GlassButton>
          <GlassButton
            size="sm"
            material="tinted"
            disabled={exporting || selectedNames.length === 0}
            onClick={() => void handleExport()}
            icon={<Download />}
            iconPosition="start"
            className="bg-[#007AFF] px-4! text-white"
          >
            {exporting
              ? '打包中…'
              : `导出 Zip (${selectedNames.length} · ${formatBytes(totalBytes)})`}
          </GlassButton>
        </div>
      </div>

      <GlassCard className="mt-4 flex items-center justify-between rounded-2xl px-4 py-3">
        <div className="flex items-center gap-3 text-[13px]">
          <button
            type="button"
            onClick={() => {
              const allChecked = selectedNames.length === docs.length;
              const next: Record<string, boolean> = {};
              for (const d of docs) next[d.dirName] = !allChecked;
              setSelected(next);
            }}
            className="cursor-pointer font-medium text-[#007AFF] hover:underline dark:text-[#4EA8FF]"
          >
            {selectedNames.length === docs.length ? '取消全选' : '全选全部目录'}
          </button>
          <span className="text-[#7D8796] tabular-nums">
            共 {docs.length} 个目录
          </span>
        </div>

        <div className="flex items-center gap-2.5 text-[13px]">
          <span className="text-[#4E5969] dark:text-[#B5C0D0]">包含内部 backups/ 历史快照</span>
          <Switch
            size="sm"
            theme={theme}
            label=""
            checked={includeInternalBackups}
            onChange={setIncludeInternalBackups}
          />
        </div>
      </GlassCard>

      <GlassCard className="mt-3.5 mb-6 divide-y divide-black/[0.06] overflow-hidden rounded-2xl dark:divide-white/[0.07]">
        {docs.length === 0 ? (
          <div className="flex flex-col items-center justify-center gap-2 py-12 text-sm text-[#7D8796]">
            <Archive className="h-8 w-8 opacity-40" />
            <span>未检测到 HengSwDoc 子目录</span>
          </div>
        ) : (
          docs.map((doc) => (
            <div
              key={doc.dirName}
              className="flex items-center gap-3 px-4 py-3 transition hover:bg-black/[0.025] dark:hover:bg-white/[0.03]"
            >
              <Checkbox
                size="sm"
                theme={theme}
                label=""
                checked={!!selected[doc.dirName]}
                onChange={(checked) =>
                  setSelected((prev) => ({ ...prev, [doc.dirName]: checked }))
                }
              />

              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <span className="font-semibold text-[14px]">{doc.dirName}</span>
                  {doc.appName && (
                    <span className="rounded-full bg-[#007AFF]/12 px-2 py-0.5 text-[11px] font-medium text-[#007AFF] dark:text-[#5AC8FA]">
                      {doc.appName}
                    </span>
                  )}
                </div>
                <div className="mt-0.5 truncate font-mono-code text-[11px] text-[#7D8796]">
                  {doc.fullPath}
                </div>
              </div>

              <div className="hidden text-right text-[12px] text-[#636C7A] tabular-nums sm:block dark:text-[#98A4B8]">
                <div>
                  {doc.fileCount} 文件 · {formatBytes(doc.totalBytes)}
                </div>
                <div className="text-[11px] text-[#8A94A6]">
                  {formatTimestamp(doc.modifiedAt)}
                </div>
              </div>

              <GlassButton
                size="sm"
                onClick={() => onOpenPath(doc.fullPath)}
                icon={<FolderOpen />}
                iconPosition="start"
                className="px-3!"
              >
                打开
              </GlassButton>
            </div>
          ))
        )}
      </GlassCard>
    </div>
  );
}
