# 验收检查清单：从电子表格粘贴自动转换为 Markdown 表格

**规格**: [spec.md](spec.md) | **特性分支**: `020-paste-excel-table` | **验证日期**: 2026-12-18

## 自动化检查

- [x] `npm run lint`（ESLint + Prettier）：全部通过
- [x] `npm test`：97/97 通过（含 `test/paste-table.test.js` 9 项、`test/edit-menu.test.js` 6 项、`test/shortcuts.test.js` 5 项、`test/guide.test.js` 3 项）
- [x] `cargo fmt --check`：通过
- [x] `cargo clippy --all-targets -- -D warnings`：通过
- [x] `cargo test`：28/28 通过

## 验收场景核对

### 用户故事 1（P1）
- [x] M×N 常规表格（含文字、数字格式、公式显示值）转为对齐 GFM 表格，列统一默认对齐（`test/paste-table.test.js`）
- [x] N×1 单列多行转为 1 列 GFM 表格（`test/paste-table.test.js`）
- [x] 1×N 单行多列自动补 1 行空数据行（`test/paste-table.test.js`）
- [x] 单步撤销（`isolated` 事务包裹）与即时渲染/源代码模式一致（代码审查）

### 用户故事 2（P1）
- [x] 合并单元格按 `colspan`/`rowspan` 拆分、值留左上角、其余留空并触发状态栏提示（`test/paste-table.test.js` + `src/editor.js`）
- [x] 单元格内换行转为 `<br>`，且 `brInlineRule` 在 `html:false` 下仅放行 `<br>`、不影响行内代码、阻止危险 HTML（`test/paste-table.test.js`）
- [x] 表格单元格内 `Shift+Enter` 插入 `<br>`，不影响 `Mod+Enter` 插入新行（`src/live-preview.js` + `src/shortcuts.js`）
- [x] 超链接转换、管道符 `|` 转义、隐藏行列跳过（`test/paste-table.test.js`）

### 用户故事 3（P1）
- [x] 1×1 单格与逻辑 1×1 合并单格不转表格（`test/paste-table.test.js`）
- [x] 代码块/行内代码/公式块/已有表格内不转表格（`src/editor.js` `isPlainPasteContext`）
- [x] `Mod+Shift+V` 与右键「粘贴为纯文本」、快捷键跨平台一致性（`test/shortcuts.test.js`、`test/edit-menu.test.js`）
- [x] 独立图片粘贴与右键「粘贴」顺序统一（`src/edit-menu.js`、`src/editor.js`）

### 用户故事 4（P2）
- [x] 首尾全空行/空列裁剪与 500×50 超限退回纯文本（`test/paste-table.test.js`）
- [x] 单元格内图片/浮动图片在 V1 跳过（`test/paste-table.test.js`）
- [x] 只读文档拦截并提示（`src/editor.js`、`src/app.js`）

## 未自动化项（已于 1.0.0 真机回归归档）
- [x] Windows Excel / WPS 真机复制粘贴（含合并单元格、筛选隐藏行、`Alt+Enter` 换行、`Ctrl+Shift+V` 纯文本粘贴；已随 `1.0.0` 验收 `026` SC-003 粘贴回归覆盖通过，见 [release-1.0.0-acceptance.md](../release-1.0.0-acceptance.md)，2026-12-22 归档）
- [x] macOS Excel / Numbers 真机复制粘贴与 `⇧⌘V` 无权限弹窗验证（已随 `1.0.0` 验收 `026` SC-003 粘贴回归覆盖通过，见 [release-1.0.0-acceptance.md](../release-1.0.0-acceptance.md)，2026-12-22 归档）
