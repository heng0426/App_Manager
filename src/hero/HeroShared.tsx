import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Switch } from '@heroui/react';
import type { AndroidSyncState, BuildStage, BuildSyncState, RunState } from '@/types';
import type { OssInstallKind } from '@/types/oss';

export type HeroChipColor = 'default' | 'accent' | 'success' | 'warning' | 'danger';

export function SettingSwitchRow({
  label,
  description,
  checked,
  onChange,
  isDisabled = false,
}: {
  label: string;
  description?: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  isDisabled?: boolean;
}) {
  return (
    <div className="flex items-center justify-between gap-4 py-2.5 first:pt-0 last:pb-0">
      <div className="min-w-0 space-y-0.5">
        <div className="text-[13px] font-medium text-foreground">{label}</div>
        {description && <div className="text-xs text-muted">{description}</div>}
      </div>
      <Switch
        size="sm"
        aria-label={label}
        isSelected={checked}
        isDisabled={isDisabled}
        onChange={onChange}
        className="shrink-0"
      >
        <Switch.Content>
          <Switch.Control>
            <Switch.Thumb />
          </Switch.Control>
        </Switch.Content>
      </Switch>
    </div>
  );
}

export type HeroMenuEntry =
  | { kind: 'divider'; id: string }
  | {
      kind: 'item';
      id: string;
      label: string;
      icon?: ReactNode;
      trailing?: ReactNode;
      danger?: boolean;
      disabled?: boolean;
      onAction: () => void;
    };

export function HeroContextMenu({
  anchor,
  entries,
  widthClass = 'w-56',
  onClose,
}: {
  anchor: { x: number; y: number } | null;
  entries: HeroMenuEntry[];
  widthClass?: string;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDivElement | null>(null);
  const [pos, setPos] = useState({ left: 0, top: 0 });

  useLayoutEffect(() => {
    if (!anchor || !ref.current) return;
    const rect = ref.current.getBoundingClientRect();
    const pad = 10;
    const left = Math.min(anchor.x, window.innerWidth - rect.width - pad);
    const top = Math.min(anchor.y, window.innerHeight - rect.height - pad);
    setPos({ left: Math.max(pad, left), top: Math.max(pad, top) });
  }, [anchor, entries.length]);

  useEffect(() => {
    if (!anchor) return;
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) onClose();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [anchor, onClose]);

  if (!anchor) return null;

  return (
    <div
      ref={ref}
      role="menu"
      style={{
        left: pos.left,
        top: pos.top,
        boxShadow: 'var(--overlay-shadow)',
      }}
      className={`fixed z-50 ${widthClass} rounded-2xl border border-border bg-overlay p-1.5 text-foreground select-none`}
    >
      {entries.map((entry) => {
        if (entry.kind === 'divider') {
          return <div key={entry.id} className="my-1 h-px bg-separator" />;
        }
        return (
          <button
            key={entry.id}
            type="button"
            role="menuitem"
            disabled={entry.disabled}
            onClick={() => {
              onClose();
              entry.onAction();
            }}
            className={`flex w-full cursor-pointer items-center gap-2.5 rounded-xl px-2.5 py-1.5 text-[12.5px] font-medium transition-colors duration-150 disabled:cursor-not-allowed disabled:opacity-45 ${
              entry.danger
                ? 'text-danger hover:bg-danger/12'
                : 'text-foreground hover:bg-default/85'
            }`}
          >
            {entry.icon && (
              <span
                className={`flex shrink-0 items-center [&_svg]:size-3.5 ${
                  entry.danger ? 'text-danger' : 'text-muted'
                }`}
              >
                {entry.icon}
              </span>
            )}
            <span className="min-w-0 flex-1 truncate text-left">{entry.label}</span>
            {entry.trailing && <span className="shrink-0 opacity-65">{entry.trailing}</span>}
          </button>
        );
      })}
    </div>
  );
}

export function runStateHeroMeta(state: RunState): {
  label: string;
  color: HeroChipColor;
  dotClass: string;
} {
  switch (state) {
    case 'runningForeground':
      return { label: '运行中', color: 'success', dotClass: 'bg-success' };
    case 'runningTray':
      return { label: '后台托盘', color: 'accent', dotClass: 'bg-accent' };
    default:
      return { label: '未运行', color: 'default', dotClass: 'bg-muted/45' };
  }
}

export function buildSyncHeroMeta(state: BuildSyncState): {
  label: string;
  color: HeroChipColor;
  needsAction: boolean;
} | null {
  switch (state) {
    case 'buildBehind':
      return { label: '待重编', color: 'warning', needsAction: true };
    case 'notDeployed':
      return { label: '待部署', color: 'accent', needsAction: true };
    case 'notBuilt':
      return { label: '未构建', color: 'danger', needsAction: true };
    case 'upToDate':
      return { label: '最新', color: 'success', needsAction: false };
    default:
      return null;
  }
}

export function androidSyncHeroMeta(state: AndroidSyncState): {
  label: string;
  color: HeroChipColor;
  needsAction: boolean;
} {
  switch (state) {
    case 'synced':
      return { label: '已同步', color: 'success', needsAction: false };
    case 'deviceOutdated':
      return { label: '手机待更新', color: 'accent', needsAction: true };
    case 'notInstalled':
      return { label: '手机未装', color: 'accent', needsAction: true };
    case 'buildBehind':
      return { label: '待重编', color: 'warning', needsAction: true };
    case 'notBuilt':
      return { label: '未构建', color: 'danger', needsAction: true };
    default:
      return { label: '未连真机', color: 'default', needsAction: false };
  }
}

export function ossInstallKindHeroColor(kind: OssInstallKind): HeroChipColor {
  switch (kind) {
    case 'inno':
    case 'nsis':
    case 'msi':
      return 'accent';
    case 'portableDir':
    case 'portableSingle':
      return 'success';
    case 'msix':
      return 'warning';
    default:
      return 'default';
  }
}

export function buildStageHeroColor(stage: BuildStage): HeroChipColor {
  if (stage === 'succeeded') return 'success';
  if (stage === 'failed' || stage === 'cancelled') return 'danger';
  return 'accent';
}
