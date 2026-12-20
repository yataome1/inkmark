# 实施计划：工作区（快速打开、全文搜索、命令面板、文件管理）

**分支**: `024-workspace`（基于 `main`，在 022 合并后实现） | **规格**: [spec.md](spec.md) | **目标版本**: 1.0.0

## 摘要

本计划分前后端两部分，不新增第三方依赖。

**Rust 后端**新增 `workspace.rs`，负责：

- 记住当前工作区的根目录，所有文件操作只在根目录内执行，越界即拒绝（NFR-2402）；
- 遍历工作区生成文件清单（快速打开用）；
- 流式读取候选文件，供全文搜索使用（可取消）；
- 新建、改名、移动文件，以及删除到回收站。回收站调用系统接口：Windows 用 `SHFileOperationW`，macOS 用 `NSFileManager trashItemAtURL`，代码放在 `sys/`。

`watcher.rs` 扩展为同时监测已展开的文件夹，文件树据此自动刷新。

**前端**新增 4 个模块：

| 模块 | 内容 |
|---|---|
| `fuzzy.js` | 纯函数，模糊匹配与打分，支持拼音首字母 |
| `commands.js` | 命令目录：命令 ID、名称、所属菜单、快捷键 |
| `palette.js` | 快速打开与命令面板共用的输入面板 |
| `workspace-search.js` | 侧边栏“搜索”页 |

**正则表达式只在前端执行**，用与 025 查找共用的 `search-query.js`。Rust 只负责读文件，以及在非正则模式下做一次子串预筛。这样搜索和查找的匹配语义完全一致，也不必引入 Rust 的 `regex` crate。

文件操作由 Rust 完成，涉及已打开标签时，Rust 在同一次调用中同步更新 watcher（不产生自身操作的误报），并迁移 022 的版本历史。调用返回“旧路径 → 新路径”对照表，前端据此更新标签、收藏和最近文件。

## 技术上下文

| 项 | 选择 |
|---|---|
| 涉及进程 | Rust 后端（`src-tauri/src/`）+ 前端（`src/`，只经 `platform.js`） |
| 新增依赖 | 无第三方 crate / npm 包。`objc2-foundation` 增加 `NSFileManager`、`NSError` 两个 feature（已有依赖，只多编译两个类的绑定） |
| 流式通道 | Tauri 2 内置的 `tauri::ipc::Channel`（无需新权限） |
| 测试方式 | Rust 单元测试（`workspace.rs`、`watcher.rs`、`fileops.rs`）；`node --test`（`fuzzy`、`commands`、`palette` 前缀解析、搜索结果分组）；手动按 `checklist.md` 在 Windows 与 macOS 上验证 |

## 宪章检查

| 原则 | 结论 |
|---|---|
| I 规格先行 | ✅ `spec.md` 已批准；设计逐条对应 FR-2401–FR-2408、NFR-2401–NFR-2403 |
| II 离线 | ✅ 只读写本地文件；拼音首字母为随包分发的静态表 |
| III Markdown 唯一真相 | ✅ 不改写任何文档内容；新建文件为空文件；改名、移动不改文件字节 |
| IV 不丢数据 | ✅ 删除只移到回收站，删除前确认；新建用 `create_new`，不覆盖已有文件；改名、移动目标已存在时拒绝；已打开标签的未保存内容在改名、移动、删除后保留（FR-2405） |
| V 安全默认 | ✅ 不开放 `fs` 插件，`capabilities/default.json` 不变；所有文件操作在 Rust 中执行，路径规范化后必须位于工作区根目录内，不跟随符号链接出界；不能对根目录本身改名、移动、删除 |
| VI 简单 | ✅ 不加设置项；命令面板只收录已有菜单命令；一个窗口一个工作区 |
| VII 轻量 | ✅ 零新增依赖；前端约 +30KB 未压缩（含约 3KB 拼音表），Rust 增量为几十 KB 量级，见“体积影响” |

## 变更文件

```
src-tauri/src/workspace.rs     新：根目录状态与越界校验、遍历、搜索读取（Channel）、新建/改名/移动/回收站、名称校验
src-tauri/src/sys/mod.rs       改：声明 trash(path)、rename_new(from, to)（不覆盖的改名）
src-tauri/src/sys/windows.rs   改：trash —— SHFileOperationW(FO_DELETE, FOF_ALLOWUNDO|FOF_NOCONFIRMATION|FOF_SILENT|FOF_WANTNUKEWARNING)
src-tauri/src/sys/macos.rs     改：trash —— NSFileManager.trashItemAtURL
src-tauri/Cargo.toml           改：objc2-foundation 增加 NSFileManager、NSError feature
src-tauri/src/watcher.rs       改：set_dirs / 目录签名轮询 / rename_paths / forget_under；新增事件 kind "dir-changed"
src-tauri/src/history.rs       改（022 的模块）：rename(old, new) 迁移版本历史到新路径的键
src-tauri/src/lib.rs           改：注册新命令；AppState 增加 workspace；搜索取消表
src-tauri/src/menu.rs          改：“文件”菜单“快速打开…”；“编辑”菜单“在文件夹中搜索”；“视图”菜单“命令面板…”
src-tauri/src/settings.rs      改：默认值增加 paletteRecent: []
src/fuzzy.js                   新：纯函数——子序列模糊匹配、打分、高亮区间；拼音首字母匹配
src/pinyin-initials.js         新：命令名称用到的汉字 → 拼音首字母（静态表，约 150 字）
src/commands.js                新：命令目录（id、arg、label、menu、keys），与 menu.rs 一致由测试保证
src/search-query.js            新或复用：查找条件 → RegExp（区分大小写、全词、正则），与 specs/025 共用（见设计要点 4）
src/palette.js                 新：快速打开 / 命令面板 UI（前缀 # 与 >）
src/workspace-search.js        新：侧边栏“搜索”页：输入、三开关、结果分组、取消、上限 2000
src/file-tree-ops.js           新：文件树内联命名框、右键菜单项、拖动移动（pointer 事件，沿用 favorites.js 写法）
src/app.js                     改：KEYMAP 三项；COMMANDS 增加 quick-open / command-palette / search-in-folder；
                                    抽出 paletteEnabled(cmd)（与菜单启用规则一致）；文件树接入操作与选中状态；dir-changed 刷新；
                                    applyMoves(pairs) 更新标签、收藏、最近文件、022 恢复快照
src/platform.js                改：暴露 workspace* / fs* 接口与 confirmTrash；openFolderDialog 改为调用 pick_folder；dir-changed 沿用已有的 onFileChanged
src/shortcuts.js               改：新增快速打开、命令面板、在文件夹中搜索、文件树中的 F2 / Delete
src/platform-keys.js           改：MAC 例外表增加 F2 → Enter、Delete → Mod+Backspace（与 menu.rs MAC_KEYS 同步）
src/index.html                 改：侧边栏“搜索”页签与面板；#palette；引入新脚本
src/styles.css                 改：面板、搜索页、内联命名框、拖动落点样式（只用设计变量）；新增 --danger 变量
src/editor.js                  改：revealRange(line, from, to)，搜索结果跳转后选中命中文字（FR-2402）
.specify/memory/design-system.md 改：新增 --danger 变量、“3.6 快速面板”“3.7 文件树编辑态”（版本 1.6.0，先合并者用）
resources/samples/使用指南.md   改：新增“工作区”一节（FR-2408）
test/fuzzy.test.js             新
test/commands.test.js          新：menu.rs 每个菜单项都在 commands.js 中且名称、快捷键一致；命令名中的每个汉字都有拼音首字母
test/palette.test.js           新：前缀解析、结果排序（最近/已打开优先）
test/workspace-search.test.js  新：结果分组、2000 截断、未保存标签替换
```

## 设计要点

### 1. 工作区根目录与越界校验（NFR-2402）

- `AppState` 增加 `workspace: Mutex<Option<PathBuf>>`，保存 `canonicalize` 后的根目录。
- 前端 `showFolder(folder)` 调用 `workspace_open(root)`。Rust 校验它是存在的目录，并且**是允许的根目录或在其中**，然后保存（审查意见 2）。允许的根目录（`AppState.allowed_roots`，规范化后保存）：
  - 启动时从设置读取的 `folder` 与收藏中的文件夹（`workspace::startup_roots`）；
  - 本次运行中用户在“打开文件夹…”对话框中选择的文件夹。对话框改由 Rust 命令 `pick_folder` 显示（原为前端 `dialog.open`），选择结果同时写入设置的 `folder`。
  - 运行中新加的收藏文件夹都来自已打开的工作区，自然在允许的根目录之中。被攻破的渲染进程因此无法 `workspace_open("/")` 后改名或删除任意文件。
- 每个文件操作都经过 `Root::locate`：
  1. 拒绝相对路径和 `..` 段。
  2. 路径本身规范化后等于根目录时视为根目录（`dir` 允许，`item` 拒绝：根目录本身不能改名、移动、删除）。
  3. 否则**只规范化父目录**，再拼回最后一段，结果必须 `starts_with(root)`，且该项存在（`symlink_metadata`，不跟随链接）。
  4. 因此工作区外指向工作区内的链接（`/outside/link -> /ws/sub`）不会通过检查（审查意见 1）；工作区内的链接只代表链接本身，`dir` 不接受符号链接作为文件夹，经它指向外部的路径也被拒绝。
- 名称校验 `validate_name(name)` 是纯函数，可单元测试。规则：
  - 不能为空、不能全是空白；
  - 不能含 `/ \ : * ? " < > |` 和控制字符；
  - 不能以空格或 `.` 结尾（Windows 规则，两个平台统一）；
  - 不能是 `CON`、`PRN`、`AUX`、`NUL`、`COM1–9`、`LPT1–9`；
  - 以 `.` 开头时拒绝，提示“以 . 开头的文件不会显示在文件树中”；
  - 新建文件没有扩展名时加 `.md`；已有扩展名但不是 Markdown 时拒绝（文件树只显示 Markdown，FR-2404）。
  - 错误文案直接作为 US4-5 名称框下的提示。

### 2. 快速打开（FR-2401）

**文件清单**：在 Rust 端用 `workspace_files()` 遍历，前端缓存。

- 遍历规则与 `fileops::list_dir` 相同：跳过以 `.` 开头的项和 `node_modules`，只收 Markdown 文件。遇到符号链接目录不进入（边界情况）。最多收 50000 个，超出时返回 `truncated: true`。
- 返回相对路径和修改时间。5000 个文件的遍历在几十毫秒内完成。
- 每次打开面板时，先用上次的清单立即显示，后台重新遍历，返回后替换列表（stale-while-revalidate）。这样不必为深层目录变化另建索引，也能满足“后台建立期间先显示已有结果”（边界情况）。

**模糊匹配**：`fuzzy.js` 的 `match(query, text) -> { score, ranges } | null`。

- 查询的字符须按顺序作为子序列出现，不区分大小写。
- 加分：连续命中、单词或路径段开头、命中文件名部分（相对目录部分）、文本更短。
- 文件按“文件名 + 相对路径”匹配。排序在分数之上叠加两项加权：已打开的标签，以及按 `settings.recent` 顺序的最近文件。
- 5000 项的打分为毫秒级，满足 NFR-2401 的 100ms 要求。

**前缀**：

- `#`：在当前文档的标题中匹配（`TextUtils.parseHeadings`，023 合并后会跳过 Front Matter），回车后跳到该标题行。
- `>`：切换为命令面板（US3-4），保留 `>` 之后的文字。
- 无工作区时，候选为最近文件、收藏的文件和已打开的标签（US1-5）。内置只读文档不列入。

**界面**：`#palette` 是一个非模态浮层，不使用 `<dialog>`，以免 `run()` 中 `dialogOpen()` 的判断拦截命令。

- 位置：编辑区顶部居中，宽 `min(560px, calc(100vw - 48px))`。
- 结构：上方输入框，下方结果列表，最多显示 50 项，滚动查看更多；匹配字符高亮，文件名下方显示灰色相对路径。
- 按键：`↑` `↓` 选择，`Enter` 执行，`Esc` 或点击外部关闭，关闭后焦点回到编辑区原位置（US1-4）。
- 浮层的样式写入设计系统新增的“3.6 快速面板”一节。它没有 `×` 关闭按钮，因为它不是模态对话框，按 `Esc` 关闭。

### 3. 命令面板（FR-2403）

**命令目录的单一来源**：`commands.js` 导出 `[{ id, arg?, label, menu, keys? }]`，覆盖 `menu.rs` 中的全部菜单项（含 `heading:1–6`、`theme:*`、macOS 专属项；“最近打开”的动态项除外）。

- `label` 和 `menu` 与菜单文字一致；`keys` 为逻辑快捷键，显示时用 `PlatformKeys.label` 按平台转换。
- `test/commands.test.js` 解析 `menu.rs`（写法同 `shortcuts.test.js`），断言每个菜单项的 id、名称、快捷键在目录中都有且一致；同时断言目录中不存在菜单里没有的命令（“命令面板只收录已有菜单命令”）。
- 菜单仍在 Rust 中构建，不改为由前端生成：那样要重写菜单的同步逻辑（`menu::sync`），超出本规格范围（宪章 VI）。三处一致由测试保证，与现有 KEYMAP、`shortcuts.js`、`menu.rs` 的做法相同。

**可用状态**：

- 从 `run()` 中抽出 `commandAvailable(cmd)`，规则不变：起始页上的文档命令不可用；只读文档上的修改命令不可用；`table-*` 命令只在表格内可用。
- 另外，菜单当前置灰的项（`TabMenu`）也按同一状态显示为灰色。不可用的项排在后面，回车不执行（US3-3）。

**执行**：调用 `run(id, arg)`，与菜单和快捷键走同一入口，保证效果一致。

**拼音首字母**：

- `pinyin-initials.js` 是静态表，只收命令名称中出现的汉字。当前约 70 个命令名，涉及约 150 个不同汉字，每字一项（`'打':'d'`），约 2–3KB。
- 匹配时用 `label` 和它的首字母串（如“打字机模式”→ `dzjms`）各算一次，取较高分。
- 测试断言目录中每个汉字都在表中，新增命令时缺字会让测试失败。
- 多音字取命令名中的读音，如“行”在“插入行”中为 `h`。表按命令用词人工确定，不引入拼音库（NFR-2403）。

**最近使用**：执行后把 id 记入 `settings.paletteRecent`，保留最近 20 个，用于排序。设置文件只新增这一个键，不提供设置项。

### 4. 全文搜索（FR-2402）

**分工**：

- **Rust**：`workspace_search(query, skip, channel)` 遍历工作区（规则同快速打开），读取每个 Markdown 文件（UTF-8 lossy，单文件超过 10MB 跳过），用 `Channel` 逐个推送 `{ kind: 'file', path, content }`，最后推送 `{ kind: 'done', scanned }`。
  - 非正则模式下，Rust 先做子串预筛，只推送可能命中的文件，减少 IPC 数据量。区分大小写时直接比较；不区分大小写时只对纯 ASCII 查询词预筛（ASCII 小写化，另把 `ſ`、开尔文符号 `K` 视为 `s`、`k`，与 JS `iu` 的简单大小写折叠一致），非 ASCII 查询词不预筛、全部交给前端（审查意见 3）。
  - 正则模式不预筛，推送全部文件。
  - `skip` 为已打开且有未保存修改的标签路径，这些文件不从磁盘读。
- **前端**：用 `SearchQuery.compile({ text, caseSensitive, wholeWord, regex })` 得到 `RegExp`，逐个文件匹配。命中的行记入 `{ path, line, text, ranges }`。
  - 先搜索 `skip` 中那些标签的编辑器内容（US2-5），再处理 Rust 推送的文件。
  - 每处理约 8ms 让出主线程，界面不冻结。

**前后端正则差异**：只在前端编译和执行正则，所以搜索与编辑区查找（025）使用同一个引擎（WebView 的 JS RegExp，`u` 标志），语义完全一致。Rust 的预筛只做普通子串比较：

- 预筛宁可放过不会漏掉。Rust 的 `to_lowercase` 使用完整的小写规则（如词尾 σ→ς），与 JS 的简单大小写折叠不同，可能漏判，所以不区分大小写时只对 ASCII 查询词预筛。
- 全词匹配时预筛只看子串，全词判断由前端完成。

**`search-query.js` 与 025 共用**：接口为 `compile(opts) -> { re } | { error }`，`error` 是“正则表达式有误”时的提示文字。

- 全词匹配用 `(?<![\p{L}\p{N}_])…(?![\p{L}\p{N}_])` 实现。中文查找词中的汉字作为边界字符处理，按 025 spec，纯中文查找词不受全词限制。
- 024 和 025 谁先实现，谁就创建这个模块，另一个复用，接口在两份 plan 中保持一致。

**取消与上限**：

- 每次搜索有一个 id，Rust 用 `AtomicBool` 检查取消标志。新搜索开始、用户点“取消”或关闭搜索页时，调用 `workspace_search_cancel(id)`。
- 前端累计到 2000 处匹配时，停止处理并取消 Rust 端，显示“结果过多，已截断，请缩小范围”。
- 正则执行超时的保护与 025 相同：单个文件匹配超过 1 秒时中止并提示。

**界面（侧边栏“搜索”页）**：

- 页签栏新增“搜索”，位于“大纲”之后。
- 上方是搜索框，右侧三个图标按钮“`Aa`”“`ab`”“`.*`”，采用设计系统的图标按钮级别，开关状态用 `--accent` 标示。
- 结果按文件分组：文件名、匹配数，下面是各匹配行，关键词用 `.im-find` 的配色高亮。分组可折叠。
- 搜索进行中显示“正在搜索… 已扫描 N 个文件”和“取消”链接按钮。
- 点击结果时用 `openPath` 打开或切换到该文件，然后 `editor.revealRange(line, from, to)`：滚动到该行并选中匹配文字（US2-4）。
- 无工作区时，搜索页显示“先打开文件夹”和一个打开按钮。spec 未写这种情况，这里做了最小处理。

**入口**：`Ctrl+Shift+4` 或 `Ctrl+Shift+F`（macOS `⇧⌘F` 或 `⌃⌘4`；1.0.0 验收后调整，见 spec 边界情况），执行 `setSidebar({ visible: true, tab: 'search' })` 并聚焦搜索框。编辑区有单行选中文字时填入搜索框（US2-1）。

### 5. 文件树操作（FR-2404、FR-2405）

**选中状态**：文件树新增“选中行”的概念：

- 点击文件时打开并选中，点击文件夹时展开或收起并选中。
- 文件树有焦点时，`↑` `↓` 移动选中。
- `F2`（macOS `Enter`）重命名，`Delete`（macOS `⌘⌫`）删除。

这几个键只在文件树内处理，不进全局 KEYMAP，但列入快捷键列表（标注“文件树中”），并加入 `PlatformKeys.MAC` 和 `menu.rs` 的 `MAC_KEYS` 例外表。

**右键菜单**：在文件、文件夹或空白处右键，显示“新建文件”“新建文件夹”“重命名”“删除”“在资源管理器中显示”（macOS 为“在访达中显示”）、“复制路径”、“复制相对路径”，再加上原有的“收藏”项。在空白处只显示新建两项。

**内联命名框**：

- 在目标文件夹的子列表顶部，或被改名的行原位，插入一个输入框。
- `Enter` 提交，`Esc` 或失焦取消。
- Rust 返回的错误显示在框下方，用 `--danger` 文字（US4-5）。
- 新建文件后在标签中打开（US4-1）。

**拖动移动**：用 pointer 事件实现，沿用 `favorites.js` 的写法。不用 HTML5 拖放，因为 Tauri 的 `dragDropEnabled` 会截获它。

- 拖动超过 4px 后进入拖动状态，悬停的文件夹行加落点样式。
- 拖到文件夹上并松开时，调用 `fs_move`。不能拖到自身或自身的子文件夹中，Rust 也会再校验一次。

**Rust 实现**：

| 操作 | 实现 |
|---|---|
| 新建文件 | `OpenOptions::new().write(true).create_new(true)`，空文件；已存在即报“已有同名文件” |
| 新建文件夹 | `fs::create_dir`，已存在即报错 |
| 改名 | `sys::rename_new(old, parent.join(new))`：系统调用保证目标已存在时失败、不覆盖（macOS `renamex_np(RENAME_EXCL)`，不支持时退回为先检查再改名；Windows `MoveFileExW` 不带 `MOVEFILE_REPLACE_EXISTING`），没有“先检查再改名”的竞态（审查意见 5；`fs::rename` 在 Windows 上会覆盖）。**只改大小写**（`a.md` → `A.md`）时目标在不区分大小写的文件系统上“已存在”：若两条路径只有大小写不同，就判定为同一文件，允许改名；如果系统拒绝，就先改成临时名，再改为目标名 |
| 移动 | 同上（`sys::rename_new`），目标为 `target_dir.join(name)`；目标已存在时拒绝；跨卷（`EXDEV` / `ERROR_NOT_SAME_DEVICE`）时提示“无法移动到其他磁盘”，不复制 |
| 删除 | `sys::trash(path)` 移到回收站或废纸篓；失败时不永久删除，提示原因 |

**同步已打开的标签**（FR-2405），改名、移动、删除都在一次 Rust 调用中完成：

1. 先计算受影响的已监测路径：等于该路径，或在该文件夹之下。
2. 执行文件系统操作。
3. 调用 `watcher.rename_paths(pairs)` 或 `watcher.forget_under(path)`，更新 watcher 中的路径和基准。这样 018 的监测不会把自身操作报成“文件已删除”。
4. 调用 022 的 `history::rename(old, new)`，把版本历史迁移到新路径的键（见“发现的 spec 问题”）。对照合并后的 022 代码（2026-12-20 复核）：
   - 版本历史属于文件本身，不只属于已打开的标签。移动或改名文件夹时，在操作**之前**遍历其中的全部 Markdown 文件（规则同快速打开），逐个迁移；
   - 022 的历史键在两个平台上都把路径转小写，只改大小写的改名键不变，只更新索引中记录的 `path`；
   - 新键下已有历史（该位置以前有过同名文件）时合并两边的版本，按时间排序后按 022 的保留规则清理；
   - 迁移失败只记录日志，不回滚文件操作，也不影响返回结果。
5. 只返回被操作的那一项：`{ moved: [[old, new]] }` 或 `{ removed: [path] }`。前端按“等于该路径或位于其下”做前缀替换，文件夹中的文件由此一并更新，不必逐个列出。

前端 `applyMoves(pairs)` 逐项处理：

- 更新 `tab.path` 和标签名，未保存内容保留；
- `syncWatchFiles()`；
- 立即为有未保存修改的标签重写 022 恢复快照（清除 `snapshotRev` 后 `flushSnapshot`，否则内容未变时调度器会跳过），让快照记录新路径；快照的 `diskHash` 由已迁移的 watcher 基准提供；
- 更新 `settings.favorites`、`settings.recent`、会话标签中的路径；
- 刷新文件树。

删除时，受影响的标签按 018 的 deleted 分支处理：标记未保存，并提示可按 `Ctrl+S` 保存回原路径。前端直接调用这段处理，不等 watcher 事件。

### 6. 文件树自动刷新（FR-2406）

- `Watcher` 增加 `set_dirs(dirs)`。前端传入工作区根目录和所有已展开的文件夹，在展开、收起、切换工作区时同步。
- 轮询线程每个周期（350ms）对每个目录计算签名：项目数，加上按名称排序后各项“名称、是否目录”的哈希。只看名称和类型，不看文件内容。
- 签名变化并连续两次稳定（约 700ms）后，发送 `{ kind: 'dir-changed', path }`，满足“1 秒内”。
- 有监测目录时，线程不再休眠。几十个目录的 `read_dir` 开销很小。
- 前端收到事件后，只重新填充该文件夹的子列表。重填前记录其下已展开的子文件夹，重填后恢复展开状态和选中行。
- 正在改名的行若已不存在，取消改名（边界情况）。
- Inkmark 自己的文件操作完成后，前端立即刷新相关文件夹。随后到来的 `dir-changed` 只会再刷新一次，结果相同。

### 7. 快捷键冲突检查（FR-2407）

| 逻辑快捷键 | Windows | macOS | 检查结论 |
|---|---|---|---|
| `Mod+P` 快速打开 | `Ctrl+P` | `⌘P` | 发布版已关闭 WebView2 的浏览器快捷键（`webview.rs`，含打印）；开发版由 KEYMAP 在捕获阶段 `preventDefault`。macOS 菜单中没有“打印”，无冲突 |
| `Mod+Shift+P` 命令面板 | `Ctrl+Shift+P` | `⇧⌘P` | 现有 KEYMAP 和系统快捷键中均未使用 |
| `Mod+Shift+4`、`Mod+Shift+F` 在文件夹中搜索 | `Ctrl+Shift+4`、`Ctrl+Shift+F` | `⇧⌘F`、`⌃⌘4` | 未使用；`Ctrl+Shift+F` 会被微软拼音的简繁切换截获，因此 Windows 以 `Ctrl+Shift+4` 为主（菜单显示）；macOS 的 `⇧⌘4` 是系统截图，用例外 `⇧⌘F`（菜单显示）与 `⌃⌘4`。macOS 的替换 `⌥⌘F`、全屏 `⌃⌘F` 均不同 |
| `F2` 重命名（文件树中） | `F2` | `Enter`（访达习惯） | 只在文件树有焦点时处理；macOS 的 `F2` 需要按 `fn`，因此改用 `Enter` |
| `Delete` 删除（文件树中） | `Delete` | `⌘⌫` | 只在文件树有焦点时处理，不影响编辑区 |

`test/shortcuts.test.js` 已有的“两个平台都没有重复”检查会覆盖新增的三个全局快捷键。`commands.test.js` 再检查命令目录。

### 8. 需求对应

| 需求 | 设计 |
|---|---|
| FR-2401 | 设计要点 2 |
| FR-2402 | 设计要点 4 |
| FR-2403 | 设计要点 3 |
| FR-2404 | 设计要点 5（新建、改名、拖动、回收站、显示、复制路径） |
| FR-2405 | 设计要点 5“同步已打开的标签” |
| FR-2406 | 设计要点 6 |
| FR-2407 | 设计要点 7、`commands.test.js`、`shortcuts.test.js` |
| FR-2408 | 使用指南新增“工作区”一节 |
| NFR-2401 | 清单缓存加后台重扫；模糊匹配为毫秒级；搜索在 Rust 端预筛，前端分片匹配。在 `checklist.md` 中用生成的 5000 个文件、50MB 的工作区测量 |
| NFR-2402 | 设计要点 1；删除只走 `sys::trash` |
| NFR-2403 | 零新增依赖，见“体积影响” |

## IPC 契约变更

| 方法 | 方向 | 说明 |
|---|---|---|
| `pick_folder() -> String \| null` | 前端 → 后端 | 在 Rust 端显示“打开文件夹”对话框，记下选择的文件夹为允许的工作区根目录并写入设置的 `folder`；取消时返回 `null` |
| `workspace_open(root: String) -> String` | 前端 → 后端 | 校验并记住工作区根目录；同时 `watcher.set_dirs([root])`。错误：不存在、不是目录、不是允许的根目录（见设计要点 1） |
| `workspace_files() -> { files: [{ path, rel, mtime }], truncated: bool }` | 前端 → 后端 | 遍历当前工作区的 Markdown 文件，最多 50000 个；`path` 与 `workspace_open` 传入的写法一致，供前端直接打开、与标签比较 |
| `workspace_search(query: { text, caseSensitive, regex }, skip: Vec<String>, onEvent: Channel<SearchEvent>) -> u32` | 前端 → 后端 | 返回搜索 id。事件：`{ kind: 'file', path, content }` / `{ kind: 'progress', scanned }`（每 200 个文件）/ `{ kind: 'done', scanned, truncated }`。全词只在前端判定（预筛对全词不起作用）；读不了的文件跳过，不单独报错 |
| `workspace_search_cancel(id: u32)` | 前端 → 后端 | 置取消标志，id 不存在时忽略 |
| `fs_create(dir: String, name: String, kind: "file" \| "dir") -> String` | 前端 → 后端 | 返回新路径。错误：越界、名称非法、已存在 |
| `fs_rename(path: String, name: String) -> { moved: [[old, new]] }` | 前端 → 后端 | 同一文件夹内改名，含只改大小写 |
| `fs_move(path: String, targetDir: String) -> { moved: [[old, new]] }` | 前端 → 后端 | 错误：越界、移入自身或子文件夹、目标已存在、跨卷 |
| `fs_trash(path: String) -> { removed: [path] }` | 前端 → 后端 | 移到回收站 / 废纸篓；返回被删除的路径，前端按前缀找出受影响的标签 |
| `watch_dirs(dirs: Vec<String>)` | 前端 → 后端 | 同步需要监测的文件夹（工作区根目录与已展开的文件夹，越界的忽略） |
| 事件 `file-changed`（已有）新增 `kind: "dir-changed"` | 后端 → 前端 | `{ kind: "dir-changed", path }` |
| `get_settings` / `set_settings`（已有） | — | 新增键 `paletteRecent: string[]` |

`capabilities/default.json` 不变：以上均为应用自定义命令，`Channel` 属于 core 的 IPC。

## 测试策略

**Rust 单元测试**：

- `workspace.rs`：`validate_name`（非法字符、保留名、结尾的点和空格、以 `.` 开头、自动补 `.md`）；`Root::locate`（`..`、相对路径、指向外部的符号链接、工作区外指向工作区内的符号链接、根目录本身）；允许的根目录（`startup_roots`、`permitted`）；`create_new` 不覆盖已有文件；`sys::rename_new` 目标已存在时不覆盖（两个平台）；只改大小写的改名；移入自身子文件夹被拒绝；遍历跳过隐藏项、`node_modules` 和符号链接目录，且 50000 上限生效；搜索预筛的大小写；取消后停止推送；`moved` 和 `removed` 的计算。
- `watcher.rs`：`dir-changed` 的防抖；`rename_paths` 后对旧路径不报 deleted、对新路径保持监测；`forget_under`。
- `sys::trash`：在临时目录中创建文件后移到回收站，断言原路径已不存在。只在本平台运行，Windows 部分由 CI 覆盖。

**Node 单元测试**：

- `fuzzy`：排序（连续命中、文件名优先）、高亮区间、拼音首字母。
- `commands`：与 `menu.rs` 一致，汉字覆盖完整。
- `palette`：`#` 与 `>` 前缀，最近文件和已打开文件优先，无工作区时的候选。
- `workspace-search`：分组、2000 截断、未保存标签用编辑器内容代替。

**手动验证**（`checklist.md`，Windows 与 macOS 各一遍）：

- US1–US4 全部场景；
- 外部增删和改名后的自动刷新；
- 改名、移动、删除已打开（含有未保存修改）的文件；
- 只改大小写的改名；
- 生成 5000 个文件、总量 50MB 的工作区，测量快速打开响应和搜索耗时（NFR-2401）；
- 2 万个文件的工作区不卡死。

## 体积影响

不新增依赖。

| 部分 | 体积 |
|---|---|
| 前端 | 新增 6 个脚本，合计约 30KB 未压缩，其中拼音表约 3KB |
| Rust | 新增代码约几十 KB（发布版启用 `opt-level="s"` 和 LTO 后更小） |
| `objc2-foundation` 新增 feature | 只多出 `NSFileManager` 和 `NSError` 的绑定，约几 KB |

**弃用方案：`trash` crate。** 在 Windows 上它会引入额外的 `windows` crate feature，体积和维护面都比直接调用 `SHFileOperationW` 大。

## 风险

- **搜索的 IPC 数据量**：正则模式下要把全部文件内容传到前端，50MB 在 WebView2 上可能接近 NFR-2401 的 3 秒上限。应对：
  - 非正则模式由 Rust 预筛；
  - 正则模式先在 checklist 中实测；
  - 超标时把非正则模式的逐行匹配也移到 Rust，只回传命中行，正则仍在前端。
- **`SHFileOperationW` 是旧接口**：在 Windows 10/11 上仍受支持，且已用于 shell32（`ShellExecuteW` 已链接）。
  - 路径必须以双空字符结尾；
  - 需在 CI 的 Windows 构建中运行单元测试；
  - 回收站被策略禁用或文件过大时，带 `FOF_ALLOWUNDO` 的删除会静默变成永久删除。因此标志中加入 `FOF_WANTNUKEWARNING`：遇到这种情况时由系统弹出“将永久删除”的确认，用户取消则不删除。
- **只改大小写的改名**：在区分大小写的 APFS 卷上 `A.md` 和 `a.md` 是两个文件。判断“是否同一文件”时比较文件身份（Windows 用文件索引号，Unix 用 `dev`/`ino`），不能只比较路径字符串。
- **轮询目录的开销**：用户一次展开上百个文件夹时，每 350ms 执行上百次 `read_dir`。超过 64 个监测目录时，改为每 3 个周期轮询一次，此时刷新时间约为 1 秒。
- **与 022 的耦合**：`history::rename` 和恢复快照的路径更新依赖 022 的模块，因此 024 必须在 022 合并后实现。

## 与 022、023、025 的合并顺序与冲突点

- **顺序**：022 合并后，从最新的 `main` 开始 024 的实现。合并 022 之前不动 `history.rs`。
- **冲突点**：

| 文件 | 冲突内容 |
|---|---|
| `lib.rs` | `generate_handler!` 列表、`AppState` 字段 |
| `watcher.rs` | 022 新增 `known_hash`，024 新增目录监测，函数不重叠 |
| `menu.rs` | 022 新增“版本历史…”和 `TabMenu.can_history` |
| `app.js` | 命令表、标签生命周期、启动流程 |
| `index.html` | `<script>` 列表 |
| `styles.css`、`design-system.md` | 版本号在 022、023 之后顺延 |
| `使用指南.md` | 各自新增一节 |
| `settings.rs` | 默认值的 JSON |

- **023**：修改 `TextUtils.parseHeadings`，让大纲跳过 Front Matter。快速打开的 `#` 前缀直接复用，不重复处理。
- **025**：共用 `search-query.js`（设计要点 4）。查找条的三个开关与搜索页的开关在外观和快捷键提示上保持一致。

## 实现与本计划的差异

实现完成后回填，均不改变 spec 的行为：

1. 搜索事件增加 `progress`（状态栏显示已扫描文件数），`done` 带 `truncated`；没有 `error` 事件，读不了的文件直接跳过。
2. `workspace_files` 同时返回 `path`，前端不再自己拼接路径，避免分隔符与大小写写法不一致。
3. `dir-changed` 沿用已有的 `onFileChanged` 通道分发，不新增 `onDirChanged`。
4. 在文件树中单击文件打开后，焦点留在文件树，便于连续用方向键、重命名键和删除键操作；Windows 上在文件树中按 Enter 也会打开。
5. 快速打开的候选除工作区文件外，始终包含已打开的标签、最近文件和收藏（未打开工作区时也可用）。
6. 设计系统新增 `--danger` 变量（名称错误提示、删除按钮），以及“3.7 文件树编辑态”一节。
7. `editor.js` 增加 `revealRange`，搜索结果跳转时选中命中的文字。
8. Windows 的 `SHFileOperationW` 在 CI 中只测路径编码与参数校验，不真正删除（避免无人值守时弹出系统对话框），真实删除留待真机验证。
9. 代码审查后（2026-12-20）修订：越界校验只规范化父目录（设计要点 1）；工作区根目录限于用户选择过的文件夹，新增 `pick_folder`；预筛只对 ASCII 查询词不区分大小写；改名与移动改用不覆盖的系统调用 `sys::rename_new`；搜索页的取消状态改用本次搜索的对象判断，`done` 先于搜索 id 到达时不再残留。

## 发现的 spec 问题（需确认）

1. **改名、移动时的附带数据**：spec 没有说明改名或移动后，版本历史（022）、收藏、最近文件、会话标签是否跟随文件。本计划让它们全部跟随新路径，否则改名后版本历史和收藏会“丢失”。建议在 spec 的边界情况中补一句。
2. **无工作区时的搜索页**：spec 没有写这种情况。本计划显示“先打开文件夹”和打开按钮。
3. **macOS 的重命名键**：spec 写的是 macOS 用 `Enter` 重命名。这和“回车打开文件”的直觉相反，但与访达一致。在文件树中，打开文件用单击完成。保持 spec 的写法。
4. **`search-query.js` 的归属**：该模块与 025 共用，需要在 025 的 plan 中写明相同的接口。