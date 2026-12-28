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
import {
  Alert,
  Button,
  Card,
  Chip,
  Description,
  Input,
  Kbd,
  Label,
  Radio,
  RadioGroup,
  Separator,
  Surface,
  Tabs,
  TextField,
  Tooltip,
} from '@heroui/react';
import { SettingSwitchRow } from '@/hero/HeroShared';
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

interface HeroSettingsViewProps {
  appVersion: string;
  settings: AppSettings;
  uiStyle: UiStyle;
  onChangeUiStyle: (style: UiStyle) => Promise<void>;
  androidToolchain: AndroidToolchainStatus;
  ossSnapshot: OssDashboardSnapshot | null;
  hotkeyConflict: string | null;
  selfDataDir: string;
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

export function HeroSettingsView({
  appVersion,
  settings,
  uiStyle,
  onChangeUiStyle,
  androidToolchain,
  ossSnapshot,
  hotkeyConflict,
  selfDataDir,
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
}: HeroSettingsViewProps) {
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

  const scanSystemProxy = async (showToast = false) => {
    setScanningProxy(true);
    try {
      const found = await api.detectSystemProxy();
      setDetectedProxy(found);
      if (showToast) {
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
      uiStyle: settings.uiStyle,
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
        JSON.stringify(curr.proxy) === JSON.stringify(prev.proxy) ? settings.proxy : curr.proxy,
      update: settings.update,
    }));
  }, [settingsKey]);

  const updateAndroidDraft = <K extends keyof AndroidSettings>(
    key: K,
    value: AndroidSettings[K],
  ) => {
    setDraft((prev) => ({ ...prev, android: { ...prev.android, [key]: value } }));
  };

  const workspaceDirty =
    draft.workspaceRoot !== settings.workspaceRoot || draft.deployRoot !== settings.deployRoot;
  const androidPathsDirty =
    draft.android.jdkHome !== settings.android.jdkHome ||
    draft.android.sdkRoot !== settings.android.sdkRoot ||
    draft.android.gradleUserHome !== settings.android.gradleUserHome ||
    draft.android.androidUserHome !== settings.android.androidUserHome;
  const proxyDirty =
    (draft.proxy?.mode ?? 'system') !== (settings.proxy?.mode ?? 'system') ||
    (draft.proxy?.url ?? '') !== (settings.proxy?.url ?? '');
  const ossDirty =
    ossPatDraft.trim().length > 0 ||
    (ossSnapshot !== null &&
      (JSON.stringify(ossScanDirs) !== JSON.stringify(ossSnapshot.settings.scanDirs) ||
        ossInstallRoot !== ossSnapshot.settings.defaultInstallRoot ||
        ossExcludeDev !== ossSnapshot.settings.excludeDevToolchains ||
        ossAutoCheck !== ossSnapshot.settings.autoCheckUpdates));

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

  return (
    <div className="space-y-5 pb-10">
      {/* Section 1: Appearance & UI Style (One-click Theme Switcher!) */}
      <Card className="p-5">
        <Card.Header className="min-h-8 flex-row items-center justify-between gap-3">
          <Card.Title className="text-[15px]">外观与界面风格</Card.Title>
          <span className="shrink-0 text-xs text-muted">切换后立即生效</span>
        </Card.Header>

        <Card.Content className="space-y-4 pt-2">
          <RadioGroup
            aria-label="界面风格"
            variant="secondary"
            value={uiStyle}
            onChange={(val) => {
              if (val === 'heroui' || val === 'glass') void onChangeUiStyle(val);
            }}
            className="gap-2.5"
          >
            <Label className="text-xs text-muted">界面风格（点击实时切换）</Label>
            <div className="grid grid-cols-2 gap-3">
              <Radio value="heroui" className="group h-full w-full">
                <Radio.Content className="relative flex h-full w-full cursor-pointer items-start gap-3 rounded-2xl border border-border bg-surface-secondary/70 p-4 transition-all data-[hovered=true]:bg-surface-secondary data-[selected=true]:border-accent data-[selected=true]:bg-accent-soft/65 group-data-[selected=true]:border-accent group-data-[selected=true]:bg-accent-soft/65">
                  <div className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-accent-soft text-accent">
                    <Sparkles className="size-4" />
                  </div>
                  <div className="min-w-0 flex-1 pr-6">
                    <div className="text-[13.5px] font-semibold text-foreground">
                      HeroUI 现代控制台
                    </div>
                    <Description className="mt-0.5 text-xs">
                      高密度主从双栏控制台与 OKLCH 层级，零跳动操控体验
                    </Description>
                  </div>
                  <Radio.Control className="absolute top-3.5 right-3.5">
                    <Radio.Indicator />
                  </Radio.Control>
                </Radio.Content>
              </Radio>

              <Radio value="glass" className="group h-full w-full">
                <Radio.Content className="relative flex h-full w-full cursor-pointer items-start gap-3 rounded-2xl border border-border bg-surface-secondary/70 p-4 transition-all data-[hovered=true]:bg-surface-secondary data-[selected=true]:border-accent data-[selected=true]:bg-accent-soft/65 group-data-[selected=true]:border-accent group-data-[selected=true]:bg-accent-soft/65">
                  <div className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-default text-foreground">
                    <Layers className="size-4" />
                  </div>
                  <div className="min-w-0 flex-1 pr-6">
                    <div className="text-[13.5px] font-semibold text-foreground">
                      液态玻璃（经典版）
                    </div>
                    <Description className="mt-0.5 text-xs">
                      保留原版卡片网格、滑出抽屉与 WebGL2 液态折射质感
                    </Description>
                  </div>
                  <Radio.Control className="absolute top-3.5 right-3.5">
                    <Radio.Indicator />
                  </Radio.Control>
                </Radio.Content>
              </Radio>
            </div>
          </RadioGroup>

          <Separator />

          <div className="flex flex-wrap items-center justify-between gap-3">
            <span className="text-[13px] font-medium text-foreground">深浅主题模式</span>
            <Tabs
              selectedKey={draft.theme}
              onSelectionChange={(k) => {
                if (k === 'system' || k === 'light' || k === 'dark') {
                  commitImmediate('theme', k as ThemeMode);
                }
              }}
              className="w-auto"
            >
              <Tabs.ListContainer>
                <Tabs.List aria-label="深浅主题模式" className="p-0.5">
                  <Tabs.Tab id="system" className="h-8 gap-1.5 px-3 text-xs">
                    <Monitor className="size-3.5" />
                    跟随系统
                    <Tabs.Indicator />
                  </Tabs.Tab>
                  <Tabs.Tab id="light" className="h-8 gap-1.5 px-3 text-xs">
                    <Sun className="size-3.5" />
                    浅色
                    <Tabs.Indicator />
                  </Tabs.Tab>
                  <Tabs.Tab id="dark" className="h-8 gap-1.5 px-3 text-xs">
                    <Moon className="size-3.5" />
                    深色
                    <Tabs.Indicator />
                  </Tabs.Tab>
                </Tabs.List>
              </Tabs.ListContainer>
            </Tabs>
          </div>
        </Card.Content>
      </Card>

      {/* Section 2: Window Behavior & Global Hotkey */}
      <Card className="p-5">
        <Card.Header className="min-h-8 flex-row items-center justify-between gap-3">
          <Card.Title className="text-[15px]">常规行为与全局快捷键</Card.Title>
          <span className="shrink-0 text-xs text-muted">修改后立即生效</span>
        </Card.Header>

        <Card.Content className="space-y-4 pt-2">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <span className="text-[13px] font-medium text-foreground">关闭主窗口时</span>
            <Tabs
              selectedKey={draft.closeBehavior}
              onSelectionChange={(k) => {
                if (k === 'minimizeToTray' || k === 'exit') {
                  commitImmediate('closeBehavior', k as CloseBehavior);
                }
              }}
              className="w-auto"
            >
              <Tabs.ListContainer>
                <Tabs.List aria-label="关闭窗口行为" className="p-0.5">
                  <Tabs.Tab id="minimizeToTray" className="h-8 px-3 text-xs">
                    最小化到系统托盘
                    <Tabs.Indicator />
                  </Tabs.Tab>
                  <Tabs.Tab id="exit" className="h-8 px-3 text-xs">
                    直接退出
                    <Tabs.Indicator />
                  </Tabs.Tab>
                </Tabs.List>
              </Tabs.ListContainer>
            </Tabs>
          </div>

          <Separator />

          <SettingSwitchRow
            label="App Manager 开机静默自启"
            description="以 --minimized 静默驻留托盘"
            checked={draft.autostartEnabled}
            onChange={(checked) => commitImmediate('autostartEnabled', checked)}
          />

          <Separator />

          <div className="space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="text-[13px] font-medium text-foreground">全局呼出快捷键</div>
                <div className="text-xs text-muted">随时切换主窗口显示或隐藏</div>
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
                  className={`inline-flex h-8 min-w-[140px] cursor-pointer items-center justify-center gap-1.5 rounded-full border px-3.5 text-xs font-medium transition-colors ${
                    recordingKey
                      ? 'border-accent bg-accent-soft text-accent'
                      : 'border-field-border bg-surface-secondary text-foreground hover:border-field-border-hover'
                  }`}
                >
                  <Keyboard className="size-3.5" />
                  {recordingKey ? (
                    '请按下组合键…'
                  ) : draft.globalHotkey ? (
                    <Kbd className="bg-transparent px-0 text-xs">
                      <Kbd.Content>{draft.globalHotkey}</Kbd.Content>
                    </Kbd>
                  ) : (
                    '未启用'
                  )}
                </button>
                {draft.globalHotkey && (
                  <Button size="sm" variant="tertiary" onPress={() => commitImmediate('globalHotkey', '')}>
                    关闭
                  </Button>
                )}
              </div>
            </div>

            {hotkeyConflict && (
              <Alert status="warning">
                <Alert.Indicator />
                <Alert.Content>
                  <Alert.Description className="text-xs">{hotkeyConflict}</Alert.Description>
                </Alert.Content>
              </Alert>
            )}
          </div>
        </Card.Content>
      </Card>

      {/* Section 3: Workspace & Deployment Paths */}
      <Card className="p-5">
        <Card.Header className="min-h-8 flex-row items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Card.Title className="text-[15px]">工作区与独立部署目录</Card.Title>
            {workspaceDirty && (
              <Chip size="sm" variant="soft" color="warning">
                未保存
              </Chip>
            )}
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <Button
              size="sm"
              variant="secondary"
              onPress={() => void onRescan()}
              className="[&_svg]:size-3.5"
            >
              <RefreshCw />
              重扫同级项目
            </Button>
            <Button
              size="sm"
              variant="primary"
              isPending={saving}
              isDisabled={!workspaceDirty}
              onPress={() =>
                void commit({
                  ...settings,
                  workspaceRoot: draft.workspaceRoot,
                  deployRoot: draft.deployRoot,
                })
              }
              className="[&_svg]:size-3.5"
            >
              <Save />
              保存目录
            </Button>
          </div>
        </Card.Header>

        <Card.Content className="space-y-4 pt-2">
          <div className="flex items-end gap-2">
            <TextField
              fullWidth
              variant="secondary"
              value={draft.workspaceRoot}
              onChange={(v) => setDraft({ ...draft, workspaceRoot: v })}
            >
              <Label className="text-xs text-muted">同级开发工作区根目录（自动扫描 Tauri 与 Android 项目）</Label>
              <Input variant="secondary" className="h-9 font-mono text-xs" />
            </TextField>
            <Button
              size="sm"
              variant="secondary"
              onPress={async () => {
                const dir = await pickFolder(draft.workspaceRoot);
                if (dir) setDraft({ ...draft, workspaceRoot: dir });
              }}
              className="h-9 shrink-0 [&_svg]:size-3.5"
            >
              <FolderOpen />
              选择目录
            </Button>
          </div>

          <div className="flex items-end gap-2">
            <TextField
              fullWidth
              variant="secondary"
              value={draft.deployRoot}
              onChange={(v) => setDraft({ ...draft, deployRoot: v })}
            >
              <Label className="text-xs text-muted">独立部署运行目录（与 D:\Develop\Build 隔离）</Label>
              <Input variant="secondary" className="h-9 font-mono text-xs" />
            </TextField>
            <Button
              size="sm"
              variant="secondary"
              onPress={async () => {
                const dir = await pickFolder(draft.deployRoot);
                if (dir) setDraft({ ...draft, deployRoot: dir });
              }}
              className="h-9 shrink-0 [&_svg]:size-3.5"
            >
              <FolderOpen />
              选择目录
            </Button>
          </div>

          <Separator />

          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0 flex-1">
              <div className="text-[13px] font-medium text-foreground">App Manager 自身数据目录</div>
              <Tooltip>
                <Tooltip.Trigger className="mt-0.5 block max-w-full truncate font-mono text-xs text-muted">
                  {selfDataDir}
                </Tooltip.Trigger>
                <Tooltip.Content>{selfDataDir}</Tooltip.Content>
              </Tooltip>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              <Button
                size="sm"
                variant="tertiary"
                onPress={() => void onRestoreHidden()}
                className="[&_svg]:size-3.5"
              >
                <RotateCcw />
                恢复已隐藏项目
              </Button>
              <Button
                size="sm"
                variant="secondary"
                onPress={() => onOpenPath(selfDataDir)}
                className="[&_svg]:size-3.5"
              >
                <FolderOpen />
                打开目录
              </Button>
            </div>
          </div>
        </Card.Content>
      </Card>

      {/* Section 4: Android Toolchain */}
      <Card className="p-5">
        <Card.Header className="min-h-8 flex-row items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Smartphone className="size-4 text-success" />
            <Card.Title className="text-[15px]">Android 工具链与装机</Card.Title>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              {[
                { label: 'ADB', ok: androidToolchain.adbOk },
                { label: 'JDK', ok: androidToolchain.javaOk },
                { label: 'SDK', ok: androidToolchain.sdkOk },
                { label: 'aapt2', ok: Boolean(androidToolchain.aapt2Path) },
              ].map((item) => (
                <Chip key={item.label} size="sm" variant="soft" color={item.ok ? 'success' : 'danger'} className="gap-1">
                  {item.ok ? <CheckCircle2 className="size-3" /> : <XCircle className="size-3" />}
                  {item.label}
                </Chip>
              ))}
            </div>
            <Button
              size="sm"
              variant="primary"
              isPending={saving}
              isDisabled={!androidPathsDirty}
              onPress={() =>
                void commit({
                  ...settings,
                  android: {
                    ...settings.android,
                    jdkHome: draft.android.jdkHome,
                    sdkRoot: draft.android.sdkRoot,
                    gradleUserHome: draft.android.gradleUserHome,
                    androidUserHome: draft.android.androidUserHome,
                  },
                })
              }
              className="shrink-0 [&_svg]:size-3.5"
            >
              <Save />
              保存路径
            </Button>
          </div>
        </Card.Header>

        <Card.Content className="space-y-4 pt-2">
          <SettingSwitchRow
            label="安装 APK 成功后自动在真机启动"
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

          <Separator />

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {(
              [
                {
                  key: 'jdkHome',
                  label: 'JAVA_HOME',
                  value: draft.android.jdkHome,
                  placeholder: androidToolchain.javaHome ?? '自动探测',
                },
                {
                  key: 'sdkRoot',
                  label: 'ANDROID_HOME',
                  value: draft.android.sdkRoot,
                  placeholder: androidToolchain.sdkRoot ?? '自动探测',
                },
                {
                  key: 'gradleUserHome',
                  label: 'GRADLE_USER_HOME',
                  value: draft.android.gradleUserHome,
                  placeholder: androidToolchain.gradleUserHome ?? '自动探测',
                },
                {
                  key: 'androidUserHome',
                  label: 'ANDROID_USER_HOME',
                  value: draft.android.androidUserHome,
                  placeholder: androidToolchain.androidUserHome ?? '自动探测',
                },
              ] as const
            ).map((field) => (
              <div key={field.key} className="flex items-end gap-1.5">
                <TextField
                  fullWidth
                  variant="secondary"
                  value={field.value}
                  onChange={(v) => updateAndroidDraft(field.key, v)}
                >
                  <Label className="text-xs text-muted">{field.label}</Label>
                  <Input
                    variant="secondary"
                    placeholder={field.placeholder}
                    className="h-9 font-mono text-xs"
                  />
                </TextField>
                <Tooltip>
                  <Button
                    isIconOnly
                    size="sm"
                    variant="secondary"
                    aria-label={`选择 ${field.label} 目录`}
                    onPress={async () => {
                      const dir = await pickFolder(field.value || undefined);
                      if (dir) updateAndroidDraft(field.key, dir);
                    }}
                    className="size-9 min-w-9 shrink-0 [&_svg]:size-3.5"
                  >
                    <FolderOpen />
                  </Button>
                  <Tooltip.Content>选择 {field.label} 目录</Tooltip.Content>
                </Tooltip>
              </div>
            ))}
          </div>
        </Card.Content>
      </Card>

      {/* Section 5: GitHub Open-Source Software Settings */}
      <Card className="p-5">
        <Card.Header className="min-h-8 flex-row items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-2">
            <Boxes className="size-4 shrink-0 text-accent" />
            <Card.Title className="truncate text-[15px]">开源软件管理</Card.Title>
            {ossSnapshot && (
              <Chip
                size="sm"
                variant="soft"
                color={ossSnapshot.auth.source === 'anonymous' ? 'warning' : 'success'}
                className="shrink-0 font-mono"
              >
                {ossSnapshot.auth.source === 'manualPat'
                  ? '手动 PAT'
                  : ossSnapshot.auth.source === 'ghCli'
                    ? `gh · ${ossSnapshot.auth.ghAccount ?? '已登录'}`
                    : '匿名 (60/h)'}
              </Chip>
            )}
          </div>
          <Button
            size="sm"
            variant="primary"
            isPending={savingOss}
            isDisabled={!ossDirty}
            onPress={() => void handleSaveOssSettings()}
            className="shrink-0 [&_svg]:size-3.5"
          >
            <Save />
            保存开源设置
          </Button>
        </Card.Header>

        <Card.Content className="space-y-4 pt-2">
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs text-muted">便携与工具扫描目录（自动排除 HengApps）</span>
              <Button
                size="sm"
                variant="secondary"
                onPress={async () => {
                  const dir = await pickFolder(ossInstallRoot);
                  if (dir && !ossScanDirs.includes(dir)) setOssScanDirs([...ossScanDirs, dir]);
                }}
                className="h-7 px-2.5 text-xs [&_svg]:size-3"
              >
                <Plus />
                添加目录
              </Button>
            </div>
            <div className="space-y-1.5">
              {ossScanDirs.map((dir) => (
                <Surface
                  key={dir}
                  variant="secondary"
                  className="flex items-center justify-between gap-2 rounded-xl px-3 py-1.5 font-mono text-xs text-foreground"
                >
                  <span className="truncate">{dir}</span>
                  <div className="flex shrink-0 items-center gap-1">
                    <Tooltip>
                      <Button
                        isIconOnly
                        size="sm"
                        variant="ghost"
                        aria-label="打开扫描目录"
                        onPress={() => onOpenPath(dir)}
                        className="size-6 min-w-6 text-muted hover:text-foreground [&_svg]:size-3.5"
                      >
                        <FolderOpen />
                      </Button>
                      <Tooltip.Content>在资源管理器打开</Tooltip.Content>
                    </Tooltip>
                    {ossScanDirs.length > 1 && (
                      <Tooltip>
                        <Button
                          isIconOnly
                          size="sm"
                          variant="ghost"
                          aria-label="移除扫描目录"
                          onPress={() => setOssScanDirs(ossScanDirs.filter((d) => d !== dir))}
                          className="size-6 min-w-6 text-danger hover:bg-danger/12 [&_svg]:size-3.5"
                        >
                          <Trash2 />
                        </Button>
                        <Tooltip.Content>移除目录</Tooltip.Content>
                      </Tooltip>
                    )}
                  </div>
                </Surface>
              ))}
            </div>
          </div>

          <div className="flex items-end gap-2">
            <TextField fullWidth variant="secondary" value={ossInstallRoot} onChange={setOssInstallRoot}>
              <Label className="text-xs text-muted">
                从 GitHub 新装软件默认根目录（下载暂存落盘至此目录 .downloads）
              </Label>
              <Input variant="secondary" className="h-9 font-mono text-xs" />
            </TextField>
            <Button
              size="sm"
              variant="secondary"
              onPress={async () => {
                const dir = await pickFolder(ossInstallRoot);
                if (dir) setOssInstallRoot(dir);
              }}
              className="h-9 shrink-0 [&_svg]:size-3.5"
            >
              <FolderOpen />
              选择目录
            </Button>
          </div>

          <Separator />

          <div className="divide-y divide-separator">
            <SettingSwitchRow
              label="默认排除核心开发工具链"
              description="自动过滤 Git / Node / Python / VS Code 等开发运行时"
              checked={ossExcludeDev}
              onChange={setOssExcludeDev}
            />
            <SettingSwitchRow
              label="后台每 6 小时自动检查开源软件更新"
              checked={ossAutoCheck}
              onChange={setOssAutoCheck}
            />
          </div>

          <Separator />

          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="inline-flex items-center gap-1.5 text-muted">
                <KeyRound className="size-3.5" />
                手动 GitHub PAT（可选，留空自动复用 gh CLI；DPAPI 加密保存）
              </span>
              {ossSnapshot?.settings.hasManualPat && (
                <button
                  type="button"
                  onClick={() => void handleSaveOssSettings('')}
                  className="cursor-pointer text-xs text-danger hover:underline"
                >
                  清除已保存 PAT
                </button>
              )}
            </div>
            <Input
              variant="secondary"
              type="password"
              value={ossPatDraft}
              onChange={(e) => setOssPatDraft(e.target.value)}
              placeholder={
                ossSnapshot?.settings.hasManualPat
                  ? '已加密保存手动 PAT（输入新值覆盖，或点击右上清除）'
                  : 'ghp_...（可不填，默认走本机 gh CLI 认证）'
              }
              className="h-9 w-full font-mono text-xs"
            />
          </div>

          {ossSnapshot && ossSnapshot.ignored.length > 0 && (
            <>
              <Separator />
              <div className="space-y-2">
                <div className="text-xs text-muted">已忽略的软件（{ossSnapshot.ignored.length}）</div>
                <div className="flex flex-wrap gap-1.5">
                  {ossSnapshot.ignored.map((ig) => (
                    <Chip key={ig.key} size="sm" variant="soft" color="default" className="gap-1.5">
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
                        className="cursor-pointer font-medium text-accent hover:underline"
                      >
                        恢复
                      </button>
                    </Chip>
                  ))}
                </div>
              </div>
            </>
          )}
        </Card.Content>
      </Card>

      {/* Section 6: Network Proxy & Version Updates */}
      <Card className="p-5">
        <Card.Header className="min-h-10 flex-row items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-2">
            <Card.Title className="shrink-0 text-[15px]">
              App Manager <span className="font-mono text-accent">V{appVersion}</span>
            </Card.Title>
            {updateStatus?.latestWindows ? (
              <Chip size="sm" variant="soft" color="accent" className="shrink-0 font-mono">
                {updateStatus.phase === 'downloading'
                  ? `下载中 ${updateStatus.percent}%`
                  : updateStatus.phase === 'verifying'
                    ? '校验中…'
                    : updateStatus.phase === 'ready_to_install'
                      ? `待重启更新 V${updateStatus.latestWindows.version}`
                      : `发现新版 V${updateStatus.latestWindows.version}`}
              </Chip>
            ) : updateStatus?.phase === 'up_to_date' && !updateStatus.error ? (
              <Chip size="sm" variant="soft" color="success" className="shrink-0">
                已是最新
              </Chip>
            ) : null}
          </div>

          <div className="flex shrink-0 items-center gap-2">
            {updateStatus?.latestWindows &&
            (!updateStatus.skipped ||
              updateStatus.phase === 'downloading' ||
              updateStatus.phase === 'verifying' ||
              updateStatus.phase === 'ready_to_install') ? (
              <Button size="sm" variant="primary" onPress={onOpenUpdateDialog} className="[&_svg]:size-3.5">
                <Download />
                {updateStatus.phase === 'downloading'
                  ? `下载中 ${updateStatus.percent}%`
                  : updateStatus.phase === 'ready_to_install'
                    ? '重启并更新'
                    : `升级至 V${updateStatus.latestWindows.version}`}
              </Button>
            ) : (
              <Button
                size="sm"
                variant="secondary"
                isDisabled={updateStatus?.phase === 'checking'}
                onPress={() => void onCheckUpdate()}
                className="[&_svg]:size-3.5"
              >
                <RefreshCw className={updateStatus?.phase === 'checking' ? 'animate-spin' : undefined} />
                {updateStatus?.phase === 'checking' ? '检查中...' : '检查更新'}
              </Button>
            )}
          </div>
        </Card.Header>

        <Card.Content className="space-y-4 pt-2">
          <SettingSwitchRow
            label="启动时自动检查更新"
            description="静默检查 GitHub Release，发现新版仅轻量提示"
            checked={settings.update?.autoCheck ?? true}
            onChange={(checked) => void onSaveUpdateSettings(checked)}
          />

          <Separator />

          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-[13px] font-medium text-foreground">网络代理（用于检查与下载更新）</span>
              <Tabs
                selectedKey={draft.proxy?.mode ?? 'system'}
                onSelectionChange={(k) => {
                  if (k !== 'system' && k !== 'custom' && k !== 'direct') return;
                  const next = k as ProxyMode;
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
                className="w-auto"
              >
                <Tabs.ListContainer>
                  <Tabs.List aria-label="网络代理模式" className="p-0.5">
                    <Tabs.Tab id="system" className="h-8 gap-1.5 px-3 text-xs">
                      <Globe className="size-3.5" />
                      系统代理
                      <Tabs.Indicator />
                    </Tabs.Tab>
                    <Tabs.Tab id="custom" className="h-8 gap-1.5 px-3 text-xs">
                      <SlidersHorizontal className="size-3.5" />
                      自定义
                      <Tabs.Indicator />
                    </Tabs.Tab>
                    <Tabs.Tab id="direct" className="h-8 gap-1.5 px-3 text-xs">
                      <Ban className="size-3.5" />
                      直连
                      <Tabs.Indicator />
                    </Tabs.Tab>
                  </Tabs.List>
                </Tabs.ListContainer>
              </Tabs>
            </div>

            {(draft.proxy?.mode ?? 'system') !== 'direct' && (
              <div className="flex items-center gap-2">
                <Input
                  variant="secondary"
                  value={
                    (draft.proxy?.mode ?? 'system') === 'system'
                      ? (detectedProxy ?? '')
                      : (draft.proxy?.url ?? '')
                  }
                  onChange={(e) => {
                    setDraft((prev) => ({
                      ...prev,
                      proxy: { mode: 'custom', url: e.target.value },
                    }));
                  }}
                  placeholder={
                    (draft.proxy?.mode ?? 'system') === 'system'
                      ? '未检测到系统代理（可直接输入覆盖）'
                      : 'http://127.0.0.1:7897 或 socks5://127.0.0.1:7897'
                  }
                  className="h-9 flex-1 font-mono text-xs"
                />
                <Button
                  size="sm"
                  variant="secondary"
                  isDisabled={scanningProxy}
                  onPress={async () => {
                    const found = await scanSystemProxy(true);
                    if (found && draft.proxy?.mode === 'custom' && !(draft.proxy?.url ?? '').trim()) {
                      setDraft((prev) => ({
                        ...prev,
                        proxy: { mode: 'custom', url: found },
                      }));
                    }
                  }}
                  className="h-9 shrink-0 [&_svg]:size-3.5"
                >
                  <RefreshCw className={scanningProxy ? 'animate-spin' : undefined} />
                  扫描系统代理
                </Button>
                {proxyDirty && (
                  <Button
                    size="sm"
                    variant="primary"
                    isPending={saving}
                    onPress={() => void commit({ ...settings, proxy: draft.proxy })}
                    className="h-9 shrink-0 [&_svg]:size-3.5"
                  >
                    <Save />
                    保存代理
                  </Button>
                )}
              </div>
            )}
          </div>
        </Card.Content>
      </Card>
    </div>
  );
}
