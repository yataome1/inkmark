# 任务清单：从电子表格粘贴自动转换为 Markdown 表格

**规格**: [spec.md](spec.md) | **计划**: [plan.md](plan.md) | **特性分支**: `020-paste-excel-table`

## 阶段 1：核心转换与渲染基础

- [x] **T2001** 新建 `src/paste-table.js`：实现 HTML 表格解析、隐藏行列过滤、合并单元格展开（左上角保留值、其余留空）、超链接/换行/管道符处理、首尾空行列裁剪、500×50 上限保护与 GFM 表格输出（FR-2001～FR-2007）
- [x] **T2002** 更新 `src/index.html` 引入 `paste-table.js`（FR-2001）
- [x] **T2003** 更新 `src/markdown-html.js` 与 `src/render.js`：新增安全白名单 `brInlineRule` 并在表格 `renderInline` 中启用，保持 `html: false`（FR-2005）
- [x] **T2004** 更新 `src/live-preview.js`：表格单元格内支持 `Shift+Enter` 在光标处插入 `<br>` 并提交，保持 `Enter` 拦截与 `Mod+Enter` 插入行不变（FR-2005）

## 阶段 2：编辑器粘贴集成与逃生通道

- [x] **T2005** 更新 `src/editor.js`：接入 `PasteTable`、光标上下文保护（代码块/公式块/已有表格内不转表格）、前后空行处理、单步撤销、只读拦截，以及 `pasteClipboard` / `pastePlain` 接口（FR-2001、FR-2004、FR-2007、FR-2008、FR-2010、FR-2011）
- [x] **T2006** 更新 `src/edit-menu.js`：统一右键「粘贴」判定顺序（先表格/文本、后图片），并新增右键「粘贴为纯文本」菜单项（FR-2009、FR-2010）
- [x] **T2007** 更新 `src/app.js`、`src/shortcuts.js`、`src-tauri/src/menu.rs`：接入 `Mod+Shift+V`「粘贴为纯文本」命令、状态栏提示、快捷键列表（含 `Shift+Enter`）与原生编辑菜单（FR-2009、FR-2011、FR-2012）
- [x] **T2008** 更新 `resources/samples/使用指南.md`：补充电子表格粘贴转表格、纯文本粘贴与表格单元格换行说明

## 阶段 3：测试、检查与发布

- [x] **T2009** 新建 `test/paste-table.test.js` 并更新 `test/edit-menu.test.js`：覆盖全部核心转换规则、边界场景与 `brInlineRule` 安全性
- [x] **T2010** 运行全量检查（`npm run lint`、`npm test`、`cargo fmt --check`、`cargo clippy --all-targets -- -D warnings`、`cargo test`）并填写 `specs/020-paste-excel-table/checklist.md`
- [x] **T2011** 更新 `package.json`、`src-tauri/Cargo.toml`、`src-tauri/Cargo.lock` 与 `CHANGELOG.md` 为 `0.12.0`，提交并合并至 `main`，打 `v0.12.0` 标签推送发布
