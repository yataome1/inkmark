# 任务清单：仅源代码模式显示行号

**分支**: `029-source-line-numbers` | **计划**: [plan.md](plan.md)

## 阶段 1：核心实现（US1 / US2）

- [x] T2901 在 `src/editor.js` 中解构 `CM.lineNumbers` 并在 `previewFor(isSource)` 仅源代码模式启用（FR-2901、FR-2902）
- [x] T2902 在 `src/styles.css` 中按设计系统配置 `.cm-gutters` 与 `.cm-lineNumbers` 样式（浅色/深色主题、自适应宽度、随缩放同步）（FR-2903）

## 阶段 2：验证与收尾

- [x] T2903 运行 `npm run lint`、`npm test` 及 Edge 146 端到端验证（即时渲染/源码切换、多标签切换、20MB 45 万行行号完整显示与性能复核）
- [x] T2904 填写 `specs/029-source-line-numbers/checklist.md` 并合并至 `main`
