import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import {
  AlertTriangle,
  ArrowUpFromLine,
  Check,
  CheckCircle2,
  Download,
  FolderCode,
  FolderDown,
  FolderOpen,
  GitBranch,
  GitCommitHorizontal,
  Loader2,
  Plus,
  Power,
  RefreshCw,
  Shield,
  ShieldCheck,
  Sparkles,
  Trash2,
} from 'lucide-react';
import {
  Alert,
  AlertDialog,
  Button,
  Checkbox,
  Chip,
  Input,
  Label,
  Modal,
  ProgressBar,
  ScrollShadow,
  Separator,
  Surface,
  TextArea,
  TextField,
  Tooltip,
} from '@heroui/react';
import { SettingSwitchRow, type HeroChipColor } from '@/hero/HeroShared';
import { api, pickExeFile, pickFolder } from '@/lib/api';
import { formatBytes, splitArgsInput } from '@/lib/format';
import type {
  AppGroup,
  AppUpdateStatus,
  BackupInspectResult,
  GitCommitResult,
  GitCommitTarget,
  GitRepoStatus,
  ManagedAppView,
  ManualAppInput,
  QuickImportCandidate,
} from '@/types';

// ============================================================================
// 1. Add Local Windows App Modal
// ============================================================================

interface HeroAddAppDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSubmit: (input: ManualAppInput) => Promise<void>;
}

export function HeroAddAppDialog({ open, onOpenChange, onSubmit }: HeroAddAppDialogProps) {
  const [candidates, setCandidates] = useState<QuickImportCandidate[]>([]);
  const [name, setName] = useState('');
  const [exePath, setExePath] = useState('');
  const [repoDir, setRepoDir] = useState('');
  const [launchArgs, setLaunchArgs] = useState('');
  const [silentArgs, setSilentArgs] = useState('');
  const [trayResident, setTrayResident] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!open) return;
    setName('');
    setExePath('');
    setRepoDir('');
    setLaunchArgs('');
    setSilentArgs('');
    setTrayResident(false);
    void api
      .getQuickImportCandidates()
      .then(setCandidates)
      .catch(() => setCandidates([]));
  }, [open]);

  const handleQuickImport = async (c: QuickImportCandidate) => {
    setSubmitting(true);
    try {
      await onSubmit({
        name: c.name,
        exePath: c.exePath,
        repoDir: c.repoDir,
        launchArgs: [],
        silentArgs: c.silentArgs,
        workingDir: null,
        trayResident: c.trayResident,
        hengDocDirName: null,
        probe: { kind: 'none', host: '127.0.0.1', port: null, label: null },
      });
      setCandidates((prev) =>
        prev.map((x) => (x.exePath === c.exePath ? { ...x, alreadyAdded: true } : x)),
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleCreate = async () => {
    if (!name.trim() || !exePath.trim()) return;
    setSubmitting(true);
    try {
      await onSubmit({
        name: name.trim(),
        exePath: exePath.trim(),
        repoDir: repoDir.trim() || null,
        launchArgs: splitArgsInput(launchArgs),
        silentArgs: splitArgsInput(silentArgs),
        workingDir: null,
        trayResident,
        hengDocDirName: null,
        probe: { kind: 'none', host: '127.0.0.1', port: null, label: null },
      });
      onOpenChange(false);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal.Backdrop isOpen={open} onOpenChange={(o) => !submitting && onOpenChange(o)} variant="blur">
      <Modal.Container placement="center" scroll="inside">
        <Modal.Dialog className="w-[min(32rem,calc(100vw-2rem))] max-w-none">
          <Modal.CloseTrigger />
          <Modal.Header>
            <Modal.Heading>添加本地应用</Modal.Heading>
          </Modal.Header>

          <Modal.Body className="space-y-4">
            {candidates.length > 0 && (
              <Surface variant="secondary" className="space-y-2.5 rounded-xl p-3">
                <div className="flex items-center gap-1.5 text-xs font-medium text-accent">
                  <Sparkles className="size-3.5" />
                  <span>探测到本机其他自研工具（一键导入）</span>
                </div>
                <div className="flex flex-wrap gap-2">
                  {candidates.map((c) => (
                    <Button
                      key={c.exePath}
                      size="sm"
                      variant="secondary"
                      isDisabled={c.alreadyAdded || submitting}
                      onPress={() => void handleQuickImport(c)}
                      className="[&_svg]:size-3.5"
                    >
                      {c.alreadyAdded ? <Check /> : <Plus />}
                      {c.alreadyAdded ? `${c.name}（已导入）` : c.name}
                    </Button>
                  ))}
                </div>
              </Surface>
            )}

            <div className="space-y-3">
              <div className="flex items-end gap-2">
                <TextField fullWidth variant="secondary" value={exePath} onChange={setExePath}>
                  <Label className="text-xs text-muted">可执行文件 (.exe)</Label>
                  <Input
                    variant="secondary"
                    placeholder="选择或粘贴 .exe 完整路径"
                    className="h-9 font-mono text-[12.5px]"
                  />
                </TextField>
                <Button
                  size="sm"
                  variant="secondary"
                  onPress={async () => {
                    const picked = await pickExeFile();
                    if (picked) {
                      setExePath(picked);
                      if (!name.trim()) {
                        const base = picked.split(/[\\/]/).pop()?.replace(/\.exe$/i, '') ?? '';
                        if (base) setName(base);
                      }
                    }
                  }}
                  className="h-9 shrink-0 [&_svg]:size-3.5"
                >
                  <FolderOpen />
                  选择
                </Button>
              </div>

              <TextField fullWidth variant="secondary" value={name} onChange={setName}>
                <Label className="text-xs text-muted">应用名称</Label>
                <Input variant="secondary" placeholder="例如：BrimDeck" className="h-9 text-[13px]" />
              </TextField>

              <div className="flex items-end gap-2">
                <TextField fullWidth variant="secondary" value={repoDir} onChange={setRepoDir}>
                  <Label className="text-xs text-muted">源码目录（可选）</Label>
                  <Input
                    variant="secondary"
                    placeholder="关联后可查看 Git 提交与目录直达"
                    className="h-9 font-mono text-[12.5px]"
                  />
                </TextField>
                <Button
                  size="sm"
                  variant="secondary"
                  onPress={async () => {
                    const dir = await pickFolder();
                    if (dir) setRepoDir(dir);
                  }}
                  className="h-9 shrink-0 [&_svg]:size-3.5"
                >
                  <FolderOpen />
                  选择
                </Button>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <TextField fullWidth variant="secondary" value={launchArgs} onChange={setLaunchArgs}>
                  <Label className="text-xs text-muted">普通启动参数</Label>
                  <Input variant="secondary" placeholder="可选" className="h-9 font-mono text-[12.5px]" />
                </TextField>
                <TextField fullWidth variant="secondary" value={silentArgs} onChange={setSilentArgs}>
                  <Label className="text-xs text-muted">静默后台参数</Label>
                  <Input
                    variant="secondary"
                    placeholder="如 --minimized"
                    className="h-9 font-mono text-[12.5px]"
                  />
                </TextField>
              </div>

              <Separator />

              <SettingSwitchRow
                label="托盘常驻软件"
                description="关闭窗口会缩回系统托盘，关闭超时后自动终止"
                checked={trayResident}
                onChange={setTrayResident}
              />
            </div>
          </Modal.Body>

          <Modal.Footer>
            <Button size="sm" variant="secondary" isDisabled={submitting} onPress={() => onOpenChange(false)}>
              取消
            </Button>
            <Button
              size="sm"
              variant="primary"
              isPending={submitting}
              isDisabled={!name.trim() || !exePath.trim()}
              onPress={() => void handleCreate()}
            >
              {submitting ? '添加中...' : '确认添加'}
            </Button>
          </Modal.Footer>
        </Modal.Dialog>
      </Modal.Container>
    </Modal.Backdrop>
  );
}

// ============================================================================
// 2. Scene Group Editor Modal
// ============================================================================

const GROUP_PALETTE = ['#0074EE', '#17C964', '#6366F1', '#F5A524', '#FF383C', '#06B6D4'];

interface HeroGroupDialogProps {
  open: boolean;
  editing: AppGroup | null;
  apps: ManagedAppView[];
  onOpenChange: (open: boolean) => void;
  onSave: (group: AppGroup) => Promise<void>;
  onDelete?: (groupId: string) => Promise<void>;
}

export function HeroGroupDialog({
  open,
  editing,
  apps,
  onOpenChange,
  onSave,
  onDelete,
}: HeroGroupDialogProps) {
  const [name, setName] = useState('');
  const [color, setColor] = useState(GROUP_PALETTE[0]);
  const [launchSilent, setLaunchSilent] = useState(false);
  const [memberIds, setMemberIds] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    if (editing) {
      setName(editing.name);
      setColor(editing.color || GROUP_PALETTE[0]);
      setLaunchSilent(editing.launchSilent);
      setMemberIds(editing.appIds);
    } else {
      setName('');
      setColor(GROUP_PALETTE[0]);
      setLaunchSilent(false);
      setMemberIds([]);
    }
  }, [open, editing]);

  const toggleMember = (id: string, checked: boolean) => {
    setMemberIds((prev) =>
      checked ? Array.from(new Set([...prev, id])) : prev.filter((x) => x !== id),
    );
  };

  const handleSave = async () => {
    if (!name.trim()) return;
    setSaving(true);
    try {
      await onSave({
        id: editing?.id ?? '',
        name: name.trim(),
        appIds: memberIds,
        launchSilent,
        color,
      });
      onOpenChange(false);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal.Backdrop isOpen={open} onOpenChange={(o) => !saving && onOpenChange(o)} variant="blur">
      <Modal.Container placement="center" scroll="inside">
        <Modal.Dialog className="w-[min(29rem,calc(100vw-2rem))] max-w-none">
          <Modal.CloseTrigger />
          <Modal.Header>
            <Modal.Heading>{editing ? '编辑场景分组' : '新建场景分组'}</Modal.Heading>
          </Modal.Header>

          <Modal.Body className="space-y-4">
            <TextField fullWidth variant="secondary" value={name} onChange={setName}>
              <Label className="text-xs text-muted">分组名称</Label>
              <Input
                variant="secondary"
                placeholder="例如：常驻后台 / 开发工具"
                className="h-9 text-[13px]"
              />
            </TextField>

            <div className="flex items-center justify-between gap-3">
              <span className="text-xs text-muted">标识颜色</span>
              <div className="flex items-center gap-2">
                {GROUP_PALETTE.map((hex) => (
                  <button
                    key={hex}
                    type="button"
                    aria-label={`选择颜色 ${hex}`}
                    onClick={() => setColor(hex)}
                    style={{ backgroundColor: hex }}
                    className={`size-5 cursor-pointer rounded-full transition-transform ${
                      color === hex
                        ? 'scale-115 ring-2 ring-accent ring-offset-2 ring-offset-overlay'
                        : 'opacity-75 hover:opacity-100'
                    }`}
                  />
                ))}
              </div>
            </div>

            <SettingSwitchRow
              label="整组启动时优先静默进托盘"
              checked={launchSilent}
              onChange={setLaunchSilent}
            />

            <div className="space-y-2">
              <div className="flex items-center justify-between text-xs text-muted">
                <span>包含的应用</span>
                <span className="font-mono tabular-nums">已选 {memberIds.length}</span>
              </div>
              <Surface variant="secondary" className="rounded-xl p-1.5">
                <ScrollShadow className="max-h-52 space-y-0.5">
                  {apps.map((a) => {
                    const checked = memberIds.includes(a.app.id);
                    return (
                      <Checkbox
                        key={a.app.id}
                        isSelected={checked}
                        onChange={(c) => toggleMember(a.app.id, c)}
                        className="w-full rounded-lg px-2.5 py-1.5 transition-colors hover:bg-surface-tertiary/75"
                      >
                        <Checkbox.Content className="flex w-full min-w-0 items-center gap-2.5">
                          <Checkbox.Control className="shrink-0">
                            <Checkbox.Indicator />
                          </Checkbox.Control>
                          <div className="flex min-w-0 flex-1 items-center justify-between gap-2">
                            <span className="truncate text-[13px] text-foreground">{a.app.name}</span>
                            {a.app.silentArgs.length > 0 && (
                              <Chip size="sm" variant="soft" color="default" className="shrink-0 font-mono text-[10.5px]">
                                {a.app.silentArgs.join(' ')}
                              </Chip>
                            )}
                          </div>
                        </Checkbox.Content>
                      </Checkbox>
                    );
                  })}
                </ScrollShadow>
              </Surface>
            </div>
          </Modal.Body>

          <Modal.Footer className="justify-between">
            {editing && onDelete ? (
              <Button
                size="sm"
                variant="danger-soft"
                isDisabled={saving}
                onPress={async () => {
                  await onDelete(editing.id);
                  onOpenChange(false);
                }}
                className="[&_svg]:size-3.5"
              >
                <Trash2 />
                删除分组
              </Button>
            ) : (
              <span />
            )}
            <div className="flex items-center gap-2">
              <Button size="sm" variant="secondary" isDisabled={saving} onPress={() => onOpenChange(false)}>
                取消
              </Button>
              <Button
                size="sm"
                variant="primary"
                isPending={saving}
                isDisabled={!name.trim()}
                onPress={() => void handleSave()}
              >
                保存
              </Button>
            </div>
          </Modal.Footer>
        </Modal.Dialog>
      </Modal.Container>
    </Modal.Backdrop>
  );
}

// ============================================================================
// 3. Lightweight Git Commit Modal
// ============================================================================

function gitFileStatusChip(status: string): { label: string; color: HeroChipColor } {
  switch (status) {
    case '??':
    case 'A':
      return { label: '新增', color: 'success' };
    case 'D':
      return { label: '删除', color: 'danger' };
    case 'R':
    case 'C':
      return { label: '重命名', color: 'accent' };
    case 'U':
      return { label: '冲突', color: 'danger' };
    default:
      return { label: '修改', color: 'warning' };
  }
}

interface HeroGitCommitDialogProps {
  item: GitCommitTarget | null;
  onClose: () => void;
  onOpenPath: (path: string) => void;
  onCommitted: (appName: string, result: GitCommitResult) => void;
}

export function HeroGitCommitDialog({
  item,
  onClose,
  onOpenPath,
  onCommitted,
}: HeroGitCommitDialogProps) {
  const lastItemRef = useRef<GitCommitTarget | null>(null);
  if (item) lastItemRef.current = item;
  const activeItem = item ?? lastItemRef.current;

  const [status, setStatus] = useState<GitRepoStatus | null>(null);
  const [selectedPaths, setSelectedPaths] = useState<string[]>([]);
  const [message, setMessage] = useState('');
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState<'commit' | 'push' | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadStatus = useCallback(async (appId: string) => {
    setLoading(true);
    setError(null);
    try {
      const next = await api.inspectGitChanges(appId);
      setStatus(next);
      setSelectedPaths(next.files.map((f) => f.path));
    } catch (e) {
      setError(String(e));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!item) return;
    setMessage('');
    setError(null);
    setStatus(null);
    setSelectedPaths([]);
    void loadStatus(item.id);
  }, [item, loadStatus]);

  const files = status?.files ?? [];
  const allSelected = files.length > 0 && selectedPaths.length === files.length;
  const canSubmit = !loading && !submitting && selectedPaths.length > 0 && message.trim().length > 0;

  const togglePath = (path: string, checked: boolean) => {
    setSelectedPaths((prev) =>
      checked ? Array.from(new Set([...prev, path])) : prev.filter((p) => p !== path),
    );
  };

  const handleSubmit = async (push: boolean) => {
    if (!item || !message.trim() || selectedPaths.length === 0 || submitting) return;
    setSubmitting(push ? 'push' : 'commit');
    setError(null);
    try {
      const filesArg = allSelected ? null : selectedPaths;
      const res = await api.commitGitChanges(item.id, message.trim(), filesArg, push);
      onCommitted(item.name, res);
      onClose();
    } catch (e) {
      setError(String(e));
    } finally {
      setSubmitting(null);
    }
  };

  return (
    <Modal.Backdrop
      isOpen={Boolean(item)}
      onOpenChange={(o) => !o && !submitting && onClose()}
      variant="blur"
    >
      <Modal.Container placement="center" scroll="inside">
        <Modal.Dialog className="w-[min(34rem,calc(100vw-2rem))] max-w-none">
          <Modal.CloseTrigger />
          <Modal.Header>
            <div className="flex min-w-0 items-center gap-2 pr-7">
              <Modal.Heading className="truncate">提交改动 · {activeItem?.name ?? ''}</Modal.Heading>
              {status?.branch && (
                <Chip size="sm" variant="soft" color="default" className="shrink-0 gap-1 font-mono">
                  <GitBranch className="size-3" />
                  {status.branch}
                </Chip>
              )}
              {status && status.aheadCount > 0 && (
                <Chip size="sm" variant="soft" color="accent" className="shrink-0 font-mono tabular-nums">
                  待推 {status.aheadCount}
                </Chip>
              )}
            </div>
          </Modal.Header>

          <Modal.Body className="space-y-3.5">
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-xs text-muted">
                <span className="font-mono tabular-nums">
                  变更文件（已选 {selectedPaths.length} / {files.length}）
                </span>
                <div className="flex items-center gap-2">
                  {files.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setSelectedPaths(allSelected ? [] : files.map((f) => f.path))}
                      className="cursor-pointer font-medium text-accent hover:underline"
                    >
                      {allSelected ? '取消全选' : '全选'}
                    </button>
                  )}
                  {item && (
                    <Tooltip>
                      <Button
                        isIconOnly
                        size="sm"
                        variant="ghost"
                        isDisabled={loading || Boolean(submitting)}
                        aria-label="刷新文件列表"
                        onPress={() => void loadStatus(item.id)}
                        className="size-6 min-w-6 text-muted [&_svg]:size-3.5"
                      >
                        <RefreshCw className={loading ? 'animate-spin' : undefined} />
                      </Button>
                      <Tooltip.Content>刷新变更列表</Tooltip.Content>
                    </Tooltip>
                  )}
                </div>
              </div>

              <Surface variant="secondary" className="rounded-xl p-1.5">
                {loading ? (
                  <div className="flex items-center justify-center gap-2 py-8 text-xs text-muted">
                    <Loader2 className="size-4 animate-spin" />
                    <span>正在读取工作区改动…</span>
                  </div>
                ) : files.length === 0 ? (
                  <div className="py-8 text-center text-xs text-muted">当前工作区已干净，没有未提交改动</div>
                ) : (
                  <ScrollShadow className="max-h-52 space-y-0.5">
                    {files.map((f) => {
                      const badge = gitFileStatusChip(f.status);
                      const checked = selectedPaths.includes(f.path);
                      return (
                        <Checkbox
                          key={f.path}
                          isSelected={checked}
                          onChange={(c) => togglePath(f.path, c)}
                          className="w-full rounded-lg px-2 py-1.5 transition-colors hover:bg-surface-tertiary/75"
                        >
                          <Checkbox.Content className="flex w-full min-w-0 items-center gap-2.5">
                            <Checkbox.Control className="shrink-0">
                              <Checkbox.Indicator />
                            </Checkbox.Control>
                            <Chip size="sm" variant="soft" color={badge.color} className="shrink-0">
                              {badge.label}
                            </Chip>
                            <Tooltip>
                              <Tooltip.Trigger className="min-w-0 flex-1 truncate text-left font-mono text-[12px] text-foreground">
                                {f.path}
                              </Tooltip.Trigger>
                              <Tooltip.Content>{f.path}</Tooltip.Content>
                            </Tooltip>
                          </Checkbox.Content>
                        </Checkbox>
                      );
                    })}
                  </ScrollShadow>
                )}
              </Surface>
            </div>

            <TextField fullWidth variant="secondary" value={message} onChange={setMessage}>
              <Label className="text-xs text-muted">提交说明（Ctrl+Enter 快速提交）</Label>
              <TextArea
                variant="secondary"
                rows={3}
                disabled={Boolean(submitting)}
                placeholder="例如：feat(ui): 新增控制台视图"
                onKeyDown={(e) => {
                  if ((e.ctrlKey || e.metaKey) && e.key === 'Enter' && canSubmit) {
                    e.preventDefault();
                    void handleSubmit(false);
                  }
                }}
                className="text-[13px]"
              />
            </TextField>

            {error && (
              <Alert status="danger">
                <Alert.Indicator />
                <Alert.Content>
                  <Alert.Description className="max-h-24 overflow-y-auto font-mono text-[11.5px] whitespace-pre-wrap">
                    {error}
                  </Alert.Description>
                </Alert.Content>
              </Alert>
            )}
          </Modal.Body>

          <Modal.Footer className="justify-between">
            {activeItem?.repoDir ? (
              <Button
                size="sm"
                variant="tertiary"
                isDisabled={Boolean(submitting)}
                onPress={() => onOpenPath(activeItem.repoDir!)}
                className="[&_svg]:size-3.5"
              >
                <FolderCode />
                源码目录
              </Button>
            ) : (
              <span />
            )}

            <div className="flex items-center gap-2">
              <Button size="sm" variant="secondary" isDisabled={Boolean(submitting)} onPress={onClose}>
                取消
              </Button>
              <Button
                size="sm"
                variant={status?.hasRemote ? 'secondary' : 'primary'}
                isPending={submitting === 'commit'}
                isDisabled={!canSubmit}
                onPress={() => void handleSubmit(false)}
                className="[&_svg]:size-3.5"
              >
                <GitCommitHorizontal />
                提交
              </Button>
              {status?.hasRemote && (
                <Button
                  size="sm"
                  variant="primary"
                  isPending={submitting === 'push'}
                  isDisabled={!canSubmit}
                  onPress={() => void handleSubmit(true)}
                  className="[&_svg]:size-3.5"
                >
                  <ArrowUpFromLine />
                  提交并推送
                </Button>
              )}
            </div>
          </Modal.Footer>
        </Modal.Dialog>
      </Modal.Container>
    </Modal.Backdrop>
  );
}

// ============================================================================
// 4. Safe HengSwDoc Restore Modal
// ============================================================================

interface HeroRestoreDialogProps {
  inspect: BackupInspectResult | null;
  onClose: () => void;
  onRefreshInspect: (updated: BackupInspectResult) => void;
  onRestored: (message: string) => void;
  onError: (message: string) => void;
}

export function HeroRestoreDialog({
  inspect,
  onClose,
  onRefreshInspect,
  onRestored,
  onError,
}: HeroRestoreDialogProps) {
  const [selected, setSelected] = useState<Record<string, boolean>>({});
  const [closingConflicts, setClosingConflicts] = useState(false);
  const [restoring, setRestoring] = useState(false);

  useEffect(() => {
    if (!inspect) return;
    const init: Record<string, boolean> = {};
    for (const e of inspect.entries) init[e.dirName] = true;
    setSelected(init);
  }, [inspect?.zipPath]);

  const selectedDirs = inspect
    ? inspect.entries.filter((e) => selected[e.dirName]).map((e) => e.dirName)
    : [];
  const activeConflicts = inspect
    ? inspect.runningConflicts.filter((c) => selectedDirs.includes(c.dirName))
    : [];

  const handleCloseConflicts = async () => {
    if (!inspect) return;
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
    if (!inspect || selectedDirs.length === 0 || activeConflicts.length > 0) return;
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

  return (
    <Modal.Backdrop
      isOpen={Boolean(inspect)}
      onOpenChange={(o) => !o && !restoring && onClose()}
      variant="blur"
    >
      <Modal.Container placement="center" scroll="inside">
        <Modal.Dialog className="w-[min(31rem,calc(100vw-2rem))] max-w-none">
          <Modal.CloseTrigger />
          <Modal.Header>
            <Modal.Heading>安全恢复 HengSwDoc 配置</Modal.Heading>
          </Modal.Header>

          {inspect && (
            <Modal.Body className="space-y-3.5">
              <Surface variant="secondary" className="truncate rounded-xl px-3 py-2 font-mono text-[11.5px] text-muted">
                {inspect.zipPath}
              </Surface>

              <Surface variant="secondary" className="rounded-xl p-1.5">
                <ScrollShadow className="max-h-52 space-y-0.5">
                  {inspect.entries.map((entry) => (
                    <Checkbox
                      key={entry.dirName}
                      isSelected={!!selected[entry.dirName]}
                      onChange={(checked) =>
                        setSelected((prev) => ({ ...prev, [entry.dirName]: checked }))
                      }
                      className="w-full rounded-lg px-2.5 py-1.5 transition-colors hover:bg-surface-tertiary/75"
                    >
                      <Checkbox.Content className="flex w-full min-w-0 items-center gap-2.5">
                        <Checkbox.Control className="shrink-0">
                          <Checkbox.Indicator />
                        </Checkbox.Control>
                        <div className="flex min-w-0 flex-1 items-center justify-between gap-2">
                          <span className="truncate text-[13px] font-medium text-foreground">
                            {entry.dirName}
                          </span>
                          <span className="shrink-0 font-mono text-[11px] text-muted tabular-nums">
                            {entry.fileCount} 文件 · {formatBytes(entry.totalBytes)}
                          </span>
                        </div>
                      </Checkbox.Content>
                    </Checkbox>
                  ))}
                </ScrollShadow>
              </Surface>

              {activeConflicts.length > 0 && (
                <Alert status="warning">
                  <Alert.Indicator />
                  <Alert.Content>
                    <Alert.Title>受影响应用正在运行</Alert.Title>
                    <Alert.Description className="text-xs">
                      {activeConflicts.map((c) => c.appName).join('、')} 正在运行中，请先关闭后再恢复。
                    </Alert.Description>
                  </Alert.Content>
                  <Button
                    size="sm"
                    variant="secondary"
                    isPending={closingConflicts}
                    onPress={() => void handleCloseConflicts()}
                    className="shrink-0 [&_svg]:size-3.5"
                  >
                    <Power />
                    一键关闭
                  </Button>
                </Alert>
              )}
            </Modal.Body>
          )}

          <Modal.Footer>
            <Button size="sm" variant="secondary" isDisabled={restoring} onPress={onClose}>
              取消
            </Button>
            <Button
              size="sm"
              variant="primary"
              isPending={restoring}
              isDisabled={selectedDirs.length === 0 || activeConflicts.length > 0}
              onPress={() => void handleRestore()}
              className="[&_svg]:size-3.5"
            >
              <ShieldCheck />
              安全恢复 ({selectedDirs.length})
            </Button>
          </Modal.Footer>
        </Modal.Dialog>
      </Modal.Container>
    </Modal.Backdrop>
  );
}

// ============================================================================
// 5. Self App Update Modal (aligned with Muse_Helm DESIGN.md)
// ============================================================================

interface HeroAppUpdateDialogProps {
  open: boolean;
  status: AppUpdateStatus | null;
  onOpenChange: (open: boolean) => void;
  onStartDownload: () => Promise<void>;
  onCancelDownload: () => Promise<void>;
  onApplyUpdate: () => Promise<void>;
  onSkipVersion: (version: string) => Promise<void>;
  onExportManual: () => Promise<void>;
  onRelaunchAdmin: () => Promise<void>;
  onRetryCheck: () => Promise<void>;
}

export function HeroAppUpdateDialog({
  open,
  status,
  onOpenChange,
  onStartDownload,
  onCancelDownload,
  onApplyUpdate,
  onSkipVersion,
  onExportManual,
  onRelaunchAdmin,
  onRetryCheck,
}: HeroAppUpdateDialogProps) {
  const [busyAction, setBusyAction] = useState<string | null>(null);

  if (!status) return null;

  const latest = status.latestWindows;
  const phase = status.phase;
  const isDownloading = phase === 'downloading';
  const isVerifying = phase === 'verifying';
  const isInstalling = phase === 'installing';
  const isReady = phase === 'ready_to_install';
  const isError = phase === 'error';

  const runAction = async (key: string, fn: () => Promise<void>) => {
    if (busyAction) return;
    setBusyAction(key);
    try {
      await fn();
    } finally {
      setBusyAction(null);
    }
  };

  const title = (() => {
    if (isDownloading) return `正在下载 V${latest?.version ?? ''}`;
    if (isVerifying) return '正在校验更新包';
    if (isInstalling) return '正在替换程序并重启';
    if (isReady) return `V${latest?.version ?? ''} 已准备就绪`;
    if (isError) return '更新未完成';
    return `发现新版本 V${latest?.version ?? ''}`;
  })();

  const iconTone = isReady
    ? 'bg-success-soft text-success-soft-foreground'
    : isError
      ? 'bg-danger-soft text-danger-soft-foreground'
      : 'bg-accent-soft text-accent';

  const iconNode = (() => {
    if (isDownloading || isVerifying || isInstalling) return <Loader2 className="size-5 animate-spin" />;
    if (isReady) return <CheckCircle2 className="size-5" />;
    if (isError) return <AlertTriangle className="size-5" />;
    return <Sparkles className="size-5" />;
  })();

  return (
    <Modal.Backdrop
      isOpen={open}
      onOpenChange={(next) => {
        if (isInstalling) return;
        onOpenChange(next);
      }}
      variant="blur"
    >
      <Modal.Container placement="center" scroll="inside">
        <Modal.Dialog className="w-[min(30rem,calc(100vw-2rem))] max-w-none">
          {!isInstalling && <Modal.CloseTrigger />}

          <Modal.Header className="gap-3">
            <div className="flex items-center justify-between pr-6">
              <Modal.Icon className={iconTone}>{iconNode}</Modal.Icon>
              {latest && (
                <Chip size="sm" variant="soft" color="default" className="font-mono text-xs tabular-nums">
                  V{status.currentVersion} → V{latest.version}
                </Chip>
              )}
            </div>
            <div>
              <Modal.Heading>{title}</Modal.Heading>
              {latest && (
                <div className="mt-1 flex min-h-5 flex-wrap items-center gap-2 text-xs text-muted">
                  <span className="font-mono tabular-nums">{formatBytes(latest.sizeBytes)}</span>
                  {status.publishedAt && <span>· {status.publishedAt}</span>}
                  {status.stagedReady && !isDownloading && !isVerifying && (
                    <Chip size="sm" variant="soft" color="success">
                      已校验缓存
                    </Chip>
                  )}
                </div>
              )}
            </div>
          </Modal.Header>

          <Modal.Body className="space-y-3">
            {status.changelog.length > 0 && !isInstalling && (
              <Surface variant="secondary" className="rounded-xl p-0">
                <ScrollShadow className="max-h-44 space-y-1.5 px-3.5 py-3 text-[12.5px] leading-relaxed text-foreground">
                  {status.changelog.map((line, idx) => (
                    <div key={idx} className="flex items-start gap-2">
                      <span className="mt-2 size-1.5 shrink-0 rounded-full bg-accent" />
                      <span>{line}</span>
                    </div>
                  ))}
                </ScrollShadow>
              </Surface>
            )}

            {(isDownloading || isVerifying) && (
              <Surface variant="secondary" className="space-y-2 rounded-xl px-3.5 py-3">
                <ProgressBar
                  aria-label="更新下载进度"
                  value={isVerifying ? undefined : status.percent}
                  isIndeterminate={isVerifying}
                  color={isVerifying ? 'success' : 'accent'}
                  size="sm"
                  className="w-full"
                >
                  <ProgressBar.Track>
                    <ProgressBar.Fill />
                  </ProgressBar.Track>
                </ProgressBar>
                <div className="flex items-center justify-between font-mono text-xs text-muted tabular-nums">
                  {isVerifying ? (
                    <span>正在核对 SHA-256 与文件完整性…</span>
                  ) : (
                    <>
                      <span>
                        {formatBytes(status.downloadedBytes)} / {formatBytes(status.totalBytes)}
                        {status.speedBps > 0 ? ` · ${formatBytes(status.speedBps)}/s` : ''}
                      </span>
                      <span className="font-semibold text-foreground">{status.percent}%</span>
                    </>
                  )}
                </div>
              </Surface>
            )}

            {isReady && !status.canSelfReplace && status.selfReplaceBlockReason && (
              <Alert status="warning">
                <Alert.Indicator />
                <Alert.Content>
                  <Alert.Description className="text-xs">
                    {status.selfReplaceBlockReason}
                  </Alert.Description>
                </Alert.Content>
              </Alert>
            )}

            {isError && status.error && (
              <Alert status="danger">
                <Alert.Indicator />
                <Alert.Content>
                  <Alert.Description className="text-xs">{status.error}</Alert.Description>
                </Alert.Content>
              </Alert>
            )}
          </Modal.Body>

          {phase === 'available' && latest && (
            <Modal.Footer>
              <Button
                size="sm"
                variant="secondary"
                isDisabled={busyAction !== null}
                onPress={() =>
                  void runAction('skip', async () => {
                    await onSkipVersion(latest.version);
                    onOpenChange(false);
                  })
                }
              >
                跳过此版
              </Button>
              <Button
                size="sm"
                variant="primary"
                isPending={busyAction === 'download'}
                isDisabled={busyAction !== null && busyAction !== 'download'}
                onPress={() => void runAction('download', onStartDownload)}
                className="[&_svg]:size-3.5"
              >
                <Download />
                {busyAction === 'download' ? '准备中...' : '立即下载'}
              </Button>
            </Modal.Footer>
          )}

          {(isDownloading || isVerifying) && (
            <Modal.Footer>
              <Button
                size="sm"
                variant="danger-soft"
                isDisabled={busyAction !== null}
                onPress={() => void runAction('cancel', onCancelDownload)}
              >
                取消下载
              </Button>
              <Button size="sm" variant="secondary" onPress={() => onOpenChange(false)}>
                后台下载
              </Button>
            </Modal.Footer>
          )}

          {isReady && status.canSelfReplace && (
            <Modal.Footer>
              <Button size="sm" variant="secondary" isDisabled={busyAction !== null} onPress={() => onOpenChange(false)}>
                稍后重启
              </Button>
              <Button
                size="sm"
                variant="primary"
                isPending={busyAction === 'apply'}
                isDisabled={busyAction !== null && busyAction !== 'apply'}
                onPress={() => void runAction('apply', onApplyUpdate)}
                className="[&_svg]:size-3.5"
              >
                <RefreshCw />
                {busyAction === 'apply' ? '正在重启...' : '立即重启并更新'}
              </Button>
            </Modal.Footer>
          )}

          {isReady && !status.canSelfReplace && (
            <Modal.Footer className="flex-wrap">
              <Button size="sm" variant="secondary" isDisabled={busyAction !== null} onPress={() => onOpenChange(false)}>
                关闭
              </Button>
              <Button
                size="sm"
                variant="secondary"
                isDisabled={busyAction !== null}
                onPress={() => void runAction('admin', onRelaunchAdmin)}
                className="[&_svg]:size-3.5"
              >
                <Shield />
                管理员重启
              </Button>
              <Button
                size="sm"
                variant="primary"
                isDisabled={busyAction !== null}
                onPress={() => void runAction('export', onExportManual)}
                className="[&_svg]:size-3.5"
              >
                <FolderDown />
                保存到下载目录
              </Button>
            </Modal.Footer>
          )}

          {isError && (
            <Modal.Footer>
              <Button size="sm" variant="secondary" isDisabled={busyAction !== null} onPress={() => onOpenChange(false)}>
                关闭
              </Button>
              {status.stagedReady && (
                <Button
                  size="sm"
                  variant="secondary"
                  isDisabled={busyAction !== null}
                  onPress={() => void runAction('export', onExportManual)}
                  className="[&_svg]:size-3.5"
                >
                  <FolderDown />
                  保存到下载目录
                </Button>
              )}
              <Button
                size="sm"
                variant="primary"
                isDisabled={busyAction !== null}
                onPress={() => void runAction('retry', latest ? onStartDownload : onRetryCheck)}
              >
                {latest ? '重试下载' : '重新检查'}
              </Button>
            </Modal.Footer>
          )}
        </Modal.Dialog>
      </Modal.Container>
    </Modal.Backdrop>
  );
}

// ============================================================================
// 6. Reusable AlertDialog for Destructive / Critical Confirmations
// ============================================================================

interface HeroConfirmDialogProps {
  open: boolean;
  title: string;
  description: ReactNode;
  confirmLabel: string;
  confirmIcon?: ReactNode;
  status?: 'danger' | 'warning';
  extraBody?: ReactNode;
  onClose: () => void;
  onConfirm: () => void;
}

export function HeroConfirmDialog({
  open,
  title,
  description,
  confirmLabel,
  confirmIcon,
  status = 'danger',
  extraBody,
  onClose,
  onConfirm,
}: HeroConfirmDialogProps) {
  return (
    <AlertDialog.Backdrop isOpen={open} onOpenChange={(o) => !o && onClose()} variant="blur">
      <AlertDialog.Container placement="center">
        <AlertDialog.Dialog className="w-[min(26rem,calc(100vw-2rem))] max-w-none">
          <AlertDialog.Header className="gap-2">
            <AlertDialog.Icon status={status} />
            <AlertDialog.Heading>{title}</AlertDialog.Heading>
          </AlertDialog.Header>
          <AlertDialog.Body className="space-y-3 text-[13px] text-muted">
            <div>{description}</div>
            {extraBody}
          </AlertDialog.Body>
          <AlertDialog.Footer>
            <Button size="sm" variant="secondary" onPress={onClose}>
              取消
            </Button>
            <Button
              size="sm"
              variant="danger"
              onPress={onConfirm}
              className="[&_svg]:size-3.5"
            >
              {confirmIcon}
              {confirmLabel}
            </Button>
          </AlertDialog.Footer>
        </AlertDialog.Dialog>
      </AlertDialog.Container>
    </AlertDialog.Backdrop>
  );
}
