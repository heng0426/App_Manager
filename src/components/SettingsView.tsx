import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import {
  Ban,
  Boxes,
  CheckCircle2,
  Download,
  FolderOpen,
  Globe,
  KeyRound,
  Keyboard,
  Layers,
  Monitor,
  Moon,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  SlidersHorizontal,
  Smartphone,
  Sparkles,
  Sun,
  Trash2,
  XCircle,
} from 'lucide-react';
import { Switch } from '@/components/liquid-glass/controls/Switch';
import { GlassButton } from '@/components/liquid-glass/glass-button';
import { GlassCard } from '@/components/liquid-glass/glass-card';
import { GlassInput } from '@/components/liquid-glass/glass-input';
import { GlassTabs } from '@/components/liquid-glass/glass-tabs';
import { api, pickFolder } from '@/lib/api';
import { ossApi } from '@/lib/ossApi';
import type {
  AndroidSettings,
  AndroidToolchainStatus,
  AppSettings,
  AppUpdateStatus,
  CloseBehavior,
  ProxyMode,
  ThemeMode,
  UiStyle,
} from '@/types';
import type { OssDashboardSnapshot } from '@/types/oss';

interface SettingsViewProps {
  appVersion: string;
  settings: AppSettings;
  uiStyle: UiStyle;
  onChangeUiStyle: (style: UiStyle) => Promise<void>;
  androidToolchain: AndroidToolchainStatus;
  ossSnapshot: OssDashboardSnapshot | null;
  hotkeyConflict: string | null;
  selfDataDir: string;
  isDark: boolean;
  updateStatus: AppUpdateStatus | null;
  onSaveSettings: (next: AppSettings) => Promise<void>;
  onOssSnapshotChange: (next: OssDashboardSnapshot) => void;
  onCheckUpdate: () => Promise<void>;
  onOpenUpdateDialog: () => void;
  onSaveUpdateSettings: (autoCheck: boolean) => Promise<void>;
  onNotify: (kind: 'success' | 'error' | 'info', msg: string) => void;
  onRescan: () => Promise<void>;
  onRestoreHidden: () => Promise<void>;
  onOpenPath: (path: string) => void;
}

function formatKeyEventToShortcut(e: KeyboardEvent<HTMLButtonElement>): string | null {
  const mods: string[] = [];
  if (e.ctrlKey) mods.push('Ctrl');
  if (e.altKey) mods.push('Alt');
  if (e.shiftKey) mods.push('Shift');
  if (e.metaKey) mods.push('Super');

  const key = e.key;
  if (['Control', 'Alt', 'Shift', 'Meta'].includes(key)) return null;
  if (mods.length === 0) return null;

  let main = key;
  if (key === ' ') main = 'Space';
  else if (key.length === 1) main = key.toUpperCase();
  else if (key === 'Escape') return null;

  return [...mods, main].join('+');
}

export function SettingsView({
  appVersion,
  settings,
  uiStyle,
  onChangeUiStyle,
  androidToolchain,
  ossSnapshot,
  hotkeyConflict,
  selfDataDir,
  isDark,
  updateStatus,
  onSaveSettings,
  onOssSnapshotChange,
  onCheckUpdate,
  onOpenUpdateDialog,
  onSaveUpdateSettings,
  onNotify,
  onRescan,
  onRestoreHidden,
  onOpenPath,
}: SettingsViewProps) {
  const [draft, setDraft] = useState<AppSettings>(settings);
  const [recordingKey, setRecordingKey] = useState(false);
  const [saving, setSaving] = useState(false);
  const [detectedProxy, setDetectedProxy] = useState<string | null>(null);
  const [scanningProxy, setScanningProxy] = useState(false);
  const [ossScanDirs, setOssScanDirs] = useState<string[]>(
    ossSnapshot?.settings.scanDirs ?? ['D:\\Tools'],
  );
  const [ossInstallRoot, setOssInstallRoot] = useState<string>(
    ossSnapshot?.settings.defaultInstallRoot ?? 'D:\\Tools',
  );
  const [ossExcludeDev, setOssExcludeDev] = useState<boolean>(
    ossSnapshot?.settings.excludeDevToolchains ?? true,
  );
  const [ossAutoCheck, setOssAutoCheck] = useState<boolean>(
    ossSnapshot?.settings.autoCheckUpdates ?? true,
  );
  const [ossPatDraft, setOssPatDraft] = useState('');
  const [savingOss, setSavingOss] = useState(false);
  const prevSettingsRef = useRef<AppSettings>(settings);
  const settingsKey = JSON.stringify(settings);

  useEffect(() => {
    if (!ossSnapshot) {
      void ossApi
        .getDashboard(false)
        .then(onOssSnapshotChange)
        .catch(() => {});
      return;
    }
    setOssScanDirs(ossSnapshot.settings.scanDirs);
    setOssInstallRoot(ossSnapshot.settings.defaultInstallRoot);
    setOssExcludeDev(ossSnapshot.settings.excludeDevToolchains);
    setOssAutoCheck(ossSnapshot.settings.autoCheckUpdates);
  }, [ossSnapshot?.settings]);

  const handleSaveOssSettings = async (patOverride?: string | null) => {
    setSavingOss(true);
    try {
      const next = await ossApi.updateSettings({
        scanDirs: ossScanDirs,
        defaultInstallRoot: ossInstallRoot,
        excludeDevToolchains: ossExcludeDev,
        autoCheckUpdates: ossAutoCheck,
        manualPat:
          patOverride !== undefined
            ? patOverride
            : ossPatDraft.trim()
              ? ossPatDraft.trim()
              : null,
      });
      onOssSnapshotChange(next);
      setOssPatDraft('');
      onNotify('success', '开源软件设置已保存');
    } catch (e) {
      onNotify('error', String(e));
    } finally {
      setSavingOss(false);
    }
  };

  const scanSystemProxy = async (notify = false) => {
    setScanningProxy(true);
    try {
      const found = await api.detectSystemProxy();
      setDetectedProxy(found);
      if (notify) {
        if (found) onNotify('success', `已检测到系统代理：${found}`);
        else onNotify('info', '未检测到系统代理（将直连）');
      }
      return found;
    } catch {
      setDetectedProxy(null);
      return null;
    } finally {
      setScanningProxy(false);
    }
  };

  useEffect(() => {
    void scanSystemProxy(false);
  }, []);

  useEffect(() => {
    const prev = prevSettingsRef.current;
    prevSettingsRef.current = settings;
    setDraft((curr) => ({
      workspaceRoot:
        curr.workspaceRoot === prev.workspaceRoot ? settings.workspaceRoot : curr.workspaceRoot,
      deployRoot: curr.deployRoot === prev.deployRoot ? settings.deployRoot : curr.deployRoot,
      theme: curr.theme === prev.theme ? settings.theme : curr.theme,
      closeBehavior:
        curr.closeBehavior === prev.closeBehavior ? settings.closeBehavior : curr.closeBehavior,
      globalHotkey:
        curr.globalHotkey === prev.globalHotkey ? settings.globalHotkey : curr.globalHotkey,
      autostartEnabled:
        curr.autostartEnabled === prev.autostartEnabled
          ? settings.autostartEnabled
          : curr.autostartEnabled,
      viewMode: curr.viewMode === prev.viewMode ? settings.viewMode : curr.viewMode,
      android:
        JSON.stringify(curr.android) === JSON.stringify(prev.android)
          ? settings.android
          : curr.android,
      proxy:
        JSON.stringify(curr.proxy) === JSON.stringify(prev.proxy)
          ? settings.proxy
          : curr.proxy,
      update: settings.update,
    }));
  }, [settingsKey]);

  const updateAndroidDraft = <K extends keyof AndroidSettings>(
    key: K,
    value: AndroidSettings[K],
  ) => {
    setDraft((prev) => ({ ...prev, android: { ...prev.android, [key]: value } }));
  };

  const theme = isDark ? 'dark' : 'light';
  const dirty = JSON.stringify(draft) !== settingsKey;

  const commit = async (next: AppSettings) => {
    setSaving(true);
    try {
      await onSaveSettings(next);
    } finally {
      setSaving(false);
    }
  };

  const commitImmediate = <K extends keyof AppSettings>(key: K, value: AppSettings[K]) => {
    setDraft((prev) => ({ ...prev, [key]: value }));
    void commit({ ...settings, [key]: value });
  };

  return (
    <div className="flex h-full flex-col overflow-x-hidden overflow-y-auto px-5 py-4">
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-[17px] font-semibold tracking-tight">全局设置</h2>
        <div className="flex items-center gap-2">
          <GlassButton
            size="sm"
            onClick={() => void onRescan()}
            icon={<RefreshCw />}
            iconPosition="start"
            className="px-3!"
          >
            重扫同级项目
          </GlassButton>
          <GlassButton
            size="sm"
            material="tinted"
            disabled={!dirty || saving}
            onClick={() => void commit(draft)}
            icon={<Save />}
            iconPosition="start"
            className="bg-[#007AFF] px-4! text-white disabled:opacity-45"
          >
            {saving ? '保存中…' : '保存设置'}
          </GlassButton>
        </div>
      </div>

      <div className="mt-4 max-w-3xl space-y-4 pb-8">
        {/* Appearance & Behavior */}
        <GlassCard className="space-y-4 rounded-2xl p-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="text-[14px] font-medium">界面风格（实时生效）</div>
              <div className="text-[12px] text-[#7D8796]">
                一键切换全新 HeroUI 精密控制台与经典液态玻璃主题
              </div>
            </div>
            <GlassTabs<UiStyle>
              aria-label="界面风格"
              size="sm"
              value={uiStyle}
              onValueChange={(val) => void onChangeUiStyle(val)}
              highlightClassName="bg-white dark:bg-[#232A38]"
              options={[
                { value: 'heroui', label: 'HeroUI 控制台', icon: <Sparkles /> },
                { value: 'glass', label: '液态玻璃', icon: <Layers /> },
              ]}
            />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-black/[0.06] pt-3.5 dark:border-white/[0.07]">
            <span className="text-[14px] font-medium">界面外观</span>
            <GlassTabs<ThemeMode>
              aria-label="主题模式"
              size="sm"
              value={draft.theme}
              onValueChange={(val) => commitImmediate('theme', val)}
              highlightClassName="bg-white dark:bg-[#232A38]"
              options={[
                { value: 'system', label: '跟随系统', icon: <Monitor /> },
                { value: 'light', label: '浅色', icon: <Sun /> },
                { value: 'dark', label: '深色', icon: <Moon /> },
              ]}
            />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-black/[0.06] pt-3.5 dark:border-white/[0.07]">
            <span className="text-[14px] font-medium">关闭主窗口时</span>
            <GlassTabs<CloseBehavior>
              aria-label="关闭窗口行为"
              size="sm"
              value={draft.closeBehavior}
              onValueChange={(val) => commitImmediate('closeBehavior', val)}
              highlightClassName="bg-white dark:bg-[#232A38]"
              options={[
                { value: 'minimizeToTray', label: '最小化到系统托盘' },
                { value: 'exit', label: '直接退出' },
              ]}
            />
          </div>

          <div className="flex items-center justify-between border-t border-black/[0.06] pt-3.5 dark:border-white/[0.07]">
            <div>
              <div className="text-[14px] font-medium">App Manager 开机静默自启</div>
              <div className="text-[12px] text-[#7D8796]">以 --minimized 静默驻留托盘</div>
            </div>
            <Switch
              size="sm"
              theme={theme}
              label=""
              checked={draft.autostartEnabled}
              onChange={(checked) => commitImmediate('autostartEnabled', checked)}
            />
          </div>

          <div className="space-y-2 border-t border-black/[0.06] pt-3.5 dark:border-white/[0.07]">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="text-[14px] font-medium">全局呼出快捷键</div>
                <div className="text-[12px] text-[#7D8796]">随时切换主窗口显示或隐藏</div>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setRecordingKey(true)}
                  onBlur={() => setRecordingKey(false)}
                  onKeyDown={(e) => {
                    if (!recordingKey) return;
                    e.preventDefault();
                    e.stopPropagation();
                    if (e.key === 'Escape') {
                      setRecordingKey(false);
                      return;
                    }
                    const combo = formatKeyEventToShortcut(e);
                    if (combo) {
                      setRecordingKey(false);
                      commitImmediate('globalHotkey', combo);
                    }
                  }}
                  className={`inline-flex h-8 min-w-[130px] cursor-pointer items-center justify-center gap-1.5 rounded-full border px-3.5 text-[12px] font-medium transition ${
                    recordingKey
                      ? 'border-[#007AFF] bg-[#007AFF]/15 text-[#007AFF]'
                      : 'border-black/[0.1] bg-white/75 dark:border-white/[0.15] dark:bg-white/[0.08]'
                  }`}
                >
                  <Keyboard className="h-3.5 w-3.5" />
                  {recordingKey
                    ? '请按下组合键…'
                    : draft.globalHotkey || '未启用'}
                </button>
                {draft.globalHotkey && (
                  <GlassButton
                    size="sm"
                    onClick={() => commitImmediate('globalHotkey', '')}
                    className="px-3!"
                  >
                    关闭
                  </GlassButton>
                )}
              </div>
            </div>

            {hotkeyConflict && (
              <div className="rounded-xl border border-amber-500/35 bg-amber-500/12 px-3 py-2 text-[12px] text-amber-800 dark:text-amber-200">
                {hotkeyConflict}
              </div>
            )}
          </div>
        </GlassCard>

        {/* Android Toolchain & Install Behavior */}
        <GlassCard className="space-y-3.5 rounded-2xl p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Smartphone className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
              <span className="text-[14px] font-medium">Android 工具链与装机</span>
            </div>
            <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
              {[
                { label: 'ADB', ok: androidToolchain.adbOk },
                { label: 'JDK', ok: androidToolchain.javaOk },
                { label: 'SDK', ok: androidToolchain.sdkOk },
                { label: 'aapt2', ok: Boolean(androidToolchain.aapt2Path) },
              ].map((item) => (
                <span
                  key={item.label}
                  className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-medium ${
                    item.ok
                      ? 'bg-emerald-500/14 text-emerald-700 dark:text-emerald-300'
                      : 'bg-rose-500/14 text-rose-700 dark:text-rose-300'
                  }`}
                >
                  {item.ok ? (
                    <CheckCircle2 className="h-3 w-3" />
                  ) : (
                    <XCircle className="h-3 w-3" />
                  )}
                  {item.label}
                </span>
              ))}
            </div>
          </div>

          <div className="flex items-center justify-between border-t border-black/[0.06] pt-3 dark:border-white/[0.07]">
            <div className="text-[13px] font-medium">安装 APK 成功后自动在真机启动</div>
            <Switch
              size="sm"
              theme={theme}
              label=""
              checked={draft.android.autoLaunchAfterInstall}
              onChange={(checked) => {
                const nextAndroid = { ...settings.android, autoLaunchAfterInstall: checked };
                setDraft((prev) => ({
                  ...prev,
                  android: { ...prev.android, autoLaunchAfterInstall: checked },
                }));
                void commit({ ...settings, android: nextAndroid });
              }}
            />
          </div>

          <div className="grid grid-cols-1 gap-3 border-t border-black/[0.06] pt-3 sm:grid-cols-2 dark:border-white/[0.07]">
            <label className="block space-y-1.5">
              <span className="block text-[12px] text-[#636C7A] dark:text-[#98A4B8]">JAVA_HOME</span>
              <GlassInput
                size="sm"
                value={draft.android.jdkHome}
                onValueChange={(v) => updateAndroidDraft('jdkHome', v)}
                placeholder={androidToolchain.javaHome ?? '自动探测'}
                className="w-full font-mono-code"
              />
            </label>
            <label className="block space-y-1.5">
              <span className="block text-[12px] text-[#636C7A] dark:text-[#98A4B8]">
                ANDROID_HOME
              </span>
              <GlassInput
                size="sm"
                value={draft.android.sdkRoot}
                onValueChange={(v) => updateAndroidDraft('sdkRoot', v)}
                placeholder={androidToolchain.sdkRoot ?? '自动探测'}
                className="w-full font-mono-code"
              />
            </label>
            <label className="block space-y-1.5">
              <span className="block text-[12px] text-[#636C7A] dark:text-[#98A4B8]">
                GRADLE_USER_HOME
              </span>
              <GlassInput
                size="sm"
                value={draft.android.gradleUserHome}
                onValueChange={(v) => updateAndroidDraft('gradleUserHome', v)}
                placeholder={androidToolchain.gradleUserHome ?? '自动探测'}
                className="w-full font-mono-code"
              />
            </label>
            <label className="block space-y-1.5">
              <span className="block text-[12px] text-[#636C7A] dark:text-[#98A4B8]">
                ANDROID_USER_HOME
              </span>
              <GlassInput
                size="sm"
                value={draft.android.androidUserHome}
                onValueChange={(v) => updateAndroidDraft('androidUserHome', v)}
                placeholder={androidToolchain.androidUserHome ?? '自动探测'}
                className="w-full font-mono-code"
              />
            </label>
          </div>
        </GlassCard>

        {/* GitHub Open-Source Software Management */}
        <GlassCard className="space-y-3.5 rounded-2xl p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Boxes className="h-4 w-4 text-[#007AFF] dark:text-[#4EA8FF]" />
              <span className="text-[14px] font-medium">开源软件管理</span>
              {ossSnapshot && (
                <span className="rounded-full bg-black/[0.05] px-2 py-0.5 font-mono-code text-[11px] text-[#636C7A] dark:bg-white/[0.08] dark:text-[#98A4B8]">
                  {ossSnapshot.auth.source === 'manualPat'
                    ? '认证: 手动 PAT'
                    : ossSnapshot.auth.source === 'ghCli'
                      ? `认证: gh (${ossSnapshot.auth.ghAccount ?? '已登录'})`
                      : '认证: 匿名 (60/h)'}
                </span>
              )}
            </div>
            <GlassButton
              size="sm"
              material="tinted"
              disabled={savingOss}
              onClick={() => void handleSaveOssSettings()}
              icon={<Save />}
              iconPosition="start"
              className="bg-[#007AFF] px-3.5! text-white"
            >
              {savingOss ? '保存中…' : '保存开源设置'}
            </GlassButton>
          </div>

          <div className="space-y-2 border-t border-black/[0.06] pt-3 dark:border-white/[0.07]">
            <div className="flex items-center justify-between">
              <span className="text-[12px] font-medium text-[#636C7A] dark:text-[#98A4B8]">
                便携与工具扫描目录（自动排除 HengApps）
              </span>
              <GlassButton
                size="sm"
                onClick={async () => {
                  const dir = await pickFolder(ossInstallRoot);
                  if (dir && !ossScanDirs.includes(dir)) {
                    setOssScanDirs([...ossScanDirs, dir]);
                  }
                }}
                icon={<Plus />}
                iconPosition="start"
                className="px-2.5!"
              >
                添加目录
              </GlassButton>
            </div>
            <div className="space-y-1.5">
              {ossScanDirs.map((dir) => (
                <div
                  key={dir}
                  className="flex items-center justify-between gap-2 rounded-xl bg-black/[0.03] px-3 py-1.5 font-mono-code text-[12px] dark:bg-white/[0.05]"
                >
                  <span className="truncate">{dir}</span>
                  {ossScanDirs.length > 1 && (
                    <button
                      type="button"
                      onClick={() => setOssScanDirs(ossScanDirs.filter((d) => d !== dir))}
                      className="cursor-pointer text-rose-500 hover:opacity-80"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              ))}
            </div>
          </div>

          <label className="block space-y-1.5">
            <span className="text-[12px] font-medium text-[#636C7A] dark:text-[#98A4B8]">
              从 GitHub 新装软件默认根目录（下载暂存同步落盘至此目录 .downloads）
            </span>
            <div className="flex gap-2">
              <GlassInput
                size="sm"
                value={ossInstallRoot}
                onValueChange={setOssInstallRoot}
                className="flex-1 font-mono-code"
              />
              <GlassButton
                size="sm"
                onClick={async () => {
                  const dir = await pickFolder(ossInstallRoot);
                  if (dir) setOssInstallRoot(dir);
                }}
                className="px-3.5!"
              >
                选择目录
              </GlassButton>
            </div>
          </label>

          <div className="flex items-center justify-between border-t border-black/[0.06] pt-3 dark:border-white/[0.07]">
            <div className="text-[13px] font-medium">
              默认排除核心开发工具链（Git / Node / Python / VS Code 等）
            </div>
            <Switch
              size="sm"
              theme={theme}
              label=""
              checked={ossExcludeDev}
              onChange={setOssExcludeDev}
            />
          </div>

          <div className="flex items-center justify-between border-t border-black/[0.06] pt-3 dark:border-white/[0.07]">
            <div className="text-[13px] font-medium">后台每 6 小时自动检查开源软件更新</div>
            <Switch
              size="sm"
              theme={theme}
              label=""
              checked={ossAutoCheck}
              onChange={setOssAutoCheck}
            />
          </div>

          <div className="space-y-1.5 border-t border-black/[0.06] pt-3 dark:border-white/[0.07]">
            <div className="flex items-center justify-between text-[12px]">
              <span className="inline-flex items-center gap-1.5 font-medium text-[#636C7A] dark:text-[#98A4B8]">
                <KeyRound className="h-3.5 w-3.5" />
                手动 GitHub PAT（可选，留空默认自动复用 gh CLI；DPAPI 加密保存）
              </span>
              {ossSnapshot?.settings.hasManualPat && (
                <button
                  type="button"
                  onClick={() => void handleSaveOssSettings('')}
                  className="cursor-pointer text-[11px] text-rose-600 hover:underline dark:text-rose-400"
                >
                  清除已保存 PAT
                </button>
              )}
            </div>
            <GlassInput
              size="sm"
              type="password"
              value={ossPatDraft}
              onValueChange={setOssPatDraft}
              placeholder={
                ossSnapshot?.settings.hasManualPat
                  ? '已加密保存手动 PAT（输入新值覆盖，或点击右上清除）'
                  : 'ghp_...（可不填，默认走本机 gh CLI 认证）'
              }
              className="w-full font-mono-code"
            />
          </div>

          {ossSnapshot && ossSnapshot.ignored.length > 0 && (
            <div className="space-y-2 border-t border-black/[0.06] pt-3 dark:border-white/[0.07]">
              <div className="text-[12px] font-medium text-[#636C7A] dark:text-[#98A4B8]">
                已忽略的软件（{ossSnapshot.ignored.length}）
              </div>
              <div className="flex flex-wrap gap-1.5">
                {ossSnapshot.ignored.map((ig) => (
                  <span
                    key={ig.key}
                    className="inline-flex items-center gap-1.5 rounded-full bg-black/[0.05] px-2.5 py-1 text-[11px] dark:bg-white/[0.08]"
                  >
                    <span>{ig.displayName}</span>
                    <button
                      type="button"
                      onClick={async () => {
                        try {
                          const next = await ossApi.restoreIgnored(ig.key);
                          onOssSnapshotChange(next);
                          onNotify('success', `已恢复 ${ig.displayName}，重新扫描后生效`);
                        } catch (e) {
                          onNotify('error', String(e));
                        }
                      }}
                      className="cursor-pointer text-[#007AFF] hover:underline dark:text-[#4EA8FF]"
                    >
                      恢复
                    </button>
                  </span>
                ))}
              </div>
            </div>
          )}
        </GlassCard>

        {/* Paths */}
        <GlassCard className="space-y-3.5 rounded-2xl p-4">
          <label className="block space-y-1.5">
            <span className="text-[13px] font-medium">同级开发工作区根目录（自动扫描 Tauri 与 Android 项目）</span>
            <div className="flex gap-2">
              <GlassInput
                size="sm"
                value={draft.workspaceRoot}
                onValueChange={(v) => setDraft({ ...draft, workspaceRoot: v })}
                className="flex-1 font-mono-code"
              />
              <GlassButton
                size="sm"
                onClick={async () => {
                  const dir = await pickFolder(draft.workspaceRoot);
                  if (dir) setDraft({ ...draft, workspaceRoot: dir });
                }}
                className="px-3.5!"
              >
                选择目录
              </GlassButton>
            </div>
          </label>

          <label className="block space-y-1.5">
            <span className="text-[13px] font-medium">独立部署运行目录（与 D:\Develop\Build 隔离）</span>
            <div className="flex gap-2">
              <GlassInput
                size="sm"
                value={draft.deployRoot}
                onValueChange={(v) => setDraft({ ...draft, deployRoot: v })}
                className="flex-1 font-mono-code"
              />
              <GlassButton
                size="sm"
                onClick={async () => {
                  const dir = await pickFolder(draft.deployRoot);
                  if (dir) setDraft({ ...draft, deployRoot: dir });
                }}
                className="px-3.5!"
              >
                选择目录
              </GlassButton>
            </div>
          </label>

          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-black/[0.06] pt-3 dark:border-white/[0.07]">
            <div className="min-w-0 flex-1">
              <div className="text-[13px] font-medium">App Manager 自身数据目录</div>
              <div className="truncate font-mono-code text-[11px] text-[#7D8796]">
                {selfDataDir}
              </div>
            </div>
            <div className="flex items-center gap-2">
              <GlassButton
                size="sm"
                onClick={() => void onRestoreHidden()}
                icon={<RotateCcw />}
                iconPosition="start"
                className="px-3!"
              >
                恢复已隐藏项目
              </GlassButton>
              <GlassButton
                size="sm"
                onClick={() => onOpenPath(selfDataDir)}
                icon={<FolderOpen />}
                iconPosition="start"
                className="px-3!"
              >
                打开目录
              </GlassButton>
            </div>
          </div>
          <div className="flex items-center justify-between border-t border-black/[0.06] pt-3 text-[12px] text-[#7D8796] dark:border-white/[0.07]">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[13px] font-medium text-[#1D1D1F] dark:text-white">
                App Manager
              </span>
              <span className="rounded-full bg-black/[0.05] px-2.5 py-0.5 font-mono-code font-medium text-[#3A3F4B] tabular-nums dark:bg-white/[0.08] dark:text-[#D1DAE8]">
                V{appVersion}
              </span>
              {updateStatus?.latestWindows ? (
                <button
                  type="button"
                  onClick={onOpenUpdateDialog}
                  className="inline-flex cursor-pointer items-center gap-1 rounded-full bg-[#007AFF]/14 px-2.5 py-0.5 font-mono-code text-[11px] font-semibold text-[#007AFF] transition-colors hover:bg-[#007AFF]/22 dark:bg-[#0A84FF]/20 dark:text-[#60A5FA]"
                >
                  {updateStatus.phase === 'downloading'
                    ? `下载中 ${updateStatus.percent}%`
                    : updateStatus.phase === 'verifying'
                      ? '校验中…'
                      : updateStatus.phase === 'ready_to_install'
                        ? `待重启更新 V${updateStatus.latestWindows.version}`
                        : `发现新版 V${updateStatus.latestWindows.version}`}
                </button>
              ) : updateStatus?.phase === 'up_to_date' && !updateStatus.error ? (
                <span className="rounded-full bg-emerald-500/12 px-2 py-0.5 text-[11px] font-medium text-emerald-600 dark:text-emerald-400">
                  已是最新
                </span>
              ) : null}
            </div>
            <div className="flex items-center gap-2">
              {updateStatus?.latestWindows &&
              (!updateStatus.skipped ||
                updateStatus.phase === 'downloading' ||
                updateStatus.phase === 'verifying' ||
                updateStatus.phase === 'ready_to_install') ? (
                <GlassButton
                  size="sm"
                  material="tinted"
                  onClick={onOpenUpdateDialog}
                  icon={<Download />}
                  iconPosition="start"
                  className="bg-[#007AFF] px-3! text-white dark:bg-[#0A84FF]"
                >
                  {updateStatus.phase === 'downloading'
                    ? `下载中 ${updateStatus.percent}%`
                    : updateStatus.phase === 'ready_to_install'
                      ? '重启并更新'
                      : `升级至 V${updateStatus.latestWindows.version}`}
                </GlassButton>
              ) : (
                <GlassButton
                  size="sm"
                  disabled={updateStatus?.phase === 'checking'}
                  onClick={() => void onCheckUpdate()}
                  icon={
                    <RefreshCw
                      className={updateStatus?.phase === 'checking' ? 'animate-spin' : ''}
                    />
                  }
                  iconPosition="start"
                  className="px-3!"
                >
                  {updateStatus?.phase === 'checking' ? '检查中…' : '检查更新'}
                </GlassButton>
              )}
            </div>
          </div>

          <div className="flex items-center justify-between border-t border-black/[0.06] pt-3 dark:border-white/[0.07]">
            <div className="text-[13px] font-medium">启动时自动检查更新</div>
            <Switch
              size="sm"
              theme={theme}
              label=""
              checked={settings.update?.autoCheck ?? true}
              onChange={(checked) => void onSaveUpdateSettings(checked)}
            />
          </div>

          <div className="space-y-2.5 border-t border-black/[0.06] pt-3 dark:border-white/[0.07]">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-[13px] font-medium">网络代理（用于检查与下载更新）</span>
              <GlassTabs<ProxyMode>
                aria-label="网络代理模式"
                size="sm"
                value={draft.proxy?.mode ?? 'system'}
                onValueChange={(next) => {
                  const currentUrl = draft.proxy?.url ?? '';
                  const seedUrl =
                    next === 'custom' && !currentUrl.trim() && detectedProxy
                      ? detectedProxy
                      : currentUrl;
                  const nextProxy = { mode: next, url: seedUrl };
                  setDraft((prev) => ({ ...prev, proxy: nextProxy }));
                  if (next !== 'custom' || seedUrl.trim()) {
                    void commit({ ...settings, proxy: nextProxy });
                  }
                  if (next === 'system') void scanSystemProxy(false);
                }}
                highlightClassName="bg-white dark:bg-[#232A38]"
                options={[
                  { value: 'system', label: '系统代理', icon: <Globe /> },
                  { value: 'custom', label: '自定义', icon: <SlidersHorizontal /> },
                  { value: 'direct', label: '直连', icon: <Ban /> },
                ]}
              />
            </div>

            {(draft.proxy?.mode ?? 'system') !== 'direct' && (
              <div className="flex items-center gap-2">
                <GlassInput
                  size="sm"
                  value={
                    (draft.proxy?.mode ?? 'system') === 'system'
                      ? (detectedProxy ?? '')
                      : (draft.proxy?.url ?? '')
                  }
                  onValueChange={(val) => {
                    setDraft((prev) => ({
                      ...prev,
                      proxy: { mode: 'custom', url: val },
                    }));
                  }}
                  placeholder={
                    (draft.proxy?.mode ?? 'system') === 'system'
                      ? '未检测到系统代理（可直接输入覆盖）'
                      : 'http://127.0.0.1:7897 或 socks5://127.0.0.1:7897'
                  }
                  className="flex-1 font-mono-code"
                />
                <GlassButton
                  size="sm"
                  disabled={scanningProxy}
                  onClick={async () => {
                    const found = await scanSystemProxy(true);
                    if (found && draft.proxy?.mode === 'custom' && !(draft.proxy?.url ?? '').trim()) {
                      setDraft((prev) => ({
                        ...prev,
                        proxy: { mode: 'custom', url: found },
                      }));
                    }
                  }}
                  icon={<RefreshCw className={scanningProxy ? 'animate-spin' : ''} />}
                  iconPosition="start"
                  className="shrink-0 px-3!"
                >
                  扫描系统代理
                </GlassButton>
              </div>
            )}
          </div>
        </GlassCard>
      </div>
    </div>
  );
}
