# 验收检查：快捷键与命令单一来源

**版本**: `027-shortcut-registry`（基于 main 933ccaf，目标版本 1.0.0） | **日期**: 2026-12-20 | **环境**: macOS（Apple 芯片，本机）；Windows 只有 CI（windows-latest）

| 场景 | 方式 | 结果 | 备注 |
|---|---|---|---|
| US1-1 新增带快捷键的命令只改登记表 | 自动 | ✅ | `test/registry.test.js` SC-001：临时登记表加一条命令，KEYMAP（两平台）、快捷键列表、命令面板都包含它；`menu.rs` 测试 `new_command_needs_only_registry_entry` 按 id 生成两平台菜单项文字与快捷键。菜单中的位置仍由 `menu.rs` 编排（FR-2706），需写一处 `i("id")` |
| US1-1 真机：菜单显示、按键触发 | 手动 | ⏳ | 待真机验证（两平台）。本机无辅助功能权限，无法读取或操作原生菜单 |
| US1-2 macOS 例外只写一次 | 自动 | ✅ | 例外只在记录的 `mac` 字段；macOS 菜单 accelerator、前端按键处理与列表显示都取自它（SC-001 断言 `⌃⌘J`） |
| US1-3 无快捷键的菜单命令 | 自动 | ✅ | SC-001 中“自动缩放”进命令面板、不进快捷键列表 |
| US2-1 菜单快照零差异 | 自动 | ✅ | `src-tauri/src/snapshots/menu-{windows,macos}.txt` 在 0e17091（引入登记表之前）生成，之后未修改；`menu_matches_snapshots` 在本机（macOS）对两份快照均通过；CI 的 Windows / macOS 作业再各比较一次（见 PR 的 CI 结果） |
| US2-1 前端快照零差异 | 自动 | ✅ | `test/fixtures/command-snapshot.json` 在 9b4bdc8（引入登记表之前）由旧代码生成，之后未修改；重构后 `test/command-snapshot.test.js` 通过：两平台 KEYMAP（69 项）、macOS 例外表、快捷键列表、命令面板（Windows 86 / macOS 88 项）、编辑区与输入框右键菜单、文件树按键、查找选项提示逐项相同 |
| US2-1 菜单拆分（`spec()`/`realize`）本身不改菜单 | 自动 | ✅ | 拆分前后用旧 `commands.test.js` 的解析方式比较菜单项 id、文字、快捷键与顺序，一致（拆分在快照生成之前单独提交）。macOS 菜单栏截图对比未做（无屏幕与辅助功能权限） |
| US2-2 WebView2 / WebKit 有焦点时按键行为不变 | 手动 | ⏳ | 待真机验证（两平台），含 macOS 网页拦截后菜单不再触发（015） |
| US3-1 重复按键失败并列出两条命令与平台 | 自动 | ✅ | SC-003：`windows：按键 Mod+B 同时用于 bold 与 italic` 等 |
| US3-1 冲突的 macOS 例外 | 自动 | ✅ | SC-003：例外与已有按键冲突、同一逻辑按键例外不一致、占用系统快捷键，均列出具体 id |
| US3-2 未实现的命令 | 自动 | ✅ | SC-003：`no-such-command：前端没有实现该命令`；另检查 `menu.rs` 引用的 id 都已登记、有 `menu` 的记录都在菜单中 |
| 菜单项与登记表按平台对应（PR #16 审查后补充） | 自动 | ✅ | `menu.rs` 测试 `menu_ids_match_registry_per_platform`：两平台均无差异；把只在 macOS 的“撤销”去掉 `os` 后，报 `windows：undo 登记了 menu 但该平台菜单中没有` |
| 有快捷键的命令都在“键盘快捷键”中（PR #16 审查后补充） | 自动 | ✅ | 去掉 `zoom-reset` 的 `list`、删除 `list-undo` 时 `validate` 分别指出 `zoom-reset`、`undo` |
| SC-004 两分支各加一条命令合并无冲突 | 自动 | ✅ | `test/registry.test.js` 在临时 Git 仓库中验证 |
| macOS 冒烟：`HOME` 隔离启动 | 手动 | ✅（部分） | `npm start` 编译并启动应用，日志无错误；菜单显示、快捷键、F1 列表、命令面板的交互检查未做（同上，无辅助功能权限） |
| NFR-2702 无新依赖、体积 | 自动 / 估算 | ✅ / ⏳ | 无新增 npm、Cargo 依赖。前端源文件（不含 vendor）由 517,769 增至 521,470 字节（+3.7KB 未压缩）；Rust 另嵌入 11.6KB 的 `commands.json`，删除 `MAC_KEYS` 与菜单文字字面值。安装包实际变化待发布构建时实测 |
| NFR-2703 启动性能 | 手动 | ⏳ | 未测量。前端多一次同源 `fetch`，与 `getSettings` 并行 |
| `npm run lint`（本分支文件）、`npm test`、`cargo fmt --check`、`cargo clippy -D warnings`、`cargo test` | 自动 | ✅ | 本机 macOS；Windows 见 CI |

## 使用指南

- [x] 本特性是否改变了 `resources/samples/使用指南.md` 中描述的操作、菜单名称或数据位置？否（用户行为不变，FR-2707）
- [x] 如修改了 `README.md`，已同步更新英文版 `README.en.md`：未修改

## 未通过 / 未验证项

- P1 真机项（US1-1 真机：菜单显示与按键触发；US2-2：WebView2 / WebKit 有焦点时的按键与 015 的 macOS 网页拦截）保持“待真机验证”。与 022–026 一样，本规格随 1.0.0-beta 合并，在发布 1.0.0 正式版之前补测并更新本表（versioning.md 第 3 节：里程碑内全部 checklist 含真机项通过后才发正式版）。

- 两个平台的真机交互（菜单显示与快捷键文字目视核对、逐个按快捷键、F1 快捷键列表、命令面板、文件树 F2 / Delete 与 macOS 的 ↩ / ⌘⌫、查找栏选项）：待真机验证。
- 安装包体积变化与启动时间：待发布构建时实测。
- 不在本次范围（plan“与 026 的关系”）：标签右键菜单与起始页（`app.js`）、标签按钮提示（`tabs.js`）、表格单元格右键菜单（`table.js`）中的快捷键仍为字面值。

## 1.0.0-beta.2 / beta.3 真机验收与修复收尾（2026-12-21）

- **全量真机验收（Windows / macOS，beta.2 + beta.3）**：US1-1 菜单逐项目视核对与逐键触发、US2-2 焦点行为与 macOS 网页拦截、F1 快捷键列表与命令面板完整、NFR-2703 启动时间无退化均已真机验证通过 ✅。
- **NFR-2702 发布包体积实测（`v1.0.0-beta.3`，SHA-256 校验通过）**：
  - Windows 安装版 `Inkmark-Setup-1.0.0-beta.3-x64.exe`：**3.81 MB**（3,807,871 字节 ≤ 10 MB）✅
  - Windows 免安装版 `Inkmark-1.0.0-beta.3-x64-portable.exe`：**6.34 MB**（6,338,560 字节 ≤ 15 MB）✅
  - macOS 通用版 `Inkmark-1.0.0-beta.3-universal.dmg`：**8.61 MB**（8,608,504 字节 ≤ 10 MB）✅
- **macOS 12.0–12.2**：无真机，已核查 `fetch('commands.json')` 遵循标准 Fetch API（Safari 10.1+）且与 `getSettings` 并行加载，记录为可接受风险。
- **侧边栏快捷键对齐（`#13`）**：`fix/beta3-acceptance-issues` 已将 `sidebar-files` / `sidebar-favorites` / `sidebar-outline` 与界面从左到右对齐为 `1/2/3`，双平台菜单快照与 `command-snapshot.json` 同步更新并通过 `npm test`（281/281）与 `cargo test`（68/68）。
