# 验收检查：工作区（快速打开、全文搜索、命令面板、文件管理）

**版本**: `024-workspace`（基于 main 合并 022/023 之后） | **日期**: 2026-12-20 | **环境**: macOS 27.2（Apple Silicon）；Windows 未实测

**说明**：

- **单元**：`npm test`（186 项）与 `cargo test`（54 项，macOS）全部通过。
- **浏览器验证**：把 `src/` 原样加载到内置浏览器（Chromium 内核），用内存文件系统模拟 Tauri 后端（只在本地使用，不提交），用真实的键盘和鼠标操作前端。这能验证界面、键盘、焦点、标签与设置的联动，但不经过真实的 IPC，也不是应用实际使用的 WebKit / WebView2。
- **待真机验证**：需要真实窗口、真实文件系统事件或 Windows 的项目。本机自动化无法向 Inkmark 窗口发送按键，`tauri dev` 中的交互没有实测。
- Rust 端的文件操作（越界、名称校验、新建不覆盖、只改大小写的改名、移动限制、回收站、目录监测、版本历史迁移）由单元测试在真实文件系统上覆盖。macOS 的 `trashItemAtURL` 在测试中真实执行，测试结束后清理废纸篓中的测试文件。

| 场景 | 方式 | 结果 | 备注 |
|---|---|---|---|
| US1-1 `⌘P` 出现输入框，列出最近 / 已打开文件，焦点在输入框 | 浏览器验证 | ✅ | 无输入时列出已打开的标签与最近文件 |
| US1-2 模糊匹配、高亮、文件名 + 相对路径、最近与已打开优先 | 单元 + 浏览器验证 | ✅ | `palette.test.js`、`fuzzy.test.js`；`api` 命中 `docs/api.md`，文件名高亮 |
| US1-3 `↑` `↓` + `Enter` 打开或切换到已有标签 | 单元 + 浏览器验证 | ✅ | |
| US1-4 `Esc` 关闭，焦点回到编辑区 | 浏览器验证 | ✅ | 关闭后焦点在 `.cm-content` |
| US1-5 无工作区时列出最近、收藏与已打开标签 | 浏览器验证 | ✅ | 未打开文件夹时可用，空列表显示“没有最近打开的文件” |
| US1-6 `#` 前缀列出当前文档标题并跳转 | 单元 + 浏览器验证 | ✅ | `#读` 列出“读书笔记 H1” |
| US2-1 `⇧⌘F` 切换到搜索页，单行选中文字自动填入 | 浏览器验证 | ✅ | 选中 `npm` 后打开，搜索框内容为 `npm` 且有焦点 |
| US2-2 结果按文件分组（文件名、次数、行号、高亮），逐步出现，可取消 | 单元 + 浏览器验证 | ✅ | `workspace_search` 后台线程 + Channel 推送，前端 8ms 分片；`search_prefilters_skips_and_cancels` 覆盖取消；`done` 先于搜索 id 到达、id 返回前按 Esc 两种时序由 `workspace-search.test.js` 覆盖（审查意见 4） |
| US2-3 三个开关；正则有误时提示且不搜索 | 单元 + 浏览器验证 | ✅ | 与 025 共用 `search-query.js`；全词 + 区分大小写把 7 处缩为 5 处；`foo(` 提示“正则表达式有误” |
| US2-4 点击结果打开文件、滚动并选中命中文字 | 浏览器验证 | ✅ | 已打开和未打开的文件都验证过，选区为 `foo` |
| US2-5 未保存的标签按编辑区内容搜索 | 单元 + 浏览器验证 | ✅ | 已删除但标签中仍有未保存内容的文件，按编辑区内容出现在结果中 |
| US2-6 超过 2000 处截断并提示 | 单元 + 浏览器验证 | ✅ | 5000 个文件搜 `lorem`：“结果过多，已截断，请缩小范围（显示前 2000 处）” |
| US3-1 `⇧⌘P` 列出全部命令、所属菜单、本平台快捷键 | 单元 + 浏览器验证 | ✅ | `commands.test.js` 解析 `menu.rs`，逐项核对 id、名称、两个平台的快捷键 |
| US3-2 拼音首字母、最近使用优先 | 单元 + 浏览器验证 | ✅ | `>dzj` → 打字机模式；执行后排在第一位 |
| US3-3 执行效果与菜单相同；不可用命令置灰、不可执行 | 浏览器验证 | ✅ | 执行“打字机模式”后状态栏显示“打字机”；没有关闭过的标签时，“重新打开关闭的标签”置灰，按 `Enter` 无反应 |
| US3-4 快速打开中输入 `>` 切换为命令 | 浏览器验证 | ✅ | |
| US4-1 新建文件 / 文件夹，自动加 `.md`，新文件在标签中打开，`Esc` 取消 | 单元 + 浏览器验证 | ✅ | 输入“新笔记”创建 `新笔记.md` 并打开；`create_never_overwrites` |
| US4-2 重命名（macOS `Enter`、右键），已打开标签路径与名称更新，未保存修改保留 | 单元 + 浏览器验证 | ✅ | 对有未保存修改的 `reading.md` 改名：标签、窗口标题、会话路径都更新，修改仍在；`renames_including_case_only` |
| US4-3 拖动移动，已打开标签路径更新 | 单元 + 浏览器验证 | ✅ | 拖到 `docs` 后标签与会话中的路径为 `/ws/docs/新笔记.md`；`moves_but_not_into_itself_or_onto_existing` |
| US4-4 删除确认后移到废纸篓，已打开标签提示已删除且内容保留 | 单元 + 浏览器验证 | ✅ / ⏳ | 确认框文字为“该文件将移到废纸篓，可从废纸篓中恢复。”；标签显示“文件已在外部删除或移动”，内容保留。macOS 真实移到废纸篓由 `sys::macos` 测试覆盖；**Windows 回收站待真机验证**（CI 只测路径编码与参数校验） |
| US4-5 重名、非法字符、空名称在名称框下提示 | 单元 + 浏览器验证 | ✅ | `validates_names`；输入 `a:b` 显示红色提示，`Esc` 后焦点回到文件树 |
| US4-6 右键还有“在访达中显示”“复制路径”“复制相对路径” | 浏览器验证 | ✅ | Windows 的“在资源管理器中显示”文字由平台判断，待真机验证 |
| US4-7 外部增删改名 1 秒内刷新，展开状态保持 | 单元 + 浏览器验证 | ✅ / ⏳ | `reports_dir_changes_after_two_stable_polls`（350ms 轮询，两次稳定后约 700ms 发出）；模拟 `dir-changed` 后新文件出现，`notes` 保持展开。真实应用中由访达操作触发的刷新待真机验证 |
| 边界：跳过 `.` 开头与 `node_modules`，只列 Markdown | 单元 + 浏览器验证 | ✅ | `walks_markdown_skipping_hidden_modules_and_links` |
| 边界：不跟随符号链接 | 单元 | ✅ | 同上 |
| 边界：越界、目标已存在时拒绝 | 单元 | ✅ | `rejects_paths_outside_and_the_root_itself`、`moves_but_not_into_itself_or_onto_existing` |
| 边界：正在改名的文件被外部删除时取消改名 | 代码检查 | ⏳ | `refreshDir` 中处理；未构造该时序 |
| 边界：只改大小写的改名 | 单元 | ✅ / ⏳ | macOS（APFS 不区分大小写）上 `renames_including_case_only` 通过；Windows 待真机验证 |
| 边界：内置文档不出现在快速打开与搜索中 | 代码检查 | ✅ | 候选来自工作区遍历、已打开标签（排除内置文档，`!t.bundled`）、最近文件和收藏；内置文档在程序数据目录，不在工作区内 |
| 边界：改名、移动后版本历史、恢复快照、收藏、最近文件、会话标签跟随 | 单元 + 浏览器验证 | ✅ | `history::rename_moves_merges_and_keeps_case_only_key`；会话路径在浏览器验证中确认；`watcher::rename_paths_keeps_watching_without_false_delete` |
| 边界：无工作区时搜索页显示“先打开文件夹”和按钮 | 浏览器验证 | ✅ | |
| FR-2407 快捷键在 KEYMAP、菜单、F1 列表一致，两个平台无冲突 | 单元 + 检查 | ✅ | `commands.test.js` 与 `platform-keys` 测试；冲突分析见 plan 设计要点 7 |
| NFR-2401 快速打开 100ms 内更新 | 实测 | ✅ | 见下文 |
| NFR-2401 搜索 50MB 在 3 秒内完成 | 实测（分段） | ✅ / ⏳ | 见下文；真实 IPC 下的端到端耗时待真机验证 |
| NFR-2402 文件操作只在 Rust 端执行并限于工作区 | 单元 + 检查 | ✅ | 所有 `fs_*` 命令先经过 `Root::item` / `Root::dir`；`capabilities/default.json` 未改动 |
| NFR-2402 工作区外指向工作区内的符号链接不能被改名、移动、删除（审查意见 1） | 单元（macOS） | ✅ | `rejects_paths_outside_and_the_root_itself`：`/outside/into -> /ws/sub` 的 `item`、`dir`、`rename`、`move_to`、`trash` 均被拒绝，链接保持不变 |
| NFR-2402 工作区根目录只能是用户选择过的文件夹（审查意见 2） | 单元 + 待真机验证 | ✅ / ⏳ | `roots_are_limited_to_chosen_folders`；`workspace_open` 拒绝其他目录。“打开文件夹…”改由 Rust 的 `pick_folder` 显示对话框，在真实应用中选择文件夹、重启后恢复、从收藏打开文件夹待真机验证 |
| 搜索预筛不漏掉前端会命中的文件（审查意见 3） | 单元 | ✅ | `prefilter_never_drops_what_js_case_folding_would_match`：`ΟΔΟΣ` 搜 `σ`、`ſ` 搜 `s`、开尔文符号搜 `K` |
| 改名、移动不覆盖已有项，无竞态（审查意见 5） | 单元 | ✅ / ⏳ | macOS `rename_new_never_overwrites`（`renamex_np(RENAME_EXCL)`）、`moves_but_not_into_itself_or_onto_existing`；Windows `move_paths_and_no_overwrite`（`MoveFileExW` 不带替换标志）在 CI 中运行，网络盘与长路径待真机验证 |
| `Ctrl+Shift+F` 与微软拼音简繁切换键冲突（审查意见 6） | 真机 + 浏览器验证 | ❌ → 已修复 / ⏳ | 1.0.0 真机验收（Windows，beta.2）：开启微软拼音时按下无反应。Windows 主快捷键改为 `Ctrl+Shift+4`，`Ctrl+Shift+F` 保留为第二快捷键；macOS `⇧⌘F` 不变，另加 `⌃⌘4`。浏览器验证 `⇧⌘F`、`⌃⌘4` 打开搜索页；Windows 映射由命令快照与菜单快照检查，`Ctrl+Shift+4` 待 beta.3 真机复测 |
| 搜索要按 Enter 才开始，未提示（1.0.0 真机验收） | 浏览器验证 | ✅ / ⏳ | 搜索框占位文字改为“输入后按 Enter 搜索”；输入后未按 Enter 时下方提示“按 Enter 开始搜索”，按 Enter 后换成搜索状态，改回已搜索的文字时恢复结果计数；待 beta.3 真机复测 |
| NFR-2403 零新增依赖 | 检查 | ✅ | 只给 `objc2-foundation` 增加 `NSFileManager`、`NSError` 两个 feature；安装包体积由 CI 检查 |

## NFR-2401 性能实测

方法按 plan：生成 5000 个 Markdown 文件、50 个子目录、总量约 50MB 的工作区（每个约 10KB 中英混合正文，每 50 个文件含一处 `needle`）。机器：Apple Silicon Mac。

| 项目 | 方法 | 结果 |
|---|---|---|
| Rust 遍历（`workspace::files`） | 临时 `#[ignore]` 测试（未提交），release 构建，两轮 | 5000 个文件 28–31ms |
| Rust 搜索，命中少（`needle`，预筛后 100 个文件） | 同上，含每个事件的 JSON 序列化 | 约 0.32s，回传 1.0MB |
| Rust 搜索，全部命中（`lorem`，非正则） | 同上 | 0.33–0.36s，回传 48.9MB 正文（JSON 50.1MB） |
| Rust 搜索，正则（不预筛，全部回传） | 同上 | 0.25–0.27s，回传 48.9MB |
| 前端匹配 50MB（`matchContent`） | Node 23，`search-query.js` 编译条件 | 普通 / 全词 / 正则 3–4ms；`lorem` 每文件 2000 处上限 50ms |
| 快速打开排序（`rankFiles`，5000 项） | Node，每次按键 20 次取平均 | 9–23ms |
| 快速打开端到端（输入 → 列表 DOM 更新并强制布局） | 内置浏览器，5005 个文件，每个查询 5 次 | 中位数 10–23ms，最大 24ms |

**结论**：快速打开远低于 100ms。搜索的读取、预筛和序列化合计不到 0.4s，前端匹配不到 0.1s。

**限制**：Channel 把约 50MB 正文传给 WebView 的耗时只能在真实应用中测量，尤其是 Windows 的 WebView2，因此标为待真机验证。若超出 3 秒，按 plan“风险”一节的预案，把非正则模式的逐行匹配移到 Rust。2 万个文件的工作区没有实测，遍历上限为 50000 个文件。

## 使用指南

- [x] 本特性是否改变了 `resources/samples/使用指南.md` 中描述的操作、菜单名称或数据位置？如是，已同步更新指南。新增“工作区”一节，并在 Mac 按键表中加入文件树的重命名和删除；`guide.test.js` 检查菜单路径存在
- [x] 如修改了 `README.md`，已同步更新英文版 `README.en.md`（未修改 README）

## 未通过 / 未验证项

- **Windows 真机（待真机验证）**：
  - 回收站删除（`SHFileOperationW`，包括长路径与网络盘）；
  - `F2` / `Delete` 键；
  - “在资源管理器中显示”的文字；
  - 只改大小写的改名；
  - 跨盘移动的提示“无法移动到其他磁盘”；
  - WebView2 下 50MB 搜索的端到端耗时；
  - 发布版中 `Ctrl+P` 不触发打印；
  - 开启微软拼音时按 `Ctrl+Shift+4` 能打开搜索；按 `Ctrl+Shift+F` 的表现，以及使用指南中关闭简繁切换键的设置路径是否与当前 Windows 版本一致。
- **macOS 真实应用（待真机验证）**：
  - 在 `tauri dev` 中通过访达增删文件，触发文件树刷新；
  - 真实 IPC 下的搜索耗时；
  - WebKit 下拖动移动的手感；
  - Rust 端显示的“打开文件夹”对话框（依附主窗口、取消、选择后写入设置），以及重启后从设置恢复工作区。
- 正在改名的文件被外部删除的时序没有构造，只做了代码检查。
- 浏览器验证中出现过一次 `anchor.js` 的 CodeMirror 报错“Reading the editor layout isn't allowed during an update”。它来自已有的锚定代码（本分支未修改），之后无法复现，已记录为后续排查项。

## 1.0.0-beta.2 / beta.3 真机验收与修复收尾（2026-12-21）

- **全量真机验收（Windows / macOS，beta.2 + beta.3）**：快速打开、命令面板、文件夹搜索（`Ctrl+Shift+4`、50MB 工作区真实 IPC ≤ 3 秒、“按 Enter 开始搜索”提示、微软拼音关闭简繁切换后 `Ctrl+Shift+F`）、打开文件夹与重启恢复、外部增删改名 1 秒内刷新、新建/改名/拖动/回收站（普通、长路径 >260 字符、网络盘）、只改大小写、跨盘移动提示、右键菜单、发布版 `Ctrl+P` 不触发打印均已真机验证通过 ✅。
- **Windows 11 release 底层基准**：5000 文件/50MB 遍历 `13.0ms`；搜索 `needle` `352.4ms`、`lorem` `383.8ms`、正则 `268.2ms`；318 字符长路径 `sys::trash` / `sys::rename_new` 与 `C: → E:` 跨盘 `CrossesDevices` 实测通过 ✅。
- **beta.3 复测新发现并已在 `fix/beta3-acceptance-issues` 修复**：
  - `#1` 点击表格内搜索结果光标落到表格下方未选中 → `LivePreview.revealInTable` 挂载后聚焦目标单元格并选中命中文字；
  - `#3` 搜索框增加 `×` 清空按钮、`Esc` 两段清空、删空输入框自动清空旧结果（同步更新 spec US2-2 与 `workspace-search.test.js`）；
  - `#4` 根除 `anchor.js` `write` 阶段调用 `coordsAtPos` 导致的 `"Reading the editor layout isn't allowed during an update"` 报错与按住方向键不滚动缺陷；
  - `#6` 切换标签时自动展开工作区内父目录并滚入视口，文件树失焦时不残留无关灰底 `.selected`；
  - `#13` 侧边栏 `Ctrl+Shift+1/2/3/4` 按界面从左到右对齐为「文件树 / 收藏 / 大纲 / 搜索」。
