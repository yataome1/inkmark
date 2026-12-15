# 任务清单：设为默认 Markdown 编辑器与专属文件关联图标

**输入**: [spec.md](spec.md)、[plan.md](plan.md)
**格式**: `[ID] [P?] [Story] 描述`

## 阶段 1：专属 Markdown 文件图标（US2）

- [x] T1901 [P] [US2] 新增 `scripts/icon/doc-md.svg` 与 `scripts/icon/doc-md-small.svg`（方案 A：竖版折角白纸 + 品牌蓝 `M↓` 徽章）
- [x] T1902 [US2] 修改 `scripts/icons.mjs` 并运行生成 `src-tauri/icons/doc-md.ico`（6 尺寸）与 `src-tauri/icons/doc-md.icns`
- [x] T1903 [US2] 修改 `src-tauri/build.rs` 将 `doc-md.ico` 以资源 ID 32513 嵌入 Windows 可执行文件（确保主程序图标 ID 32512 位于索引 0）；修改 `src-tauri/installer-hooks.nsh`、`src-tauri/Info.plist` 与 `src-tauri/tauri.conf.json` 关联新文档图标

## 阶段 2：默认编辑器后端与顶部菜单（US1）

- [x] T1904 [US1] 修改 `src-tauri/src/sys/windows.rs`、`src-tauri/src/sys/macos.rs`、`src-tauri/src/sys/mod.rs`：实现零依赖系统关联注册、默认状态检测与打开系统设置页
- [x] T1905 [P] [US1] 修改 `src-tauri/src/menu.rs`：按平台新增“设为默认 Markdown 编辑器…”菜单项
- [x] T1906 [US1] 修改 `src-tauri/src/lib.rs`：注册 `default_editor_status`、`setup_default_editor`、`open_default_apps_settings` 命令

## 阶段 3：前端交互、测试与验证

- [x] T1907 [P] [US1] 修改 `src/platform.js` 暴露默认编辑器 IPC 方法
- [x] T1908 [P] [US1] 新增 `src/default-editor.js`，修改 `src/index.html`、`src/styles.css`、`src/app.js` 实现引导对话框、状态栏反馈与窗口聚焦自动复检
- [x] T1909 [P] 补充 Rust 单元测试（`sys/windows.rs`）与前端单元测试（`test/default-editor.test.js`）
- [x] T1910 运行 `npm run lint`、`npm test`、`cargo fmt --check`、`cargo test`、`cargo clippy`，并在本机实测验证后记录于 `specs/019-default-editor-icon/checklist.md`
