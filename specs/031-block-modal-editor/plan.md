# 实施计划：Mermaid 图表与块级公式分栏弹窗编辑

**分支**: `031-block-modal-editor` | **规格**: [spec.md](spec.md)

## 摘要
在即时渲染模式下，将 Mermaid 图表与块级数学公式（`$$...$$`）从“单击/光标经过即在上方原地展开源码”改为“防误触浏览态 + 悬停操作栏（编辑 / 复制源码） + 分栏模态对话框编辑（左源码、右实时渲染预览、支持 Mermaid 缩放与窗口内展开/恢复）”。确认后将改动一次性写入 CodeMirror 文档作为单次可撤销事务，删除空白源码块也支持 `Ctrl+Z` 撤销，整个过程背景正文零跳动。

## 技术上下文
| 项 | 选择 |
|---|---|
| 涉及进程 | 仅前端渲染进程（无需 Rust 后端变更） |
| 新增依赖 | 无（完全复用随包内置的 `Render.renderMermaid`、`Render.renderMath` 与原生 `<dialog>`） |
| 测试方式 | `node --test` 单元测试（块源码拼装/空块删除逻辑、`BlockWidget` 装饰不展开、键盘导航不进入 `BlockWidget`、图标库完整性）+ `npm start` 手动验证 |

## 宪章检查
| 原则 | 结论 |
|---|---|
| I 规格先行 | ✅ 先完成 `spec.md` 评审与批准，再编写 `plan.md` 与 `tasks.md` |
| II 离线 | ✅ 完全离线，不加载外部脚本/样式/字体 |
| III Markdown 唯一真相 | ✅ 仍以纯 Markdown 文本为唯一真相，弹窗确认后写回标准围栏/公式块；源代码模式仍可直接编辑原文 |
| IV 不丢数据 | ✅ 弹窗未保存改动关闭前二次确认；写回/删除为单次原子事务支持一键撤销 |
| V 安全默认 | ✅ 不新增任何 Tauri capability 或网络/文件系统权限 |
| VI 简单 | ✅ 复用现有 `BlockWidget` 与 `<dialog>` 模态框模式，不新增配置项，不改动表格/普通代码块/行内公式等其他元素 |
| VII 轻量 | ✅ 零新增第三方依赖，仅新增少量原生 JS/CSS 与 4 个轻量内联 SVG 图标（< 1KB） |

## 变更文件
- `src/icons.js` —— 按设计系统 3.9 节规范补充 `edit`、`maximize`、`restore`、`minus` 四个极简细线 SVG 图标
- `src/block-editor.js` —— 新增纯原生分栏模态编辑模块（`BlockEditor`）：管理会话状态、左侧源码编辑与防抖预览、右侧 Mermaid/KaTeX 实时渲染、Mermaid 缩放与适应窗口、窗口内展开/恢复、未保存改动二次确认、以及纯函数 `buildBlockReplacement`（供单元测试）
- `src/live-preview.js` —— 改造 `BlockWidget`：始终以 `Decoration.replace` 渲染（不在正文原地展开源码），移除单击落光标展开，增加悬停右上角操作栏（编辑 / 复制源码）与双击触发编辑；`moveIntoBlock` 仅保留 `FrontMatterWidget`，使方向键平滑跨过图表与块级公式；保持 `.im-block.im-mermaid` / `.im-math` 及 `dataset.source` 与右键菜单兼容
- `src/index.html` —— 新增 `<dialog id="block-editor"></dialog>` 并引入 `src/block-editor.js`
- `src/styles.css` —— 新增块级悬停操作栏（`.im-block-toolbar`）与分栏模态框样式（`.block-editor-dialog`、`.expanded` 窗口内最大化、窄窗口上下堆叠、缩放工具栏、深浅双主题语义变量、无突兀焦点蓝框）
- `src/editor.js` & `src/app.js` —— 挂载 `BlockEditor`，连接 `LivePreview` 的编辑/复制回调，并在即时渲染模式下将 `math-block` 插入命令接入分栏弹窗（带默认模板），保证弹窗关闭后写回或删除为单次可撤销事务且保持 `scrollTop` 不跳动
- `test/block-editor.test.js` —— 新增单元测试，覆盖源码替换/空块删除纯逻辑、即时渲染下光标落入/经过 `BlockWidget` 不展开源码、新增图标校验

## 设计要点
1. **防误触浏览态（FR-3101、FR-3102）**
   - `live-preview.js` 的 `blockDeco` 对 `MathBlock` 与 `mermaid` 始终输出 `Decoration.replace({ widget, block: true }).range(from, to)`，不再因 `touches(selection, from, to)` 切回源码。
   - `BlockWidget` DOM 结构保持外层 `.im-block.im-mermaid` / `.im-block.im-math`（含 `dataset.source` 以兼容 `edit-menu.js` 右键菜单），内部增加 `.im-block-body` 承载 SVG/KaTeX 内容，以及绝对定位在右上角的 `.im-block-toolbar`（悬停显现，只读模式下隐藏「编辑」按钮）。
   - 单击卡片不派发光标展开；双击（非只读）或点击「编辑」按钮调用 `onEditBlock({ kind, from, to, source, view })`；点击「复制源码」调用 `onCopyBlock(source, kind)`。
   - `moveIntoBlock` 仅拦截 `FrontMatterWidget`，方向键上下移动自动跨过 `BlockWidget`。
2. **分栏模态框与窗口内最大化（FR-3103、FR-3104、FR-3106、FR-3109）**
   - 复用 Inkmark 模态对话框结构（`.about-frame` / `.about-header` / `.dialog-close`），头部右侧依次为「展开 / 恢复」图标按钮（`.block-editor-expand`，同为 `28×28px` 无边框图标按钮）与 `×` 关闭按钮（`.dialog-close`）。
   - 默认尺寸：`width: min(1040px, calc(100vw - 48px)); height: min(720px, calc(100vh - 64px))`；展开态（`.expanded`）：`width: calc(100vw - 16px); height: calc(100vh - 16px)`（严格不超过 Inkmark 当前窗口，四周留 `8px` 呼吸边距）；每次 `open()` 默认重置为非展开态。
   - 左侧等宽 `<textarea>` 编辑源码（支持 `Tab` 插入 2 空格、`Ctrl+Enter` / `Cmd+Enter` 确认提交）；右侧 180ms 防抖渲染预览。
   - Mermaid 预览提供右下角缩放条（`−` / 百分比 / `+` / `适应`，范围 `25%–250%`），通过 CSS `transform` 或尺寸缩放实现清晰查看；块级公式居中渲染 KaTeX，不显示多余缩放条。
   - 源码全空（`source.trim() === ''`）时，编辑已有块模式在右侧预览区提示“内容为空，点击「完成」将删除该块”；新建插入模式提示“请输入内容”。
   - 关闭拦截：若 `textarea.value !== initialSource`，点击 `×`、`取消`、按 `Esc`（拦截 `dialog` 的 `cancel` 事件）或点击遮罩时弹出轻确认（或内嵌确认条），确认后关闭丢弃；未改动时直接关闭。
3. **一次性原子写回与滚动稳定（FR-3105、FR-3107）**
   - 纯函数 `BlockEditor.buildBlockReplacement({ kind, source, isNew, docText, from, to })`：
     - `isNew === false` 且 `source.trim() === ''`：删除该块及其相邻多余空行（范围 `[from, to]` 及尾随单个换行），返回 `{ from, to, insert: '' }`。
     - `isNew === true` 且 `source.trim() === ''`：返回 `null`（取消写入）。
     - 其他情况：拼装标准 ```` ```mermaid\n...\n``` ```` 或 `$$\n...\n$$` 写回，保留原块外围空行结构。
   - 写回前记录 `view.scrollDOM.scrollTop`，派发单次带 `isolateHistory.of('full')` 的事务（保证单次 `Ctrl+Z` 可撤销），并在微任务/下一帧恢复 `scrollTop`，确保正文零跳动。

## IPC 契约变更
无（纯前端交互变更）。

## 风险
- **Mermaid 语法错误或高频输入导致渲染抖动**：使用 180ms 防抖 + 请求序号（`renderSeq`）丢弃过期异步 SVG 结果；错误时保留清晰错误文案，不影响左侧继续输入。
- **与 `edit-menu.js` 右键菜单兼容**：确保外层容器仍保留 `.im-mermaid` / `.im-math` 类名与 `dataset.source` 属性，且右键点击悬停工具栏外区域仍正常触发图表/公式右键菜单。
- **弹窗打开期间外部快捷键干扰**：利用既有 `<dialog>` + `dialogOpen()` 检查，弹窗打开时自动屏蔽主编辑区全局快捷键与拖放打开。
