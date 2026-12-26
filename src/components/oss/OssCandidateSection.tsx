import { useState } from 'react';
import {
  Check,
  ExternalLink,
  EyeOff,
  FolderOpen,
  Loader2,
  Package,
  Search,
  Sparkles,
  Star,
} from 'lucide-react';
import { GlassButton } from '@/components/liquid-glass/glass-button';
import { GlassCard } from '@/components/liquid-glass/glass-card';
import { GlassInput } from '@/components/liquid-glass/glass-input';
import {
  formatStars,
  ossApi,
  ossInstallKindLabel,
  ossInstallKindTone,
} from '@/lib/ossApi';
import type { OssCandidateView, OssRepoSuggestion } from '@/types/oss';

interface OssCandidateSectionProps {
  candidates: OssCandidateView[];
  onClaim: (candidateId: string, repoInput: string, name?: string) => Promise<void>;
  onIgnore: (candidateId: string) => Promise<void>;
  onOpenPath: (path: string) => void;
  onOpenUrl: (url: string) => void;
  onNotify: (kind: 'success' | 'error' | 'info', msg: string) => void;
}

export function OssCandidateSection({
  candidates,
  onClaim,
  onIgnore,
  onOpenPath,
  onOpenUrl,
  onNotify,
}: OssCandidateSectionProps) {
  const [searchingId, setSearchingId] = useState<string | null>(null);
  const [claimingId, setClaimingId] = useState<string | null>(null);
  const [suggestionsById, setSuggestionsById] = useState<Record<string, OssRepoSuggestion[]>>({});
  const [manualRepoById, setManualRepoById] = useState<Record<string, string>>({});
  const [expandedManualId, setExpandedManualId] = useState<string | null>(null);

  if (candidates.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center py-16 text-center text-[#6E7787] dark:text-[#8E9AB0]">
        <Package className="mb-2 h-8 w-8 opacity-45" />
        <div className="text-[14px] font-medium">没有待确认的候选项</div>
      </div>
    );
  }

  const handleSuggest = async (view: OssCandidateView) => {
    const id = view.candidate.id;
    setSearchingId(id);
    try {
      const q = view.candidate.name;
      const items = await ossApi.searchRepoSuggestions(q);
      setSuggestionsById((prev) => ({ ...prev, [id]: items }));
      if (items.length === 0) {
        onNotify('info', `未搜到与「${q}」相关的 GitHub 仓库，可手动粘贴链接`);
        setExpandedManualId(id);
      }
    } catch (e) {
      onNotify('error', String(e));
    } finally {
      setSearchingId(null);
    }
  };

  const handleClaimNow = async (id: string, repo: string, name?: string) => {
    if (!repo.trim()) return;
    setClaimingId(id);
    try {
      await onClaim(id, repo.trim(), name);
    } finally {
      setClaimingId(null);
    }
  };

  return (
    <div className="space-y-2.5">
      {candidates.map((view) => {
        const c = view.candidate;
        const suggestions = suggestionsById[c.id];
        const isSearching = searchingId === c.id;
        const isClaiming = claimingId === c.id;
        const manualVal = manualRepoById[c.id] ?? '';
        const showManual = expandedManualId === c.id;

        return (
          <GlassCard key={c.id} className="rounded-2xl p-3.5">
            <div className="flex flex-wrap items-center gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-black/[0.07] bg-white/75 dark:border-white/[0.12] dark:bg-white/[0.08]">
                {view.iconDataUrl ? (
                  <img src={view.iconDataUrl} alt={c.name} className="h-7 w-7 object-contain" />
                ) : (
                  <Package className="h-5 w-5 text-[#6E7787]" />
                )}
              </div>

              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="truncate text-[14px] font-semibold">{c.name}</span>
                  {c.installedVersion && (
                    <span className="rounded-md bg-black/[0.05] px-1.5 py-0.5 font-mono-code text-[10px] text-[#636C7A] dark:bg-white/[0.08] dark:text-[#98A4B8]">
                      v{c.installedVersion}
                    </span>
                  )}
                  <span
                    className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${ossInstallKindTone(c.installKind)}`}
                  >
                    {ossInstallKindLabel(c.installKind)}
                  </span>
                </div>
                <div className="mt-0.5 flex flex-wrap items-center gap-2 text-[11px] text-[#6E7787] dark:text-[#8E9AB0]">
                  {c.installDir && (
                    <button
                      type="button"
                      onClick={() => onOpenPath(c.installDir!)}
                      className="inline-flex max-w-[340px] cursor-pointer items-center gap-1 truncate font-mono-code transition hover:text-[#007AFF]"
                    >
                      <FolderOpen className="h-3 w-3 shrink-0" />
                      <span className="truncate">{c.installDir}</span>
                    </button>
                  )}
                  {c.publisher && <span className="truncate opacity-80">{c.publisher}</span>}
                </div>
              </div>

              <div className="flex shrink-0 items-center gap-1.5">
                <GlassButton
                  size="sm"
                  material="tinted"
                  disabled={isSearching || isClaiming}
                  onClick={() => void handleSuggest(view)}
                  icon={isSearching ? <Loader2 className="animate-spin" /> : <Sparkles />}
                  iconPosition="start"
                  className="bg-[#007AFF] px-3! text-white dark:bg-[#0A84FF]"
                >
                  搜 GitHub 建议
                </GlassButton>
                <GlassButton
                  size="sm"
                  disabled={isClaiming}
                  onClick={() => setExpandedManualId(showManual ? null : c.id)}
                  icon={<Search />}
                  iconPosition="start"
                  className="px-3!"
                >
                  手填链接
                </GlassButton>
                <GlassButton
                  size="sm"
                  disabled={isClaiming}
                  onClick={() => void onIgnore(c.id)}
                  data-tooltip="忽略此软件（如闭源工具）"
                  icon={<EyeOff />}
                  iconPosition="start"
                  className="px-2.5! text-[#6E7787]"
                >
                  忽略
                </GlassButton>
              </div>
            </div>

            {showManual && (
              <div className="mt-3 flex items-center gap-2 border-t border-black/[0.06] pt-3 dark:border-white/[0.07]">
                <GlassInput
                  size="sm"
                  value={manualVal}
                  onValueChange={(v) => setManualRepoById((prev) => ({ ...prev, [c.id]: v }))}
                  placeholder="输入 GitHub 仓库地址或 owner/repo"
                  className="flex-1 font-mono-code"
                />
                <GlassButton
                  size="sm"
                  material="tinted"
                  disabled={!manualVal.trim() || isClaiming}
                  onClick={() => void handleClaimNow(c.id, manualVal, c.name)}
                  icon={isClaiming ? <Loader2 className="animate-spin" /> : <Check />}
                  iconPosition="start"
                  className="bg-[#007AFF] px-3.5! text-white"
                >
                  绑定
                </GlassButton>
              </div>
            )}

            {suggestions && suggestions.length > 0 && (
              <div className="mt-3 space-y-1.5 border-t border-black/[0.06] pt-3 dark:border-white/[0.07]">
                {suggestions.map((s) => (
                  <div
                    key={s.repoFullName}
                    className="flex items-center justify-between gap-3 rounded-xl bg-black/[0.03] px-3 py-2 dark:bg-white/[0.05]"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => onOpenUrl(s.htmlUrl)}
                          className="inline-flex cursor-pointer items-center gap-1 font-mono-code text-[12px] font-semibold text-[#007AFF] hover:underline dark:text-[#4EA8FF]"
                        >
                          {s.repoFullName}
                          <ExternalLink className="h-3 w-3" />
                        </button>
                        <span className="inline-flex items-center gap-0.5 text-[11px] text-[#6E7787] tabular-nums">
                          <Star className="h-3 w-3 text-amber-500" />
                          {formatStars(s.stars)}
                        </span>
                        {s.license && (
                          <span className="rounded bg-black/[0.05] px-1.5 py-0.5 font-mono-code text-[10px] text-[#6E7787] dark:bg-white/[0.08]">
                            {s.license}
                          </span>
                        )}
                      </div>
                      {s.description && (
                        <div className="mt-0.5 truncate text-[11px] text-[#6E7787] dark:text-[#8E9AB0]">
                          {s.description}
                        </div>
                      )}
                    </div>
                    <GlassButton
                      size="sm"
                      material="tinted"
                      disabled={isClaiming}
                      onClick={() => void handleClaimNow(c.id, s.repoFullName, c.name)}
                      icon={isClaiming ? <Loader2 className="animate-spin" /> : <Check />}
                      iconPosition="start"
                      className="shrink-0 bg-emerald-600 px-3! text-white"
                    >
                      认领
                    </GlassButton>
                  </div>
                ))}
              </div>
            )}
          </GlassCard>
        );
      })}
    </div>
  );
}
