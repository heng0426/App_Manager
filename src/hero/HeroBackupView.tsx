import { useEffect, useState } from 'react';
import { Archive, Download, FolderOpen, RefreshCw, ShieldCheck, Upload } from 'lucide-react';
import { Button, Card, Checkbox, Chip, Separator, Surface, Tooltip } from '@heroui/react';
import { SettingSwitchRow } from '@/hero/HeroShared';
import { api, pickBackupZipOpen, pickBackupZipSave } from '@/lib/api';
import { formatBytes, formatTimestamp } from '@/lib/format';
import type { BackupInspectResult, HengDocSummary } from '@/types';

interface HeroBackupViewProps {
  hengDocRoot: string;
  onNotify: (kind: 'success' | 'error' | 'info', msg: string) => void;
  onOpenPath: (path: string) => void;
  onOpenRestoreDialog: (inspect: BackupInspectResult) => void;
}

export function HeroBackupView({
  hengDocRoot,
  onNotify,
  onOpenPath,
  onOpenRestoreDialog,
}: HeroBackupViewProps) {
  const [docs, setDocs] = useState<HengDocSummary[]>([]);
  const [selected, setSelected] = useState<Record<string, boolean>>({});
  const [includeInternalBackups, setIncludeInternalBackups] = useState(false);
  const [loading, setLoading] = useState(false);
  const [exporting, setExporting] = useState(false);

  const load = async () => {
    setLoading(true);
    try {
      const list = await api.listHengDocs();
      setDocs(list);
      setSelected((prev) => {
        const next: Record<string, boolean> = {};
        for (const item of list) next[item.dirName] = prev[item.dirName] ?? true;
        return next;
      });
    } catch (e) {
      onNotify('error', `读取 HengSwDoc 目录失败: ${String(e)}`);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const selectedNames = docs.filter((d) => selected[d.dirName]).map((d) => d.dirName);
  const selectedFiles = docs
    .filter((d) => selected[d.dirName])
    .reduce((acc, d) => acc + d.fileCount, 0);
  const totalBytes = docs
    .filter((d) => selected[d.dirName])
    .reduce((acc, d) => acc + d.totalBytes, 0);
  const allChecked = docs.length > 0 && selectedNames.length === docs.length;

  const handleExport = async () => {
    if (selectedNames.length === 0) {
      onNotify('info', '请先勾选至少一个配置目录');
      return;
    }
    const now = new Date();
    const pad = (n: number) => String(n).padStart(2, '0');
    const defaultName = `HengSwDoc-backup-${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}.zip`;
    const dest = await pickBackupZipSave(defaultName);
    if (!dest) return;

    setExporting(true);
    try {
      const res = await api.exportHengDocs(selectedNames, includeInternalBackups, dest);
      onNotify(
        'success',
        `已导出 ${res.dirCount} 个软件配置（${res.fileCount} 文件 · ${formatBytes(res.totalBytes)}）`,
      );
    } catch (e) {
      onNotify('error', `导出失败: ${String(e)}`);
    } finally {
      setExporting(false);
    }
  };

  const handlePickRestore = async () => {
    const zipPath = await pickBackupZipOpen();
    if (!zipPath) return;
    try {
      const inspected = await api.inspectHengBackup(zipPath);
      onOpenRestoreDialog(inspected);
    } catch (e) {
      onNotify('error', `解析备份包失败: ${String(e)}`);
    }
  };

  return (
    <div className="grid grid-cols-12 items-start gap-5">
      {/* Left 7 cols: HengSwDoc Directory Checklist */}
      <Card className="col-span-7 p-5">
        <Card.Header className="min-h-8 flex-row items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-2">
            <Card.Title className="truncate text-[15px]">HengSwDoc 目录清单</Card.Title>
            <Chip size="sm" variant="soft" color="default" className="shrink-0 font-mono tabular-nums">
              {docs.length}
            </Chip>
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            {docs.length > 0 && (
              <Button
                size="sm"
                variant="tertiary"
                onPress={() => {
                  const next: Record<string, boolean> = {};
                  for (const d of docs) next[d.dirName] = !allChecked;
                  setSelected(next);
                }}
              >
                {allChecked ? '取消全选' : '全选'}
              </Button>
            )}
            <Tooltip>
              <Button
                isIconOnly
                size="sm"
                variant="secondary"
                isDisabled={loading}
                aria-label="刷新目录列表"
                onPress={() => void load()}
                className="[&_svg]:size-3.5"
              >
                <RefreshCw className={loading ? 'animate-spin' : undefined} />
              </Button>
              <Tooltip.Content>刷新目录</Tooltip.Content>
            </Tooltip>
            <Tooltip>
              <Button
                isIconOnly
                size="sm"
                variant="secondary"
                aria-label="打开 HengSwDoc 根目录"
                onPress={() => onOpenPath(hengDocRoot)}
                className="[&_svg]:size-3.5"
              >
                <FolderOpen />
              </Button>
              <Tooltip.Content>打开根目录</Tooltip.Content>
            </Tooltip>
          </div>
        </Card.Header>

        <Card.Content className="pt-2">
          {docs.length === 0 ? (
            <Surface
              variant="secondary"
              className="flex flex-col items-center justify-center gap-2 rounded-2xl border border-dashed border-border py-12 text-center"
            >
              <Archive className="size-6 text-muted" />
              <div className="text-[13px] font-medium text-foreground">未检测到 HengSwDoc 子目录</div>
            </Surface>
          ) : (
            <div className="divide-y divide-separator">
              {docs.map((doc) => {
                const checked = !!selected[doc.dirName];
                return (
                  <div
                    key={doc.dirName}
                    className="flex items-center justify-between gap-3 py-2.5 first:pt-1 last:pb-0"
                  >
                    <Checkbox
                      isSelected={checked}
                      onChange={(c) => setSelected((prev) => ({ ...prev, [doc.dirName]: c }))}
                      className="min-w-0 flex-1"
                    >
                      <Checkbox.Content className="flex w-full min-w-0 items-center gap-3">
                        <Checkbox.Control className="shrink-0">
                          <Checkbox.Indicator />
                        </Checkbox.Control>
                        <div className="min-w-0 flex-1">
                          <div className="flex h-5.5 min-w-0 items-center gap-2">
                            <span className="truncate text-[13.5px] font-medium text-foreground">
                              {doc.dirName}
                            </span>
                            {doc.appName && (
                              <Chip size="sm" variant="soft" color="accent" className="shrink-0">
                                {doc.appName}
                              </Chip>
                            )}
                          </div>
                          <div className="flex h-4.5 min-w-0 items-center gap-2 text-[11.5px] text-muted tabular-nums">
                            <span className="shrink-0 font-mono">
                              {doc.fileCount} 文件 · {formatBytes(doc.totalBytes)}
                            </span>
                            <span className="truncate font-mono opacity-80">
                              {formatTimestamp(doc.modifiedAt)}
                            </span>
                          </div>
                        </div>
                      </Checkbox.Content>
                    </Checkbox>

                    <Tooltip>
                      <Button
                        isIconOnly
                        size="sm"
                        variant="ghost"
                        aria-label={`打开 ${doc.dirName}`}
                        onPress={() => onOpenPath(doc.fullPath)}
                        className="size-8 shrink-0 text-muted hover:text-foreground [&_svg]:size-3.5"
                      >
                        <FolderOpen />
                      </Button>
                      <Tooltip.Content>打开 {doc.fullPath}</Tooltip.Content>
                    </Tooltip>
                  </div>
                );
              })}
            </div>
          )}
        </Card.Content>
      </Card>

      {/* Right 5 cols: Export & Safe Restore Stations */}
      <div className="col-span-5 space-y-5">
        <Card className="p-5">
          <Card.Header className="min-h-7">
            <Card.Title className="text-[15px]">导出配置包</Card.Title>
          </Card.Header>

          <Card.Content className="space-y-4 pt-2">
            <div className="grid grid-cols-2 gap-2.5">
              <Surface variant="secondary" className="rounded-xl px-3.5 py-2.5">
                <div className="text-[11px] text-muted">已选目录</div>
                <div className="mt-0.5 font-mono text-[18px] font-semibold text-foreground tabular-nums">
                  {selectedNames.length}
                  <span className="ml-1 text-xs font-normal text-muted">/ {docs.length}</span>
                </div>
              </Surface>
              <Surface variant="secondary" className="rounded-xl px-3.5 py-2.5">
                <div className="text-[11px] text-muted">预计体积</div>
                <div className="mt-0.5 truncate font-mono text-[18px] font-semibold text-foreground tabular-nums">
                  {formatBytes(totalBytes)}
                </div>
              </Surface>
            </div>

            <Surface variant="secondary" className="rounded-xl px-3.5 py-2.5">
              <div className="text-[11px] text-muted">根路径（共 {selectedFiles} 个文件）</div>
              <Tooltip>
                <Tooltip.Trigger
                  onClick={() => onOpenPath(hengDocRoot)}
                  className="mt-0.5 block max-w-full cursor-pointer truncate text-left font-mono text-xs text-foreground hover:text-accent"
                >
                  {hengDocRoot}
                </Tooltip.Trigger>
                <Tooltip.Content>{hengDocRoot}</Tooltip.Content>
              </Tooltip>
            </Surface>

            <SettingSwitchRow
              label="包含内部 backups/ 历史快照"
              description="默认跳过应用自身的旧快照，缩小归档体积"
              checked={includeInternalBackups}
              onChange={setIncludeInternalBackups}
            />

            <Button
              size="sm"
              variant="primary"
              fullWidth
              isPending={exporting}
              isDisabled={selectedNames.length === 0}
              onPress={() => void handleExport()}
              className="h-9 [&_svg]:size-3.5"
            >
              <Download />
              {exporting ? '打包中...' : `打包导出 Zip (${selectedNames.length})`}
            </Button>
          </Card.Content>
        </Card>

        <Card className="p-5">
          <Card.Header className="min-h-7">
            <Card.Title className="flex items-center gap-2 text-[15px]">
              <ShieldCheck className="size-4 text-success" />
              安全恢复
            </Card.Title>
          </Card.Header>
          <Card.Content className="space-y-3.5 pt-2">
            <p className="text-xs leading-relaxed text-muted">
              导入历史备份包时会自动检测运行中的冲突应用，并在覆盖前留存保护快照。
            </p>
            <Separator />
            <Button
              size="sm"
              variant="secondary"
              fullWidth
              onPress={() => void handlePickRestore()}
              className="h-9 [&_svg]:size-3.5"
            >
              <Upload />
              选择 .zip 备份包并预览恢复…
            </Button>
          </Card.Content>
        </Card>
      </div>
    </div>
  );
}
