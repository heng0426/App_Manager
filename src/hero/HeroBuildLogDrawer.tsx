import { useEffect, useRef, useState } from 'react';
import { CheckCircle2, Loader2, OctagonX, Terminal, X, XCircle } from 'lucide-react';
import { Button, Chip, Separator, Surface, Tooltip } from '@heroui/react';
import { buildStageHeroColor } from '@/hero/HeroShared';
import { buildStageLabel, formatTimestamp, isBuildActive } from '@/lib/format';
import type { BuildTaskSummary } from '@/types';

interface HeroBuildLogDrawerProps {
  open: boolean;
  tasks: BuildTaskSummary[];
  selectedTaskId: string | null;
  onSelectTask: (taskId: string) => void;
  onCancelBuild: (taskId: string) => void;
  onClose: () => void;
}

export function HeroBuildLogDrawer({
  open,
  tasks,
  selectedTaskId,
  onSelectTask,
  onCancelBuild,
  onClose,
}: HeroBuildLogDrawerProps) {
  const bottomRef = useRef<HTMLDivElement | null>(null);
  const [autoScroll, setAutoScroll] = useState(true);
  const [rendered, setRendered] = useState(open);
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    if (open) {
      setRendered(true);
      let raf2 = 0;
      const raf1 = requestAnimationFrame(() => {
        raf2 = requestAnimationFrame(() => setVisible(true));
      });
      return () => {
        cancelAnimationFrame(raf1);
        cancelAnimationFrame(raf2);
      };
    }
    setVisible(false);
    const timer = window.setTimeout(() => setRendered(false), 220);
    return () => window.clearTimeout(timer);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  const activeTask = tasks.find((t) => t.taskId === selectedTaskId) ?? tasks[0] ?? null;

  useEffect(() => {
    if (open && autoScroll) {
      bottomRef.current?.scrollIntoView({ behavior: 'auto' });
    }
  }, [open, autoScroll, activeTask?.logs.length]);

  if (!rendered) return null;

  return (
    <div
      className="fixed inset-0 z-40 overflow-hidden"
      style={{ pointerEvents: open ? 'auto' : 'none' }}
    >
      <div
        onClick={onClose}
        style={{
          opacity: visible ? 1 : 0,
          transition: 'opacity 180ms ease',
        }}
        className="absolute inset-0 bg-black/35 backdrop-blur-[2px]"
      />

      <aside
        style={{
          transform: visible ? 'translate3d(0, 0, 0)' : 'translate3d(100%, 0, 0)',
          transition: 'transform 220ms cubic-bezier(0.22, 1, 0.36, 1)',
          boxShadow: 'var(--overlay-shadow)',
        }}
        className="absolute top-0 right-0 bottom-0 flex w-[600px] max-w-[94vw] flex-col border-l border-separator bg-surface text-foreground will-change-transform"
      >
        <div className="flex h-12 shrink-0 items-center justify-between gap-3 border-b border-separator px-5">
          <div className="flex min-w-0 items-center gap-2">
            <Terminal className="size-4 shrink-0 text-accent" />
            <h3 className="truncate text-[14.5px] font-semibold">构建与部署日志</h3>
            {tasks.length > 0 && (
              <Chip size="sm" variant="soft" color="default" className="font-mono tabular-nums">
                {tasks.length}
              </Chip>
            )}
          </div>
          <Tooltip>
            <Button
              isIconOnly
              size="sm"
              variant="ghost"
              aria-label="关闭日志面板"
              onPress={onClose}
              className="size-8 rounded-lg text-muted hover:text-foreground [&_svg]:size-4"
            >
              <X />
            </Button>
            <Tooltip.Content>关闭 (Esc)</Tooltip.Content>
          </Tooltip>
        </div>

        {tasks.length > 0 && (
          <div className="flex shrink-0 gap-1.5 overflow-x-auto border-b border-separator bg-background/60 px-4 py-2.5 no-scrollbar">
            {tasks.map((t) => {
              const selected = activeTask?.taskId === t.taskId;
              const running = isBuildActive(t.stage);
              return (
                <button
                  key={t.taskId}
                  type="button"
                  onClick={() => onSelectTask(t.taskId)}
                  className={`inline-flex h-7 shrink-0 cursor-pointer items-center gap-1.5 rounded-full border px-3 text-[12px] font-medium whitespace-nowrap transition-colors ${
                    selected
                      ? 'border-accent/40 bg-accent-soft text-accent'
                      : 'border-border bg-surface text-foreground/80 hover:bg-surface-secondary'
                  }`}
                >
                  {running ? (
                    <Loader2 className="size-3 animate-spin" />
                  ) : t.stage === 'succeeded' ? (
                    <CheckCircle2 className="size-3 text-success" />
                  ) : (
                    <XCircle className="size-3 text-danger" />
                  )}
                  <span>{t.appName}</span>
                </button>
              );
            })}
          </div>
        )}

        {!activeTask ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-2 p-6 text-center">
            <Surface
              variant="secondary"
              className="flex flex-col items-center gap-2 rounded-2xl border border-dashed border-border px-10 py-10"
            >
              <Terminal className="size-6 text-muted" />
              <div className="text-[13px] font-medium text-foreground">暂无构建任务记录</div>
              <div className="text-xs text-muted">触发任意 Windows 或 Android 编译后实时流式输出</div>
            </Surface>
          </div>
        ) : (
          <div className="flex min-h-0 flex-1 flex-col gap-3 p-4">
            <div className="flex min-h-8 items-center justify-between gap-2">
              <div className="min-w-0 space-y-0.5">
                <div className="flex items-center gap-2">
                  <span className="truncate text-[14px] font-semibold text-foreground">
                    {activeTask.appName}
                  </span>
                  <Chip
                    size="sm"
                    variant="soft"
                    color={buildStageHeroColor(activeTask.stage)}
                    className="shrink-0 whitespace-nowrap"
                  >
                    {buildStageLabel(activeTask.stage)}
                  </Chip>
                </div>
                <div className="font-mono text-[11px] text-muted tabular-nums">
                  {formatTimestamp(activeTask.startedAt)}
                  {activeTask.finishedAt ? ` → ${formatTimestamp(activeTask.finishedAt)}` : ''}
                </div>
              </div>

              <div className="flex shrink-0 items-center gap-2">
                <Button
                  size="sm"
                  variant={autoScroll ? 'secondary' : 'tertiary'}
                  onPress={() => setAutoScroll((v) => !v)}
                >
                  {autoScroll ? '自动跟随' : '已暂停滚动'}
                </Button>
                {isBuildActive(activeTask.stage) && (
                  <Button
                    size="sm"
                    variant="danger-soft"
                    onPress={() => onCancelBuild(activeTask.taskId)}
                    className="[&_svg]:size-3.5"
                  >
                    <OctagonX />
                    取消构建
                  </Button>
                )}
              </div>
            </div>

            {activeTask.error && (
              <div className="rounded-xl border border-danger/30 bg-danger/10 px-3 py-2 text-xs text-danger">
                {activeTask.error}
              </div>
            )}

            <Separator />

            <div className="font-mono-code scroll-stable flex-1 overflow-x-hidden overflow-y-auto rounded-xl border border-border bg-[#0D111A] p-3.5 text-[11.5px] leading-relaxed text-[#D8E1EE] select-text">
              {activeTask.logs.map((line, idx) => (
                <div
                  key={idx}
                  className={`break-all whitespace-pre-wrap ${
                    line.includes('[ERROR]') || line.toLowerCase().includes('error:')
                      ? 'text-rose-400'
                      : line.startsWith('[OK]') || line.startsWith('[DONE]')
                        ? 'text-emerald-400'
                        : line.startsWith('[Stage')
                          ? 'font-semibold text-sky-300'
                          : ''
                  }`}
                >
                  {line}
                </div>
              ))}
              <div ref={bottomRef} />
            </div>
          </div>
        )}
      </aside>
    </div>
  );
}
