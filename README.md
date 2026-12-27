# App Manager

面向 Windows 11 的个人自研桌面软件聚合控制中心，基于 **Tauri v2 + Rust + React 19 + Tailwind CSS v4 + HeroUI v3** 构建（完整保留经典 Liquid Glass 液态玻璃主题并支持设置页一键实时切换），编译产物为独立单文件 `AppManager.exe`。

## 核心特性

- **双界面主题实时切换（HeroUI Precision Console / 经典 Liquid Glass）**：遵循根目录 `DESIGN.md` 规范打造全新 HeroUI v3 现代精密控制台——`216px` 原生感左侧栏 + 实时舰队遥测 Dock、`48px` 顶栏上下文子页签、Windows / Android / 开源软件主从双栏实时检视工作台与 `7:5` 备份控制台，并在设置页支持一键无缝切换回经典液态玻璃主题。

- **同级自研软件自动发现 + 任意本机 `.exe` 纳管**：自动扫描同级开发工作区中的标准 Tauri 桌面项目（如 `Agent_Rules`、`GlaRelay`、`GameSave_Manager`、`Package_Manager`），解析 `tauri.conf.json`、`Cargo.toml`、`.cargo/config.toml`、`package.json` 与 `HengSwDoc` 数据目录；支持手动添加任意本机 `.exe`，并在添加弹窗中快捷探测 `BrimDeck`、`Daozai` 一键导入。
- **零侵入三态监控与窗口唤醒/智能关闭**：实时区分「运行中（前台）/ 后台托盘 / 未运行」，显示 PID、内存占用与运行时长；点击已运行应用直接 Win32 置顶恢复窗口防多开；支持按应用配置静默启动参数（预置 `GlaRelay` `--minimized`、`GameSave_Manager` `--silent`）；关闭时先发 `WM_CLOSE`，托盘常驻软件 2 秒未退自动温和结束进程，右键另提供「仅隐藏窗口」与「强制终止」。
- **托盘常驻与全局快捷键**：关闭主窗默认最小化至系统托盘（设置可切换直接退出），托盘动态菜单支持直接启停/唤醒各软件；支持 `--minimized` 开机静默自启、单实例防多开，以及可自定义全局呼出快捷键（默认 `Alt+Space`，冲突时优雅降级提示）。
- **场景分组与开机自启集中管控**：支持自定义场景分组（可按组设置静默拉起），一键启动或关闭整组软件；集中读写 Windows `HKCU\Software\Microsoft\Windows\CurrentVersion\Run` 自启状态。
- **开发构建联动与防清理独立部署**：自动对比仓库源码改动、产物内嵌版本（`.exe` PE 版本 / Android `output-metadata.json`）与 Git 分支合并记录，智能识别外部编译后执行 `commit → checkout → merge` 造成的 mtime 覆写并自动同步记录、消除「待重编」误报，窗口获焦/唤醒即刻刷新；一键「重编并部署」自动停止占用的旧进程 → 后台执行构建并流式输出实时日志抽屉 → 原子覆盖部署至独立运行目录（默认 `D:\Tools\HengApps\`，与 `D:\Develop\Build` 物理隔离）→ 若构建前在运行则自动重启。
- **Android 管理与多端同源联动**：支持自动发现同级 Android Gradle 项目、ADB 有线/无线真机管理、APK 归档与装机；对同仓库多端应用（如 `Muse_Helm`）自动配对，支持卡片状态互显与一键跳转、双端联启/双端关闭、双端重编部署，以及 Monorepo 分端 Git 脏状态隔离。
- **GitHub 开源软件全生命周期管理**：自动融合 Windows 卸载注册表、`winget` 清单、自定义工具目录（默认 `D:\Tools`，自动排除 `HengApps` 与常见开发工具链）及本地 `.git` 仓识别本机开源软件位置、GitHub 仓库与安装方式（Inno / NSIS / MSI / MSIX / 绿色解压版 / 单文件绿色版），未知目录进入待确认候选区支持按需联网联想 Top 3 仓库或一键忽略；内存动态复用 `gh` CLI 凭据（支持设置页 DPAPI 加密手动 PAT 覆盖）与 ETag 304 零配额缓存，支持 6 小时节流后台检查更新、粘贴 GitHub 链接按「安装器优先」下载安装到 D 盘、便携版自动停进程并保配置原地替换、`winget` 兜底升级、回收站安全卸载、单应用 Pre-release/跳过版本、自定义标签与换机 JSON 清单导入导出，并可一键联动至「Windows 应用 / 场景分组」。
- **轻量服务探活与 `HengSwDoc` 配置总管**：支持本地 TCP 端口探活（自动读取 `GlaRelay` 动态 `bridgePort`）；集中统计 `<Documents>\HengSwDoc\` 各软件配置并支持勾选导出 Zip、恢复前运行进程冲突拦截与恢复前自动保护快照。

## 本地开发与构建

```powershell
# 安装前端依赖（缓存隔离至 D:\Develop\npm\cache）
npm.cmd install

# 运行前端类型校验与打包
npm.cmd run build

# 运行 Rust 单元测试（产物隔离至 D:\Develop\Build\cargo-target\App_Manager）
npm.cmd run test:rust

# 启动桌面端开发模式
npm.cmd run tauri -- dev

# 构建独立单文件 Release（输出至 D:\Develop\Build\cargo-target\App_Manager\release\AppManager.exe）
npm.cmd run tauri -- build --no-bundle
```
