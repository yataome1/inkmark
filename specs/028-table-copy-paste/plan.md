# 实施计划：表格复制与粘贴（整表、连续行列与网格粘贴）

**分支**: `028-table-copy-paste` | **规格**: [spec.md](spec.md)

## 摘要
在 `TableUtils` 新增纯函数 `sliceSelection`（支持 `all`、`row`、`col`、`rect`）、`pasteGrid`、`buildTableHtml`，在 `PasteTable` 新增 `parseGrid` 识别多格剪贴数据（含 `data-inkmark="table"` 无损来源标记、Excel/WPS HTML 表格与 TSV），在 `TableUi` 接入类 Obsidian 表内跨格矩形框选、工具栏/右键“复制表格”入口（复用 026 的 `clipboardWriteRich` IPC），并在单元格 `paste` 事件中支持多格网格填充与自动扩充行列（一步撤销）。

## 技术上下文
| 项 | 选择 |
|---|---|
| 涉及进程 | 仅前端渲染进程（复用 026 既有 `clipboard_write_rich` Rust IPC） |
| 新增依赖 | 无（零新增 npm/Cargo 依赖，体积增量 < 4KB） |
| 测试方式 | `node --test` 单元测试（`table-utils.test.js`、`paste-table.test.js`）+ Edge 146 端到端 DOM 验证 |

## 宪章检查
| 原则 | 结论 |
|---|---|
| I 规格先行 | ✅ 先完成 `spec.md` 评审，再写 `plan.md` 与 `tasks.md` |
| II 离线 | ✅ 纯本地运行，无网络请求 |
| III Markdown 唯一真相 | ✅ 表格修改与粘贴最终全部写回标准 GFM Markdown |
| IV 不丢数据 | ✅ 网格粘贴与扩充行列通过 `isolateHistory` 一步可撤销 |
| V 安全默认 | ✅ 复用 `PasteTable` 与 `HtmlToMd` 的脚本/危险链接过滤与 `\|` 转义，不新增权限 |
| VI 简单 | ✅ 直接在表格单元格内拖拽跨格框选，无需额外边缘轨道控件，不引入非连续多选或公式计算 |
| VII 轻量 | ✅ 零新增依赖，安装包体积影响可忽略 |

## 变更文件
- `src/table-utils.js` —— 新增 `sliceSelection`、`pasteGrid`、`buildTableHtml` 纯函数（FR-2801..2804）。
- `src/paste-table.js` —— 新增 `parseGrid(html, text)` 解析多格数据与 `data-inkmark="table"` 无损来源标记（FR-2803、FR-2804）。
- `src/table.js` —— 接入表内跨格矩形框选、工具栏与右键“复制表格”、`Ctrl+C`/`⌘C` 复制选区、单元格内多格网格粘贴（FR-2801..2805）。
- `src/editor.js` —— 正文粘贴识别 `data-inkmark="table"` 时无损还原原 Markdown 表格源码（US1-2）。
- `src/styles.css` —— 新增表格矩形选区高亮与外框线样式（浅色/深色主题一致）。
- `resources/samples/使用指南.md` —— 在表格一节补充表格复制与网格粘贴说明。
- `test/table-utils.test.js`、`test/paste-table.test.js` —— 补充 `sliceSelection`、`pasteGrid`、`buildTableHtml`、`parseGrid` 单元测试。

## 设计要点
- **与既有拖拽重排及单格编辑零冲突（US2-2/4）**：既有 `::` 手柄继续负责拖拽调整行/列顺序；在单元格内按下鼠标左键拖动时，若未离开起点单元格保持原生文字选区，一旦移入同表其他单元格则清掉文字选区并进入类 Obsidian 矩形框选（`.im-cell-sel` + 四边外框 `.im-sel-top/bottom/left/right`）；点击单元格打字或按 `Esc` 立即清除选中态。
- **多格式剪贴板（FR-2803）**：复用 `window.inkmark.clipboardWriteRich(html, md)`，HTML 带浅色边框、表头底色、列对齐、行内排版和 `data-inkmark="table"`（不硬编码 `font-size`，使 Excel/Word/WPS/飞书继承各自默认字号）；纯文本为规范 GFM Markdown（Windows 自动 CRLF）。
- **网格粘贴一步撤销（FR-2804）**：单元格 `paste` 事件仅在解析出多行或多列网格（`rows.length > 1 || cols > 1`）时接管并通过 `applyEdit`（`isolateHistory`）一次性替换表格源码；单格或 `Ctrl+Shift+V` 保持原有行为。

## IPC 契约变更
无（完全复用 `specs/026` 的 `clipboard_write_rich`）。

## 风险
- **只读文档复制**：只读模式下单元格 `contentEditable="false"`，仍允许通过工具栏/右键或行/列选择复制，禁止网格粘贴。
