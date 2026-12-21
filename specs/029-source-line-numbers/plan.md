# 实施计划：仅源代码模式显示行号

**分支**: `029-source-line-numbers` | **规格**: [spec.md](spec.md)

## 摘要
利用 `@codemirror/view` 已随 `src/vendor/cm.js` 导出的 `lineNumbers()` 扩展，在 `src/editor.js` 的 `previewFor(isSource)` 中仅当 `isSource === true` 时启用行号槽；并在 `src/styles.css` 中按设计系统配色变量定制浅色/深色主题样式与等比缩放。

## 技术上下文
| 项 | 选择 |
|---|---|
| 涉及进程 | 仅前端渲染进程（`src/editor.js`、`src/styles.css`） |
| 新增依赖 | 无（`scripts/vendor-entry.mjs` 已 `export * from '@codemirror/view'`，安装包体积零增加） |
| 测试方式 | `npm run lint`、`npm test`、Edge 146 端到端 DOM 验证（含 20MB 45 万行文档与缩放） |

## 宪章检查
| 原则 | 结论 |
|---|---|
| I 规格先行 | ✅ 先完成 `spec.md` 评审，再写 `plan.md` 与 `tasks.md` |
| II 离线 | ✅ 纯本地运行，无网络请求 |
| III Markdown 唯一真相 | ✅ 仅视觉装饰，不改动文档内容与导出结果 |
| IV 不丢数据 | ✅ 不涉及文件读写或关闭路径 |
| V 安全默认 | ✅ 不改动 CSP 或 Tauri capability |
| VI 简单 | ✅ 复用 CodeMirror 内置 `lineNumbers()`，不增加冗余配置项 |
| VII 轻量 | ✅ 零新增依赖，体积增量 < 1KB |

## 变更文件
- `src/editor.js` —— 从 `CM` 解构 `lineNumbers`，在 `previewFor(isSource)` 中 `isSource ? [lineNumbers()] : LivePreview.extension({ imageUrl })`（FR-2901、FR-2902）。
- `src/styles.css` —— 为 `#editor .cm-gutters` 与 `.cm-lineNumbers .cm-gutterElement` 配置设计系统变量（`--bg`、`--muted`、`--border`、`--font-mono`）、适当右留白与 `0.85em` 相对字号以随缩放等比变化（FR-2903）。

## 设计要点
- **多标签独立**：`previewFor` 绑定在每个文档独立的 `mode` `Compartment` 中，切换标签或通过 `Ctrl+/` 切换模式时行号自动随模式显隐，互不干扰。
- **折行与大文件**：CodeMirror 内置 `lineNumbers()` 仅按逻辑行编号，自动折行续行自动留空；对 20MB 文档（454,026 行）按视口虚拟渲染，槽宽自适应最大行号位数，不额外阻塞主线程。

## IPC 契约变更
无。

## 风险
- **样式与居中正文协调**：`.cm-gutters` 位于 `.cm-scroller` 左侧贴边，采用与背景同色（`--bg`）加细分隔线（`--border`）与弱化字色（`--muted`），在浅色/深色主题下均不喧宾夺主。
