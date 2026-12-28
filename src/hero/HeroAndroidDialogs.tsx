import { useEffect, useRef, useState } from 'react';
import {
  Check,
  Copy,
  FileArchive,
  FolderCode,
  FolderOpen,
  Loader2,
  PlugZap,
  Smartphone,
  Unplug,
  Usb,
  Wifi,
  X,
} from 'lucide-react';
import {
  Alert,
  Button,
  Chip,
  Input,
  Label,
  Modal,
  ScrollShadow,
  Separator,
  Surface,
  Tabs,
  TextField,
  Tooltip,
} from '@heroui/react';
import { api, pickApkFile, pickFolder } from '@/lib/api';
import { formatBytes, formatTimestamp } from '@/lib/format';
import type {
  AdbDevice,
  AndroidApkMetadata,
  AndroidLogcatSnapshot,
  RecentWifiDevice,
} from '@/types';

// ============================================================================
// 1. Add Android Project / Local APK Modal
// ============================================================================

interface HeroAddAndroidDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onAddProject: (projectDir: string, name: string | null) => Promise<void>;
  onAddApk: (apkPath: string, name: string | null, packageName: string | null) => Promise<void>;
}

export function HeroAddAndroidDialog({
  open,
  onOpenChange,
  onAddProject,
  onAddApk,
}: HeroAddAndroidDialogProps) {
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
        await onAddApk(apkPath.trim(), apkName.trim() || null, apkPackage.trim() || null);
      }
      onOpenChange(false);
    } catch (e) {
      setError(String(e));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal.Backdrop isOpen={open} onOpenChange={(o) => !submitting && onOpenChange(o)} variant="blur">
      <Modal.Container placement="center" scroll="inside">
        <Modal.Dialog className="w-[min(31rem,calc(100vw-2rem))] max-w-none">
          <Modal.CloseTrigger />
          <Modal.Header>
            <Modal.Heading>添加 Android 应用</Modal.Heading>
          </Modal.Header>

          <Modal.Body className="space-y-4">
            <Tabs
              selectedKey={mode}
              onSelectionChange={(k) => {
                if (k === 'project' || k === 'apk') {
                  setMode(k);
                  setError(null);
                }
              }}
              className="w-full"
            >
              <Tabs.ListContainer>
                <Tabs.List aria-label="添加方式" className="w-full p-0.5">
                  <Tabs.Tab id="project" className="h-8 flex-1 gap-1.5 text-xs">
                    <FolderCode className="size-3.5" />
                    Gradle 源码项目
                    <Tabs.Indicator />
                  </Tabs.Tab>
                  <Tabs.Tab id="apk" className="h-8 flex-1 gap-1.5 text-xs">
                    <FileArchive className="size-3.5" />
                    本地 APK 安装包
                    <Tabs.Indicator />
                  </Tabs.Tab>
                </Tabs.List>
              </Tabs.ListContainer>
            </Tabs>

            {mode === 'project' ? (
              <div className="space-y-3">
                <div className="flex items-end gap-2">
                  <TextField fullWidth variant="secondary" value={projectDir} onChange={setProjectDir}>
                    <Label className="text-xs text-muted">项目目录</Label>
                    <Input
                      variant="secondary"
                      placeholder="包含 gradlew.bat 或嵌套子工程的目录"
                      className="h-9 font-mono text-xs"
                    />
                  </TextField>
                  <Button
                    size="sm"
                    variant="secondary"
                    onPress={async () => {
                      const dir = await pickFolder();
                      if (dir) setProjectDir(dir);
                    }}
                    className="h-9 shrink-0 [&_svg]:size-3.5"
                  >
                    <FolderOpen />
                    选择目录
                  </Button>
                </div>

                <TextField fullWidth variant="secondary" value={projectName} onChange={setProjectName}>
                  <Label className="text-xs text-muted">显示名称（留空自动读取 app_name）</Label>
                  <Input variant="secondary" placeholder="可选" className="h-9 text-[13px]" />
                </TextField>
              </div>
            ) : (
              <div className="space-y-3">
                <div className="flex items-end gap-2">
                  <TextField fullWidth variant="secondary" value={apkPath} onChange={setApkPath}>
                    <Label className="text-xs text-muted">APK 文件</Label>
                    <Input variant="secondary" placeholder="选择本地 .apk 文件" className="h-9 font-mono text-xs" />
                  </TextField>
                  <Button
                    size="sm"
                    variant="secondary"
                    isDisabled={inspecting}
                    onPress={() => void handlePickApk()}
                    className="h-9 shrink-0 [&_svg]:size-3.5"
                  >
                    {inspecting ? <Loader2 className="animate-spin" /> : <FolderOpen />}
                    选择 APK
                  </Button>
                </div>

                {apkMeta && (
                  <Alert status="success">
                    <Alert.Indicator />
                    <Alert.Content>
                      <Alert.Description className="font-mono text-xs tabular-nums">
                        aapt2 解析成功
                        {apkMeta.versionName ? ` · v${apkMeta.versionName}` : ''}
                        {apkMeta.versionCode ? ` (${apkMeta.versionCode})` : ''} ·{' '}
                        {formatBytes(apkMeta.sizeBytes)}
                      </Alert.Description>
                    </Alert.Content>
                  </Alert>
                )}

                <div className="grid grid-cols-2 gap-3">
                  <TextField fullWidth variant="secondary" value={apkName} onChange={setApkName}>
                    <Label className="text-xs text-muted">显示名称</Label>
                    <Input variant="secondary" placeholder="自动填充" className="h-9 text-[13px]" />
                  </TextField>
                  <TextField fullWidth variant="secondary" value={apkPackage} onChange={setApkPackage}>
                    <Label className="text-xs text-muted">包名</Label>
                    <Input variant="secondary" placeholder="com.example.app" className="h-9 font-mono text-xs" />
                  </TextField>
                </div>
              </div>
            )}

            {error && (
              <Alert status="danger">
                <Alert.Indicator />
                <Alert.Content>
                  <Alert.Description className="text-xs">{error}</Alert.Description>
                </Alert.Content>
              </Alert>
            )}
          </Modal.Body>

          <Modal.Footer>
            <Button size="sm" variant="secondary" isDisabled={submitting} onPress={() => onOpenChange(false)}>
              取消
            </Button>
            <Button size="sm" variant="primary" isPending={submitting} onPress={() => void handleSubmit()}>
              确认添加
            </Button>
          </Modal.Footer>
        </Modal.Dialog>
      </Modal.Container>
    </Modal.Backdrop>
  );
}

// ============================================================================
// 2. Wireless ADB Modal
// ============================================================================

function deviceLabelOf(dev: { deviceName?: string | null; model?: string | null }): string | null {
  const n = dev.deviceName?.trim();
  if (n) return n;
  const m = dev.model?.trim();
  return m || null;
}

interface HeroWifiAdbDialogProps {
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

export function HeroWifiAdbDialog({
  open,
  devices,
  recentDevices,
  onOpenChange,
  onConnect,
  onPair,
  onDisconnect,
  onEnableUsbWifi,
  onRemoveRecent,
}: HeroWifiAdbDialogProps) {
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

  const visibleRecent = recentDevices.filter(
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
    setEndpoint(visibleRecent[0]?.endpoint ?? '');
  }, [open, visibleRecent]);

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
    <Modal.Backdrop isOpen={open} onOpenChange={(o) => !busy && onOpenChange(o)} variant="blur">
      <Modal.Container placement="center" scroll="inside">
        <Modal.Dialog className="w-[min(31rem,calc(100vw-2rem))] max-w-none">
          <Modal.CloseTrigger />
          <Modal.Header>
            <Modal.Heading>无线 ADB 调试</Modal.Heading>
          </Modal.Header>

          <Modal.Body className="space-y-4">
            <Tabs
              selectedKey={tab}
              onSelectionChange={(k) => {
                if (k === 'connect' || k === 'pair') {
                  setTab(k);
                  setMsg(null);
                }
              }}
              className="w-full"
            >
              <Tabs.ListContainer>
                <Tabs.List aria-label="无线调试模式" className="w-full p-0.5">
                  <Tabs.Tab id="connect" className="h-8 flex-1 gap-1.5 text-xs">
                    <Wifi className="size-3.5" />
                    IP:Port 连接
                    <Tabs.Indicator />
                  </Tabs.Tab>
                  <Tabs.Tab id="pair" className="h-8 flex-1 gap-1.5 text-xs">
                    <PlugZap className="size-3.5" />
                    Android 11+ 配对码
                    <Tabs.Indicator />
                  </Tabs.Tab>
                </Tabs.List>
              </Tabs.ListContainer>
            </Tabs>

            {tab === 'connect' ? (
              <div className="space-y-3.5">
                <div className="flex items-center gap-2">
                  <Input
                    variant="secondary"
                    value={endpoint}
                    onChange={(e) => setEndpoint(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        handleConnectInput();
                      }
                    }}
                    placeholder="例如 192.168.1.100:5555"
                    className="h-9 flex-1 font-mono text-xs"
                  />
                  <Button
                    size="sm"
                    variant="primary"
                    isPending={busy}
                    isDisabled={!endpoint.trim()}
                    onPress={handleConnectInput}
                    className="h-9 shrink-0"
                  >
                    连接
                  </Button>
                </div>

                {visibleRecent.length > 0 && (
                  <div className="space-y-2 pt-1">
                    <div className="flex items-center justify-between text-xs text-muted">
                      <span>最近连接</span>
                      {visibleRecent.length > 1 && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() =>
                            void runAction(async () => {
                              const targets = visibleRecent.map((d) => d.endpoint);
                              await onRemoveRecent(targets);
                              if (targets.some((t) => t.toLowerCase() === endpoint.trim().toLowerCase())) {
                                setEndpoint('');
                              }
                            })
                          }
                          className="cursor-pointer text-xs text-muted transition-colors hover:text-danger"
                        >
                          清空
                        </button>
                      )}
                    </div>
                    <ScrollShadow className="max-h-44 space-y-1.5">
                      {visibleRecent.map((item) => {
                        const label = deviceLabelOf(item);
                        return (
                          <Surface
                            key={item.endpoint}
                            variant="secondary"
                            className="flex items-center gap-2 rounded-xl py-1.5 pr-1.5 pl-3 transition-colors hover:bg-surface-tertiary/75"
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
                              className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 text-left"
                            >
                              <Smartphone className="size-3.5 shrink-0 text-muted" />
                              <div className="flex min-w-0 flex-1 items-baseline gap-2 truncate">
                                {label ? (
                                  <>
                                    <span className="truncate text-xs font-medium text-foreground">{label}</span>
                                    <span className="shrink-0 font-mono text-[11px] text-muted">
                                      {item.endpoint}
                                    </span>
                                  </>
                                ) : (
                                  <span className="truncate font-mono text-xs font-medium text-foreground">
                                    {item.endpoint}
                                  </span>
                                )}
                              </div>
                            </button>
                            <Tooltip>
                              <Button
                                isIconOnly
                                size="sm"
                                variant="ghost"
                                isDisabled={busy}
                                aria-label="移除记录"
                                onPress={() =>
                                  void runAction(async () => {
                                    await onRemoveRecent([item.endpoint]);
                                    if (endpoint.trim().toLowerCase() === item.endpoint.toLowerCase()) {
                                      setEndpoint('');
                                    }
                                  })
                                }
                                className="size-6 min-w-6 text-muted hover:text-danger [&_svg]:size-3.5"
                              >
                                <X />
                              </Button>
                              <Tooltip.Content>移除记录</Tooltip.Content>
                            </Tooltip>
                          </Surface>
                        );
                      })}
                    </ScrollShadow>
                  </div>
                )}

                {usbDevices.length > 0 && (
                  <>
                    <Separator />
                    <div className="space-y-1.5">
                      <div className="text-xs text-muted">USB 一键转 Wi-Fi (5555)</div>
                      <div className="space-y-1.5">
                        {usbDevices.map((d) => {
                          const label = deviceLabelOf(d);
                          return (
                            <Surface
                              key={d.serial}
                              variant="secondary"
                              className="flex items-center justify-between gap-2 rounded-xl px-3 py-2"
                            >
                              <div className="flex min-w-0 items-center gap-2 text-xs">
                                <Usb className="size-3.5 shrink-0 text-accent" />
                                <span className="truncate font-medium text-foreground">{label ?? d.serial}</span>
                                <span className="shrink-0 font-mono text-[11px] text-muted">{d.serial}</span>
                              </div>
                              <Button
                                size="sm"
                                variant="secondary"
                                isDisabled={busy}
                                onPress={() =>
                                  void runAction(async () => {
                                    await onEnableUsbWifi(d.serial);
                                    onOpenChange(false);
                                  })
                                }
                                className="h-7 shrink-0 px-2.5 text-xs"
                              >
                                转无线
                              </Button>
                            </Surface>
                          );
                        })}
                      </div>
                    </div>
                  </>
                )}

                {wifiDevices.length > 0 && (
                  <>
                    <Separator />
                    <div className="space-y-1.5">
                      <div className="text-xs text-muted">已连无线设备</div>
                      <div className="space-y-1.5">
                        {wifiDevices.map((d) => {
                          const label = deviceLabelOf(d);
                          return (
                            <Surface
                              key={d.serial}
                              variant="secondary"
                              className="flex items-center justify-between gap-2 rounded-xl px-3 py-2"
                            >
                              <div className="flex min-w-0 items-center gap-2 text-xs">
                                <Wifi
                                  className={`size-3.5 shrink-0 ${
                                    d.state === 'device' ? 'text-success' : 'text-warning'
                                  }`}
                                />
                                <span className="truncate font-medium text-foreground">{label ?? d.serial}</span>
                                {label && <span className="shrink-0 font-mono text-[11px] text-muted">{d.serial}</span>}
                                {d.state !== 'device' && (
                                  <Chip size="sm" variant="soft" color="warning">
                                    {d.state}
                                  </Chip>
                                )}
                              </div>
                              <Button
                                size="sm"
                                variant="danger-soft"
                                isDisabled={busy}
                                onPress={() => void runAction(() => onDisconnect(d.serial))}
                                className="h-7 shrink-0 px-2.5 text-xs [&_svg]:size-3"
                              >
                                <Unplug />
                                断开
                              </Button>
                            </Surface>
                          );
                        })}
                      </div>
                    </div>
                  </>
                )}
              </div>
            ) : (
              <div className="space-y-3">
                <TextField fullWidth variant="secondary" value={pairEndpoint} onChange={setPairEndpoint}>
                  <Label className="text-xs text-muted">配对 IP 与端口（手机「使用配对码配对设备」）</Label>
                  <Input variant="secondary" placeholder="192.168.1.100:37123" className="h-9 font-mono text-xs" />
                </TextField>
                <TextField fullWidth variant="secondary" value={pairCode} onChange={setPairCode}>
                  <Label className="text-xs text-muted">6 位配对码</Label>
                  <Input
                    variant="secondary"
                    placeholder="123456"
                    className="h-9 font-mono text-sm tracking-[0.18em] tabular-nums"
                  />
                </TextField>
                <Button
                  size="sm"
                  variant="primary"
                  fullWidth
                  isPending={busy}
                  isDisabled={!pairEndpoint.trim() || !pairCode.trim()}
                  onPress={() =>
                    void runAction(async () => {
                      const out = await onPair(pairEndpoint.trim(), pairCode.trim());
                      setMsg({ kind: 'ok', text: `${out}，请切回「IP:Port 连接」输入无线调试主端口` });
                      setTab('connect');
                    })
                  }
                >
                  执行配对
                </Button>
              </div>
            )}

            {msg && (
              <Alert status={msg.kind === 'ok' ? 'success' : 'danger'}>
                <Alert.Indicator />
                <Alert.Content>
                  <Alert.Description className="text-xs">{msg.text}</Alert.Description>
                </Alert.Content>
              </Alert>
            )}
          </Modal.Body>

          <Modal.Footer>
            <Button size="sm" variant="secondary" isDisabled={busy} onPress={() => onOpenChange(false)}>
              关闭
            </Button>
          </Modal.Footer>
        </Modal.Dialog>
      </Modal.Container>
    </Modal.Backdrop>
  );
}

// ============================================================================
// 3. Android Crash Logcat Snapshot Modal
// ============================================================================

interface HeroAndroidCrashLogDialogProps {
  snapshot: AndroidLogcatSnapshot | null;
  appName: string;
  onClose: () => void;
}

export function HeroAndroidCrashLogDialog({
  snapshot,
  appName,
  onClose,
}: HeroAndroidCrashLogDialogProps) {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    if (!snapshot) return;
    try {
      await navigator.clipboard.writeText(snapshot.lines.join('\n'));
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // ignore
    }
  };

  return (
    <Modal.Backdrop isOpen={Boolean(snapshot)} onOpenChange={(o) => !o && onClose()} variant="blur">
      <Modal.Container placement="center" scroll="inside">
        <Modal.Dialog className="w-[min(46rem,calc(100vw-2rem))] max-w-none">
          <Modal.CloseTrigger />
          <Modal.Header>
            <div className="flex items-center justify-between gap-3 pr-7">
              <div className="min-w-0">
                <Modal.Heading className="truncate">崩溃与错误日志 · {appName}</Modal.Heading>
                {snapshot && (
                  <div className="mt-0.5 truncate font-mono text-[11px] text-muted tabular-nums">
                    {snapshot.packageName} · {snapshot.deviceSerial} · {formatTimestamp(snapshot.capturedAt)}
                  </div>
                )}
              </div>
              {snapshot && snapshot.lines.length > 0 && (
                <Button
                  size="sm"
                  variant="secondary"
                  onPress={() => void handleCopy()}
                  className="shrink-0 [&_svg]:size-3.5"
                >
                  {copied ? <Check /> : <Copy />}
                  {copied ? '已复制' : '复制日志'}
                </Button>
              )}
            </div>
          </Modal.Header>

          <Modal.Body>
            <div className="font-mono-code max-h-[55vh] overflow-y-auto rounded-xl border border-border bg-[#0D111A] p-3.5 text-[11.5px] leading-relaxed text-[#D8E1EE] select-text">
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
          </Modal.Body>

          <Modal.Footer>
            <Button size="sm" variant="secondary" onPress={onClose}>
              关闭
            </Button>
          </Modal.Footer>
        </Modal.Dialog>
      </Modal.Container>
    </Modal.Backdrop>
  );
}
