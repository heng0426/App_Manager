import { useEffect, useState } from 'react';
import { Download, FolderOpen, Upload } from 'lucide-react';
import { Checkbox } from '@/components/liquid-glass/controls/Checkbox';
import { GlassButton } from '@/components/liquid-glass/glass-button';
import {
  GlassDialog,
  GlassDialogContent,
  GlassDialogDescription,
  GlassDialogFooter,
  GlassDialogTitle,
} from '@/components/liquid-glass/glass-dialog';
import { GlassInput } from '@/components/liquid-glass/glass-input';
import { pickFolder } from '@/lib/api';
import {
  ossApi,
  ossInstallKindLabel,
  pickOssManifestOpen,
  pickOssManifestSave,
} from '@/lib/ossApi';
import type { OssImportPreview, StartBatchImportInput } from '@/types/oss';

interface OssTransferDialogProps {
  open: boolean;
  isDark: boolean;
  defaultInstallRoot: string;
  managedCount: number;
  onOpenChange: (open: boolean) => void;
  onStartBatchImport: (input: StartBatchImportInput) => Promise<void>;
  onNotify: (kind: 'success' | 'error' | 'info', msg: string) => void;
}

export function OssTransferDialog({
  open,
  isDark,
  defaultInstallRoot,
  managedCount,
  onOpenChange,
  onStartBatchImport,
  onNotify,
}: OssTransferDialogProps) {
  const [preview, setPreview] = useState<OssImportPreview | null>(null);
  const [selectedRepos, setSelectedRepos] = useState<string[]>([]);
  const [installRoot, setInstallRoot] = useState(defaultInstallRoot);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    setPreview(null);
    setSelectedRepos([]);
    setInstallRoot(defaultInstallRoot || 'D:\\Tools');
    setBusy(false);
  }, [open, defaultInstallRoot]);

  const handleExport = async () => {
    const dest = await pickOssManifestSave('app-manager-oss-manifest.json');
    if (!dest) return;
    try {
      const count = await ossApi.exportManifest(dest);
      onNotify('success', `已导出 ${count} 款开源软件清单（不含 Token 与本机绝对路径）`);
    } catch (e) {
      onNotify('error', String(e));
    }
  };

  const handlePickImport = async () => {
    const file = await pickOssManifestOpen();
    if (!file) return;
    try {
      const res = await ossApi.inspectManifest(file);
      setPreview(res);
      setSelectedRepos(
        res.items
          .filter((x) => !x.alreadyInstalled)
          .map((x) => x.item.repoFullName),
      );
    } catch (e) {
      onNotify('error', String(e));
    }
  };

  const toggleRepo = (repo: string) => {
    setSelectedRepos((prev) =>
      prev.includes(repo) ? prev.filter((r) => r !== repo) : [...prev, repo],
    );
  };

  const handleRunImport = async () => {
    if (!preview || selectedRepos.length === 0) return;
    setBusy(true);
    try {
      const chosen = preview.items
        .filter((x) => selectedRepos.includes(x.item.repoFullName))
        .map((x) => x.item);
      await onStartBatchImport({
        items: chosen,
        installRoot: installRoot.trim() || 'D:\\Tools',
      });
      onOpenChange(false);
    } catch (e) {
      onNotify('error', String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <GlassDialog open={open} onOpenChange={onOpenChange}>
      <GlassDialogContent className="w-[540px] max-w-[94vw]">
        <GlassDialogTitle>清单导出 / 换机恢复</GlassDialogTitle>
        <GlassDialogDescription>
          导出纯仓库清单 JSON，或在新电脑导入后一键批量下载安装缺失软件
        </GlassDialogDescription>

        <div className="mt-4 space-y-4 text-[13px]">
          <div className="flex flex-wrap items-center gap-2.5">
            <GlassButton
              size="sm"
              disabled={managedCount === 0}
              onClick={() => void handleExport()}
              icon={<Upload />}
              iconPosition="start"
              className="px-4!"
            >
              导出当前清单 ({managedCount})
            </GlassButton>
            <GlassButton
              size="sm"
              material="tinted"
              onClick={() => void handlePickImport()}
              icon={<Download />}
              iconPosition="start"
              className="bg-[#007AFF] px-4! text-white"
            >
              导入清单 JSON
            </GlassButton>
          </div>

          {preview && (
            <div className="space-y-3 rounded-2xl border border-black/[0.08] bg-black/[0.025] p-3.5 dark:border-white/[0.1] dark:bg-white/[0.04]">
              <div className="flex items-center justify-between text-[12px]">
                <span className="font-medium">
                  共 {preview.items.length} 款，已选 {selectedRepos.length} 款待安装
                </span>
                <button
                  type="button"
                  onClick={() =>
                    setSelectedRepos(
                      selectedRepos.length === preview.items.length
                        ? []
                        : preview.items.map((x) => x.item.repoFullName),
                    )
                  }
                  className="cursor-pointer text-[#007AFF] hover:underline dark:text-[#4EA8FF]"
                >
                  {selectedRepos.length === preview.items.length ? '全不选' : '全选'}
                </button>
              </div>

              <div className="max-h-56 space-y-1.5 overflow-x-hidden overflow-y-auto pr-0.5">
                {preview.items.map((entry) => {
                  const checked = selectedRepos.includes(entry.item.repoFullName);
                  return (
                    <div
                      key={entry.item.repoFullName}
                      className="flex items-center justify-between gap-2 rounded-xl bg-white/65 px-3 py-2 dark:bg-white/[0.05]"
                    >
                      <div className="min-w-0 flex-1">
                        <Checkbox
                          size="sm"
                          theme={isDark ? 'dark' : 'light'}
                          label={`${entry.item.name} (${entry.item.repoFullName})`}
                          checked={checked}
                          onChange={() => toggleRepo(entry.item.repoFullName)}
                        />
                      </div>
                      <div className="flex shrink-0 items-center gap-1.5 text-[10px]">
                        <span className="rounded-full bg-black/[0.06] px-2 py-0.5 dark:bg-white/[0.1]">
                          {ossInstallKindLabel(entry.item.preferredInstallKind)}
                        </span>
                        {entry.alreadyInstalled && (
                          <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 font-medium text-emerald-700 dark:text-emerald-300">
                            本机已有
                          </span>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>

              <label className="block space-y-1">
                <span className="text-[11px] text-[#636C7A] dark:text-[#98A4B8]">批量安装根目录</span>
                <div className="flex gap-2">
                  <GlassInput
                    size="sm"
                    value={installRoot}
                    onValueChange={setInstallRoot}
                    className="flex-1 font-mono-code"
                  />
                  <GlassButton
                    size="sm"
                    onClick={async () => {
                      const d = await pickFolder(installRoot || undefined);
                      if (d) setInstallRoot(d);
                    }}
                    icon={<FolderOpen />}
                    className="w-9 px-0!"
                  />
                </div>
              </label>
            </div>
          )}
        </div>

        <GlassDialogFooter className="mt-4">
          <GlassButton size="sm" onClick={() => onOpenChange(false)} className="px-4!">
            关闭
          </GlassButton>
          {preview && (
            <GlassButton
              size="sm"
              material="tinted"
              disabled={selectedRepos.length === 0 || busy}
              onClick={() => void handleRunImport()}
              icon={<Download />}
              iconPosition="start"
              className="bg-[#007AFF] px-4! text-white disabled:opacity-45"
            >
              开始批量安装 ({selectedRepos.length})
            </GlassButton>
          )}
        </GlassDialogFooter>
      </GlassDialogContent>
    </GlassDialog>
  );
}
