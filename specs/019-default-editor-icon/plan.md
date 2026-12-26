# 实施计划：设为默认 Markdown 编辑器与专属文件关联图标

**分支**: `019-default-editor-icon`（基于 `main`） | **规格**: [spec.md](spec.md)

## 摘要

1. **专属文档图标（方案 A）**：新增 `scripts/icon/doc-md.svg`（48–256px）与 `scripts/icon/doc-md-small.svg`（16–32px），扩展 `scripts/icons.mjs` 生成 `src-tauri/icons/doc-md.ico`（6 尺寸 PNG 编码）与 `src-tauri/icons/doc-md.icns`。在 `src-tauri/build.rs` 中通过 `tauri_build::WindowsAttributes::append_rc_content` 将 `doc-md.ico` 作为独立图标资源 `ID=32513`（索引 `,-32513`，大于 Tauri 默认主程序图标 ID `32512`，确保主程序与安装程序默认图标保持为 `inkmark.svg`）编进 `inkmark.exe`，使安装版与免安装单文件版均天然自带文档图标；在 `src-tauri/installer-hooks.nsh` 中将 NSIS 关联图标指向 `$INSTDIR\inkmark.exe,-32513` 并刷新图标缓存。macOS 端通过 `tauri.conf.json` 的 `bundle.macOS.files` 将 `doc-md.icns` 随包放入 `Contents/Resources/`，并通过 `src-tauri/Info.plist` 的 `CFBundleDocumentTypes` 将 Markdown 关联图标指向 `doc-md.icns`。
2. **默认编辑器菜单与系统集成**：在 `src-tauri/src/menu.rs` 按平台添加“设为默认 Markdown 编辑器…”（Windows 在「文件」菜单，macOS 在「Inkmark」菜单）。在 `src-tauri/src/sys/windows.rs` 与 `macos.rs` 中零依赖调用系统 API 实现用户级 ProgID/Capabilities 注册、关联状态检测与打开系统默认应用设置页。在前端新增 `src/default-editor.js`（复用 `<dialog>` 样式）并在 `src/app.js` 接入命令与窗口聚焦复检。

## 技术上下文

| 项 | 选择 |
|---|---|
| 涉及进程 | 构建脚本（`scripts/icons.mjs`、`src-tauri/build.rs`）+ Rust 后端 + 前端 |
| 新增依赖 | 无（Rust 仅声明系统 DLL / CoreServices FFI，前端纯原生 JS；图标增量约 12 KB） |
| 测试方式 | Rust 单元测试（`sys/windows.rs` 路径匹配与 ProgID 构造）；前端 `node --test`（`test/default-editor.test.js`、`test/guide.test.js`）；本机实测注册、检测、引导弹窗与打包图标资源验证 |

## 宪章检查

| 原则 | 结论 |
|---|---|
| I 规格先行 | ✅ `spec.md` 已按用户确认方案批准 |
| II 离线 | ✅ 纯几何 SVG 离线生成图标，无网络请求 |
| III Markdown 唯一真相 | ✅ 不改动文档格式 |
| IV 不丢数据 | ✅ 不涉及文档覆盖或关闭 |
| V 安全默认 | ✅ 不扩大 `capabilities/default.json` 权限；Windows 仅写 `HKCU` 当前用户注册表，不越权改写 `UserChoice` |
| VI 简单 | ✅ 零新增依赖；不增加多余配置项 |
| VII 轻量 | ✅ `doc-md.ico` 仅约 12 KB，远低于安装包体积上限 |

## 变更文件

```
scripts/icon/doc-md.svg            新：方案 A 大图版 SVG（48–256px）
scripts/icon/doc-md-small.svg      新：方案 A 小图简化版 SVG（16–32px）
scripts/icons.mjs                  改：同步生成 src-tauri/icons/doc-md.ico 与 doc-md.icns
src-tauri/icons/doc-md.ico         新：6 尺寸 Windows 文档图标
src-tauri/icons/doc-md.icns        新：macOS 文档图标
src-tauri/build.rs                 改：将 doc-md.ico 以资源 ID 32513 嵌入 Windows exe（inkmark.exe,-32513，> 32512 不抢占主程序图标）
src-tauri/installer-hooks.nsh      改：NSIS 安装后将 Software\Classes\Markdown 与 Inkmark.Markdown 图标均指向 inkmark.exe,-32513 并刷新图标缓存
src-tauri/Info.plist               新：macOS 声明 CFBundleDocumentTypes 与 UTImportedTypeDeclarations，将 Markdown 关联图标指向 doc-md.icns
src-tauri/tauri.conf.json          改：macOS 配置 infoPlist 与 bundle.macOS.files 携带 Resources/doc-md.icns
src-tauri/src/sys/mod.rs           改：导出默认编辑器状态、注册/设置与打开系统设置函数
src-tauri/src/sys/windows.rs       改：advapi32 / shlwapi / shell32 FFI 实现 HKCU 注册、AssocQueryStringW 检测与 ms-settings 打开
src-tauri/src/sys/macos.rs         改：CoreServices / CoreFoundation FFI 实现默认 Markdown 应用检测与设置
src-tauri/src/menu.rs              改：Windows「文件」菜单与 macOS「Inkmark」菜单新增“设为默认 Markdown 编辑器…”
src-tauri/src/lib.rs               改：新增 default_editor_status、setup_default_editor、open_default_apps_settings 命令
src/platform.js                    改：暴露对应前端方法
src/default-editor.js              新：默认编辑器引导对话框组件（可测试）
src/index.html / styles.css / app.js 改：挂载 #default-editor 对话框，响应 default-editor 命令与焦点自动复检
scripts/vendor.mjs                 改：复制 doc-md.svg（1.6 KB）供引导对话框显示文档图标
test/default-editor.test.js        新：前端状态与引导文案单元测试
```

## IPC 契约变更

| 命令 | 方向 | 说明 |
|---|---|---|
| `default_editor_status()` → `{ isDefault: bool, platform: "windows" \| "macos" }` | 前端 → 后端 | 检测当前 `.md` 默认程序是否为本 Inkmark 实例 |
| `setup_default_editor()` → `{ isDefault: bool, needsManual: bool, message?: String }` | 前端 → 后端 | Windows 刷新 HKCU 注册表与图标缓存并检测状态；macOS 尝试调用系统 API 设置并返回结果 |
| `open_default_apps_settings()` → `Result<(), String>` | 前端 → 后端 | Windows 打开系统「默认应用」设置页（优先定位到 Inkmark）；macOS 打开系统设置或返回说明 |

## 风险

- **Windows 图标缓存延迟**：更换关联图标后资源管理器可能短暂缓存旧图标，注册与安装钩子均调用 `SHChangeNotify(SHCNE_ASSOCCHANGED, SHCNF_IDLIST, 0, 0)` 强制刷新。
- **Win10 vs Win11 `ms-settings` 参数差异**：优先尝试 `ms-settings:defaultapps?registeredAppUser=Inkmark`，若调用失败则回退 `ms-settings:defaultapps`。
