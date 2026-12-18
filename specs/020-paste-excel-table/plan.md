# 实施计划：从电子表格粘贴自动转换为 Markdown 表格

**规格**: [spec.md](spec.md) | **特性分支**: `020-paste-excel-table` | **创建日期**: 2026-12-18

## 技术方案概览

本特性纯在前端（原生 JS + CodeMirror 6）与原生菜单文字层实现，不引入任何第三方库、不新增 Rust IPC 命令、不增加安装包体积：

1. **纯函数转换模块 `src/paste-table.js`**（`window.PasteTable`，Node 中可 `require` 供单元测试）：
   - 解析剪贴板 `text/html` 中的顶层 `<table>`（浏览器中使用内置 `DOMParser`，支持在测试中注入解析器或直接测试网格规范化函数）；
   - 跳过隐藏行/列（`display:none` 内联样式、`hidden` 属性、`<col>`/`<colgroup>` 隐藏列、`<style>` 中简单的 `.cls { display: none }` 规则）；
   - 按 `colspan`/`rowspan` 展开合并单元格（值保留在左上角，其余合并格留空，并记录 `merged: true` 标记）；
   - 提取单元格文本：跳过 `<img>`/`<svg>`/`<style>`/`<script>`；`<br>` 与块级子元素转为换行；合法超链接（`http:`/`https:`/`mailto:`）转为 `[text](url)`；HTML 源码排版用的裸换行折为空格；行内换行统一用 `<br>` 连接；管道符 `|` 转义为 `\|`；
   - 自动裁剪首尾全空行与全空列；
   - 尺寸判定：空或 1×1（含单个合并单元格）返回 `single`（按纯文本粘贴）；超过 `500` 行或 `50` 列返回 `too-large`（退回纯文本并提示）；1×N 自动补 1 行空数据行；N×1 与 M×N 直接构造表格；
   - 调用现有 `TableUtils.formatTable`（统一 `align: null` 默认对齐）生成标准 GFM 表格文本。
2. **编辑器粘贴集成与上下文保护（`src/editor.js`、`src/app.js`、`src/edit-menu.js`）**：
   - 在 `src/editor.js` 中统一封装 `pasteClipboard({ html, text, files })` 与 `pastePlain()`（支持一次性 `nextPastePlain` 标记，供 macOS `pasteNative` 无弹窗实现纯文本粘贴）；
   - 上下文检测：若 `view.state.readOnly`，提示只读并拦截；若光标处于 `FencedCode`、`CodeBlock`、`InlineCode`、`MathBlock`、`InlineMath`、`Table` 或 `.im-table` 内，跳过表格转换直接走纯文本粘贴；
   - 插入表格时按前后段落边界自动补空行，并用 `isolated(view, ...)` 包裹为单步撤销；
   - 统一 `Ctrl+V`/`⌘V` 与 `edit-menu.js` 右键「粘贴」的剪贴板判定顺序（优先 `text/html` 表格 / `text/plain`，仅在无文本/表格时才按图片粘贴），修复右键粘贴 Excel 误粘截图的问题；
   - 新增「粘贴为纯文本」（`Mod+Shift+V`），同步接入 `src/app.js` `KEYMAP`、`src/edit-menu.js` 编辑区右键菜单、`src-tauri/src/menu.rs` 编辑菜单与 `src/shortcuts.js` 快捷键列表。
3. **单元格 `<br>` 渲染与 `Shift+Enter` 换行（`src/markdown-html.js`、`src/render.js`、`src/live-preview.js`）**：
   - 在 `src/markdown-html.js` 中新增纯函数行内规则 `brInlineRule`（仅匹配 `/^<br\s*\/?>/i` 并产出 `hardbreak` token，挂载在 `backticks` 规则之后以确保行内代码 `` `<br>` `` 不受影响）；
   - 在 `src/render.js` 的 `renderInline` 中注册 `brInlineRule`，保持 `html: false` 不变，安全放行表格单元格 `<br>` 折行渲染；
   - 在 `src/live-preview.js` 的 `TableWidget` `keydown` 中，当按下 `Shift+Enter`（不含 Ctrl/Meta/Alt）时阻止默认换行并在当前选区位置插入 `<br>` 并提交变更；普通 `Enter` 仍 `preventDefault()`，`Mod+Enter` 继续由 `app.js` 处理插入新行。
4. **文档与使用指南**：
   - 同步更新 `resources/samples/使用指南.md` 中关于表格粘贴、单元格 `Shift+Enter` 换行及 `Ctrl+Shift+V` / `⇧⌘V` 粘贴为纯文本的说明。

## 宪章检查

| 宪章原则 | 检查结果 | 说明 |
|---|---|---|
| I. 规格先行 | 通过 | 已完成 [spec.md](spec.md) 评审并批准，所有改动追溯至 `FR-2001`～`FR-2012`。 |
| II. 本地优先、离线可用 | 通过 | 纯本地 DOMParser 与 JS 处理，零网络请求。 |
| III. 所见即所得，Markdown 为唯一真相 | 通过 | 磁盘仅写入标准 GFM 表格与 `<br>`，不写入私有格式；单元格编辑态仍展示源码标记，失焦后渲染折行。 |
| IV. 不丢数据 | 通过 | 粘贴表格作为单步撤销事务，正文前后不吞字；只读文档拦截修改。 |
| V. 安全默认 | 通过 | `renderInline` 维持 `html: false`，仅白名单放行 `<br>`；超链接经 `validateLink` 过滤禁止 `javascript:` 等危险协议；不新增任何 Tauri capability。 |
| VI. 简单 | 通过 | 不增加配置开关；复用现有 `TableUtils.formatTable` 与状态栏提示；V1 聚焦文本/公式/合并单元格/换行。 |
| VII. 轻量 | 通过 | 零新增第三方依赖，安装包体积增量 ≈ 0（仅数 KB 原生 JS）。 |

## 模块与文件清单

| 文件 | 变更类型 | 职责 |
|---|---|---|
| `src/paste-table.js` | 新增 | 纯函数：HTML 表格提取、隐藏过滤、合并拆分、超链接/换行/管道符处理、空行列裁剪、规模保护、转 GFM 表格 |
| `src/index.html` | 修改 | 引入 `paste-table.js`（位于 `table-utils.js` 之后、`editor.js` 之前） |
| `src/markdown-html.js` | 修改 | 新增并导出纯函数 `brInlineRule` |
| `src/render.js` | 修改 | 在 `renderInline` 中注册 `brInlineRule`（保持 `html: false`） |
| `src/live-preview.js` | 修改 | 表格单元格内 `Shift+Enter` 插入 `<br>` |
| `src/editor.js` | 修改 | 粘贴事件接入 `PasteTable`、光标上下文保护、单步撤销插入表格、`pasteClipboard` 与 `pastePlain` 接口 |
| `src/edit-menu.js` | 修改 | 统一右键「粘贴」判定顺序，新增右键「粘贴为纯文本」菜单项 |
| `src/app.js` | 修改 | `KEYMAP` 与 `COMMANDS` 新增 `paste-plain`（`Mod+Shift+V`），连接状态栏提示与只读提示 |
| `src/shortcuts.js` | 修改 | 补充「粘贴为纯文本 (`Mod+Shift+V`)」与「单元格内换行 (`Shift+Enter`)」 |
| `src-tauri/src/menu.rs` | 修改 | 编辑菜单新增「粘贴为纯文本 (`Mod+Shift+V`)」，随 `tab.has_doc` 启用 |
| `resources/samples/使用指南.md` | 修改 | 补充从电子表格粘贴自动转表格、纯文本粘贴与表格单元格换行说明 |
| `test/paste-table.test.js` | 新增 | 覆盖 M×N / N×1 / 1×N / 1×1、公式值、合并单元格、换行、超链接、管道符、隐藏行列、裁剪、超限与 `brInlineRule` 安全性测试 |
| `test/edit-menu.test.js` | 修改 | 更新编辑区右键菜单项断言（含「粘贴为纯文本」） |

## IPC 契约

本特性**不新增** Tauri IPC 命令，也不修改 `src-tauri/capabilities/` 权限配置。
