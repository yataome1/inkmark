# 任务清单：表格复制与粘贴（整表、连续行列与网格粘贴）

**分支**: `028-table-copy-paste` | **计划**: [plan.md](plan.md)

## 阶段 1：纯函数与多格解析（US1 / US2 / US3）

- [x] T2801 在 `src/table-utils.js` 中实现 `sliceSelection`、`pasteGrid`、`buildTableHtml`（FR-2801..2804）
- [x] T2802 在 `src/paste-table.js` 中实现 `parseGrid(html, text)`（支持 `data-inkmark="table"` 无损来源、Excel/WPS HTML 表格与 TSV，单格返回 `null`，超限保护）（FR-2803、FR-2804）
- [x] T2803 在 `test/table-utils.test.js` 与 `test/paste-table.test.js` 补充单元测试

## 阶段 2：交互、复制与网格粘贴（US1 / US2 / US3）

- [x] T2804 在 `src/table.js` 与 `src/styles.css` 中实现行/列连续拖选、整表选择、工具栏/右键“复制表格”与 `Ctrl+C`/`⌘C` 复制（复用 `writeRichClipboard`）（FR-2801..2803）
- [x] T2805 在 `src/table.js` 实现单元格内多格网格粘贴（自动扩充行列、一步撤销、保留单格与 `Shift` 纯文本粘贴）与 `src/editor.js` 正文无损还原 `data-inkmark="table"`（FR-2804、FR-2805）
- [x] T2806 同步更新 `resources/samples/使用指南.md` 表格一节

## 阶段 3：验证与收尾

- [x] T2807 运行 `npm run lint`、`npm test`、`cargo test` 与 Edge 146 端到端 DOM 验证
- [x] T2808 填写 `specs/028-table-copy-paste/checklist.md` 并合并至 `main`
