# 实施计划：表格单元格文本格式编辑与右键层级菜单

**规格**: [spec.md](spec.md) | **特性分支**: `021-table-cell-format-menu` | **创建日期**: 2026-12-18

## 技术方案概览

全部改动位于前端原生 JS 与 CSS，零新增第三方依赖、零新增 Rust IPC 命令：

1. **纯函数单元格格式模块 `src/cell-format.js`**（`window.CellFormat`，Node 可直接 `require` 单测）：
   - `toggleWrap(text, from, to, open, close = open)`：切换选区（或光标处）包裹标记，处理 `*` 与 `**` 嵌套区分；返回 `{ text, from, to }`。
   - `isWrapped(text, from, to, open, close = open)`：判断当前选区是否已被对应标记包裹（供右键子菜单显示 `✓`）。
   - `insertLink(text, from, to)`：将选区转为 `[选中文字]()`，光标定位在 `()` 内（无选区时 `[]()` 光标在 `[]` 内）。
   - `clearFormat(text, from, to)`：有选区时清除选区内的行内格式标记（`**`、`*`、`~~`、`==`、`` ` ``、`<u>...</u>`、`[text](url)` → `text`），无选区时清除整格；保留 `<br>` 与 `\|`。
2. **通用右键菜单二级子菜单支持（`src/contextmenu.js`、`src/styles.css`）**：
   - `ContextMenu.show(x, y, items)` 支持项属性：`children?: Item[]`、`checked?: boolean`、`shortcut?: string`、`disabled?: boolean`。
   - 渲染父项时右侧显示 `▸`，悬停或按 `→`/`Enter` 在父项旁展开子菜单面板（自动判断左右/上下视口边界避让），按 `←` 返回父菜单，`Esc` 关闭全部菜单；渲染 `checked` 项时在左侧或右侧显示 `✓`。
   - `onOutside` 判定所有已打开的菜单面板集合；`close()` 清理全部面板并恢复原焦点（`preventScroll: true`）。
3. **表格单元格渲染放行 `<u>`/`</u>`（`src/markdown-html.js`、`src/render.js`）**：
   - 在 `src/markdown-html.js` 中新增纯函数 `uInlineRule`（仅匹配精确 `<u>` 与 `</u>`，不接受任何属性，分别产出 `u_open` / `u_close` token；挂载在 `backticks` 之后确保行内代码不受影响）。
   - 在 `src/render.js` 的 `renderInline` 中注册 `uInlineRule`，保持 `html: false`。
4. **表头上方插行（`src/table-utils.js`）**：
   - `insertRow(m, at)` 放宽条件从 `at < 1` 改为 `at < 0 || at > m.rows.length`，支持 `at === 0` 在表头上方插入新空表头（原表头顺移为 `rows[1]` 数据行）。
5. **表格右键层级菜单与快捷键接入（`src/table.js`、`src/live-preview.js`、`src/app.js`、`src/styles.css`）**：
   - 在 `src/table.js` 中实现单元格选区读写辅助（`getCellSelection(td)` / `setCellSelection(td, from, to)`）与 `formatCell(wrap, kind, sel)`（更新 `td.textContent`、恢复选区并派发 `input` 同步到 CodeMirror，单步撤销）。
   - `contextmenu` 事件中：若目标单元格已获焦，保留现有文本选区并快照 `{ from, to }`；若未获焦再调用 `focusCell`。
   - 重构 `menuItems(wrap, sel)` 为层级结构：`文本格式 ▸`、分隔线、剪切/复制/粘贴/粘贴为纯文本/全选、分隔线、`行 ▸`、`列 ▸`、分隔线、`删除表格`；只读文档时禁用全部写操作。
   - 在 `src/app.js` 中放开表格单元格内的行内格式快捷键（`bold`/`italic`/`underline`/`strike`/`inline-code`/`link`），通过 `TableUi.format(cmd)` 路由到当前活动表格单元格；只读时提示只读。
   - 收紧 `.im-table-wrap` 底部留白为 `padding: 8px 0 2px`。

## 宪章检查

| 宪章原则 | 检查结果 | 说明 |
|---|---|---|
| I. 规格先行 | 通过 | 已完成 [spec.md](spec.md) 评审确认，全部实现对应 `FR-2101`～`FR-2108`。 |
| II. 本地优先、离线可用 | 通过 | 纯本地前端实现，零网络请求。 |
| III. 所见即所得，Markdown 为唯一真相 | 通过 | 单元格内直接写入标准 Markdown 行内标记（与正文一致），不引入私有格式。 |
| IV. 不丢数据 | 通过 | 所有单元格格式操作同步写入 CodeMirror 并支持撤销；只读文档拦截修改。 |
| V. 安全默认 | 通过 | `renderInline` 保持 `html: false`，仅白名单精确匹配无属性的 `<u>`/`</u>` 与 `<br>`。 |
| VI. 简单 | 通过 | 复用现有 `ContextMenu` 扩展二级子菜单，不新增配置开关，不加未要求功能。 |
| VII. 轻量 | 通过 | 零新增第三方依赖，体积增量 ≈ 0。 |

## 模块与文件清单

| 文件 | 变更类型 | 职责 |
|---|---|---|
| `src/cell-format.js` | 新增 | 纯函数：单元格行内格式切换、状态检测、链接插入与清除格式 |
| `src/index.html` | 修改 | 引入 `cell-format.js` |
| `src/contextmenu.js` | 修改 | 扩展支持二级 `children` 子菜单、`checked` 勾选态、键盘与视口避让 |
| `src/styles.css` | 修改 | 补充子菜单箭头/勾选样式，收紧 `.im-table-wrap` 底部留白 |
| `src/markdown-html.js` | 修改 | 新增并导出纯函数 `uInlineRule` |
| `src/render.js` | 修改 | 在 `renderInline` 中注册 `uInlineRule` |
| `src/table-utils.js` | 修改 | `insertRow` 支持 `at === 0`（表头上方插入新表头） |
| `src/table.js` | 修改 | 单元格选区保护、文本格式执行、重构层级右键菜单、暴露 `format` 与 `menuItems` |
| `src/app.js` | 修改 | 表格单元格内行内格式快捷键路由至 `TableUi.format` |
| `resources/samples/使用指南.md` | 修改 | 补充表格单元格文本格式编辑与表头插行说明 |
| `test/cell-format.test.js` | 新增 | 单元测试 `CellFormat`、`uInlineRule` 安全性与 `TableUtils.insertRow(m, 0)` |
| `test/table-utils.test.js` | 修改 | 更新 `insertRow` 测试以覆盖表头上方插行行为 |

## IPC 契约

本特性**不新增** Tauri IPC 命令，也不修改 `src-tauri/capabilities/`。
