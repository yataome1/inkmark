# 任务清单：快捷键与命令单一来源

**输入**: [spec.md](spec.md)、[plan.md](plan.md)
**格式**: `[ID] [P?] [Story] 描述` —— `[P]` 表示可并行（不同文件、无依赖）。

## 阶段 1：准备（重构前快照，行为不变）

- [x] T2701 合并 `origin/main`（022–026）到 `027-shortcut-registry`，对照合并后的代码复核 plan
- [x] T2702 `src-tauri/src/menu.rs` 拆为纯数据 `spec(os) -> Vec<Node>` 与构建 `realize`，菜单行为不变（plan 要点 5）
- [x] T2703 [US2] 菜单快照测试：`spec(os)` 输出缩进文本，与 `src-tauri/src/snapshots/menu-{macos,windows}.txt` 比较；在重构前生成并提交两份快照
- [x] T2704 [US2] `scripts/command-snapshot.mjs` 生成前端快照 `test/fixtures/command-snapshot.json`（KEYMAP 展开、macOS 例外、快捷键列表、命令面板、右键菜单、文件树、查找选项提示，两平台），在重构前生成并提交；`test/command-snapshot.test.js` 比较

## 阶段 2：用户故事 1 —— 新增命令只改一处 (P1)

- [x] T2705 [US1] 新增 `src/commands.json`（由 `commands.js`、`shortcuts.js`、`KEYMAP`、`MAC` 合并），按菜单分组排列（FR-2701、NFR-2704）
- [x] T2706 [US1] 新增 `src/registry.js`：`load`、`keymap`、`macExceptions`、`shortcutGroups`、`paletteCommands`、`keysOf`、`get`（FR-2703）；检查函数 `validate` 放在 `test/helpers/registry-check.js`，不随包分发
- [x] T2707 [US1] `platform-keys.js` 的 `MAC` 改为 `setMac` 填入；`app.js` 启动时读取 `commands.json`，`KEYMAP` 由登记表生成，按键守卫按 `scope` 判断；查找选项提示取自登记表
- [x] T2708 [US1] 快捷键列表（`about.js`）与命令面板（`app.js`）读登记表；删除 `src/shortcuts.js`、`src/commands.js`，更新 `index.html`
- [x] T2709 [US1] 编辑区右键菜单（`edit-menu.js`）与文件树（`file-tree-ops.js`）的快捷键取自登记表
- [x] T2710 [US1] 新增 `src-tauri/src/registry.rs`（`include_str!` + `serde_json`），`menu.rs` 按 id 取文字与快捷键，删除 `MAC_KEYS`（FR-2702、FR-2706）
- [x] T2711 [US1] SC-001：测试中向临时登记表加一条带快捷键与 macOS 例外的命令，前端派生结果与 Rust 菜单都包含它

## 阶段 3：用户故事 2 —— 最终用户无感知 (P1)

- [x] T2712 [US2] 前端与菜单快照在重构后零差异（NFR-2701）

## 阶段 4：用户故事 3 —— 冲突与遗漏在构建时被拦下 (P2)

- [x] T2713 [US3] `test/registry.test.js`：结构合法、按平台按键不重复、macOS 例外一致且不冲突、系统快捷键、命令已实现、`menu.rs` 引用的 id 都已登记且有 `menu` 的记录都在菜单中、拼音首字母（FR-2705）
- [x] T2714 [US3] SC-003：注入重复按键、未实现命令、冲突的 macOS 例外，校验失败并指出具体条目
- [x] T2715 [US3] SC-004：临时 Git 仓库中两个分支各在不同菜单分组新增一条记录，合并无冲突

## 阶段 5：文档与验证

- [x] T2716 `AGENTS.md` §3 快捷键条款、设计系统中快捷键来源说明（FR-2707）；CHANGELOG `[Unreleased]` 加一条面向贡献者的说明
- [x] T2717 `npm run lint`、`npm test`、`cargo fmt --check`、`cargo clippy --all-targets -- -D warnings`、`cargo test`
- [x] T2718 macOS 冒烟（启动；交互项因无辅助功能权限未做），体积估算；结果记录于 `checklist.md`，真机交互项标“待真机验证”

## 阶段 6：PR #16 审查修复

- [x] T2719 [US3] 检查补充：有快捷键且 scope 不是 menu/editor 的记录必须有 list；editor 记录的按键必须由有 list 的记录列出；补“缺 list 时失败”的测试
- [x] T2720 [US3] `menu.rs` 测试按平台比对 `spec(os)` 的菜单项 id 与登记表（删除 Windows 的 `about` 记录即失败）；AGENTS.md §3 写明由 `cargo test` 检查
- [x] T2721 `tabs.js` 提示与外部修改提示条的 `Mod+S` 改为使用时再取；`setMac` 注释说明载入前不得展开按键；删除无调用方的 `PlatformKeys.keymap`
- [x] T2722 plan 写明登记表读取失败的后果与保证；checklist 写明 P1 真机项随 beta 合并、1.0.0 正式版前补测

## 依赖

- T2702–T2704 必须在 T2705 之前完成并提交（快照取自重构前的代码）。
- T2707–T2710 依赖 T2705、T2706；每一步完成后快照测试（T2703、T2704）必须通过。
- T2712 在 T2708–T2710 完成后确认。T2713–T2715 可与 T2707–T2710 并行编写。
