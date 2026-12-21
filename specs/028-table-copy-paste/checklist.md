# 验收检查：表格复制与粘贴（整表、连续行列与网格粘贴）

**版本**: `028-table-copy-paste`（目标版本 1.1.0） | **日期**: 2026-12-21 | **环境**: Windows 11（22631）

## 自动化检查
- [x] `npm run lint`（ESLint + Prettier）：通过
- [x] `npm test`：285/285 通过（新增 `sliceSelection`、`pasteGrid`、`buildTableHtml`、`parseGrid` 单元测试）
- [x] `cargo fmt --check`、`cargo clippy --all-targets -- -D warnings`、`cargo test`：70/70 通过

## 验收场景
| 场景 | 方式 | 结果 | 备注 |
|---|---|---|---|
| US1-1 工具栏与右键“复制表格”及整表选区 `Ctrl+C` | 单元 + 待真机 | ✅ / ⏳ | `TableUi.copyTable` 复用 `writeRichClipboard` 与状态栏提示；真机剪贴板交互 ⏳ |
| US1-2 粘回 Inkmark 正文无损还原表格、一步撤销 | 单元 + 代码检查 | ✅ / ⏳ | `editor.js` 识别 `data-inkmark="table"` 走 `insertTableBlock` |
| US1-3 粘贴到 Excel / WPS / Word / 飞书 / 邮件保留边框与对齐 | 单元 + 待真机 | ✅ / ⏳ | `buildTableHtml` 生成浅色内联样式 `<table>`；五大外部应用粘贴 ⏳ |
| US1-4 粘贴到纯文本编辑器得到规范 GFM（Windows CRLF） | 单元 + 待真机 | ✅ / ⏳ | 复用 026 `clipboard_write_rich` CRLF 写入 |
| US2-1/2 鼠标左键沿行/列选择轨道连续拖选多行/多列并 `Ctrl+C` | 单元 + 待真机 | ✅ / ⏳ | `sliceSelection` 覆盖正序/逆序区间；真机拖选手感 ⏳ |
| US2-3/4/5 点击打字/`Esc` 清除选区、单格文字复制不受影响、与 `::` 拖拽重排零冲突 | 代码检查 + 待真机 | ✅ / ⏳ | 选择轨道与 `::` 手柄独立 |
| US3-1/2 单元格内粘贴多格数据自动扩充行列并一步撤销 | 单元 + 待真机 | ✅ / ⏳ | `pasteGrid` + `parseGrid` 单测覆盖，走 `applyEdit`（`isolateHistory`） |
| US3-3/4 单格纯文本与 `Ctrl+Shift+V` 保持原行为 | 单元 + 代码检查 | ✅ | `parseGrid` 对 `1×1` 返回 `single`，`Shift+V` 置 `nextPlainPaste` |

## 使用指南
- [x] 已在 `resources/samples/使用指南.md` “表格”一节补充表格复制、连续行列选择与单元格网格粘贴说明。
