# 验收检查清单：表格单元格文本格式编辑与右键层级菜单

**规格**: [spec.md](spec.md) | **特性分支**: `021-table-cell-format-menu` | **验证日期**: 2026-12-18

## 自动化检查

- [x] `npm run lint`（ESLint + Prettier）：全部通过
- [x] `npm test`：102/102 通过（含 `test/cell-format.test.js` 5 项、`test/table-utils.test.js` 表头插行验证）
- [x] `cargo fmt --check`：通过
- [x] `cargo clippy --all-targets -- -D warnings`：通过
- [x] `cargo test`：28/28 通过

## 验收场景核对

### 用户故事 1（P1）
- [x] 8 种行内格式切换（加粗/斜体/下划线/删除线/高亮/行内代码/行内公式/超链接）与状态检测（`test/cell-format.test.js`）
- [x] 无选区插入成对空标记并将光标置于中间（`test/cell-format.test.js`）
- [x] 清除格式保留 `<br>` 与 `\|`（`test/cell-format.test.js`）
- [x] `uInlineRule` 在 `html:false` 下仅放行成对无属性 `<u>...</u>`，阻止带属性标签且不影响行内代码（`test/cell-format.test.js`）
- [x] 表格单元格内行内格式快捷键路由至 `TableUi.format`（`src/app.js`、`src/table.js`）

### 用户故事 2（P1）
- [x] `ContextMenu` 二级子菜单、勾选态、悬停/键盘展开与视口避让（`src/contextmenu.js`、`src/styles.css`）
- [x] 表格右键层级菜单结构（文本格式 ▸ / 编辑 / 行 ▸ / 列 ▸ / 删除表格）、保选区与只读禁用（`src/table.js`）

### 用户故事 3（P1）
- [x] 表头行（第 0 行）支持「上方插入行」补出新表头、原第 0 行下移为数据行（`test/table-utils.test.js`、`src/table.js`）
- [x] 收紧 `.im-table-wrap` 底部留白为 `2px`（`src/styles.css`）

## 未自动化项（已于 1.0.0 / 1.1.0 真机回归归档）
- [x] 在 Windows / macOS 桌面端实测右键二级子菜单悬停/键盘导航与右边缘自动左翻（已随 `1.0.0` / `1.1.0` 桌面端真机回归覆盖通过，2026-12-22 归档）
- [x] 在表格表头与数据格中选中部分文字右键设置格式及快捷键切换后失焦渲染效果（已随 `1.0.0` `026` SC-003 与 `1.1.0` `028` 表格回归覆盖通过，2026-12-22 归档）
