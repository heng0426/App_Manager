import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowUpFromLine,
  FolderCode,
  GitBranch,
  GitCommitHorizontal,
  Loader2,
  RefreshCw,
} from 'lucide-react';
import { Checkbox } from '@/components/liquid-glass/controls/Checkbox';
import { GlassButton } from '@/components/liquid-glass/glass-button';
import {
  GlassDialog,
  GlassDialogContent,
  GlassDialogFooter,
  GlassDialogTitle,
} from '@/components/liquid-glass/glass-dialog';
import { api } from '@/lib/api';
import type { GitCommitResult, GitRepoStatus, ManagedAppView } from '@/types';

interface GitCommitDialogProps {
  item: ManagedAppView | null;
  isDark: boolean;
  onClose: () => void;
  onOpenPath: (path: string) => void;
  onCommitted: (appName: string, result: GitCommitResult) => void;
}

function statusBadgeMeta(status: string): { label: string; cls: string } {
  switch (status) {
    case '??':
      return {
        label: '新增',
        cls: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300',
      };
    case 'A':
      return {
        label: '新增',
        cls: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300',
      };
    case 'D':
      return {
        label: '删除',
        cls: 'bg-rose-500/15 text-rose-700 dark:text-rose-300',
      };
    case 'R':
    case 'C':
      return {
        label: '重命名',
        cls: 'bg-sky-500/15 text-sky-700 dark:text-sky-300',
      };
    case 'U':
      return {
        label: '冲突',
        cls: 'bg-rose-500/20 text-rose-700 dark:text-rose-300',
      };
    default:
      return {
        label: '修改',
        cls: 'bg-amber-500/16 text-amber-700 dark:text-amber-300',
      };
  }
}

export function GitCommitDialog({
  item,
  isDark,
  onClose,
  onOpenPath,
  onCommitted,
}: GitCommitDialogProps) {
  const lastItemRef = useRef<ManagedAppView | null>(null);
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
    void loadStatus(item.app.id);
  }, [item, loadStatus]);

  const files = status?.files ?? [];
  const allSelected = files.length > 0 && selectedPaths.length === files.length;

  const togglePath = (path: string, checked: boolean) => {
    setSelectedPaths((prev) =>
      checked ? Array.from(new Set([...prev, path])) : prev.filter((p) => p !== path),
    );
  };

  const toggleAll = () => {
    setSelectedPaths(allSelected ? [] : files.map((f) => f.path));
  };

  const handleSubmit = async (push: boolean) => {
    if (!item || !message.trim() || selectedPaths.length === 0 || submitting) return;
    setSubmitting(push ? 'push' : 'commit');
    setError(null);
    try {
      const filesArg = allSelected ? null : selectedPaths;
      const res = await api.commitGitChanges(item.app.id, message.trim(), filesArg, push);
      onCommitted(item.app.name, res);
      onClose();
    } catch (e) {
      setError(String(e));
    } finally {
      setSubmitting(null);
    }
  };

  const theme = isDark ? 'dark' : 'light';
  const canSubmit = !loading && !submitting && selectedPaths.length > 0 && message.trim().length > 0;

  return (
    <GlassDialog open={Boolean(item)} onOpenChange={(o) => !o && !submitting && onClose()}>
      <GlassDialogContent className="w-[500px] max-w-[92vw]">
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            <GlassDialogTitle className="truncate">
              提交改动 · {activeItem?.app.name ?? ''}
            </GlassDialogTitle>
            {status?.branch && (
              <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-black/[0.05] px-2 py-0.5 font-mono-code text-[11px] text-[#5B6472] dark:bg-white/[0.08] dark:text-[#A4B0C2]">
                <GitBranch className="h-3 w-3" />
                {status.branch}
              </span>
            )}
            {status && status.aheadCount > 0 && (
              <span className="shrink-0 rounded-full bg-sky-500/14 px-2 py-0.5 text-[11px] font-medium text-sky-700 tabular-nums dark:text-sky-300">
                待推 {status.aheadCount}
              </span>
            )}
          </div>
          {item && (
            <button
              type="button"
              disabled={loading || Boolean(submitting)}
              onClick={() => void loadStatus(item.app.id)}
              data-tooltip="刷新文件列表"
              aria-label="刷新文件列表"
              className="flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-full text-[#6E7787] transition hover:bg-black/[0.07] hover:text-[#1D1D1F] disabled:opacity-45 dark:text-[#8D99AE] dark:hover:bg-white/[0.1] dark:hover:text-white"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            </button>
          )}
        </div>

        <div className="mt-3.5 space-y-3 text-[13px]">
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-[12px] text-[#636C7A] dark:text-[#98A4B8]">
              <span className="tabular-nums">
                变更文件（已选 {selectedPaths.length} / {files.length}）
              </span>
              {files.length > 0 && (
                <button
                  type="button"
                  onClick={toggleAll}
                  className="cursor-pointer text-[12px] font-medium text-[#007AFF] hover:underline dark:text-[#4EA8FF]"
                >
                  {allSelected ? '取消全选' : '全选'}
                </button>
              )}
            </div>

            <div className="max-h-52 overflow-y-auto rounded-2xl border border-black/[0.08] bg-white/55 p-1.5 dark:border-white/[0.1] dark:bg-white/[0.04]">
              {loading ? (
                <div className="flex items-center justify-center gap-2 py-8 text-[12px] text-[#7D8796]">
                  <Loader2 className="h-4 w-4 animate-spin" />
                  <span>正在读取工作区改动…</span>
                </div>
              ) : files.length === 0 ? (
                <div className="py-8 text-center text-[12px] text-[#7D8796]">
                  当前工作区已干净，没有未提交改动
                </div>
              ) : (
                <div className="space-y-0.5">
                  {files.map((f) => {
                    const badge = statusBadgeMeta(f.status);
                    const checked = selectedPaths.includes(f.path);
                    return (
                      <div
                        key={f.path}
                        onClick={() => togglePath(f.path, !checked)}
                        className="flex cursor-pointer items-center gap-2 rounded-xl px-2 py-1.5 transition hover:bg-black/[0.04] dark:hover:bg-white/[0.05]"
                      >
                        <div onClick={(e) => e.stopPropagation()}>
                          <Checkbox
                            size="sm"
                            theme={theme}
                            label=""
                            checked={checked}
                            onChange={(c) => togglePath(f.path, c)}
                          />
                        </div>
                        <span
                          className={`shrink-0 rounded-md px-1.5 py-0.5 text-[10px] font-medium ${badge.cls}`}
                        >
                          {badge.label}
                        </span>
                        <span
                          data-tooltip={f.path}
                          className="min-w-0 flex-1 truncate font-mono-code text-[12px]"
                        >
                          {f.path}
                        </span>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>

          <label className="block space-y-1">
            <span className="text-[12px] text-[#636C7A] dark:text-[#98A4B8]">提交说明</span>
            <textarea
              rows={3}
              value={message}
              disabled={Boolean(submitting)}
              onChange={(e) => setMessage(e.target.value)}
              onKeyDown={(e) => {
                if ((e.ctrlKey || e.metaKey) && e.key === 'Enter' && canSubmit) {
                  e.preventDefault();
                  void handleSubmit(false);
                }
              }}
              placeholder="输入本次提交说明… (Ctrl+Enter 提交)"
              className="w-full resize-none rounded-2xl border border-black/[0.1] bg-white/70 px-3 py-2 text-[13px] outline-none transition placeholder:text-[#8E96A4] focus:border-[#007AFF] dark:border-white/[0.14] dark:bg-white/[0.06] dark:placeholder:text-[#7D8796] dark:focus:border-[#4EA8FF]"
            />
          </label>

          {error && (
            <div className="max-h-24 overflow-y-auto rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 font-mono-code text-[11px] whitespace-pre-wrap text-rose-700 dark:text-rose-300">
              {error}
            </div>
          )}
        </div>

        <GlassDialogFooter className="mt-4 flex items-center justify-between gap-2">
          {activeItem?.app.repoDir ? (
            <GlassButton
              size="sm"
              disabled={Boolean(submitting)}
              onClick={() => onOpenPath(activeItem.app.repoDir!)}
              icon={<FolderCode />}
              iconPosition="start"
              className="px-2.5!"
            >
              源码目录
            </GlassButton>
          ) : (
            <span />
          )}

          <div className="flex items-center gap-2">
            <GlassButton size="sm" disabled={Boolean(submitting)} onClick={onClose}>
              取消
            </GlassButton>
            <GlassButton
              size="sm"
              material={status?.hasRemote ? undefined : 'tinted'}
              disabled={!canSubmit}
              onClick={() => void handleSubmit(false)}
              icon={
                submitting === 'commit' ? (
                  <Loader2 className="animate-spin" />
                ) : (
                  <GitCommitHorizontal />
                )
              }
              iconPosition="start"
              className={
                status?.hasRemote
                  ? 'px-3.5! disabled:opacity-45'
                  : 'bg-[#007AFF] px-4! text-white disabled:opacity-45'
              }
            >
              {submitting === 'commit' ? '提交中…' : '提交'}
            </GlassButton>
            {status?.hasRemote && (
              <GlassButton
                size="sm"
                material="tinted"
                disabled={!canSubmit}
                onClick={() => void handleSubmit(true)}
                icon={
                  submitting === 'push' ? (
                    <Loader2 className="animate-spin" />
                  ) : (
                    <ArrowUpFromLine />
                  )
                }
                iconPosition="start"
                className="bg-[#007AFF] px-3.5! text-white disabled:opacity-45"
              >
                {submitting === 'push' ? '推送中…' : '提交并推送'}
              </GlassButton>
            )}
          </div>
        </GlassDialogFooter>
      </GlassDialogContent>
    </GlassDialog>
  );
}
