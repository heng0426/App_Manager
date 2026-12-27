import { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Download,
  ExternalLink,
  FolderOpen,
  Loader2,
  Search,
  Star,
  Upload,
} from 'lucide-react';
import {
  Button,
  Checkbox,
  Chip,
  Input,
  Label,
  Modal,
  ScrollShadow,
  Separator,
  Surface,
  TextField,
  Tooltip,
} from '@heroui/react';
import { SettingSwitchRow, ossInstallKindHeroColor } from '@/hero/HeroShared';
import { pickFolder } from '@/lib/api';
import { formatBytes } from '@/lib/format';
import {
  formatStars,
  ossApi,
  ossInstallKindLabel,
  pickOssManifestOpen,
  pickOssManifestSave,
} from '@/lib/ossApi';
import type {
  OssAssetInfo,
  OssImportPreview,
  OssInstallPreview,
  StartBatchImportInput,
  StartOssInstallInput,
} from '@/types/oss';

// ============================================================================
// 1. Install Open-Source Software from GitHub Modal
// ============================================================================

interface HeroOssInstallDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onStartInstall: (input: StartOssInstallInput) => Promise<void>;
  onOpenUrl: (url: string) => void;
  onNotify: (kind: 'success' | 'error' | 'info', msg: string) => void;
}

export function HeroOssInstallDialog({
  open,
  onOpenChange,
  onStartInstall,
  onOpenUrl,
  onNotify,
}: HeroOssInstallDialogProps) {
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
    <Modal.Backdrop isOpen={open} onOpenChange={(o) => !submitting && onOpenChange(o)} variant="blur">
      <Modal.Container placement="center" scroll="inside">
        <Modal.Dialog className="w-[min(36rem,calc(100vw-2rem))] max-w-none">
          <Modal.CloseTrigger />
          <Modal.Header>
            <Modal.Heading>从 GitHub 安装开源软件</Modal.Heading>
          </Modal.Header>

          <Modal.Body className="space-y-4">
            <div className="flex items-center gap-2">
              <Input
                variant="secondary"
                value={repoInput}
                onChange={(e) => setRepoInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    void handleResolve();
                  }
                }}
                placeholder="https://github.com/owner/repo 或 owner/repo"
                className="h-9 flex-1 font-mono text-xs"
              />
              <Button
                size="sm"
                variant="primary"
                isPending={loading}
                isDisabled={!repoInput.trim()}
                onPress={() => void handleResolve()}
                className="h-9 shrink-0 [&_svg]:size-3.5"
              >
                <Search />
                解析
              </Button>
            </div>

            <SettingSwitchRow
              label="包含预发布版（Pre-release）"
              checked={includePrerelease}
              onChange={(checked) => {
                setIncludePrerelease(checked);
                if (preview) void handleResolve(checked);
              }}
            />

            {preview && (
              <Surface variant="secondary" className="space-y-3.5 rounded-xl p-3.5">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-mono text-[13px] font-semibold text-foreground">
                        {preview.repoInfo.repoFullName}
                      </span>
                      <span className="inline-flex items-center gap-0.5 font-mono text-[11px] text-muted tabular-nums">
                        <Star className="size-3 text-warning" />
                        {formatStars(preview.repoInfo.stars)}
                      </span>
                      {preview.release && (
                        <Chip size="sm" variant="soft" color="accent" className="font-mono">
                          {preview.release.tagName}
                        </Chip>
                      )}
                      {preview.alreadyManagedAppId && (
                        <Chip size="sm" variant="soft" color="warning">
                          已纳管（覆盖更新）
                        </Chip>
                      )}
                    </div>
                    {preview.repoInfo.description && (
                      <div className="line-clamp-2 text-xs text-muted">{preview.repoInfo.description}</div>
                    )}
                  </div>
                  {preview.release && (
                    <Tooltip>
                      <Button
                        isIconOnly
                        size="sm"
                        variant="ghost"
                        aria-label="打开 Release 页面"
                        onPress={() => onOpenUrl(preview.release!.htmlUrl)}
                        className="size-7 min-w-7 shrink-0 text-muted hover:text-accent [&_svg]:size-3.5"
                      >
                        <ExternalLink />
                      </Button>
                      <Tooltip.Content>打开 GitHub Release 页面</Tooltip.Content>
                    </Tooltip>
                  )}
                </div>

                {preview.assets.length > 0 && (
                  <div className="space-y-1.5">
                    <div className="text-xs text-muted">选择 Windows 资产（安装器优先）</div>
                    <ScrollShadow className="max-h-44 space-y-1.5">
                      {preview.assets.map((asset) => {
                        const active = selectedAsset?.name === asset.name;
                        return (
                          <button
                            key={asset.name}
                            type="button"
                            onClick={() => setSelectedAsset(asset)}
                            className={`flex w-full cursor-pointer items-center justify-between gap-2 rounded-xl border px-3 py-2 text-left transition-colors ${
                              active
                                ? 'border-accent bg-accent-soft/60'
                                : 'border-border bg-surface hover:bg-surface-tertiary/60'
                            }`}
                          >
                            <div className="flex min-w-0 flex-1 items-center gap-1.5">
                              {active && <CheckCircle2 className="size-3.5 shrink-0 text-accent" />}
                              <span className="truncate font-mono text-xs text-foreground">
                                {asset.name}
                              </span>
                            </div>
                            <div className="flex shrink-0 items-center gap-1.5">
                              {asset.recommended && (
                                <Chip size="sm" variant="soft" color="accent">
                                  推荐
                                </Chip>
                              )}
                              <Chip
                                size="sm"
                                variant="soft"
                                color={ossInstallKindHeroColor(asset.inferredKind)}
                              >
                                {ossInstallKindLabel(asset.inferredKind)}
                              </Chip>
                              <span className="font-mono text-[11px] text-muted tabular-nums">
                                {formatBytes(asset.sizeBytes)}
                              </span>
                            </div>
                          </button>
                        );
                      })}
                    </ScrollShadow>
                  </div>
                )}

                <Separator />

                <div className="grid grid-cols-2 gap-2.5">
                  <TextField fullWidth variant="secondary" value={appName} onChange={setAppName}>
                    <Label className="text-xs text-muted">显示名称</Label>
                    <Input variant="secondary" className="h-8.5 text-xs" />
                  </TextField>
                  <TextField fullWidth variant="secondary" value={tagsRaw} onChange={setTagsRaw}>
                    <Label className="text-xs text-muted">标签（空格或逗号分隔）</Label>
                    <Input variant="secondary" placeholder="如 效率 工具" className="h-8.5 text-xs" />
                  </TextField>
                </div>

                <div className="flex items-end gap-2">
                  <TextField fullWidth variant="secondary" value={targetDir} onChange={setTargetDir}>
                    <Label className="text-xs text-muted">目标安装目录</Label>
                    <Input variant="secondary" className="h-8.5 font-mono text-xs" />
                  </TextField>
                  <Tooltip>
                    <Button
                      isIconOnly
                      size="sm"
                      variant="secondary"
                      aria-label="选择目录"
                      onPress={async () => {
                        const d = await pickFolder(targetDir || undefined);
                        if (d) setTargetDir(d);
                      }}
                      className="h-8.5 w-8.5 min-w-8.5 shrink-0 [&_svg]:size-3.5"
                    >
                      <FolderOpen />
                    </Button>
                    <Tooltip.Content>选择目标目录</Tooltip.Content>
                  </Tooltip>
                </div>
              </Surface>
            )}
          </Modal.Body>

          <Modal.Footer>
            <Button size="sm" variant="secondary" isDisabled={submitting} onPress={() => onOpenChange(false)}>
              取消
            </Button>
            <Button
              size="sm"
              variant="primary"
              isPending={submitting}
              isDisabled={!preview || !selectedAsset || !targetDir.trim()}
              onPress={() => void handleConfirmInstall()}
              className="[&_svg]:size-3.5"
            >
              {submitting ? <Loader2 className="animate-spin" /> : <Download />}
              下载并安装
            </Button>
          </Modal.Footer>
        </Modal.Dialog>
      </Modal.Container>
    </Modal.Backdrop>
  );
}

// ============================================================================
// 2. OSS Manifest Export / Batch Import Modal
// ============================================================================

interface HeroOssTransferDialogProps {
  open: boolean;
  defaultInstallRoot: string;
  managedCount: number;
  onOpenChange: (open: boolean) => void;
  onStartBatchImport: (input: StartBatchImportInput) => Promise<void>;
  onNotify: (kind: 'success' | 'error' | 'info', msg: string) => void;
}

export function HeroOssTransferDialog({
  open,
  defaultInstallRoot,
  managedCount,
  onOpenChange,
  onStartBatchImport,
  onNotify,
}: HeroOssTransferDialogProps) {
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
        res.items.filter((x) => !x.alreadyInstalled).map((x) => x.item.repoFullName),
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
    <Modal.Backdrop isOpen={open} onOpenChange={(o) => !busy && onOpenChange(o)} variant="blur">
      <Modal.Container placement="center" scroll="inside">
        <Modal.Dialog className="w-[min(35rem,calc(100vw-2rem))] max-w-none">
          <Modal.CloseTrigger />
          <Modal.Header>
            <Modal.Heading>开源软件清单导出与换机恢复</Modal.Heading>
          </Modal.Header>

          <Modal.Body className="space-y-4">
            <div className="flex flex-wrap items-center gap-2">
              <Button
                size="sm"
                variant="secondary"
                isDisabled={managedCount === 0}
                onPress={() => void handleExport()}
                className="[&_svg]:size-3.5"
              >
                <Upload />
                导出当前清单 ({managedCount})
              </Button>
              <Button
                size="sm"
                variant="primary"
                onPress={() => void handlePickImport()}
                className="[&_svg]:size-3.5"
              >
                <Download />
                导入清单 JSON
              </Button>
            </div>

            {preview && (
              <Surface variant="secondary" className="space-y-3 rounded-xl p-3.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-mono text-foreground tabular-nums">
                    共 {preview.items.length} 款 · 已选 {selectedRepos.length} 款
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
                    className="cursor-pointer font-medium text-accent hover:underline"
                  >
                    {selectedRepos.length === preview.items.length ? '全不选' : '全选'}
                  </button>
                </div>

                <ScrollShadow className="max-h-56 space-y-1">
                  {preview.items.map((entry) => {
                    const checked = selectedRepos.includes(entry.item.repoFullName);
                    return (
                      <Checkbox
                        key={entry.item.repoFullName}
                        isSelected={checked}
                        onChange={() => toggleRepo(entry.item.repoFullName)}
                        className="w-full rounded-lg bg-surface px-2.5 py-2"
                      >
                        <Checkbox.Content className="flex w-full min-w-0 items-center gap-2.5">
                          <Checkbox.Control className="shrink-0">
                            <Checkbox.Indicator />
                          </Checkbox.Control>
                          <div className="flex min-w-0 flex-1 items-center justify-between gap-2">
                            <div className="min-w-0 truncate">
                              <span className="text-xs font-medium text-foreground">{entry.item.name}</span>
                              <span className="ml-1.5 font-mono text-[11px] text-muted">
                                {entry.item.repoFullName}
                              </span>
                            </div>
                            <div className="flex shrink-0 items-center gap-1.5">
                              <Chip
                                size="sm"
                                variant="soft"
                                color={ossInstallKindHeroColor(entry.item.preferredInstallKind)}
                              >
                                {ossInstallKindLabel(entry.item.preferredInstallKind)}
                              </Chip>
                              {entry.alreadyInstalled && (
                                <Chip size="sm" variant="soft" color="success">
                                  本机已有
                                </Chip>
                              )}
                            </div>
                          </div>
                        </Checkbox.Content>
                      </Checkbox>
                    );
                  })}
                </ScrollShadow>

                <div className="flex items-end gap-2">
                  <TextField fullWidth variant="secondary" value={installRoot} onChange={setInstallRoot}>
                    <Label className="text-xs text-muted">批量安装根目录</Label>
                    <Input variant="secondary" className="h-8.5 font-mono text-xs" />
                  </TextField>
                  <Tooltip>
                    <Button
                      isIconOnly
                      size="sm"
                      variant="secondary"
                      aria-label="选择目录"
                      onPress={async () => {
                        const d = await pickFolder(installRoot || undefined);
                        if (d) setInstallRoot(d);
                      }}
                      className="h-8.5 w-8.5 min-w-8.5 shrink-0 [&_svg]:size-3.5"
                    >
                      <FolderOpen />
                    </Button>
                    <Tooltip.Content>选择根目录</Tooltip.Content>
                  </Tooltip>
                </div>
              </Surface>
            )}
          </Modal.Body>

          <Modal.Footer>
            <Button size="sm" variant="secondary" isDisabled={busy} onPress={() => onOpenChange(false)}>
              关闭
            </Button>
            {preview && (
              <Button
                size="sm"
                variant="primary"
                isPending={busy}
                isDisabled={selectedRepos.length === 0}
                onPress={() => void handleRunImport()}
                className="[&_svg]:size-3.5"
              >
                <Download />
                批量安装 ({selectedRepos.length})
              </Button>
            )}
          </Modal.Footer>
        </Modal.Dialog>
      </Modal.Container>
    </Modal.Backdrop>
  );
}
