# 任务清单：Mermaid 图表与块级公式分栏弹窗编辑

**输入**: [spec.md](spec.md)、[plan.md](plan.md)
**格式**: `[ID] [P?] [Story] 描述` —— `[P]` 表示可并行（不同文件、无依赖）。

## 阶段 1：基础设施与设计系统图标
- [x] T001 [P] 在 `src/icons.js` 按设计系统 3.9 节规范补充 `edit`、`maximize`、`restore`、`minus` 极简细线 SVG 图标
- [x] T002 [P] 在 `src/index.html` 新增 `<dialog id="block-editor"></dialog>` 并引入 `src/block-editor.js`
- [x] T003 [P] 在 `src/styles.css` 新增块级悬停操作栏（`.im-block-toolbar`）与分栏模态对话框样式（含 `.expanded` 窗口内最大化、窄窗口上下堆叠、缩放工具栏、深浅双主题与无焦点蓝框）

## 阶段 2：用户故事 1 —— 浏览防误触与悬停操作栏 (P1)
- [x] T004 [US1] 改造 `src/live-preview.js`：`BlockWidget` 始终以整块替换渲染、不响应单击展开，`moveIntoBlock` 排除 `BlockWidget`
- [x] T005 [US1] 在 `src/live-preview.js` 为 `BlockWidget` 增加悬停操作栏（编辑 / 复制源码）与双击触发编辑，只读模式下隐藏编辑按钮并禁用双击弹窗，保持右键菜单兼容

## 阶段 3：用户故事 2 & 3 —— 分栏弹窗编辑、展开恢复与插入衔接 (P1/P2)
- [x] T006 [US2] 新建 `src/block-editor.js`：实现分栏模态框（左源码、右防抖实时预览、Mermaid 缩放与适应窗口、右上角展开/恢复窗口内最大化、`Ctrl+Enter` 确认、纯函数 `buildBlockReplacement` 支持空源码删块）
- [x] T007 [US3] 在 `src/block-editor.js` 实现未保存改动关闭拦截（`Esc` / `×` / 取消 / 点击遮罩二次确认）与新建插入模式空源码取消逻辑
- [x] T008 [US2][US3] 在 `src/editor.js` 与 `src/app.js` 集成 `BlockEditor`：挂载编辑/复制回调、单次可撤销写回并锁定滚动位置、即时渲染下 `math-block` 命令接入弹窗

## 阶段 4：验证与文档
- [x] T009 新增 `test/block-editor.test.js` 覆盖块替换/空块删除逻辑、即时渲染不展开源码与新增图标校验
- [x] T010 运行 `npm run lint`、`npm test` 及 Rust 全量检查（`cargo fmt --check && cargo clippy --all-targets -- -D warnings && cargo test`）
- [x] T011 按 `spec.md` 验收场景整理 `specs/031-block-modal-editor/checklist.md`（同步检查使用指南是否需要更新）

## 依赖
- 阶段 1 完成后并行/顺序推进阶段 2 与阶段 3；T008 依赖 T004–T007；阶段 4 依赖阶段 2 与阶段 3 全部完成。
