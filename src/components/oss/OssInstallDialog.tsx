import { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Download,
  ExternalLink,
  FolderOpen,
  Loader2,
  Search,
  Star,
} from 'lucide-react';
import { Switch } from '@/components/liquid-glass/controls/Switch';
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
import { formatBytes } from '@/lib/format';
import {
  formatStars,
  ossApi,
  ossInstallKindLabel,
  ossInstallKindTone,
} from '@/lib/ossApi';
import type { OssAssetInfo, OssInstallPreview, StartOssInstallInput } from '@/types/oss';

interface OssInstallDialogProps {
  open: boolean;
  isDark: boolean;
  onOpenChange: (open: boolean) => void;
  onStartInstall: (input: StartOssInstallInput) => Promise<void>;
  onOpenUrl: (url: string) => void;
  onNotify: (kind: 'success' | 'error' | 'info', msg: string) => void;
}

export function OssInstallDialog({
  open,
  isDark,
  onOpenChange,
  onStartInstall,
  onOpenUrl,
  onNotify,
}: OssInstallDialogProps) {
  const [repoInput, setRepoInput] = useState('');
  const [includePrerelease, setIncludePrerelease] = useState(false);
  const [loading, setLoading] = useState(false);
  const [preview, setPreview] = useState<OssInstallPreview | null>(null);
  const [selectedAsset, setSelectedAsset] = useState<OssAssetInfo | null>(null);
  const [targetDir, setTargetDir] = useState('');
  const [appName, setAppName] = useState('');
  const [tagsRaw, setTagsRaw] = useState('');
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!open) return;
    setRepoInput('');
    setIncludePrerelease(false);
    setPreview(null);
    setSelectedAsset(null);
    setTargetDir('');
    setAppName('');
    setTagsRaw('');
    setSubmitting(false);
  }, [open]);

  const handleResolve = async (pre = includePrerelease) => {
    if (!repoInput.trim()) return;
    setLoading(true);
    try {
      const res = await ossApi.previewInstall(repoInput.trim(), pre);
      setPreview(res);
      const best = res.assets.find((a) => a.recommended) ?? res.assets[0] ?? null;
      setSelectedAsset(best);
      setTargetDir(res.defaultInstallDir);
      const shortName = res.repoInfo.repoFullName.split('/')[1] ?? res.repoInfo.repoFullName;
      setAppName(shortName);
      if (!res.release) {
        onNotify('info', '该仓库暂无可用 Release');
      } else if (res.assets.length === 0) {
        onNotify('info', '最新 Release 未发现 Windows 资产，可直接打开 Release 页查看');
      }
    } catch (e) {
      onNotify('error', String(e));
    } finally {
      setLoading(false);
    }
  };

  const handleConfirmInstall = async () => {
    if (!preview || !preview.release || !selectedAsset || !targetDir.trim()) return;
    setSubmitting(true);
    try {
      const tags = tagsRaw
        .split(/[,，\s]+/)
        .map((s) => s.trim())
        .filter(Boolean);
      await onStartInstall({
        repoFullName: preview.repoInfo.repoFullName,
        appName: appName.trim() || null,
        releaseTag: preview.release.tagName,
        releaseVersion: preview.release.version,
        assetName: selectedAsset.name,
        assetUrl: selectedAsset.downloadUrl,
        assetSize: selectedAsset.sizeBytes,
        assetKind: selectedAsset.inferredKind,
        targetDir: targetDir.trim(),
        includePrerelease,
        tags,
        note: '',
      });
      onOpenChange(false);
    } catch (e) {
      onNotify('error', String(e));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <GlassDialog open={open} onOpenChange={onOpenChange}>
      <GlassDialogContent className="w-[560px] max-w-[94vw]">
        <GlassDialogTitle>从 GitHub 安装开源软件</GlassDialogTitle>
        <GlassDialogDescription>
          粘贴仓库链接或 owner/repo，默认安装器优先并落盘到 D 盘工具目录
        </GlassDialogDescription>

        <div className="mt-4 space-y-3.5 text-[13px]">
          <div className="flex items-center gap-2">
            <GlassInput
              size="sm"
              value={repoInput}
              onValueChange={setRepoInput}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  void handleResolve();
                }
              }}
              placeholder="https://github.com/owner/repo 或 owner/repo"
              className="flex-1 font-mono-code"
            />
            <GlassButton
              size="sm"
              material="tinted"
              disabled={!repoInput.trim() || loading}
              onClick={() => void handleResolve()}
              icon={loading ? <Loader2 className="animate-spin" /> : <Search />}
              iconPosition="start"
              className="bg-[#007AFF] px-4! text-white"
            >
              解析
            </GlassButton>
          </div>

          <div className="flex items-center justify-between">
            <span className="text-[12px] text-[#636C7A] dark:text-[#98A4B8]">
              包含预发布版（Pre-release）
            </span>
            <Switch
              size="sm"
              theme={isDark ? 'dark' : 'light'}
              label=""
              checked={includePrerelease}
              onChange={(checked) => {
                setIncludePrerelease(checked);
                if (preview) void handleResolve(checked);
              }}
            />
          </div>

          {preview && (
            <div className="space-y-3 rounded-2xl border border-black/[0.08] bg-black/[0.025] p-3.5 dark:border-white/[0.1] dark:bg-white/[0.04]">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono-code text-[13px] font-semibold">
                      {preview.repoInfo.repoFullName}
                    </span>
                    <span className="inline-flex items-center gap-0.5 text-[11px] text-[#636C7A] tabular-nums">
                      <Star className="h-3 w-3 text-amber-500" />
                      {formatStars(preview.repoInfo.stars)}
                    </span>
                    {preview.release && (
                      <span className="rounded-md bg-[#007AFF]/14 px-2 py-0.5 font-mono-code text-[11px] font-medium text-[#007AFF] dark:text-[#4EA8FF]">
                        {preview.release.tagName}
                      </span>
                    )}
                    {preview.alreadyManagedAppId && (
                      <span className="rounded-md bg-amber-500/16 px-2 py-0.5 text-[11px] font-medium text-amber-700 dark:text-amber-300">
                        已纳管（将覆盖更新）
                      </span>
                    )}
                  </div>
                  {preview.repoInfo.description && (
                    <div className="mt-1 line-clamp-2 text-[11px] text-[#636C7A] dark:text-[#98A4B8]">
                      {preview.repoInfo.description}
                    </div>
                  )}
                </div>
                {preview.release && (
                  <button
                    type="button"
                    onClick={() => onOpenUrl(preview.release!.htmlUrl)}
                    className="shrink-0 cursor-pointer text-[#636C7A] hover:text-[#007AFF]"
                    data-tooltip="打开 Release 页面"
                  >
                    <ExternalLink className="h-4 w-4" />
                  </button>
                )}
              </div>

              {preview.assets.length > 0 && (
                <div className="space-y-1.5">
                  <div className="text-[11px] font-medium text-[#636C7A] dark:text-[#98A4B8]">
                    选择 Windows 资产（安装器优先）
                  </div>
                  <div className="max-h-44 space-y-1.5 overflow-x-hidden overflow-y-auto pr-0.5">
                    {preview.assets.map((asset) => {
                      const active = selectedAsset?.name === asset.name;
                      return (
                        <button
                          key={asset.name}
                          type="button"
                          onClick={() => setSelectedAsset(asset)}
                          className={`flex w-full cursor-pointer items-center justify-between gap-2 rounded-xl border px-3 py-2 text-left transition ${
                            active
                              ? 'border-[#007AFF] bg-[#007AFF]/10'
                              : 'border-black/[0.07] bg-white/60 hover:bg-white/90 dark:border-white/[0.08] dark:bg-white/[0.04] dark:hover:bg-white/[0.08]'
                          }`}
                        >
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1.5">
                              {active && (
                                <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-[#007AFF]" />
                              )}
                              <span className="truncate font-mono-code text-[12px]">
                                {asset.name}
                              </span>
                            </div>
                          </div>
                          <div className="flex shrink-0 items-center gap-1.5">
                            {asset.recommended && (
                              <span className="rounded-full bg-[#007AFF]/14 px-2 py-0.5 text-[10px] font-semibold text-[#007AFF] dark:text-[#4EA8FF]">
                                推荐
                              </span>
                            )}
                            <span
                              className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${ossInstallKindTone(asset.inferredKind)}`}
                            >
                              {ossInstallKindLabel(asset.inferredKind)}
                            </span>
                            <span className="font-mono-code text-[11px] text-[#6E7787] tabular-nums">
                              {formatBytes(asset.sizeBytes)}
                            </span>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                <label className="space-y-1">
                  <span className="text-[11px] text-[#636C7A] dark:text-[#98A4B8]">显示名称</span>
                  <GlassInput
                    size="sm"
                    value={appName}
                    onValueChange={setAppName}
                    className="w-full"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-[11px] text-[#636C7A] dark:text-[#98A4B8]">
                    标签（逗号或空格分隔）
                  </span>
                  <GlassInput
                    size="sm"
                    value={tagsRaw}
                    onValueChange={setTagsRaw}
                    placeholder="可选，如 效率 工具"
                    className="w-full"
                  />
                </label>
              </div>

              <label className="block space-y-1">
                <span className="text-[11px] text-[#636C7A] dark:text-[#98A4B8]">目标安装目录</span>
                <div className="flex gap-2">
                  <GlassInput
                    size="sm"
                    value={targetDir}
                    onValueChange={setTargetDir}
                    className="flex-1 font-mono-code"
                  />
                  <GlassButton
                    size="sm"
                    onClick={async () => {
                      const d = await pickFolder(targetDir || undefined);
                      if (d) setTargetDir(d);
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
            取消
          </GlassButton>
          <GlassButton
            size="sm"
            material="tinted"
            disabled={!preview || !selectedAsset || !targetDir.trim() || submitting}
            onClick={() => void handleConfirmInstall()}
            icon={submitting ? <Loader2 className="animate-spin" /> : <Download />}
            iconPosition="start"
            className="bg-[#007AFF] px-4! text-white disabled:opacity-45"
          >
            下载并安装
          </GlassButton>
        </GlassDialogFooter>
      </GlassDialogContent>
    </GlassDialog>
  );
}
