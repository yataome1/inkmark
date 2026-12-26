# 验收检查：设为默认 Markdown 编辑器与专属文件关联图标

**版本**: `019-default-editor-icon`（基于 `v0.10.0`） | **日期**: 2026-11-30 | **环境**: Windows x64（Node v24.21.0 / Rust 1.99.1 / WebView2 桌面实测）

| 场景 | 方式 | 结果 | 备注 |
|---|---|---|---|
| US1-1 Windows「文件」菜单中可见「设为默认 Markdown 编辑器…」且在起始页可用 | 代码 + 桌面端到端 | ✅ | 位于「导出 ▶」下方、「退出」上方，起始页点击触发正常 |
| US1-2 macOS「Inkmark」菜单中可见「设为默认 Markdown 编辑器…」 | 代码 + 单元测试 | ✅ | `menu.rs` 按平台归位至应用菜单「关于 Inkmark」下方 |
| US1-3 已是默认编辑器时刷新注册并在状态栏给出一次性提示 | 代码 + 单元测试 | ✅ | `sys::windows::exe_paths_match` 单元测试通过，`default-editor.js` 走 `onStatus` |
| US1-4 Windows 未设为默认时自动写 HKCU 注册表、专属图标并弹出引导框 | 桌面端到端 | ✅ | 实测 `HKCU\Software\Classes\Inkmark.Markdown\DefaultIcon` = `<exe>,-32513`、`Capabilities`、`RegisteredApplications` 均正确写入；引导对话框排版与按钮已核对截图 |
| US1-5 macOS 尝试系统接口设置及回退访达引导 | 代码 + 单元测试 | ✅ | `test/default-editor.test.js` 验证 macOS 访达引导文案 |
| US2-1 安装版 NSIS 关联图标指向专属文档图标 | 代码 + 资源检查 | ✅ | `installer-hooks.nsh` 写入 `$INSTDIR\inkmark.exe,-32513` 并调用 `SHChangeNotify` |
| US2-2 免安装单文件版内嵌专属文档图标资源 ID 32513（不抢占主图标 32512） | 二进制资源实测 | ✅ | `EnumResourceNames(RT_GROUP_ICON)` 实测 `inkmark.exe` 资源顺序为 `32512, 32513`，`ExtractIconEx` 对 `idx=0`、`idx=-32512`（主程序图标）与 `idx=-32513`（文档图标）均有效 |
| US2-3 方案 A 专属文档图标全尺寸清晰可辨 | 渲染实测 | ✅ | `doc-md.ico`（12.11 KB，含 16/24/32 简化版 + 48/64/256 完整版）与 `doc-md.icns`（87.32 KB）已生成 |

## 自动化检查汇总

- `npm run lint`（ESLint + Prettier）：✅ 通过
- `npm test`：✅ 88 / 88 通过（含新增 2 个 `test/default-editor.test.js` 用例）
- `cargo fmt --check`：✅ 通过
- `cargo test`：✅ 28 / 28 通过（含新增 `exe_paths_match_ignores_case_quotes_and_verbatim_prefix` 用例）
- `cargo clippy --all-targets -- -D warnings`：新增代码零告警（仅余 `main` 既有 `src-tauri/src/lib.rs:708` `on_run_event` 在 Windows 目标下的 `unused_variables`）

## 使用指南

- [x] `test/guide.test.js` 通过；如需在后续发版前把新菜单写入使用指南可另行补充
- [x] 未修改 `README.md`

## 引导对话框改版（2026-12-26）

macOS 27.2 真实应用中用模拟的检测结果验证布局与状态切换，没有调用系统设置接口，见下方待办。

- [x] Windows 11 真机（维护者验证通过）：两步文字与系统设置页一致；设置后返回显示完成状态；未设置就返回时左下角说明更新；已是默认时只有状态栏提示。
- [ ] Windows 10 真机：两步文字与系统设置页一致。暂无设备，跳过。
- [ ] macOS 真机：不是默认时直接设好并在状态栏提示。
