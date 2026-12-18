# AGENTS.md（App Manager 项目指令）

- **定位**：个人自研 Windows 11 桌面软件聚合控制中心（`App Manager` / `AppManager.exe` / `com.heng.appmanager`）。
- **技术栈**：Tauri v2 + Rust (`stable`) + React 19 + TypeScript + Vite 6 + Tailwind CSS v4 + `src/components/liquid-glass/`（`@ui-sdk/core`, `@ui-sdk/react`）。
- **构建与缓存隔离**（遵守 `D:\Develop\开发环境清单说明.md`）：
  - Rust 编译产物隔离在 `D:/Develop/Build/cargo-target/App_Manager`（`.cargo/config.toml`）。
  - npm 缓存指向 `D:/Develop/npm/cache`（`.npmrc`）。
  - 运行期配置与轻量缓存动态解析 `<Documents>\HengSwDoc\App_Manager\`（`dirs::document_dir()`），严禁硬编码用户名或盘符。
- **常用命令**：
  - 前端校验构建：`npm.cmd run build`
  - Rust 测试：`npm.cmd run test:rust`
  - 开发调试：`npm.cmd run tauri -- dev`
  - 独立单文件打包：`npm.cmd run tauri -- build --no-bundle`
- **Liquid Glass 与 Tailwind v4 界面硬约定**：
  - 所有纵向滚动容器（侧栏、抽屉、主页面列表）必须同时显式声明 `overflow-x-hidden overflow-y-auto`：因为 `overflow-y-auto` 会让 `overflow-x` 隐式变为 `auto`，而 Liquid Glass `<canvas>` 会向四周溢出 `padX`（8–20px），缺少 `overflow-x-hidden` 会导致侧栏或页面可以左右轻微滑动。
  - 抽屉/弹窗等二级浮层容器必须标记 `data-glass-plane=""` 以隔离液态玻璃融合与折射；使用 Tailwind CSS v4 时，`translate-x-*` 编译为独立属性 `translate:` 而非 `transform:`，切勿搭配 `transition-[transform,...]`，位移过渡统一使用 `transform: translate3d(...)` + `transition: transform ...`，且遮罩层必须使用 `absolute inset-0` 全屏铺满。
