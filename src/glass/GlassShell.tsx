import { useCallback, useRef, useState, type MouseEvent } from 'react';
import { Skull } from 'lucide-react';
import { AndroidView } from '@/components/android/AndroidView';
import { AppContextMenu, type ContextMenuState } from '@/components/AppContextMenu';
import { AppDetailDrawer } from '@/components/AppDetailDrawer';
import { AppGrid } from '@/components/AppGrid';
import { AppTooltipHost } from '@/components/AppTooltipHost';
import { BackupView } from '@/components/BackupView';
import { BuildLogDrawer } from '@/components/BuildLogDrawer';
import { OssView } from '@/components/oss/OssView';
import { SettingsView } from '@/components/SettingsView';
import { Sidebar } from '@/components/Sidebar';
import { TitleBar } from '@/components/TitleBar';
import { AddAppDialog } from '@/components/dialogs/AddAppDialog';
import { AppUpdateDialog } from '@/components/dialogs/AppUpdateDialog';
import { GitCommitDialog } from '@/components/dialogs/GitCommitDialog';
import { GroupDialog } from '@/components/dialogs/GroupDialog';
import { RestoreDialog } from '@/components/dialogs/RestoreDialog';
import { GlassButton } from '@/components/liquid-glass/glass-button';
import {
  GlassDialog,
  GlassDialogContent,
  GlassDialogDescription,
  GlassDialogFooter,
  GlassDialogTitle,
} from '@/components/liquid-glass/glass-dialog';
import { GlassToaster } from '@/components/liquid-glass/glass-toast';
import type { AppShellProps } from '@/shell-types';
import type { ManagedAppView } from '@/types';

export function GlassShell(props: AppShellProps) {
  const {
    snapshot,
    androidSnapshot,
    ossSnapshot,
    nav,
    onNavigate,
    search,
    onSearchChange,
    viewMode,
    onViewModeChange,
    uiStyle,
    onChangeUiStyle,
    isDark,
    refreshing,
    busyAppId,
    onSelectApp,
    androidFocusAppId,
    onAndroidFocusConsumed,
    buildDrawerOpen,
    onBuildDrawerOpenChange,
    selectedBuildTaskId,
    onSelectBuildTask,
    addOpen,
    onAddOpenChange,
    groupDialog,
    onGroupDialogChange,
    restoreInspect,
    onRestoreInspectChange,
    gitCommitTarget,
    onGitCommitTargetChange,
    forceKillPrompt,
    onForceKillPromptChange,
    removePrompt,
    onRemovePromptChange,
    updateStatus,
    updateDialogOpen,
    onUpdateDialogOpenChange,
    apps,
    groups,
    builds,
    activeBuildCount,
    androidByWinId,
    winByAndroidId,
    hasOnlineAndroidDevice,
    activeGroup,
    filteredApps,
    canReorder,
    selectedApp,
    sectionTitle,
    hasUpdateBadge,
    onRefreshAll,
    onNotify,
    onAndroidSnapshotChange,
    onOssSnapshotChange,
    onLaunchOrFocus,
    onHideWindow,
    onCloseApp,
    onForceKill,
    onDeployNow,
    onMarkUpToDate,
    onDeployAllBuilt,
    onBuildAndDeploy,
    onCancelBuild,
    onJumpToAndroid,
    onJumpToWindows,
    onPairedLaunch,
    onPairedClose,
    onPairedBuild,
    onGitCommitted,
    onAddManualApp,
    onSaveApp,
    onConfirmRemove,
    onSaveGroup,
    onDeleteGroup,
    onLaunchGroup,
    onCloseGroup,
    onToggleAutostart,
    onSaveSettings,
    onOpenPath,
    onOpenUrl,
    onReorderVisible,
    onRescanWorkspace,
    onRestoreHiddenApps,
    onCheckUpdate,
    onSaveUpdateSettings,
    onStartUpdateDownload,
    onCancelUpdateDownload,
    onApplyUpdate,
    onSkipUpdateVersion,
    onExportManualUpdate,
    onRelaunchAdmin,
    onRetryUpdateCheck,
    onBuildStarted,
  } = props;

  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);
  const lastForceKillRef = useRef<ManagedAppView | null>(null);
  const lastRemoveRef = useRef<ManagedAppView | null>(null);
  if (forceKillPrompt) lastForceKillRef.current = forceKillPrompt;
  if (removePrompt) lastRemoveRef.current = removePrompt;

  const handleOpenContextMenu = useCallback((e: MouseEvent, item: ManagedAppView) => {
    setContextMenu({ x: e.clientX, y: e.clientY, item });
  }, []);

  const isWindowsSection =
    nav.kind === 'all' || nav.kind === 'running' || nav.kind === 'group';

  return (
    <div className="app-ambient-bg flex h-screen w-screen flex-col overflow-hidden text-[#1D1D1F] dark:text-[#F3F5F9]">
      <TitleBar
        hotkeyLabel={snapshot?.settings.globalHotkey || undefined}
        hotkeyConflict={snapshot?.hotkeyConflict}
        activeBuildCount={activeBuildCount}
        refreshing={refreshing}
        onRefresh={onRefreshAll}
        onToggleBuildLogs={() => onBuildDrawerOpenChange(!buildDrawerOpen)}
      />

      <div className="flex min-h-0 flex-1 overflow-hidden">
        <Sidebar
          nav={nav}
          onNavigate={onNavigate}
          apps={apps}
          androidAppCount={
            androidSnapshot ? androidSnapshot.apps.length : (snapshot?.androidAppCount ?? 0)
          }
          ossAppCount={ossSnapshot?.apps.length ?? 0}
          ossUpdatableCount={ossSnapshot?.updatableCount ?? 0}
          groups={groups}
          hasUpdateBadge={hasUpdateBadge}
          onCreateGroup={() => onGroupDialogChange({ open: true, editing: null })}
          onLaunchGroup={onLaunchGroup}
          onCloseGroup={onCloseGroup}
        />

        <main className="relative min-w-0 flex-1 overflow-hidden">
          {nav.kind === 'android' ? (
            <AndroidView
              snapshot={androidSnapshot}
              winByAndroidId={winByAndroidId}
              initialSelectedAppId={androidFocusAppId}
              onInitialSelectedConsumed={onAndroidFocusConsumed}
              onSnapshotChange={onAndroidSnapshotChange}
              onNotify={onNotify}
              onBuildStarted={(taskId) => onBuildStarted(taskId)}
              onPairedLaunch={onPairedLaunch}
              onPairedClose={onPairedClose}
              onPairedBuild={onPairedBuild}
              onJumpToWindows={(winId) => {
                setContextMenu(null);
                onJumpToWindows(winId);
              }}
              onOpenBuildLog={() => onBuildDrawerOpenChange(true)}
              onOpenGitCommit={onGitCommitTargetChange}
              onOpenPath={onOpenPath}
              onOpenUrl={onOpenUrl}
            />
          ) : nav.kind === 'oss' ? (
            <OssView
              snapshot={ossSnapshot}
              isDark={isDark}
              onSnapshotChange={onOssSnapshotChange}
              onNotify={onNotify}
              onJumpToWindows={(winId) => {
                setContextMenu(null);
                onJumpToWindows(winId);
              }}
              onOpenPath={onOpenPath}
              onOpenUrl={onOpenUrl}
            />
          ) : nav.kind === 'backup' && snapshot ? (
            <BackupView
              hengDocRoot={snapshot.hengDocRoot}
              isDark={isDark}
              onNotify={onNotify}
              onOpenPath={onOpenPath}
              onOpenRestoreDialog={onRestoreInspectChange}
            />
          ) : nav.kind === 'settings' && snapshot ? (
            <SettingsView
              appVersion={snapshot.appVersion || '1.8.0'}
              settings={snapshot.settings}
              uiStyle={uiStyle}
              onChangeUiStyle={onChangeUiStyle}
              androidToolchain={snapshot.androidToolchain}
              ossSnapshot={ossSnapshot}
              hotkeyConflict={snapshot.hotkeyConflict}
              selfDataDir={snapshot.selfDataDir}
              isDark={isDark}
              updateStatus={updateStatus}
              onSaveSettings={onSaveSettings}
              onOssSnapshotChange={onOssSnapshotChange}
              onCheckUpdate={onCheckUpdate}
              onOpenUpdateDialog={() => onUpdateDialogOpenChange(true)}
              onSaveUpdateSettings={onSaveUpdateSettings}
              onNotify={onNotify}
              onRescan={onRescanWorkspace}
              onRestoreHidden={onRestoreHiddenApps}
              onOpenPath={onOpenPath}
            />
          ) : (
            <AppGrid
              allApps={apps}
              filteredApps={filteredApps}
              androidByWinId={androidByWinId}
              hasOnlineAndroidDevice={hasOnlineAndroidDevice}
              activeGroup={activeGroup}
              sectionTitle={sectionTitle}
              canReorder={canReorder}
              search={search}
              onSearchChange={onSearchChange}
              viewMode={viewMode}
              onViewModeChange={onViewModeChange}
              busyAppId={busyAppId}
              onAddApp={() => onAddOpenChange(true)}
              onSelectApp={(id) => onSelectApp(id)}
              onReorder={onReorderVisible}
              onOpenContextMenu={handleOpenContextMenu}
              onLaunchOrFocus={onLaunchOrFocus}
              onCloseApp={onCloseApp}
              onDeployNow={onDeployNow}
              onDeployAllBuilt={onDeployAllBuilt}
              onBuildAndDeploy={onBuildAndDeploy}
              onOpenGitCommit={(item) =>
                onGitCommitTargetChange({
                  id: item.app.id,
                  name: item.app.name,
                  repoDir: item.app.repoDir,
                })
              }
              onOpenBuildLog={() => onBuildDrawerOpenChange(true)}
              onJumpToAndroid={(androidId) => {
                setContextMenu(null);
                onJumpToAndroid(androidId);
              }}
              onEditGroup={(g) => onGroupDialogChange({ open: true, editing: g })}
              onLaunchGroup={onLaunchGroup}
              onCloseGroup={onCloseGroup}
            />
          )}
        </main>
      </div>

      {/* Right-click context menu */}
      <AppContextMenu
        menu={contextMenu}
        pairedAndroid={contextMenu ? (androidByWinId.get(contextMenu.item.app.id) ?? null) : null}
        hasOnlineAndroidDevice={hasOnlineAndroidDevice}
        onClose={() => setContextMenu(null)}
        onLaunchOrFocus={onLaunchOrFocus}
        onHideWindow={onHideWindow}
        onCloseApp={onCloseApp}
        onForceKill={onForceKill}
        onDeployNow={onDeployNow}
        onMarkUpToDate={onMarkUpToDate}
        onBuildAndDeploy={onBuildAndDeploy}
        onPairedLaunch={onPairedLaunch}
        onPairedClose={onPairedClose}
        onPairedBuild={onPairedBuild}
        onJumpToAndroid={(androidId) => {
          setContextMenu(null);
          onJumpToAndroid(androidId);
        }}
        onOpenGitCommit={(item) =>
          onGitCommitTargetChange({
            id: item.app.id,
            name: item.app.name,
            repoDir: item.app.repoDir,
          })
        }
        onOpenPath={onOpenPath}
        onOpenUrl={onOpenUrl}
        onInspect={(id) => onSelectApp(id)}
        onRemove={onRemovePromptChange}
      />

      {/* Drawers */}
      <AppDetailDrawer
        item={isWindowsSection ? selectedApp : null}
        pairedAndroid={selectedApp ? (androidByWinId.get(selectedApp.app.id) ?? null) : null}
        hasOnlineAndroidDevice={hasOnlineAndroidDevice}
        isDark={isDark}
        onClose={() => onSelectApp(null)}
        onLaunchOrFocus={onLaunchOrFocus}
        onCloseApp={onCloseApp}
        onForceKill={onForceKill}
        onDeployNow={onDeployNow}
        onMarkUpToDate={onMarkUpToDate}
        onBuildAndDeploy={onBuildAndDeploy}
        onPairedLaunch={onPairedLaunch}
        onPairedClose={onPairedClose}
        onPairedBuild={onPairedBuild}
        onJumpToAndroid={(androidId) => {
          setContextMenu(null);
          onJumpToAndroid(androidId);
        }}
        onOpenGitCommit={(item) =>
          onGitCommitTargetChange({
            id: item.app.id,
            name: item.app.name,
            repoDir: item.app.repoDir,
          })
        }
        onToggleAutostart={onToggleAutostart}
        onSaveApp={onSaveApp}
        onRemoveApp={onRemovePromptChange}
        onOpenPath={onOpenPath}
        onOpenUrl={onOpenUrl}
      />

      <BuildLogDrawer
        open={buildDrawerOpen}
        tasks={builds}
        selectedTaskId={selectedBuildTaskId}
        onSelectTask={onSelectBuildTask}
        onCancelBuild={onCancelBuild}
        onClose={() => onBuildDrawerOpenChange(false)}
      />

      {/* Dialogs */}
      <AddAppDialog
        open={addOpen}
        isDark={isDark}
        onOpenChange={onAddOpenChange}
        onSubmit={onAddManualApp}
      />

      <GroupDialog
        open={groupDialog.open}
        editing={groupDialog.editing}
        apps={apps}
        isDark={isDark}
        onOpenChange={(o) => onGroupDialogChange({ ...groupDialog, open: o })}
        onSave={onSaveGroup}
        onDelete={onDeleteGroup}
      />

      <RestoreDialog
        inspect={restoreInspect}
        isDark={isDark}
        onClose={() => onRestoreInspectChange(null)}
        onRefreshInspect={onRestoreInspectChange}
        onRestored={(msg) => onNotify('success', msg)}
        onError={(msg) => onNotify('error', msg)}
      />

      <GitCommitDialog
        item={gitCommitTarget}
        isDark={isDark}
        onClose={() => onGitCommitTargetChange(null)}
        onOpenPath={onOpenPath}
        onCommitted={onGitCommitted}
      />

      {/* Force kill fallback dialog */}
      <GlassDialog
        alert
        open={Boolean(forceKillPrompt)}
        onOpenChange={(o) => !o && onForceKillPromptChange(null)}
      >
        <GlassDialogContent className="w-[400px] max-w-[90vw]">
          <GlassDialogTitle>应用尚未退出</GlassDialogTitle>
          <GlassDialogDescription>
            {lastForceKillRef.current?.app.name} 收到关闭信号后仍未退出（可能有未保存弹窗）。是否强制终止进程？
          </GlassDialogDescription>
          <GlassDialogFooter className="mt-4">
            <GlassButton size="sm" onClick={() => onForceKillPromptChange(null)}>
              取消
            </GlassButton>
            <GlassButton
              size="sm"
              material="tinted"
              icon={<Skull />}
              iconPosition="start"
              className="bg-rose-600 px-4! text-white"
              onClick={() => {
                const target = forceKillPrompt;
                onForceKillPromptChange(null);
                if (target) onForceKill(target.app.id);
              }}
            >
              强制终止
            </GlassButton>
          </GlassDialogFooter>
        </GlassDialogContent>
      </GlassDialog>

      {/* Remove confirmation dialog */}
      <GlassDialog
        alert
        open={Boolean(removePrompt)}
        onOpenChange={(o) => !o && onRemovePromptChange(null)}
      >
        <GlassDialogContent className="w-[400px] max-w-[90vw]">
          <GlassDialogTitle>移除应用</GlassDialogTitle>
          <GlassDialogDescription>
            确定从列表移除「{lastRemoveRef.current?.app.name}」？此操作不会删除硬盘上的程序文件或源码。
          </GlassDialogDescription>
          <GlassDialogFooter className="mt-4">
            <GlassButton size="sm" onClick={() => onRemovePromptChange(null)}>
              取消
            </GlassButton>
            <GlassButton
              size="sm"
              material="tinted"
              className="bg-rose-600 px-4! text-white"
              onClick={() => {
                if (removePrompt) void onConfirmRemove(removePrompt);
              }}
            >
              确认移除
            </GlassButton>
          </GlassDialogFooter>
        </GlassDialogContent>
      </GlassDialog>

      <AppUpdateDialog
        open={updateDialogOpen}
        status={updateStatus}
        onOpenChange={onUpdateDialogOpenChange}
        onStartDownload={onStartUpdateDownload}
        onCancelDownload={onCancelUpdateDownload}
        onApplyUpdate={onApplyUpdate}
        onSkipVersion={onSkipUpdateVersion}
        onExportManual={onExportManualUpdate}
        onRelaunchAdmin={onRelaunchAdmin}
        onRetryCheck={onRetryUpdateCheck}
      />

      <AppTooltipHost />
      <GlassToaster side="bottom" align="end" title="通知" />
    </div>
  );
}
