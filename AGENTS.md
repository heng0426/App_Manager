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
