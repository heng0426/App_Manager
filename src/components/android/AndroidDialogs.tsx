import { useEffect, useRef, useState } from 'react';
import {
  Check,
  Copy,
  FileArchive,
  FolderCode,
  Loader2,
  PlugZap,
  Smartphone,
  Unplug,
  Usb,
  Wifi,
  X,
} from 'lucide-react';
import { GlassButton } from '@/components/liquid-glass/glass-button';
import {
  GlassDialog,
  GlassDialogContent,
  GlassDialogFooter,
  GlassDialogTitle,
} from '@/components/liquid-glass/glass-dialog';
import { GlassInput } from '@/components/liquid-glass/glass-input';
import { GlassTabs } from '@/components/liquid-glass/glass-tabs';
import { api, pickApkFile, pickFolder } from '@/lib/api';
import { formatBytes, formatTimestamp } from '@/lib/format';
import type {
  AdbDevice,
  AndroidApkMetadata,
  AndroidLogcatSnapshot,
  RecentWifiDevice,
} from '@/types';

// ===== 1. Add Android Project / APK Dialog =====

interface AddAndroidDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onAddProject: (projectDir: string, name: string | null) => Promise<void>;
  onAddApk: (apkPath: string, name: string | null, packageName: string | null) => Promise<void>;
}

export function AddAndroidDialog({
  open,
  onOpenChange,
  onAddProject,
  onAddApk,
}: AddAndroidDialogProps) {
  const [mode, setMode] = useState<'project' | 'apk'>('project');
  const [projectDir, setProjectDir] = useState('');
  const [projectName, setProjectName] = useState('');

  const [apkPath, setApkPath] = useState('');
  const [apkMeta, setApkMeta] = useState<AndroidApkMetadata | null>(null);
  const [apkName, setApkName] = useState('');
  const [apkPackage, setApkPackage] = useState('');
  const [inspecting, setInspecting] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setError(null);
    setProjectDir('');
    setProjectName('');
    setApkPath('');
    setApkMeta(null);
    setApkName('');
    setApkPackage('');
  }, [open]);

  const handlePickApk = async () => {
    const selected = await pickApkFile();
    if (!selected) return;
    setApkPath(selected);
    setError(null);
    setInspecting(true);
    try {
      const meta = await api.inspectAndroidApk(selected);
      setApkMeta(meta);
      setApkName(meta.appName ?? '');
      setApkPackage(meta.packageName);
    } catch (e) {
      setApkMeta(null);
      setError(`自动解析 APK 失败，可手动填写包名：${String(e)}`);
    } finally {
      setInspecting(false);
    }
  };

  const handleSubmit = async () => {
    setError(null);
    setSubmitting(true);
    try {
      if (mode === 'project') {
        if (!projectDir.trim()) {
          setError('请选择 Android Gradle 项目目录');
          return;
        }
        await onAddProject(projectDir.trim(), projectName.trim() || null);
      } else {
        if (!apkPath.trim()) {
          setError('请选择本地 APK 文件');
          return;
        }
        await onAddApk(
          apkPath.trim(),
          apkName.trim() || null,
          apkPackage.trim() || null,
        );
      }
      onOpenChange(false);
    } catch (e) {
      setError(String(e));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <GlassDialog open={open} onOpenChange={(o) => !submitting && onOpenChange(o)}>
      <GlassDialogContent className="w-[480px] max-w-[92vw]">
        <GlassDialogTitle>添加 Android 应用</GlassDialogTitle>

        <div className="mt-3.5 space-y-3.5 text-[13px]">
          <GlassTabs<'project' | 'apk'>
            aria-label="添加方式"
            size="sm"
            value={mode}
            onValueChange={(v) => {
              setMode(v);
              setError(null);
            }}
            highlightClassName="bg-white dark:bg-[#232A38]"
            options={[
              { value: 'project', label: '本地 Gradle 源码项目', icon: <FolderCode /> },
              { value: 'apk', label: '本地 APK 安装包', icon: <FileArchive /> },
            ]}
          />

          {mode === 'project' ? (
            <div className="space-y-3">
              <label className="block space-y-1">
                <span className="text-[12px] text-[#636C7A] dark:text-[#98A4B8]">项目目录</span>
                <div className="flex gap-2">
                  <GlassInput
                    size="sm"
                    value={projectDir}
                    onValueChange={setProjectDir}
                    placeholder="选择包含 gradlew.bat 或嵌套子工程的目录"
                    className="flex-1 font-mono-code"
                  />
                  <GlassButton
                    size="sm"
                    onClick={async () => {
                      const dir = await pickFolder();
                      if (dir) setProjectDir(dir);
                    }}
                    className="px-3!"
                  >
                    选择目录
                  </GlassButton>
                </div>
              </label>

              <label className="block space-y-1">
                <span className="block text-[12px] text-[#636C7A] dark:text-[#98A4B8]">
                  显示名称（留空自动读取 app_name）
                </span>
                <GlassInput
                  size="sm"
                  value={projectName}
                  onValueChange={setProjectName}
                  placeholder="可选"
                  className="w-full"
                />
              </label>
            </div>
          ) : (
            <div className="space-y-3">
              <label className="block space-y-1">
                <span className="text-[12px] text-[#636C7A] dark:text-[#98A4B8]">APK 文件</span>
                <div className="flex gap-2">
                  <GlassInput
                    size="sm"
                    value={apkPath}
                    onValueChange={setApkPath}
                    placeholder="选择本地 .apk 文件"
                    className="flex-1 font-mono-code"
                  />
                  <GlassButton
                    size="sm"
                    onClick={() => void handlePickApk()}
                    icon={inspecting ? <Loader2 className="animate-spin" /> : undefined}
                    iconPosition="start"
                    className="px-3!"
                  >
                    选择 APK
                  </GlassButton>
                </div>
              </label>

              {apkMeta && (
                <div className="flex flex-wrap items-center gap-2 rounded-xl border border-emerald-500/25 bg-emerald-500/10 px-3 py-2 text-[12px] text-emerald-800 dark:text-emerald-200">
                  <span>aapt2 解析成功</span>
                  {apkMeta.versionName && (
                    <span className="font-mono-code">
                      v{apkMeta.versionName}
                      {apkMeta.versionCode ? ` (${apkMeta.versionCode})` : ''}
                    </span>
                  )}
                  <span className="tabular-nums">{formatBytes(apkMeta.sizeBytes)}</span>
                </div>
              )}

              <div className="grid grid-cols-2 gap-2.5">
                <label className="block space-y-1">
                  <span className="block text-[12px] text-[#636C7A] dark:text-[#98A4B8]">显示名称</span>
                  <GlassInput
                    size="sm"
                    value={apkName}
                    onValueChange={setApkName}
                    placeholder="自动填充"
                    className="w-full"
                  />
                </label>
                <label className="block space-y-1">
                  <span className="block text-[12px] text-[#636C7A] dark:text-[#98A4B8]">包名</span>
                  <GlassInput
                    size="sm"
                    value={apkPackage}
                    onValueChange={setApkPackage}
                    placeholder="com.example.app"
                    className="w-full font-mono-code"
                  />
                </label>
              </div>
            </div>
          )}

          {error && (
            <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-[12px] text-rose-700 dark:text-rose-300">
              {error}
            </div>
          )}
        </div>

        <GlassDialogFooter className="mt-4">
          <GlassButton size="sm" disabled={submitting} onClick={() => onOpenChange(false)}>
            取消
          </GlassButton>
          <GlassButton
            size="sm"
            material="tinted"
            disabled={submitting}
            onClick={() => void handleSubmit()}
            className="bg-[#007AFF] px-4! text-white"
          >
            {submitting ? '添加中…' : '确认添加'}
          </GlassButton>
        </GlassDialogFooter>
      </GlassDialogContent>
    </GlassDialog>
  );
}

// ===== 2. Wireless ADB Dialog =====

function getDeviceLabel(dev: {
  deviceName?: string | null;
  model?: string | null;
}): string | null {
  const name = dev.deviceName?.trim();
  if (name) return name;
  const model = dev.model?.trim();
  if (model) return model;
  return null;
}

interface WifiAdbDialogProps {
  open: boolean;
  devices: AdbDevice[];
  recentDevices: RecentWifiDevice[];
  onOpenChange: (open: boolean) => void;
  onConnect: (endpoint: string) => Promise<void>;
  onPair: (endpoint: string, code: string) => Promise<string>;
  onDisconnect: (endpoint: string) => Promise<void>;
  onEnableUsbWifi: (usbSerial: string) => Promise<void>;
  onRemoveRecent: (endpoints: string[]) => Promise<void>;
}

export function WifiAdbDialog({
  open,
  devices,
  recentDevices,
  onOpenChange,
  onConnect,
  onPair,
  onDisconnect,
  onEnableUsbWifi,
  onRemoveRecent,
}: WifiAdbDialogProps) {
  const [tab, setTab] = useState<'connect' | 'pair'>('connect');
  const [endpoint, setEndpoint] = useState('');
  const [pairEndpoint, setPairEndpoint] = useState('');
  const [pairCode, setPairCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const wasOpenRef = useRef(false);

  const usbDevices = devices.filter((d) => d.transport === 'usb' && d.state === 'device');
  const wifiDevices = devices.filter((d) => d.transport === 'wifi');
  const onlineWifiDevices = wifiDevices.filter((d) => d.state === 'device');

  const visibleRecentDevices = recentDevices.filter(
    (item) =>
      !onlineWifiDevices.some(
        (d) =>
          d.serial.toLowerCase() === item.endpoint.toLowerCase() ||
          (Boolean(item.deviceId) &&
            Boolean(d.hardwareSerial) &&
            d.hardwareSerial!.toLowerCase() === item.deviceId!.toLowerCase()),
      ),
  );

  useEffect(() => {
    const justOpened = open && !wasOpenRef.current;
    wasOpenRef.current = open;
    if (!justOpened) return;
    setMsg(null);
    setEndpoint(visibleRecentDevices[0]?.endpoint ?? '');
  }, [open, visibleRecentDevices]);

  const runAction = async (fn: () => Promise<void>) => {
    setBusy(true);
    setMsg(null);
    try {
      await fn();
    } catch (e) {
      setMsg({ kind: 'err', text: String(e) });
    } finally {
      setBusy(false);
    }
  };

  const handleConnectInput = () => {
    if (busy || !endpoint.trim()) return;
    void runAction(async () => {
      await onConnect(endpoint.trim());
      onOpenChange(false);
    });
  };

  return (
    <GlassDialog open={open} onOpenChange={(o) => !busy && onOpenChange(o)}>
      <GlassDialogContent className="w-[480px] max-w-[92vw]">
        <GlassDialogTitle>无线 ADB 调试</GlassDialogTitle>

        <div className="mt-3.5 space-y-3.5 text-[13px]">
          <GlassTabs<'connect' | 'pair'>
            aria-label="无线调试模式"
            size="sm"
            value={tab}
            onValueChange={(v) => {
              setTab(v);
              setMsg(null);
            }}
            highlightClassName="bg-white dark:bg-[#232A38]"
            options={[
              { value: 'connect', label: 'IP:Port 连接', icon: <Wifi /> },
              { value: 'pair', label: 'Android 11+ 配对码', icon: <PlugZap /> },
            ]}
          />

          {tab === 'connect' ? (
            <div className="space-y-3">
              <div className="flex gap-2">
                <GlassInput
                  size="sm"
                  value={endpoint}
                  onValueChange={setEndpoint}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      handleConnectInput();
                    }
                  }}
                  placeholder="例如 192.168.1.100:5555"
                  className="flex-1 font-mono-code"
                />
                <GlassButton
                  size="sm"
                  material="tinted"
                  disabled={busy || !endpoint.trim()}
                  onClick={handleConnectInput}
                  className="bg-[#007AFF] px-4! text-white"
                >
                  {busy ? '连接中…' : '连接'}
                </GlassButton>
              </div>

              {visibleRecentDevices.length > 0 && (
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <div className="text-[11px] font-medium text-[#6E7787]">最近连接</div>
                    {visibleRecentDevices.length > 1 && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() =>
                          void runAction(async () => {
                            const targets = visibleRecentDevices.map((d) => d.endpoint);
                            await onRemoveRecent(targets);
                            if (
                              targets.some(
                                (t) => t.toLowerCase() === endpoint.trim().toLowerCase(),
                              )
                            ) {
                              setEndpoint('');
                            }
                          })
                        }
                        className="cursor-pointer text-[11px] text-[#7D8796] transition hover:text-rose-600 disabled:cursor-not-allowed disabled:opacity-40 dark:hover:text-rose-400"
                      >
                        清空
                      </button>
                    )}
                  </div>
                  <div className="max-h-44 space-y-1.5 overflow-x-hidden overflow-y-auto">
                    {visibleRecentDevices.map((item) => {
                      const label = getDeviceLabel(item);
                      const showSubModel = Boolean(
                        item.deviceName?.trim() &&
                          item.model?.trim() &&
                          item.deviceName.trim() !== item.model.trim(),
                      );
                      return (
                        <div
                          key={item.endpoint}
                          className="flex items-center gap-1.5 rounded-xl border border-black/[0.07] bg-white/60 py-1.5 pr-1.5 pl-3 transition hover:border-[#007AFF]/35 dark:border-white/[0.08] dark:bg-white/[0.04] dark:hover:border-[#0A84FF]/40"
                        >
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => {
                              setEndpoint(item.endpoint);
                              void runAction(async () => {
                                await onConnect(item.endpoint);
                                onOpenChange(false);
                              });
                            }}
                            data-tooltip={
                              showSubModel
                                ? `点击连接 · ${item.model} (${item.endpoint})`
                                : `点击连接 ${item.endpoint}`
                            }
                            className="group flex min-w-0 flex-1 cursor-pointer items-center gap-2 text-left disabled:cursor-not-allowed disabled:opacity-50"
                          >
                            <Smartphone className="h-3.5 w-3.5 shrink-0 text-[#7D8796] transition group-hover:text-[#007AFF]" />
                            <div className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-2 gap-y-0.5">
                              {label ? (
                                <>
                                  <span className="truncate text-[12px] font-medium transition group-hover:text-[#007AFF]">
                                    {label}
                                  </span>
                                  <span className="font-mono-code text-[11px] text-[#7D8796] dark:text-[#8E9AB0]">
                                    {item.endpoint}
                                  </span>
                                </>
                              ) : (
                                <span className="font-mono-code text-[12px] font-medium transition group-hover:text-[#007AFF]">
                                  {item.endpoint}
                                </span>
                              )}
                            </div>
                          </button>
                          <button
                            type="button"
                            disabled={busy}
                            aria-label={`移除 ${label ?? item.endpoint}`}
                            data-tooltip="移除记录"
                            onClick={() =>
                              void runAction(async () => {
                                await onRemoveRecent([item.endpoint]);
                                if (
                                  endpoint.trim().toLowerCase() === item.endpoint.toLowerCase()
                                ) {
                                  setEndpoint('');
                                }
                              })
                            }
                            className="flex h-6 w-6 shrink-0 cursor-pointer items-center justify-center rounded-full text-[#8B95A5] transition hover:bg-rose-500/12 hover:text-rose-600 disabled:cursor-not-allowed disabled:opacity-40 dark:hover:bg-rose-500/20 dark:hover:text-rose-400"
                          >
                            <X className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {usbDevices.length > 0 && (
                <div className="space-y-1.5 border-t border-black/[0.06] pt-3 dark:border-white/[0.07]">
                  <div className="text-[11px] font-medium text-[#6E7787]">USB 一键转 Wi-Fi (5555)</div>
                  <div className="space-y-1.5">
                    {usbDevices.map((d) => {
                      const label = getDeviceLabel(d);
                      return (
                        <div
                          key={d.serial}
                          className="flex items-center justify-between gap-2 rounded-xl border border-black/[0.07] bg-white/60 px-3 py-2 dark:border-white/[0.08] dark:bg-white/[0.04]"
                        >
                          <div className="flex min-w-0 items-center gap-2 text-[12px]">
                            <Usb className="h-3.5 w-3.5 shrink-0 text-[#007AFF]" />
                            <span className="truncate font-medium">{label ?? d.serial}</span>
                            <span className="font-mono-code text-[11px] text-[#7D8796]">
                              {d.serial}
                            </span>
                          </div>
                          <GlassButton
                            size="sm"
                            disabled={busy}
                            onClick={() =>
                              void runAction(async () => {
                                await onEnableUsbWifi(d.serial);
                                onOpenChange(false);
                              })
                            }
                            className="shrink-0 px-3!"
                          >
                            转无线
                          </GlassButton>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {wifiDevices.length > 0 && (
                <div className="space-y-1.5 border-t border-black/[0.06] pt-3 dark:border-white/[0.07]">
                  <div className="text-[11px] font-medium text-[#6E7787]">已连无线设备</div>
                  <div className="space-y-1.5">
                    {wifiDevices.map((d) => {
                      const label = getDeviceLabel(d);
                      return (
                        <div
                          key={d.serial}
                          className="flex items-center justify-between gap-2 rounded-xl border border-black/[0.07] bg-white/60 px-3 py-2 dark:border-white/[0.08] dark:bg-white/[0.04]"
                        >
                          <div className="flex min-w-0 items-center gap-2 text-[12px]">
                            <Wifi
                              className={`h-3.5 w-3.5 shrink-0 ${
                                d.state === 'device' ? 'text-emerald-500' : 'text-amber-500'
                              }`}
                            />
                            <div className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-0.5">
                              {label && <span className="truncate font-medium">{label}</span>}
                              <span
                                className={`font-mono-code ${
                                  label ? 'text-[11px] text-[#7D8796] dark:text-[#8E9AB0]' : ''
                                }`}
                              >
                                {d.serial}
                              </span>
                              {d.state !== 'device' && (
                                <span className="rounded bg-amber-500/20 px-1 text-[10px] text-amber-700 dark:text-amber-300">
                                  {d.state}
                                </span>
                              )}
                            </div>
                          </div>
                          <GlassButton
                            size="sm"
                            disabled={busy}
                            onClick={() => void runAction(() => onDisconnect(d.serial))}
                            icon={<Unplug />}
                            iconPosition="start"
                            className="shrink-0 px-2.5! text-rose-600 dark:text-rose-400"
                          >
                            断开
                          </GlassButton>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          ) : (
            <div className="space-y-3">
              <label className="block space-y-1">
                <span className="block text-[12px] text-[#636C7A] dark:text-[#98A4B8]">
                  配对 IP 与端口（手机「使用配对码配对设备」）
                </span>
                <GlassInput
                  size="sm"
                  value={pairEndpoint}
                  onValueChange={setPairEndpoint}
                  placeholder="192.168.1.100:37123"
                  className="w-full font-mono-code"
                />
              </label>
              <label className="block space-y-1">
                <span className="block text-[12px] text-[#636C7A] dark:text-[#98A4B8]">6 位配对码</span>
                <GlassInput
                  size="sm"
                  value={pairCode}
                  onValueChange={setPairCode}
                  placeholder="123456"
                  className="w-full font-mono-code"
                />
              </label>
              <GlassButton
                size="sm"
                material="tinted"
                disabled={busy || !pairEndpoint.trim() || !pairCode.trim()}
                onClick={() =>
                  void runAction(async () => {
                    const out = await onPair(pairEndpoint.trim(), pairCode.trim());
                    setMsg({ kind: 'ok', text: `${out}，请切回「IP:Port 连接」输入无线调试主端口` });
                    setTab('connect');
                  })
                }
                className="w-full bg-[#007AFF] text-white"
              >
                {busy ? '配对中…' : '执行配对'}
              </GlassButton>
            </div>
          )}

          {msg && (
            <div
              className={`rounded-xl border px-3 py-2 text-[12px] ${
                msg.kind === 'ok'
                  ? 'border-emerald-500/30 bg-emerald-500/12 text-emerald-700 dark:text-emerald-300'
                  : 'border-rose-500/30 bg-rose-500/10 text-rose-700 dark:text-rose-300'
              }`}
            >
              {msg.text}
            </div>
          )}
        </div>

        <GlassDialogFooter className="mt-4">
          <GlassButton size="sm" disabled={busy} onClick={() => onOpenChange(false)}>
            关闭
          </GlassButton>
        </GlassDialogFooter>
      </GlassDialogContent>
    </GlassDialog>
  );
}

// ===== 3. Crash Logcat Snapshot Dialog =====

interface AndroidCrashLogDialogProps {
  snapshot: AndroidLogcatSnapshot | null;
  appName: string;
  onClose: () => void;
}

export function AndroidCrashLogDialog({
  snapshot,
  appName,
  onClose,
}: AndroidCrashLogDialogProps) {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    if (!snapshot) return;
    try {
      await navigator.clipboard.writeText(snapshot.lines.join('\n'));
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // ignore clipboard errors
    }
  };

  return (
    <GlassDialog open={Boolean(snapshot)} onOpenChange={(o) => !o && onClose()}>
      <GlassDialogContent className="w-[720px] max-w-[94vw]">
        <div className="flex items-center justify-between gap-2">
          <div>
            <GlassDialogTitle>最近崩溃与错误日志 · {appName}</GlassDialogTitle>
            {snapshot && (
              <div className="mt-0.5 font-mono-code text-[11px] text-[#7D8796]">
                {snapshot.packageName} · {snapshot.deviceSerial} · {formatTimestamp(snapshot.capturedAt)}
              </div>
            )}
          </div>
          {snapshot && snapshot.lines.length > 0 && (
            <GlassButton
              size="sm"
              onClick={() => void handleCopy()}
              icon={copied ? <Check /> : <Copy />}
              iconPosition="start"
              className="px-3!"
            >
              {copied ? '已复制' : '复制日志'}
            </GlassButton>
          )}
        </div>

        <div className="font-mono-code mt-3 max-h-[55vh] overflow-y-auto rounded-2xl border border-black/[0.09] bg-[#0E131F] p-3.5 text-[11.5px] leading-relaxed text-[#D8E1EE] dark:border-white/[0.1]">
          {!snapshot || snapshot.lines.length === 0 ? (
            <div className="py-10 text-center text-[#8B97AA]">
              未在最近缓冲中发现该应用的 Error / FATAL 日志
            </div>
          ) : (
            snapshot.lines.map((line, idx) => (
              <div
                key={idx}
                className={`break-all whitespace-pre-wrap ${
                  line.includes('FATAL') || line.includes('AndroidRuntime')
                    ? 'text-rose-400'
                    : line.includes(' E/') || line.includes(' E ')
                      ? 'text-amber-300'
                      : ''
                }`}
              >
                {line}
              </div>
            ))
          )}
        </div>

        <GlassDialogFooter className="mt-4">
          <GlassButton size="sm" onClick={onClose}>
            关闭
          </GlassButton>
        </GlassDialogFooter>
      </GlassDialogContent>
    </GlassDialog>
  );
}
