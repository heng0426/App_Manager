import { useEffect, useState } from 'react';
import {
  AppWindow,
  ArrowUpCircle,
  ExternalLink,
  FolderOpen,
  Link2,
  Loader2,
  Package,
  Play,
  Plus,
  RefreshCw,
  Save,
  SkipForward,
  Star,
  Trash2,
  X,
} from 'lucide-react';
import { SlideOverDrawer } from '@/components/SlideOverDrawer';
import { Checkbox } from '@/components/liquid-glass/controls/Checkbox';
import { Switch } from '@/components/liquid-glass/controls/Switch';
import { GlassButton } from '@/components/liquid-glass/glass-button';
import { GlassCard } from '@/components/liquid-glass/glass-card';
import {
  GlassDialog,
  GlassDialogContent,
  GlassDialogDescription,
  GlassDialogFooter,
  GlassDialogTitle,
} from '@/components/liquid-glass/glass-dialog';
import { GlassInput } from '@/components/liquid-glass/glass-input';
import { pickExeFile, pickFolder } from '@/lib/api';
import { formatBytes } from '@/lib/format';
import {
  formatSpeed,
  formatStars,
  ossInstallKindLabel,
  ossInstallKindTone,
  ossTaskStageLabel,
} from '@/lib/ossApi';
import type {
  OssAppView,
  OssAssetInfo,
  OssInstallKind,
  StartOssUpdateInput,
  UpdateOssAppInput,
} from '@/types/oss';

interface OssDetailDrawerProps {
  item: OssAppView | null;
  isDark: boolean;
  onClose: () => void;
  onSaveApp: (input: UpdateOssAppInput) => Promise<void>;
  onCheckSingleUpdate: (appId: string) => Promise<void>;
  onStartUpdate: (input: StartOssUpdateInput) => Promise<void>;
  onCancelTask: (taskId: string) => Promise<void>;
  onSkipVersion: (appId: string, version: string | null) => Promise<void>;
  onLaunchOrFocus: (appId: string) => Promise<void>;
  onLinkToWindows: (appId: string) => Promise<void>;
  onJumpToWindows: (managedAppId: string) => void;
  onUninstall: (appId: string, alsoRemoveLinked: boolean) => Promise<void>;
  onRemoveRecord: (appId: string) => Promise<void>;
  onOpenPath: (path: string) => void;
  onOpenUrl: (url: string) => void;
}

const INSTALL_KIND_OPTIONS: { value: OssInstallKind; label: string }[] = [
  { value: 'inno', label: 'Inno 安装' },
  { value: 'nsis', label: 'NSIS 安装' },
  { value: 'msi', label: 'MSI 安装' },
  { value: 'msix', label: '商店 / MSIX' },
  { value: 'portableDir', label: '绿色解压版' },
  { value: 'portableSingle', label: '单文件绿色版' },
  { value: 'unknown', label: '未知方式' },
];

export function OssDetailDrawer({
  item,
  isDark,
  onClose,
  onSaveApp,
  onCheckSingleUpdate,
  onStartUpdate,
  onCancelTask,
  onSkipVersion,
  onLaunchOrFocus,
  onLinkToWindows,
  onJumpToWindows,
  onUninstall,
  onRemoveRecord,
  onOpenPath,
  onOpenUrl,
}: OssDetailDrawerProps) {
  const [name, setName] = useState('');
  const [repoFullName, setRepoFullName] = useState('');
  const [installKind, setInstallKind] = useState<OssInstallKind>('unknown');
  const [installDir, setInstallDir] = useState('');
  const [exePath, setExePath] = useState('');
  const [installedVersion, setInstalledVersion] = useState('');
  const [wingetId, setWingetId] = useState('');
  const [includePrerelease, setIncludePrerelease] = useState(false);
  const [allowSilentUpdate, setAllowSilentUpdate] = useState(false);
  const [tags, setTags] = useState<string[]>([]);
  const [tagInput, setTagInput] = useState('');
  const [note, setNote] = useState('');
  const [selectedAssetName, setSelectedAssetName] = useState<string>('');
  const [preserveConfigs, setPreserveConfigs] = useState(true);
  const [saving, setSaving] = useState(false);
  const [checking, setChecking] = useState(false);
  const [uninstallConfirmOpen, setUninstallConfirmOpen] = useState(false);
  const [removeLinkedOnUninstall, setRemoveLinkedOnUninstall] = useState(true);

  const appId = item?.app.id ?? null;

  useEffect(() => {
    if (!item) return;
    setName(item.app.name);
    setRepoFullName(item.app.repoFullName);
    setInstallKind(item.app.installKind);
    setInstallDir(item.app.installDir ?? '');
    setExePath(item.app.exePath ?? '');
    setInstalledVersion(item.app.installedVersion ?? '');
    setWingetId(item.app.wingetId ?? '');
    setIncludePrerelease(item.app.includePrerelease);
    setAllowSilentUpdate(item.app.allowSilentUpdate);
    setTags(item.app.tags);
    setTagInput('');
    setNote(item.app.note);
    setPreserveConfigs(true);
    setUninstallConfirmOpen(false);
    setRemoveLinkedOnUninstall(true);
  }, [appId]);

  useEffect(() => {
    if (!item?.latestRelease?.assets.length) {
      setSelectedAssetName('');
      return;
    }
    const rec =
      item.latestRelease.assets.find((a) => a.recommended) ?? item.latestRelease.assets[0];
    setSelectedAssetName(rec?.name ?? '');
  }, [appId, item?.latestRelease?.tagName]);

  const theme = isDark ? 'dark' : 'light';
  const assets: OssAssetInfo[] = item?.latestRelease?.assets ?? [];
  const selectedAsset = assets.find((a) => a.name === selectedAssetName) ?? assets[0] ?? null;

  const isPortable =
    installKind === 'portableDir' || installKind === 'portableSingle';

  const handleSave = async () => {
    if (!item || !name.trim() || !repoFullName.trim()) return;
    setSaving(true);
    try {
      await onSaveApp({
        id: item.app.id,
        name: name.trim(),
        repoFullName: repoFullName.trim(),
        installKind,
        installDir: installDir.trim() || null,
        exePath: exePath.trim() || null,
        installedVersion: installedVersion.trim() || null,
        wingetId: wingetId.trim() || null,
        includePrerelease,
        allowSilentUpdate,
        skippedVersion: item.app.skippedVersion,
        tags,
        note: note.trim(),
      });
    } finally {
      setSaving(false);
    }
  };

  const handleAddTag = () => {
    const clean = tagInput.trim();
    if (!clean) return;
    if (!tags.includes(clean)) {
      setTags([...tags, clean]);
    }
    setTagInput('');
  };

  return (
    <>
      <SlideOverDrawer
        open={Boolean(item)}
        onClose={onClose}
        widthClassName="w-[520px] max-w-[94vw]"
      >
        {item && (
          <div className="flex h-full flex-col overflow-hidden">
            {/* Header */}
            <div className="flex items-start justify-between gap-3 border-b border-black/[0.06] px-5 py-4 dark:border-white/[0.08]">
              <div className="flex min-w-0 items-center gap-3">
                <div className="relative flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-2xl border border-black/[0.07] bg-white/80 dark:border-white/[0.12] dark:bg-white/[0.08]">
                  {item.iconDataUrl ? (
                    <img
                      src={item.iconDataUrl}
                      alt={item.app.name}
                      className="h-9 w-9 object-contain"
                    />
                  ) : (
                    <Package className="h-6 w-6 text-[#007AFF] dark:text-[#4EA8FF]" />
                  )}
                  {item.running && (
                    <span className="absolute right-1 bottom-1 h-2.5 w-2.5 rounded-full bg-emerald-500 ring-2 ring-white dark:ring-[#1B202C]" />
                  )}
                </div>
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <h3 className="truncate text-[16px] font-semibold">{item.app.name}</h3>
                    <span
                      className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-medium ${ossInstallKindTone(item.app.installKind)}`}
                    >
                      {ossInstallKindLabel(item.app.installKind)}
                    </span>
                  </div>
                  <div className="mt-0.5 flex flex-wrap items-center gap-2 text-[11px] text-[#636C7A] dark:text-[#98A4B8]">
                    <button
                      type="button"
                      onClick={() =>
                        onOpenUrl(`https://github.com/${item.app.repoFullName}`)
                      }
                      className="inline-flex cursor-pointer items-center gap-1 font-mono-code hover:text-[#007AFF]"
                    >
                      {item.app.repoFullName}
                      <ExternalLink className="h-3 w-3" />
                    </button>
                    {item.repoInfo && item.repoInfo.stars > 0 && (
                      <span className="inline-flex items-center gap-0.5 tabular-nums">
                        <Star className="h-3 w-3 text-amber-500" />
                        {formatStars(item.repoInfo.stars)}
                      </span>
                    )}
                    {item.repoInfo?.license && (
                      <span className="font-mono-code">{item.repoInfo.license}</span>
                    )}
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={onClose}
                className="flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-full text-[#6E7787] transition hover:bg-black/[0.07] dark:hover:bg-white/[0.1]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* Scrollable Body */}
            <div className="flex-1 space-y-4 overflow-x-hidden overflow-y-auto px-5 py-4">
              {item.repoInfo?.description && (
                <div className="text-[12px] leading-relaxed text-[#5A6475] dark:text-[#9AA6BA]">
                  {item.repoInfo.description}
                </div>
              )}

              {/* Quick Actions */}
              <div className="flex flex-wrap items-center gap-2">
                {item.exeExists && (
                  <GlassButton
                    size="sm"
                    material="tinted"
                    onClick={() => void onLaunchOrFocus(item.app.id)}
                    icon={item.running ? <AppWindow /> : <Play className="fill-current" />}
                    iconPosition="start"
                    className="bg-[#007AFF] px-3.5! text-white dark:bg-[#0A84FF]"
                  >
                    {item.running ? '唤醒窗口' : '启动'}
                  </GlassButton>
                )}
                {item.app.installDir && (
                  <GlassButton
                    size="sm"
                    onClick={() => onOpenPath(item.app.installDir!)}
                    icon={<FolderOpen />}
                    iconPosition="start"
                    className="px-3!"
                  >
                    安装目录
                  </GlassButton>
                )}
                {item.app.linkedManagedAppId ? (
                  <GlassButton
                    size="sm"
                    onClick={() => onJumpToWindows(item.app.linkedManagedAppId!)}
                    icon={<Link2 />}
                    iconPosition="start"
                    className="px-3! text-[#007AFF] dark:text-[#4EA8FF]"
                  >
                    跳转 Windows 应用
                  </GlassButton>
                ) : (
                  item.exeExists && (
                    <GlassButton
                      size="sm"
                      onClick={() => void onLinkToWindows(item.app.id)}
                      icon={<Link2 />}
                      iconPosition="start"
                      className="px-3!"
                    >
                      加入 Windows 应用
                    </GlassButton>
                  )
                )}
              </div>

              {/* Active Task Progress */}
              {item.activeTask && (
                <GlassCard className="space-y-2 rounded-2xl border border-[#007AFF]/25 p-3.5">
                  <div className="flex items-center justify-between gap-2 text-[12px]">
                    <span className="inline-flex items-center gap-1.5 font-medium text-[#007AFF] dark:text-[#4EA8FF]">
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      {ossTaskStageLabel(item.activeTask.stage)}
                      {item.activeTask.message ? ` · ${item.activeTask.message}` : ''}
                    </span>
                    <button
                      type="button"
                      onClick={() => void onCancelTask(item.activeTask!.taskId)}
                      className="cursor-pointer rounded-md px-2 py-0.5 text-[11px] text-rose-600 hover:bg-rose-500/12 dark:text-rose-400"
                    >
                      取消
                    </button>
                  </div>
                  {item.activeTask.stage === 'downloading' && (
                    <>
                      <div className="h-1.5 w-full overflow-hidden rounded-full bg-black/[0.08] dark:bg-white/[0.12]">
                        <div
                          className="h-full rounded-full bg-[#007AFF] transition-all"
                          style={{ width: `${item.activeTask.percent}%` }}
                        />
                      </div>
                      <div className="flex justify-between font-mono-code text-[11px] text-[#6E7787] tabular-nums">
                        <span>
                          {formatBytes(item.activeTask.downloadedBytes)} /{' '}
                          {formatBytes(item.activeTask.totalBytes)}
                        </span>
                        <span>
                          {item.activeTask.percent}%{' '}
                          {formatSpeed(item.activeTask.speedBps)}
                        </span>
                      </div>
                    </>
                  )}
                </GlassCard>
              )}

              {/* Release & Update Section */}
              <GlassCard className="space-y-3 rounded-2xl p-4">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="text-[13px] font-semibold">版本与更新</span>
                    {item.app.installedVersion && (
                      <span className="rounded-md bg-black/[0.05] px-2 py-0.5 font-mono-code text-[11px] dark:bg-white/[0.08]">
                        当前 v{item.app.installedVersion}
                      </span>
                    )}
                    {item.latestRelease && (
                      <span
                        className={`rounded-md px-2 py-0.5 font-mono-code text-[11px] font-medium ${
                          item.updateState === 'updateAvailable'
                            ? 'bg-amber-500/18 text-amber-700 dark:text-amber-300'
                            : 'bg-emerald-500/14 text-emerald-700 dark:text-emerald-300'
                        }`}
                      >
                        最新 v{item.latestRelease.version}
                        {item.latestRelease.prerelease ? ' (Pre)' : ''}
                      </span>
                    )}
                  </div>
                  <GlassButton
                    size="sm"
                    disabled={checking}
                    onClick={async () => {
                      setChecking(true);
                      try {
                        await onCheckSingleUpdate(item.app.id);
                      } finally {
                        setChecking(false);
                      }
                    }}
                    icon={<RefreshCw className={checking ? 'animate-spin' : ''} />}
                    iconPosition="start"
                    className="px-2.5!"
                  >
                    检查
                  </GlassButton>
                </div>

                {item.latestRelease && (
                  <>
                    {assets.length > 0 && (
                      <div className="space-y-1.5">
                        <div className="text-[11px] text-[#636C7A] dark:text-[#98A4B8]">
                          选择更新资产（已按当前安装方式排序）
                        </div>
                        <select
                          value={selectedAsset?.name ?? ''}
                          onChange={(e) => setSelectedAssetName(e.target.value)}
                          className="w-full rounded-xl border border-black/[0.1] bg-white/80 px-3 py-1.5 font-mono-code text-[12px] outline-none focus:border-[#007AFF] dark:border-white/[0.14] dark:bg-[#1B2232]"
                        >
                          {assets.map((a) => (
                            <option key={a.name} value={a.name}>
                              {a.recommended ? '★ ' : ''}
                              {a.name} ({ossInstallKindLabel(a.inferredKind)}, {formatBytes(a.sizeBytes)})
                            </option>
                          ))}
                        </select>
                      </div>
                    )}

                    {isPortable && (
                      <div className="flex items-center gap-2 pt-0.5">
                        <Checkbox
                          size="sm"
                          theme={theme}
                          label="原地替换时自动保留现有配置文件与数据目录"
                          checked={preserveConfigs}
                          onChange={setPreserveConfigs}
                        />
                      </div>
                    )}

                    <div className="flex flex-wrap items-center gap-2 pt-1">
                      {selectedAsset && (
                        <GlassButton
                          size="sm"
                          material="tinted"
                          disabled={Boolean(item.activeTask)}
                          onClick={() =>
                            void onStartUpdate({
                              appId: item.app.id,
                              assetName: selectedAsset.name,
                              assetUrl: selectedAsset.downloadUrl,
                              assetSize: selectedAsset.sizeBytes,
                              assetKind: selectedAsset.inferredKind,
                              useWinget: false,
                              preserveConfigs,
                            })
                          }
                          icon={<ArrowUpCircle />}
                          iconPosition="start"
                          className="bg-[#007AFF] px-3.5! text-white dark:bg-[#0A84FF]"
                        >
                          {item.updateState === 'updateAvailable' ? '立即更新' : '重新下载安装'}
                        </GlassButton>
                      )}

                      {item.canWingetUpdate && (
                        <GlassButton
                          size="sm"
                          disabled={Boolean(item.activeTask)}
                          onClick={() =>
                            void onStartUpdate({
                              appId: item.app.id,
                              assetName: null,
                              assetUrl: null,
                              assetSize: null,
                              assetKind: null,
                              useWinget: true,
                              preserveConfigs,
                            })
                          }
                          className="px-3!"
                        >
                          winget 更新
                        </GlassButton>
                      )}

                      {item.updateState === 'updateAvailable' && (
                        <GlassButton
                          size="sm"
                          onClick={() =>
                            void onSkipVersion(item.app.id, item.latestRelease!.version)
                          }
                          icon={<SkipForward />}
                          iconPosition="start"
                          className="px-3!"
                        >
                          跳过此版
                        </GlassButton>
                      )}

                      {item.app.skippedVersion && (
                        <GlassButton
                          size="sm"
                          onClick={() => void onSkipVersion(item.app.id, null)}
                          className="px-3!"
                        >
                          取消跳过 (v{item.app.skippedVersion})
                        </GlassButton>
                      )}

                      <GlassButton
                        size="sm"
                        onClick={() => onOpenUrl(item.latestRelease!.htmlUrl)}
                        icon={<ExternalLink />}
                        iconPosition="start"
                        className="px-3!"
                      >
                        Release 页
                      </GlassButton>
                    </div>

                    {item.latestRelease.body && (
                      <div className="max-h-40 overflow-x-hidden overflow-y-auto rounded-xl bg-black/[0.03] p-3 font-mono-code text-[11px] leading-relaxed whitespace-pre-wrap text-[#4E5969] dark:bg-white/[0.05] dark:text-[#B5C0D0]">
                        {item.latestRelease.body.slice(0, 2000)}
                      </div>
                    )}
                  </>
                )}
              </GlassCard>

              {/* Editable Configuration */}
              <GlassCard className="space-y-3 rounded-2xl p-4 text-[13px]">
                <div className="flex items-center justify-between">
                  <span className="font-semibold">配置与标签</span>
                  <GlassButton
                    size="sm"
                    material="tinted"
                    disabled={saving}
                    onClick={() => void handleSave()}
                    icon={<Save />}
                    iconPosition="start"
                    className="bg-[#007AFF] px-3.5! text-white"
                  >
                    {saving ? '保存中…' : '保存修改'}
                  </GlassButton>
                </div>

                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                  <label className="space-y-1">
                    <span className="text-[11px] text-[#636C7A] dark:text-[#98A4B8]">软件名称</span>
                    <GlassInput size="sm" value={name} onValueChange={setName} className="w-full" />
                  </label>
                  <label className="space-y-1">
                    <span className="text-[11px] text-[#636C7A] dark:text-[#98A4B8]">安装方式</span>
                    <select
                      value={installKind}
                      onChange={(e) => setInstallKind(e.target.value as OssInstallKind)}
                      className="h-8 w-full rounded-xl border border-black/[0.1] bg-white/80 px-2.5 text-[12px] outline-none focus:border-[#007AFF] dark:border-white/[0.14] dark:bg-[#1B2232]"
                    >
                      {INSTALL_KIND_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>

                <label className="block space-y-1">
                  <span className="text-[11px] text-[#636C7A] dark:text-[#98A4B8]">
                    GitHub 仓库 (owner/repo)
                  </span>
                  <GlassInput
                    size="sm"
                    value={repoFullName}
                    onValueChange={setRepoFullName}
                    className="w-full font-mono-code"
                  />
                </label>

                <label className="block space-y-1">
                  <span className="text-[11px] text-[#636C7A] dark:text-[#98A4B8]">安装目录</span>
                  <div className="flex gap-2">
                    <GlassInput
                      size="sm"
                      value={installDir}
                      onValueChange={setInstallDir}
                      className="flex-1 font-mono-code"
                    />
                    <GlassButton
                      size="sm"
                      onClick={async () => {
                        const d = await pickFolder(installDir || undefined);
                        if (d) setInstallDir(d);
                      }}
                      className="px-3!"
                    >
                      选择
                    </GlassButton>
                  </div>
                </label>

                <label className="block space-y-1">
                  <span className="text-[11px] text-[#636C7A] dark:text-[#98A4B8]">主程序 (.exe)</span>
                  <div className="flex gap-2">
                    <GlassInput
                      size="sm"
                      value={exePath}
                      onValueChange={setExePath}
                      className="flex-1 font-mono-code"
                    />
                    <GlassButton
                      size="sm"
                      onClick={async () => {
                        const f = await pickExeFile();
                        if (f) setExePath(f);
                      }}
                      className="px-3!"
                    >
                      选择
                    </GlassButton>
                  </div>
                </label>

                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                  <label className="space-y-1">
                    <span className="text-[11px] text-[#636C7A] dark:text-[#98A4B8]">已装版本</span>
                    <GlassInput
                      size="sm"
                      value={installedVersion}
                      onValueChange={setInstalledVersion}
                      className="w-full font-mono-code"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-[11px] text-[#636C7A] dark:text-[#98A4B8]">winget ID</span>
                    <GlassInput
                      size="sm"
                      value={wingetId}
                      onValueChange={setWingetId}
                      placeholder="可选"
                      className="w-full font-mono-code"
                    />
                  </label>
                </div>

                {/* Tags */}
                <div className="space-y-1.5">
                  <span className="text-[11px] text-[#636C7A] dark:text-[#98A4B8]">自定义标签</span>
                  <div className="flex flex-wrap gap-1.5">
                    {tags.map((t) => (
                      <span
                        key={t}
                        className="inline-flex items-center gap-1 rounded-full bg-[#007AFF]/12 px-2.5 py-0.5 text-[11px] font-medium text-[#007AFF] dark:text-[#60A5FA]"
                      >
                        {t}
                        <button
                          type="button"
                          onClick={() => setTags(tags.filter((x) => x !== t))}
                          className="cursor-pointer opacity-70 hover:opacity-100"
                        >
                          <X className="h-3 w-3" />
                        </button>
                      </span>
                    ))}
                  </div>
                  <div className="flex gap-2">
                    <GlassInput
                      size="sm"
                      value={tagInput}
                      onValueChange={setTagInput}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          handleAddTag();
                        }
                      }}
                      placeholder="输入标签后回车（如 代理、AI、传输）"
                      className="flex-1"
                    />
                    <GlassButton
                      size="sm"
                      onClick={handleAddTag}
                      icon={<Plus />}
                      className="w-8 px-0!"
                    />
                  </div>
                </div>

                <label className="block space-y-1">
                  <span className="text-[11px] text-[#636C7A] dark:text-[#98A4B8]">备注</span>
                  <GlassInput
                    size="sm"
                    value={note}
                    onValueChange={setNote}
                    placeholder="简短备注"
                    className="w-full"
                  />
                </label>

                <div className="space-y-2.5 border-t border-black/[0.06] pt-3 dark:border-white/[0.07]">
                  <div className="flex items-center justify-between">
                    <span className="text-[12px] font-medium">跟踪预发布版（Pre-release / Beta）</span>
                    <Switch
                      size="sm"
                      theme={theme}
                      label=""
                      checked={includePrerelease}
                      onChange={setIncludePrerelease}
                    />
                  </div>
                  {!isPortable && (
                    <div className="flex items-center justify-between">
                      <span className="text-[12px] font-medium">
                        更新安装器时允许静默模式
                      </span>
                      <Switch
                        size="sm"
                        theme={theme}
                        label=""
                        checked={allowSilentUpdate}
                        onChange={setAllowSilentUpdate}
                      />
                    </div>
                  )}
                </div>
              </GlassCard>

              {/* Danger Actions */}
              <div className="flex items-center justify-between gap-2 pb-4">
                <GlassButton
                  size="sm"
                  onClick={() => void onRemoveRecord(item.app.id)}
                  className="px-3! text-[#6E7787]"
                >
                  仅从列表移出
                </GlassButton>
                <GlassButton
                  size="sm"
                  disabled={Boolean(item.activeTask)}
                  onClick={() => setUninstallConfirmOpen(true)}
                  icon={<Trash2 />}
                  iconPosition="start"
                  className="px-3.5! text-rose-600 dark:text-rose-400"
                >
                  卸载软件
                </GlassButton>
              </div>
            </div>
          </div>
        )}
      </SlideOverDrawer>

      <GlassDialog open={uninstallConfirmOpen} onOpenChange={setUninstallConfirmOpen}>
        <GlassDialogContent className="w-[440px] max-w-[92vw]">
          <GlassDialogTitle>确认卸载 {item?.app.name}？</GlassDialogTitle>
          <GlassDialogDescription>
            {isPortable
              ? `便携版目录 ${item?.app.installDir ?? ''} 将安全移入 Windows 回收站（可撤回）。`
              : item?.app.uninstallString
                ? `将拉起系统卸载程序：${item.app.uninstallString}`
                : item?.app.wingetId
                  ? `将通过 winget uninstall --id ${item.app.wingetId} 卸载。`
                  : '将尝试卸载该软件并移除记录。'}
          </GlassDialogDescription>
          {item?.app.linkedManagedAppId && (
            <div className="mt-3">
              <Checkbox
                size="sm"
                theme={theme}
                label="同步从「Windows 应用」与场景分组中移除"
                checked={removeLinkedOnUninstall}
                onChange={setRemoveLinkedOnUninstall}
              />
            </div>
          )}
          <GlassDialogFooter className="mt-4">
            <GlassButton size="sm" onClick={() => setUninstallConfirmOpen(false)} className="px-4!">
              取消
            </GlassButton>
            <GlassButton
              size="sm"
              material="tinted"
              onClick={async () => {
                if (!item) return;
                setUninstallConfirmOpen(false);
                await onUninstall(item.app.id, removeLinkedOnUninstall);
              }}
              className="bg-rose-600 px-4! text-white"
            >
              确认卸载
            </GlassButton>
          </GlassDialogFooter>
        </GlassDialogContent>
      </GlassDialog>
    </>
  );
}
