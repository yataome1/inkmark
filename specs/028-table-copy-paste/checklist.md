# 验收检查：表格复制与粘贴（整表、连续行列与网格粘贴）

**版本**: `028-table-copy-paste`（目标版本 1.1.0） | **日期**: 2026-12-21 | **环境**: Windows 11（22631）

## 自动化检查
- [x] `npm run lint`（ESLint + Prettier）：通过
- [x] `npm test`：285/285 通过（新增 `sliceSelection`、`pasteGrid`、`buildTableHtml`、`parseGrid` 单元测试）
- [x] `cargo fmt --check`、`cargo clippy --all-targets -- -D warnings`、`cargo test`：71/71 通过

## 验收场景
| 场景 | 方式 | 结果 | 备注 |
|---|---|---|---|
| US1-1 工具栏与右键“复制表格”及整表选区 `Ctrl+C` | 单元 + Edge + 真机 | ✅ | `TableUi.copyTable` 复用 `clipboardWriteRich` 与状态栏提示；beta.1 真机通过 |
| US1-2 粘回 Inkmark 正文无损还原表格、一步撤销 | 单元 + Edge + 真机 | ✅ | `editor.js` 识别 `data-inkmark="table"` 走 `insertTableBlock` |
| US1-3 粘贴到 Excel / WPS / Word / 飞书 / 邮件保留边框、对齐与正常字号 | 单元 + 真机 | ✅ | `buildTableHtml` 移除硬编码 `font-size`，beta.2 真机验证 Excel / 飞书 / Obsidian 通过 |
| US1-4 粘贴到纯文本编辑器得到规范 GFM（Windows CRLF） | 单元 + Edge | ✅ | 复用 026 `clipboard_write_rich` CRLF 写入 |
| US2-1/2 表内按住鼠标左键跨格拖拽矩形框选并 `Ctrl+C` | 单元 + Edge + 真机 | ✅ | `sliceSelection` 覆盖 `rect`/正逆序区间；beta.2 真机验证 Obsidian 风格框选手感通过 |
| US2-3/4 点击打字/`Esc` 清除选区、单格文字复制不受影响、与 `::` 拖拽重排零冲突 | Edge + 真机 | ✅ | 起点单元格内保持原生文字选区，跨格才切矩形框选，beta.2 真机验证通过 |
| US3-1/2 单元格内粘贴多格数据自动扩充行列并一步撤销 | 单元 + Edge + 真机 | ✅ | `pasteGrid` + `parseGrid` 单测与 Edge 回归覆盖，beta.1 真机验证通过 |
| US3-3/4 单格纯文本与 `Ctrl+Shift+V` 保持原行为 | 单元 + 代码检查 | ✅ | `parseGrid` 对 `1×1` 返回 `single`，`Shift+V` 置 `nextPlainPaste` |

## 使用指南
- [x] 已在 `resources/samples/使用指南.md` “表格”一节补充表格复制、连续行列选择与单元格网格粘贴说明。

## macOS 验证（2026-12-26，macOS 27.2，Apple 芯片）

整表复制、粘回无损、跨格框选、网格粘贴、一步撤销、`⇧⌘V` 通过。粘贴到 Excel、飞书等外部应用未验证，只检查了剪贴板内容。详见 [1.2.x macOS 验证报告](../release-1.2-macos-regression.md)。
