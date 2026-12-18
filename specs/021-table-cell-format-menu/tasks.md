# 任务清单：表格单元格文本格式编辑与右键层级菜单

**规格**: [spec.md](spec.md) | **计划**: [plan.md](plan.md) | **特性分支**: `021-table-cell-format-menu`

## 阶段 1：基础纯函数与组件能力

- [x] **T2101** 新建 `src/cell-format.js` 并更新 `src/index.html`：实现 `toggleWrap`、`isWrapped`、`insertLink`、`clearFormat`（FR-2102）
- [x] **T2102** 更新 `src/contextmenu.js` 与 `src/styles.css`：扩展右键菜单支持二级 `children` 子菜单、`checked` 勾选态、悬停/键盘展开与视口边界避让，并收紧 `.im-table-wrap` 底部留白（FR-2101、FR-2107）
- [x] **T2103** 更新 `src/markdown-html.js` 与 `src/render.js`：新增无属性白名单 `uInlineRule` 并在表格 `renderInline` 中注册，保持 `html: false`（FR-2105）
- [x] **T2104** 更新 `src/table-utils.js`：`insertRow` 支持 `at === 0` 在表头上方插入新空表头（FR-2106）

## 阶段 2：表格交互、层级菜单与快捷键接入

- [x] **T2105** 更新 `src/table.js`：实现单元格选区读写与右键保选区、单元格文本格式应用、重构层级右键菜单（文本格式 ▸ / 编辑 / 行 ▸ / 列 ▸ / 删除表格）与只读禁用（FR-2102、FR-2104、FR-2106、FR-2108）
- [x] **T2106** 更新 `src/app.js` 与 `resources/samples/使用指南.md`：在表格单元格内路由行内格式快捷键至 `TableUi.format`，同步更新使用指南（FR-2103）

## 阶段 3：测试与验证

- [x] **T2107** 新建 `test/cell-format.test.js` 并更新 `test/table-utils.test.js`：覆盖全部格式切换、状态检测、清除格式、`uInlineRule` 安全测试及表头上方插行
- **T2108** 运行全量检查（`npm run lint`、`npm test`、`cargo fmt --check`、`cargo clippy --all-targets -- -D warnings`、`cargo test`）并填写 `specs/021-table-cell-format-menu/checklist.md`
- [x] **T2109** 扩展 `src/editor.js`、`src/edit-menu.js`、`src/app.js` 与 `test/edit-menu.test.js`：正文右键菜单按相同层级规范增加「文本格式 ▸」「段落 ▸」「插入 ▸」（FR-2109）
