import { useEffect, useState } from 'react';
import { Check, Plus, Sparkles } from 'lucide-react';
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
import { api, pickExeFile, pickFolder } from '@/lib/api';
import { splitArgsInput } from '@/lib/format';
import type { ManualAppInput, QuickImportCandidate } from '@/types';

interface AddAppDialogProps {
  open: boolean;
  isDark: boolean;
  onOpenChange: (open: boolean) => void;
  onSubmit: (input: ManualAppInput) => Promise<void>;
}

export function AddAppDialog({
  open,
  isDark,
  onOpenChange,
  onSubmit,
}: AddAppDialogProps) {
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
    <GlassDialog open={open} onOpenChange={onOpenChange}>
      <GlassDialogContent className="w-[480px] max-w-[92vw]">
        <GlassDialogTitle>添加本地应用</GlassDialogTitle>
        <GlassDialogDescription>
          添加任意本机 Windows 可执行文件纳入统一启停与状态管理
        </GlassDialogDescription>

        <div className="mt-4 space-y-3.5 text-[13px]">
          {candidates.length > 0 && (
            <div className="rounded-2xl border border-[#007AFF]/20 bg-[#007AFF]/[0.07] p-3">
              <div className="mb-2 flex items-center gap-1.5 text-[12px] font-semibold text-[#007AFF] dark:text-[#5AC8FA]">
                <Sparkles className="h-3.5 w-3.5" />
                <span>探测到本机其他自研工具（一键导入）</span>
              </div>
              <div className="flex flex-wrap gap-2">
                {candidates.map((c) => (
                  <GlassButton
                    key={c.exePath}
                    size="sm"
                    disabled={c.alreadyAdded || submitting}
                    onClick={() => void handleQuickImport(c)}
                    icon={c.alreadyAdded ? <Check /> : <Plus />}
                    iconPosition="start"
                    className="px-3!"
                  >
                    {c.alreadyAdded ? `${c.name}（已导入）` : c.name}
                  </GlassButton>
                ))}
              </div>
            </div>
          )}

          <label className="block space-y-1">
            <span className="text-[12px] text-[#636C7A] dark:text-[#98A4B8]">可执行文件 (.exe)</span>
            <div className="flex gap-2">
              <GlassInput
                size="sm"
                value={exePath}
                onValueChange={setExePath}
                placeholder="选择或粘贴 .exe 完整路径"
                className="flex-1 font-mono-code"
              />
              <GlassButton
                size="sm"
                onClick={async () => {
                  const picked = await pickExeFile();
                  if (picked) {
                    setExePath(picked);
                    if (!name.trim()) {
                      const base = picked.split(/[\\/]/).pop()?.replace(/\.exe$/i, '') ?? '';
                      if (base) setName(base);
                    }
                  }
                }}
                className="px-3.5!"
              >
                浏览
              </GlassButton>
            </div>
          </label>

          <label className="block space-y-1">
            <span className="text-[12px] text-[#636C7A] dark:text-[#98A4B8]">应用名称</span>
            <GlassInput
              size="sm"
              value={name}
              onValueChange={setName}
              placeholder="例如：BrimDeck"
              className="w-full"
            />
          </label>

          <label className="block space-y-1">
            <span className="text-[12px] text-[#636C7A] dark:text-[#98A4B8]">源码目录（可选）</span>
            <div className="flex gap-2">
              <GlassInput
                size="sm"
                value={repoDir}
                onValueChange={setRepoDir}
                placeholder="关联后可查看 Git 提交与目录直达"
                className="flex-1 font-mono-code"
              />
              <GlassButton
                size="sm"
                onClick={async () => {
                  const dir = await pickFolder();
                  if (dir) setRepoDir(dir);
                }}
                className="px-3.5!"
              >
                选择
              </GlassButton>
            </div>
          </label>

          <div className="grid grid-cols-2 gap-2.5">
            <label className="block space-y-1">
              <span className="text-[12px] text-[#636C7A] dark:text-[#98A4B8]">普通启动参数</span>
              <GlassInput
                size="sm"
                value={launchArgs}
                onValueChange={setLaunchArgs}
                placeholder="可选"
                className="w-full"
              />
            </label>
            <label className="block space-y-1">
              <span className="text-[12px] text-[#636C7A] dark:text-[#98A4B8]">静默后台参数</span>
              <GlassInput
                size="sm"
                value={silentArgs}
                onValueChange={setSilentArgs}
                placeholder="如 --minimized"
                className="w-full"
              />
            </label>
          </div>

          <div className="flex items-center justify-between pt-1">
            <span className="text-[13px]">托盘常驻软件（关窗会缩回托盘）</span>
            <Switch
              size="sm"
              theme={isDark ? 'dark' : 'light'}
              label=""
              checked={trayResident}
              onChange={setTrayResident}
            />
          </div>
        </div>

        <GlassDialogFooter className="mt-5">
          <GlassButton size="sm" onClick={() => onOpenChange(false)}>
            取消
          </GlassButton>
          <GlassButton
            size="sm"
            material="tinted"
            disabled={!name.trim() || !exePath.trim() || submitting}
            onClick={() => void handleCreate()}
            className="bg-[#007AFF] px-4! text-white disabled:opacity-45"
          >
            {submitting ? '添加中…' : '确认添加'}
          </GlassButton>
        </GlassDialogFooter>
      </GlassDialogContent>
    </GlassDialog>
  );
}
