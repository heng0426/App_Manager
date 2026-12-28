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

function renderInlineMarkdown(text: string, onOpenUrl?: (url: string) => void): ReactNode[] {
  const tokens: ReactNode[] = [];
  const pattern = /(\*\*[^*]+\*\*|`[^`]+`|\[[^\]]+\]\(https?:\/\/[^)]+\))/g;
  let lastIdx = 0;
  let match: RegExpExecArray | null;
  let keyIdx = 0;

  while ((match = pattern.exec(text)) !== null) {
    if (match.index > lastIdx) {
      tokens.push(text.slice(lastIdx, match.index));
    }
    const raw = match[0];
    if (raw.startsWith('**') && raw.endsWith('**')) {
      tokens.push(
        <strong key={keyIdx++} className="font-semibold text-foreground">
          {raw.slice(2, -2)}
        </strong>,
      );
    } else if (raw.startsWith('`') && raw.endsWith('`')) {
      tokens.push(
        <code
          key={keyIdx++}
          className="rounded bg-surface-secondary px-1 py-0.5 font-mono text-[11px] text-foreground"
        >
          {raw.slice(1, -1)}
        </code>,
      );
    } else if (raw.startsWith('[')) {
      const m = /^\[([^\]]+)\]\((https?:\/\/[^)]+)\)$/.exec(raw);
      if (m) {
        const [, label, href] = m;
        tokens.push(
          <button
            key={keyIdx++}
            type="button"
            onClick={() => onOpenUrl?.(href)}
            className="cursor-pointer text-accent hover:underline"
          >
            {label}
          </button>,
        );
      } else {
        tokens.push(raw);
      }
    }
    lastIdx = match.index + raw.length;
  }

  if (lastIdx < text.length) {
    tokens.push(text.slice(lastIdx));
  }
  return tokens;
}

export function ReleaseNotesView({
  body,
  onOpenUrl,
}: {
  body: string;
  onOpenUrl?: (url: string) => void;
}) {
  const cleaned = body
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<\/?(?:details|summary|p|div|span|br\s*\/?)[^>]*>/gi, '\n')
    .replace(/\r\n/g, '\n')
    .trim()
    .slice(0, 3000);

  const lines = cleaned
    .split('\n')
    .map((l) => l.trim())
    .filter((l, idx, arr) => l.length > 0 || (idx > 0 && arr[idx - 1].length > 0));

  if (lines.length === 0) return null;

  return (
    <div className="space-y-1.5 text-[12px] leading-relaxed text-foreground/85">
      {lines.map((line, idx) => {
        if (!line) return <div key={idx} className="h-1" />;
        const hMatch = /^#{1,4}\s+(.+)$/.exec(line);
        if (hMatch) {
          return (
            <div key={idx} className="pt-1 text-[12.5px] font-semibold text-foreground first:pt-0">
              {renderInlineMarkdown(hMatch[1], onOpenUrl)}
            </div>
          );
        }
        const liMatch = /^[-*•]\s+(.+)$/.exec(line);
        if (liMatch) {
          return (
            <div key={idx} className="flex items-start gap-2 pl-0.5">
              <span className="mt-1.5 size-1 shrink-0 rounded-full bg-muted" />
              <span className="min-w-0 flex-1 break-words">
                {renderInlineMarkdown(liMatch[1], onOpenUrl)}
              </span>
            </div>
          );
        }
        return (
          <p key={idx} className="m-0 break-words text-muted">
            {renderInlineMarkdown(line, onOpenUrl)}
          </p>
        );
      })}
    </div>
  );
}
