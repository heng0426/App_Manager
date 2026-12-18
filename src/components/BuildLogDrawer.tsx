import { useEffect, useRef, useState } from 'react';
import { CheckCircle2, Loader2, OctagonX, Terminal, X, XCircle } from 'lucide-react';
import { GlassButton } from '@/components/liquid-glass/glass-button';
import { buildStageLabel, formatTimestamp, isBuildActive } from '@/lib/format';
import type { BuildTaskSummary } from '@/types';

interface BuildLogDrawerProps {
  open: boolean;
  tasks: BuildTaskSummary[];
  selectedTaskId: string | null;
  onSelectTask: (taskId: string) => void;
  onCancelBuild: (taskId: string) => void;
  onClose: () => void;
}

export function BuildLogDrawer({
  open,
  tasks,
  selectedTaskId,
  onSelectTask,
  onCancelBuild,
  onClose,
}: BuildLogDrawerProps) {
  const bottomRef = useRef<HTMLDivElement | null>(null);
  const [autoScroll, setAutoScroll] = useState(true);

  const activeTask =
    tasks.find((t) => t.taskId === selectedTaskId) ?? tasks[0] ?? null;

  useEffect(() => {
    if (open && autoScroll) {
      bottomRef.current?.scrollIntoView({ behavior: 'auto' });
    }
  }, [open, autoScroll, activeTask?.logs.length]);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-40 flex justify-end">
      <div
        className="flex-1 bg-black/18 backdrop-blur-[2px]"
        onClick={onClose}
      />
      <aside
        data-glass-plane=""
        className="flex h-full w-[580px] max-w-[94vw] flex-col border-l border-black/[0.08] bg-[#F5F7FB]/94 shadow-2xl backdrop-blur-2xl dark:border-white/[0.1] dark:bg-[#111623]/95"
      >
        <div className="flex items-center justify-between border-b border-black/[0.07] px-5 py-3.5 dark:border-white/[0.08]">
          <div className="flex items-center gap-2">
            <Terminal className="h-4 w-4 text-[#007AFF]" />
            <h3 className="text-[15px] font-semibold">构建与部署日志</h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-full text-[#6E7787] hover:bg-black/[0.07] dark:hover:bg-white/[0.1]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Recent Tasks Pills */}
        {tasks.length > 0 && (
          <div className="flex gap-1.5 overflow-x-auto border-b border-black/[0.06] px-4 py-2.5 dark:border-white/[0.07]">
            {tasks.map((t) => {
              const selected = activeTask?.taskId === t.taskId;
              const running = isBuildActive(t.stage);
              return (
                <button
                  key={t.taskId}
                  type="button"
                  onClick={() => onSelectTask(t.taskId)}
                  className={`inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-full border px-3 py-1 text-[12px] font-medium transition ${
                    selected
                      ? 'border-[#007AFF]/40 bg-[#007AFF]/14 text-[#007AFF] dark:text-[#5AC8FA]'
                      : 'border-black/[0.08] bg-white/55 text-[#4E5969] hover:bg-white/80 dark:border-white/[0.1] dark:bg-white/[0.06] dark:text-[#B5C0D0]'
                  }`}
                >
                  {running ? (
                    <Loader2 className="h-3 w-3 animate-spin" />
                  ) : t.stage === 'succeeded' ? (
                    <CheckCircle2 className="h-3 w-3 text-emerald-500" />
                  ) : (
                    <XCircle className="h-3 w-3 text-rose-500" />
                  )}
                  <span>{t.appName}</span>
                </button>
              );
            })}
          </div>
        )}

        {!activeTask ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-2 text-sm text-[#7D8796]">
            <Terminal className="h-8 w-8 opacity-40" />
            <span>暂无构建任务记录</span>
          </div>
        ) : (
          <div className="flex min-h-0 flex-1 flex-col p-4">
            <div className="mb-3 flex items-center justify-between gap-2">
              <div className="space-y-0.5">
                <div className="flex items-center gap-2 text-[14px] font-semibold">
                  <span>{activeTask.appName}</span>
                  <span
                    className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${
                      activeTask.stage === 'succeeded'
                        ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                        : activeTask.stage === 'failed' || activeTask.stage === 'cancelled'
                          ? 'bg-rose-500/15 text-rose-700 dark:text-rose-300'
                          : 'bg-[#007AFF]/15 text-[#007AFF] dark:text-[#5AC8FA]'
                    }`}
                  >
                    {buildStageLabel(activeTask.stage)}
                  </span>
                </div>
                <div className="text-[11px] text-[#7D8796] tabular-nums">
                  开始于 {formatTimestamp(activeTask.startedAt)}
                  {activeTask.finishedAt ? ` · 结束于 ${formatTimestamp(activeTask.finishedAt)}` : ''}
                </div>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setAutoScroll((v) => !v)}
                  className={`cursor-pointer rounded-full px-2.5 py-1 text-[11px] font-medium transition ${
                    autoScroll
                      ? 'bg-[#007AFF]/14 text-[#007AFF]'
                      : 'bg-black/[0.06] text-[#636C7A] dark:bg-white/[0.08] dark:text-[#98A4B8]'
                  }`}
                >
                  {autoScroll ? '自动滚动' : '已暂停滚动'}
                </button>
                {isBuildActive(activeTask.stage) && (
                  <GlassButton
                    size="sm"
                    onClick={() => onCancelBuild(activeTask.taskId)}
                    icon={<OctagonX />}
                    iconPosition="start"
                    className="px-3! text-rose-600 dark:text-rose-400"
                  >
                    取消构建
                  </GlassButton>
                )}
              </div>
            </div>

            {activeTask.error && (
              <div className="mb-3 rounded-xl border border-rose-500/30 bg-rose-500/12 px-3 py-2 text-[12px] text-rose-700 dark:text-rose-300">
                {activeTask.error}
              </div>
            )}

            <div className="font-mono-code flex-1 overflow-y-auto rounded-2xl border border-black/[0.09] bg-[#0E131F] p-3.5 text-[11.5px] leading-relaxed text-[#D8E1EE] dark:border-white/[0.1]">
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
