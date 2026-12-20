# 任务清单：工作区（快速打开、全文搜索、命令面板、文件管理）

**输入**: [spec.md](spec.md)、[plan.md](plan.md)
**格式**: `[ID] [P?] [Story] 描述` —— `[P]` 表示可并行（不同文件、无依赖）。

## 阶段 1：基础设施（Rust 工作区与文件操作）

- [x] T2401 新增 `src-tauri/src/workspace.rs`：根目录状态、`inside` 越界校验（`..`、绝对名称、指向外部的符号链接、根目录本身）、`validate_name`（非法字符、保留名、结尾点与空格、以 `.` 开头、自动补 `.md`、非 Markdown 扩展名）、遍历（跳过隐藏项、`node_modules`、符号链接目录，上限 50000）；Rust 单元测试（NFR-2402、边界情况）
- [x] T2402 [P] 修改 `src-tauri/src/sys/{mod,macos,windows}.rs` 与 `Cargo.toml`：`trash(path)`——macOS `NSFileManager trashItemAtURL`，Windows `SHFileOperationW(FO_DELETE, FOF_ALLOWUNDO|FOF_NOCONFIRMATION|FOF_SILENT|FOF_WANTNUKEWARNING)`；本平台单元测试（NFR-2402）
- [x] T2403 [P] 修改 `src-tauri/src/history.rs`：`rename(root, old, new)` 迁移版本历史（键相同只改索引 `path`；目标已有历史时合并并清理）；单元测试
- [x] T2404 [P] 修改 `src-tauri/src/watcher.rs`：`rename_paths(pairs)`、`forget_under(path)`、`set_dirs(dirs)`、目录签名轮询与 `dir-changed` 事件（两轮稳定、超过 64 个目录降频）；单元测试（FR-2406）
- [x] T2405 在 `workspace.rs` 实现新建、改名（含只改大小写）、移动（拒绝移入自身、目标已存在、跨卷）、删除到回收站，并在同一调用中同步 watcher 与版本历史；`lib.rs` 注册 `workspace_open`、`workspace_files`、`fs_create`、`fs_rename`、`fs_move`、`fs_trash`、`watch_dirs`；`platform.js` 暴露接口与 `onDirChanged`（FR-2404、FR-2405）

## 阶段 2：用户故事 4 —— 文件树管理 (P1)

- [x] T2406 [US4] 新增 `src/file-tree-ops.js`：选中行与键盘（`↑` `↓`、`F2`/macOS `Enter` 重命名、`Delete`/macOS `⌘⌫` 删除）、右键菜单、内联命名框（错误提示）、pointer 拖动移动（FR-2404）
- [x] T2407 [US4] 修改 `src/app.js`：文件树接入操作；`applyMoves`（标签路径与名称、watcher、恢复快照、收藏、最近文件、会话）与删除按 018 处理（FR-2405）；`dir-changed` 局部刷新并保持展开（FR-2406）；`showFolder` 调用 `workspace_open`
- [x] T2408 [P] [US4] 修改 `src/platform-keys.js` 与 `menu.rs` 的 MAC 例外表（`F2`→`Enter`、`Delete`→`Mod+Backspace`），`src/shortcuts.js` 列入“文件树中”的两项（FR-2407）

## 阶段 3：用户故事 1、3 —— 快速打开与命令面板 (P1)

- [x] T2409 [P] [US1/US3] 新增 `src/fuzzy.js`（子序列匹配、打分、高亮区间、拼音首字母）与 `src/pinyin-initials.js`；`test/fuzzy.test.js`
- [x] T2410 [P] [US3] 新增 `src/commands.js`（命令目录）与 `test/commands.test.js`（与 `menu.rs` 名称、快捷键一致，不含菜单外命令，汉字都有拼音首字母）
- [x] T2411 [US1/US3] 新增 `src/palette.js`（纯函数：前缀解析、候选排序；UI：浮层、键盘、高亮）与 `test/palette.test.js`；设计系统新增“3.6 快速面板”（FR-2401、FR-2403）
- [x] T2412 [US1/US3] 修改 `src/app.js`、`menu.rs`、`settings.rs`、`shortcuts.js`、`index.html`、`styles.css`：`quick-open`、`command-palette` 命令与 KEYMAP（`Mod+P`、`Mod+Shift+P`），抽出 `commandAvailable`，`paletteRecent`，菜单项“快速打开…”“命令面板…”（FR-2401、FR-2403、FR-2407）

## 阶段 4：用户故事 2 —— 全文搜索 (P1)

- [x] T2413 [US2] `workspace.rs` 实现 `workspace_search`（Channel 推送、子串预筛、跳过 10MB 以上文件、`skip`、取消）与 `workspace_search_cancel`；单元测试
- [x] T2414 [US2] 从 `origin/025-perf-find` cherry-pick `src/search-query.js`（不另写）
- [x] T2415 [US2] 新增 `src/workspace-search.js`（纯函数：分组、2000 截断、未保存标签替换；UI：搜索页、三开关、进度、取消、点击跳转）与 `test/workspace-search.test.js`；`app.js`、`index.html`、`styles.css`、`menu.rs`、`shortcuts.js` 接入 `search-in-folder`（`Mod+Shift+F`）与侧边栏“搜索”页（FR-2402、FR-2407）

## 阶段 5：文档

- [x] T2416 修改 `resources/samples/使用指南.md`：新增“工作区”一节（FR-2408）
- [x] T2417 修改 `CHANGELOG.md` 的 `[Unreleased]`

## 阶段 6：验证

- [ ] T2418 运行全套检查：`npm run lint`、`npm test`、`cargo fmt --check`、`cargo clippy --all-targets -- -D warnings`、`cargo test`
- [ ] T2419 按 `spec.md` 验收场景在本机 macOS 上验证，按 plan 方法实测 NFR-2401（5000 个文件、50MB），记录于 `checklist.md`；Windows 真机项标注“待真机验证”

## 依赖

- T2405 依赖 T2401–T2404
- T2406、T2407 依赖 T2405；T2408 可并行
- T2411 依赖 T2409、T2410；T2412 依赖 T2411
- T2413 依赖 T2401；T2415 依赖 T2413、T2414、T2411（共用高亮）
- T2416、T2417 依赖功能实现完成
- T2418 依赖 T2401–T2417；T2419 依赖 T2418
