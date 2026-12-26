import {
  Activity,
  Archive,
  Boxes,
  FolderKanban,
  Monitor,
  Play,
  Plus,
  Settings,
  Smartphone,
  Square,
} from 'lucide-react';
import type { AppGroup, ManagedAppView, NavSection } from '@/types';

interface SidebarProps {
  nav: NavSection;
  onNavigate: (next: NavSection) => void;
  apps: ManagedAppView[];
  androidAppCount: number;
  ossAppCount: number;
  ossUpdatableCount: number;
  groups: AppGroup[];
  hasUpdateBadge?: boolean;
  onCreateGroup: () => void;
  onLaunchGroup: (groupId: string) => void;
  onCloseGroup: (groupId: string) => void;
}

export function Sidebar({
  nav,
  onNavigate,
  apps,
  androidAppCount,
  ossAppCount,
  ossUpdatableCount,
  groups,
  hasUpdateBadge = false,
  onCreateGroup,
  onLaunchGroup,
  onCloseGroup,
}: SidebarProps) {
  const runningCount = apps.filter((a) => a.runtime.state !== 'stopped').length;

  const isNavActive = (candidate: NavSection) => {
    if (nav.kind !== candidate.kind) return false;
    if (nav.kind === 'group' && candidate.kind === 'group') {
      return nav.groupId === candidate.groupId;
    }
    return true;
  };

  const navItemClass = (active: boolean) =>
    `group flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-[13px] font-medium transition-all select-none cursor-pointer ${
      active
        ? 'bg-white/85 text-[#007AFF] shadow-xs ring-1 ring-black/[0.06] dark:bg-white/[0.12] dark:text-[#4EA8FF] dark:ring-white/[0.1]'
        : 'text-[#3A3F4B] hover:bg-white/45 dark:text-[#B8C2D1] dark:hover:bg-white/[0.06]'
    }`;

  return (
    <aside className="flex w-[224px] shrink-0 flex-col overflow-x-hidden border-r border-black/[0.06] bg-white/38 px-2.5 py-3 backdrop-blur-xl dark:border-white/[0.07] dark:bg-[#111622]/55">
      <nav className="space-y-1">
        <button
          type="button"
          className={navItemClass(isNavActive({ kind: 'all' }))}
          onClick={() => onNavigate({ kind: 'all' })}
        >
          <Monitor className="h-4 w-4 shrink-0" />
          <span className="flex-1 text-left">Windows 应用</span>
          <span className="rounded-full bg-black/[0.06] px-2 py-0.5 text-[11px] tabular-nums dark:bg-white/[0.1]">
            {apps.length}
          </span>
        </button>

        <button
          type="button"
          className={navItemClass(isNavActive({ kind: 'running' }))}
          onClick={() => onNavigate({ kind: 'running' })}
        >
          <Activity className="h-4 w-4 shrink-0" />
          <span className="flex-1 text-left">运行中</span>
          <span
            className={`rounded-full px-2 py-0.5 text-[11px] tabular-nums ${
              runningCount > 0
                ? 'bg-emerald-500/18 text-emerald-700 dark:text-emerald-300'
                : 'bg-black/[0.06] dark:bg-white/[0.1]'
            }`}
          >
            {runningCount}
          </span>
        </button>

        <button
          type="button"
          className={navItemClass(isNavActive({ kind: 'android' }))}
          onClick={() => onNavigate({ kind: 'android' })}
        >
          <Smartphone className="h-4 w-4 shrink-0" />
          <span className="flex-1 text-left">Android 应用</span>
          <span className="rounded-full bg-black/[0.06] px-2 py-0.5 text-[11px] tabular-nums dark:bg-white/[0.1]">
            {androidAppCount}
          </span>
        </button>

        <button
          type="button"
          className={navItemClass(isNavActive({ kind: 'oss' }))}
          onClick={() => onNavigate({ kind: 'oss' })}
        >
          <Boxes className="h-4 w-4 shrink-0" />
          <span className="flex-1 text-left">开源软件</span>
          {ossUpdatableCount > 0 && (
            <span
              data-tooltip={`${ossUpdatableCount} 款有新版本`}
              className="rounded-full bg-amber-500 px-1.5 py-0.5 text-[10px] font-semibold text-white tabular-nums"
            >
              {ossUpdatableCount}
            </span>
          )}
          <span className="rounded-full bg-black/[0.06] px-2 py-0.5 text-[11px] tabular-nums dark:bg-white/[0.1]">
            {ossAppCount}
          </span>
        </button>
      </nav>

      {/* Groups */}
      <div className="mt-5 flex items-center justify-between px-2.5 pb-1.5">
        <span className="text-[11px] font-semibold tracking-wider text-[#6E7787] uppercase dark:text-[#8692A6]">
          场景分组
        </span>
        <button
          type="button"
          onClick={onCreateGroup}
          data-tooltip="新建分组"
          className="flex h-5 w-5 cursor-pointer items-center justify-center rounded-md text-[#6E7787] transition hover:bg-black/[0.07] hover:text-[#1D1D1F] dark:text-[#8692A6] dark:hover:bg-white/[0.1] dark:hover:text-white"
        >
          <Plus className="h-3.5 w-3.5" />
        </button>
      </div>

      <div className="flex-1 space-y-1 overflow-x-hidden overflow-y-auto pr-0.5">
        {groups.length === 0 ? (
          <button
            type="button"
            onClick={onCreateGroup}
            className="flex w-full cursor-pointer items-center gap-2 rounded-xl border border-dashed border-black/[0.1] px-3 py-2 text-[12px] text-[#6E7787] transition hover:border-[#007AFF]/40 hover:text-[#007AFF] dark:border-white/[0.12] dark:text-[#8692A6]"
          >
            <FolderKanban className="h-3.5 w-3.5" />
            <span>创建场景分组</span>
          </button>
        ) : (
          groups.map((g) => {
            const active = isNavActive({ kind: 'group', groupId: g.id });
            const runningInGroup = apps.filter(
              (a) => g.appIds.includes(a.app.id) && a.runtime.state !== 'stopped',
            ).length;
            return (
              <div
                key={g.id}
                className={`group flex items-center rounded-xl transition-all ${
                  active
                    ? 'bg-white/85 shadow-xs ring-1 ring-black/[0.06] dark:bg-white/[0.12] dark:ring-white/[0.1]'
                    : 'hover:bg-white/45 dark:hover:bg-white/[0.06]'
                }`}
              >
                <button
                  type="button"
                  onClick={() => onNavigate({ kind: 'group', groupId: g.id })}
                  className="flex min-w-0 flex-1 cursor-pointer items-center gap-2.5 py-2 pl-3 pr-1 text-left text-[13px] font-medium"
                >
                  <span
                    className="h-2.5 w-2.5 shrink-0 rounded-full"
                    style={{ backgroundColor: g.color || '#0A84FF' }}
                  />
                  <span
                    className={`truncate ${
                      active
                        ? 'text-[#007AFF] dark:text-[#4EA8FF]'
                        : 'text-[#3A3F4B] dark:text-[#B8C2D1]'
                    }`}
                  >
                    {g.name}
                  </span>
                </button>

                <div className="flex shrink-0 items-center gap-0.5 pr-1.5">
                  <button
                    type="button"
                    data-tooltip={g.launchSilent ? '静默启动整组' : '启动整组'}
                    onClick={(e) => {
                      e.stopPropagation();
                      onLaunchGroup(g.id);
                    }}
                    className="hidden h-6 w-6 cursor-pointer items-center justify-center rounded-lg text-emerald-600 transition hover:bg-emerald-500/15 group-hover:flex dark:text-emerald-400"
                  >
                    <Play className="h-3 w-3 fill-current" />
                  </button>
                  {runningInGroup > 0 && (
                    <button
                      type="button"
                      data-tooltip="关闭整组"
                      onClick={(e) => {
                        e.stopPropagation();
                        onCloseGroup(g.id);
                      }}
                      className="hidden h-6 w-6 cursor-pointer items-center justify-center rounded-lg text-rose-600 transition hover:bg-rose-500/15 group-hover:flex dark:text-rose-400"
                    >
                      <Square className="h-3 w-3 fill-current" />
                    </button>
                  )}
                  <span className="px-1.5 text-[11px] text-[#6E7787] tabular-nums group-hover:hidden dark:text-[#8692A6]">
                    {runningInGroup > 0 ? `${runningInGroup}/${g.appIds.length}` : g.appIds.length}
                  </span>
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* Bottom utilities */}
      <div className="mt-3 space-y-1 border-t border-black/[0.06] pt-3 dark:border-white/[0.07]">
        <button
          type="button"
          className={navItemClass(isNavActive({ kind: 'backup' }))}
          onClick={() => onNavigate({ kind: 'backup' })}
        >
          <Archive className="h-4 w-4 shrink-0" />
          <span className="flex-1 text-left">配置备份</span>
        </button>

        <button
          type="button"
          className={navItemClass(isNavActive({ kind: 'settings' }))}
          onClick={() => onNavigate({ kind: 'settings' })}
        >
          <Settings className="h-4 w-4 shrink-0" />
          <span className="flex-1 text-left">设置</span>
          {hasUpdateBadge && <span className="h-2 w-2 shrink-0 rounded-full bg-rose-500" />}
        </button>
      </div>
    </aside>
  );
}
