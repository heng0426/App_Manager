import { useEffect, useState } from 'react';
import { Trash2 } from 'lucide-react';
import { Checkbox } from '@/components/liquid-glass/controls/Checkbox';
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
import type { AppGroup, ManagedAppView } from '@/types';

const PALETTE = ['#0A84FF', '#34C759', '#5E5CE6', '#FF9F0A', '#FF375F', '#32ADE6'];

interface GroupDialogProps {
  open: boolean;
  editing: AppGroup | null;
  apps: ManagedAppView[];
  isDark: boolean;
  onOpenChange: (open: boolean) => void;
  onSave: (group: AppGroup) => Promise<void>;
  onDelete?: (groupId: string) => Promise<void>;
}

export function GroupDialog({
  open,
  editing,
  apps,
  isDark,
  onOpenChange,
  onSave,
  onDelete,
}: GroupDialogProps) {
  const [name, setName] = useState('');
  const [color, setColor] = useState(PALETTE[0]);
  const [launchSilent, setLaunchSilent] = useState(false);
  const [memberIds, setMemberIds] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    if (editing) {
      setName(editing.name);
      setColor(editing.color || PALETTE[0]);
      setLaunchSilent(editing.launchSilent);
      setMemberIds(editing.appIds);
    } else {
      setName('');
      setColor(PALETTE[0]);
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

  const theme = isDark ? 'dark' : 'light';

  return (
    <GlassDialog open={open} onOpenChange={onOpenChange}>
      <GlassDialogContent className="w-[440px] max-w-[92vw]">
        <GlassDialogTitle>{editing ? '编辑场景分组' : '新建场景分组'}</GlassDialogTitle>
        <GlassDialogDescription>
          按使用场景编排软件，支持一键整组启动或关闭
        </GlassDialogDescription>

        <div className="mt-4 space-y-3.5 text-[13px]">
          <label className="block space-y-1">
            <span className="text-[12px] text-[#636C7A] dark:text-[#98A4B8]">分组名称</span>
            <GlassInput
              size="sm"
              value={name}
              onValueChange={setName}
              placeholder="例如：常驻后台 / 开发工具"
              className="w-full"
            />
          </label>

          <div className="flex items-center justify-between">
            <span className="text-[12px] text-[#636C7A] dark:text-[#98A4B8]">标识颜色</span>
            <div className="flex items-center gap-2">
              {PALETTE.map((hex) => (
                <button
                  key={hex}
                  type="button"
                  onClick={() => setColor(hex)}
                  style={{ backgroundColor: hex }}
                  className={`h-5 w-5 cursor-pointer rounded-full transition ${
                    color === hex
                      ? 'scale-115 ring-2 ring-[#007AFF] ring-offset-2 dark:ring-offset-[#191E2B]'
                      : 'opacity-75 hover:opacity-100'
                  }`}
                />
              ))}
            </div>
          </div>

          <div className="flex items-center justify-between">
            <span>整组启动时优先静默进托盘</span>
            <Switch
              size="sm"
              theme={theme}
              label=""
              checked={launchSilent}
              onChange={setLaunchSilent}
            />
          </div>

          <div className="space-y-1.5">
            <div className="text-[12px] text-[#636C7A] dark:text-[#98A4B8]">
              包含的应用（已选 {memberIds.length}）
            </div>
            <div className="max-h-48 space-y-1 overflow-y-auto rounded-2xl border border-black/[0.08] bg-white/50 p-2 dark:border-white/[0.1] dark:bg-white/[0.04]">
              {apps.map((a) => (
                <div
                  key={a.app.id}
                  className="flex items-center gap-2.5 rounded-xl px-2 py-1.5 hover:bg-black/[0.04] dark:hover:bg-white/[0.05]"
                >
                  <Checkbox
                    size="sm"
                    theme={theme}
                    label=""
                    checked={memberIds.includes(a.app.id)}
                    onChange={(checked) => toggleMember(a.app.id, checked)}
                  />
                  <span className="flex-1 truncate text-[13px]">{a.app.name}</span>
                  {a.app.silentArgs.length > 0 && (
                    <span className="rounded-md bg-black/[0.05] px-1.5 py-0.5 font-mono-code text-[10px] text-[#6E7787] dark:bg-white/[0.08]">
                      {a.app.silentArgs.join(' ')}
                    </span>
                  )}
                </div>
              ))}
            </div>
          </div>
        </div>

        <GlassDialogFooter className="mt-5 flex items-center justify-between">
          {editing && onDelete ? (
            <GlassButton
              size="sm"
              onClick={async () => {
                await onDelete(editing.id);
                onOpenChange(false);
              }}
              icon={<Trash2 />}
              iconPosition="start"
              className="px-3! text-rose-600 dark:text-rose-400"
            >
              删除分组
            </GlassButton>
          ) : (
            <span />
          )}
          <div className="flex gap-2">
            <GlassButton size="sm" onClick={() => onOpenChange(false)}>
              取消
            </GlassButton>
            <GlassButton
              size="sm"
              material="tinted"
              disabled={!name.trim() || saving}
              onClick={() => void handleSave()}
              className="bg-[#007AFF] px-4! text-white disabled:opacity-45"
            >
              {saving ? '保存中…' : '保存'}
            </GlassButton>
          </div>
        </GlassDialogFooter>
      </GlassDialogContent>
    </GlassDialog>
  );
}
