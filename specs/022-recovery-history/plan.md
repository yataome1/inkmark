# 实施计划：崩溃恢复与本地版本历史

**分支**: `022-recovery-history`（基于 `main`） | **规格**: [spec.md](spec.md) | **目标版本**: 1.0.0

## 摘要

Rust 后端新增两个零依赖模块：`recovery.rs` 管理恢复快照，`history.rs` 管理版本历史。两者都存放在程序数据目录，并统一用 `fileops::write_atomic` 写入；本次给 `write_atomic` 补上落盘同步（`sync_all`），满足 NFR-2202。

- **快照**：前端为每个标签分配一个随机 `recoveryId`。有未保存修改的标签按“停止输入 2 秒、最长 5 秒”的节奏，把全文发给 `recovery_write`。保存、关闭并选择不保存、正常退出时删除快照。
- **恢复**：启动时 `recovery_list` 返回残留快照，前端将其与 FR-811 恢复的会话标签合并，并用 `#external-bar` 显示恢复提示条。
- **历史**：每次保存由 `save_file` 在 Rust 内直接记入历史，不再经过一次 IPC。外部修改前的内容、被放弃的编辑、恢复版本前的内容由前端调用 `history_add` 记入。
- **界面**：“文件 → 版本历史…”打开新的 `<dialog id="history">`，用纯函数模块 `line-diff.js` 计算行级差异；恢复版本是一次可撤销的编辑，不写盘。

不新增第三方依赖，`capabilities/default.json` 不变。

## 技术上下文

| 项 | 选择 |
|---|---|
| 涉及进程 | Rust 后端（`src-tauri/src/`）+ 前端（`src/`，只经 `platform.js`） |
| 新增依赖 | 无。哈希复用 `crate::sys::sha256`，JSON 复用 `serde_json`；差异算法为约 120 行的纯 JS |
| 测试方式 | Rust 单元测试（`recovery.rs`、`history.rs`、`fileops.rs`）；`node --test`（`test/line-diff.test.js`、`test/recovery.test.js`、`test/external-change.test.js` 扩充）；手动按 `checklist.md` 在 Windows 与 macOS 上强制结束进程验证 |

## 宪章检查

| 原则 | 结论 |
|---|---|
| I 规格先行 | ✅ `spec.md` 已批准（2026-12-20），设计逐条对应 FR-2201–FR-2209、NFR-2201–NFR-2204 |
| II 离线 | ✅ 快照与历史只写本机程序数据目录，无网络、无同步（NFR-2203） |
| III Markdown 唯一真相 | ✅ 原文件只在用户保存时改变，不做自动保存到原文件；快照与历史保存的都是纯文本原文 |
| IV 不丢数据 | ✅ 本规格本身即为加强宪章 IV；正常退出仍走 `settleDirty` 询问；`write_atomic` 增加 `sync_all`，断电不留下半截文件 |
| V 安全默认 | ✅ 不开放 `fs` 插件；新命令只接受严格格式的 `id`（防路径穿越），历史只接受 Markdown 路径且排除内置文档；存储目录固定在程序数据目录 |
| VI 简单 | ✅ 保留规则固定（50 个 / 90 天 / 10MB），不加设置项；不做两个历史版本互比、不做热退出 |
| VII 轻量 | ✅ 零新增依赖，安装包体积增量约为几 KB 的前端脚本与 Rust 代码 |

## 变更文件

```
src-tauri/src/recovery.rs      新：快照的写入、删除、清空、列出；启动时与磁盘内容比对
src-tauri/src/history.rs       新：版本记入、去重、保留规则清理、列出、读取、清除；启动后台清扫
src-tauri/src/fileops.rs       改：write_atomic 在 rename 前 sync_all（NFR-2202）
src-tauri/src/watcher.rs       改：新增 known_hash(path)，供快照记录“当时的磁盘内容指纹”
src-tauri/src/lib.rs           改：注册 8 个新命令；save_file 成功后记入历史；setup 中启动历史清扫线程
src-tauri/src/menu.rs          改：“文件”菜单新增“版本历史…”；TabMenu 增加 can_history
src/line-diff.js               新：纯函数行级差异（Myers），Node 可测
src/recovery.js                新：纯函数——快照节流调度、恢复标签与会话标签的合并排序
src/history-dialog.js          新：版本历史对话框与“与磁盘版本比较”视图
src/external-change.js         改：提示条增加 recovered / recovered-changed / recovered-deleted 三种状态
src/editor.js                  改：新增 replaceDoc(text)（一次可撤销的整篇替换）、docRevision(doc)、setSavedText(doc, text)（以磁盘内容为已保存基准）
src/platform.js                改：暴露 recovery* / history* 接口
src/app.js                     改：标签 recoveryId、快照调度与删除、启动恢复、历史记入点、命令 version-history
src/index.html                 改：<dialog id="history">；引入三个新脚本
src/styles.css                 改：历史对话框与差异行样式（新增两个设计变量）
.specify/memory/design-system.md 改：登记 --diff-add-bg / --diff-del-bg 两个变量
resources/samples/使用指南.md   改：新增“恢复与版本历史”一节；更新两张“数据位置”表（FR-2209）
test/line-diff.test.js         新
test/recovery.test.js          新
test/external-change.test.js   改：新增提示条状态的用例
```

## 设计要点

### 1. 存储位置与文件格式

根目录为 `app.path().app_local_data_dir()`，与内置文档的 `help/` 相邻：

- Windows：`%LOCALAPPDATA%\io.github.yataome1.inkmark\`
- macOS：`~/Library/Application Support/io.github.yataome1.inkmark/`

```
recovery/<recoveryId>.json          每个有未保存修改的标签一个
history/<key>/index.json            该文件的版本索引
history/<key>/<versionId>.md        版本全文（保存时的原始字节，含 BOM 与换行符）
```

**快照**（`recovery/<id>.json`）：

```json
{ "v": 1, "path": "C:\\notes\\a.md" | null, "untitledNo": 2, "order": 3, "active": true, "cursor": 1234,
  "bom": false, "eol": "\r\n", "content": "<编辑器原文，LF>", "savedAt": 1766200000000,
  "diskHash": "<写快照时该路径的磁盘内容 SHA-256 十六进制，未命名为 null>" }
```

- `recoveryId` 由前端在建立标签时用 `crypto.randomUUID()` 生成。另存为改了路径时 id 不变，所以快照不会因换路径而重复。
- Rust 只接受 `^[0-9a-f-]{36}$` 格式的 id，防止路径穿越。
- `diskHash` 由 Rust 取 `watcher.known_hash(path)`，即最近一次读取、保存或外部重载时的磁盘内容哈希，无需每次写快照都读盘。只有当 watcher 中没有这个路径时，才读盘计算一次。

**历史键** `<key>`：取规范化路径（统一分隔符、转小写，与前端 `TabUtils.pathKey` 相同；Windows 与 APFS 默认都不区分大小写）的 SHA-256 前 16 字节，转成十六进制。`index.json` 中记下原始路径，便于排查。

**历史索引**（`history/<key>/index.json`）：

```json
{ "v": 1, "path": "C:\\notes\\a.md",
  "versions": [ { "id": "1766200000000-ab12", "time": 1766200000000, "source": "save", "size": 2048, "hash": "<sha256 hex>" } ] }
```

- `source` 取值：`save`、`external`（外部修改前）、`discarded`（被重新加载或“丢弃恢复内容”放弃的编辑）、`before-restore`（恢复版本前）。界面上依次显示为“保存”“外部修改前”“放弃的编辑”“恢复版本前”。
- `versionId` 为“毫秒时间戳-随机 4 位十六进制”。
- 写入顺序：先写 `<versionId>.md`，再以 `write_atomic` 替换 `index.json`。中途断电最多留下一个孤立的 `.md`，由清扫删除。
- 索引读取：`index.json` 不存在视为没有版本；存在但读不了或解析失败（如被杀毒软件、索引器暂时占用）时，记入返回错误、列出返回错误、清扫跳过该目录，绝不当作空索引覆盖或删除已有版本。

### 2. 保留规则与清理时机（FR-2207、FR-2208）

- **记入时**：内容超过 10MB 直接跳过（返回 `skipped: "too-large"`）。与最新一个版本的 `hash` 相同也跳过（FR-2208）。写入后立即清理该文件的版本：只保留最新 50 个，并删除早于 90 天的版本。
- **启动后台清扫**：`setup` 中启动一个线程，遍历 `history/*`，删除早于 90 天的版本、孤立的 `.md` 以及空目录（没有 `index.json` 的目录视为空目录；索引读取失败的目录跳过）。函数接受注入的 `now`，便于单元测试。
- **清除此文件的历史**：删除整个 `history/<key>/` 目录。

### 3. 快照的写入与删除（FR-2201、FR-2204）

**写入调度**（`recovery.js` 的纯函数 `createScheduler({ debounce: 2000, maxWait: 5000, now, setTimer })`）：

- 每次 `onChange` 时，对当前标签调用 `schedule(tab)`。距最后一次修改 2 秒，或距第一次未写入的修改 5 秒时触发写入，满足“最后一次输入 5 秒前的内容 100% 可恢复”（SC-001）。
- 写入时取 `editor.docRevision(tab.doc)`（CodeMirror 的 `Text` 对象）。若与上次已写入的是同一个对象则跳过，不重复序列化。
- 若标签已变干净（保存或撤销回原样），改为删除快照。
- 后台标签不会被编辑。外部重载只发生在干净标签上，脏标签只显示提示条、内容不变，所以调度只针对当前标签。

**写入数据**：`{ path, untitledNo, order: tabs.list.indexOf(tab), active, cursor: editor.docCursor(doc), bom, eol, content: editor.docText(doc) }`。`cursor` 为光标的 UTF-16 偏移，2026-12-20 补充；之前写入的快照没有此项，恢复时按打开文件的默认位置。全部发生在计时器回调中，不在按键路径上，满足 NFR-2201。

**删除时机**：

| 场景 | 删除方式 |
|---|---|
| `saveTab` 成功后 | `recovery_remove(id)` |
| `removeTabs`（关闭标签，未保存内容已在 `settleDirty` 中被保存或放弃） | 逐个 `recovery_remove` |
| Windows 关闭窗口、macOS `quitApp`，`settleDirty` 通过后、`writeSession` 之前 | `await recovery_clear()` |
| macOS 关闭窗口 | 经 `removeTabs`，逐个删除 |
| 只读内置文档 | 从不调度（`tab.readOnly` 或 `tab.bundled` 时直接返回） |

**失败提示**：`recovery_write` 失败时，在状态栏一次性提示“无法写入恢复快照”。按错误文本去重，本次运行中同一原因只提示一次，编辑不受影响。

### 4. 启动恢复（FR-2202、FR-2203）与 FR-811 的合并

**先处理中断的写入**（2026-12-27 补充）：`write_atomic` 先写 `<id>.json.<pid>.<seq>.tmp` 再改名，中途被强制结束会留下临时文件。每次运行首次调用 `recovery_list` 时（此时还没有标签，不会有正在进行的写入；程序只运行一个实例），由 `recovery::settle_temps` 逐个处理：

| 临时文件 | 处理 |
|---|---|
| 能解析，且没有可用的 `<id>.json` 或 `savedAt` 比它新 | 改名为 `<id>.json`，随后照常恢复 |
| 能解析，但不比 `<id>.json` 新 | 删除 |
| 不能解析（只写了一半） | 删除 |
| 临时文件或 `<id>.json` 读取失败 | 都保留，下次启动再处理 |

只处理 `recovery/` 中名称完全符合上述格式的文件，不碰用户文档所在的文件夹。升级前积累的残留也按此处理，可能出现一次较早内容的恢复提示；内容只进入标签，不写原文件。

启动 IIFE 中，在 `restoreSession()` 之前先调用 `recovery_list()`。Rust 对每个带路径的快照计算两个状态：

- `diskMissing`：文件已不存在；
- `diskChanged`：当前磁盘内容哈希不等于快照中的 `diskHash`。

合并由 `recovery.js` 的纯函数 `mergeTabs(sessionPaths, recovered)` 完成：

- **有会话时**：以会话标签（`restoreTabs` 开启时）为基础。路径与恢复项相同（按 `pathKey` 比较）的标签改用恢复内容，未命名的恢复项按 `order` 插入。
- **无会话时**：`restoreTabs` 关闭或会话为空时，只用恢复项，按 `order` 排序（FR-2203）。
- **活动标签**：沿用会话的活动标签。会话在每次切换标签时写入，比快照新；快照中的 `active` 只在写快照时更新，较早编辑过的标签可能仍标为活动（真机验收发现：曾因此激活了最左边的旧标签）。会话中没有活动标签时（未开启“启动时恢复上次的标签”，或上次活动的是未命名文档，会话中 `active` 记为 -1），取 `active` 为真且 `savedAt` 最晚的快照；都没有时激活第一个。
- **光标**：恢复的标签由 `editor.createDoc(content, …, cursor)` 建立，光标放在快照的 `cursor` 处（超出时放在末尾），首次显示时滚动到该处。

**恢复的标签**：

- 内容为快照内容，`format` 取快照中的 `bom` 与 `eol`。
- 编辑器的 `saved` 基准设为磁盘当前内容，磁盘缺失时为 `null`。这样标签显示为未保存，“查看差异”比较的正是磁盘最新内容（US1-3）。
- 恢复的标签沿用原 `recoveryId`。下一次调度会覆盖旧快照，因此再次崩溃也不会丢失。

**提示条**复用 `ExternalChange.createBanner`，新增三种状态（设计系统 3.3：每种最多两个按钮）：

| 状态 | 文案 | 按钮 |
|---|---|---|
| `recovered` | 已恢复上次未保存的修改。 | 查看差异（主按钮）· 丢弃恢复内容 |
| `recovered-changed` | 已恢复上次未保存的修改，磁盘上的文件在此期间已变化。 | 同上 |
| `recovered-deleted` | 已恢复上次未保存的修改，原文件已不存在，按 Ctrl+S 可保存回原路径。 | 知道了 |

`recovered-deleted` 同时设置 `editor.markUnsaved`，与 specs/018 的删除状态行为一致。

**两个按钮的行为**：

- **查看差异**：`HistoryDialog.compare({ before: 磁盘内容, after: 当前内容 })`。
- **丢弃恢复内容**：先 `confirm` 询问，再以 `discarded` 记入历史，然后 `applyExternalReload` 载入磁盘内容，并删除快照（US1-4）。

**正常退出不出现恢复提示**（US1-5、SC-003）：正常退出与关闭标签都会删除快照，所以启动时残留的快照必然来自异常结束。

### 5. 版本历史的记入点（FR-2205）

| 来源 | 位置 | 内容 |
|---|---|---|
| `save` | `lib.rs::save_file`：`write_atomic` 成功后、命令返回前同步调用 `history::record`（命令改为异步、不在主线程执行，并以全局锁串行化保存，保证退出前最后一次保存已记入、版本顺序与保存顺序一致） | 写入磁盘的原始字节；路径在 `help/` 内（内置文档）时跳过 |
| `external` | `app.js::handleFileChanged`：决定为 `reload`（干净标签）、调用 `applyExternalReload` 之前 | `DocFormat.join(docText, format)`，即重载前的磁盘内容 |
| `discarded` | `reloadCurrentFromDisk`（提示条“重新加载”）与“丢弃恢复内容” | 被放弃的编辑内容 |
| `before-restore` | 历史对话框“恢复此版本”之前 | 当前编辑内容 |

外部修改前的内容取自干净标签的编辑器文本，它与重载前的磁盘内容一致，Rust 端无需保留旧内容。

### 6. 版本历史对话框（FR-2206）

**入口**：

- 菜单“文件 → 版本历史…”，命令 `version-history`，无快捷键。
- 只在当前标签有路径且不是内置文档时可用：`TabMenu.can_history`，同时加入 `DOCUMENT_COMMANDS`。

**结构**（设计系统 3.2）：`.about-frame` → `.about-header`（标题“版本历史 — 文件名”，右上 `.dialog-close`）→ `.about-body`。宽度用标准档 `min(720px, calc(100vw - 48px))`。

- **左栏**：版本列表，最新在前，每项显示时间、来源、大小。
- **右栏**：顶部是“差异 / 全文”切换，下面为内容区，等宽字体；差异行使用新增设计变量 `--diff-add-bg`、`--diff-del-bg`，两种主题各一套色值。
- **底部按钮区**：“恢复此版本”（主按钮）、“复制全文”（次按钮）、“清除此文件的历史”（链接按钮，确认后执行）。
- 超过 10MB 的文件显示说明“文件超过 10MB，不记录版本历史”（边界情况）。

**差异计算**：`LineDiff.diff(aLines, bLines)` 使用 Myers O(ND) 算法，返回 `[{ op: '=' | '+' | '-', text }]`。连续相同的长片段折叠为“… 省略 N 行 …”。编辑距离 D 超过 5000 时返回 `{ tooLarge: true }`，界面提示“差异过大”，并改为显示全文。

**恢复此版本**：

1. 以 `before-restore` 记入当前内容。
2. 调用 `editor.replaceDoc(text)`：单个事务整篇替换，`isolateHistory` 使其成为一步撤销。
3. 标签的 `format` 保持不变：只替换正文（`DocFormat.split` 取版本的 LF 正文），保存时沿用该文件当前的换行符与 BOM（边界情况“换行符与 BOM”）。这样 `Ctrl+Z` 可完整撤回，撤回后标签重新变为干净。
4. 文档变为未保存（正文与已保存内容不同时），不写盘。

### 7. 与 specs/018 的交互

- 恢复标签的外部修改：标签是脏的，按 018 显示 `modified` 提示条，覆盖恢复提示条。用户选择“重新加载”时，被放弃的内容以 `discarded` 记入历史。
- 018 的自身保存去重依赖 `record_snapshot`，本规格不改变；`save_file` 新增的记入历史在其后、命令返回前执行，失败只写日志、不影响保存结果。
- 已知缺口：懒加载前的会话标签不受监测（018 的既有设计），这类标签在外部被修改时不会生成“外部修改前”版本。首次切换时读取的就是最新内容，此时没有可保留的旧内容。

### 8. 需求对应

| 需求 | 设计 |
|---|---|
| FR-2201 | 设计要点 3：调度（2 秒防抖 / 5 秒上限）与删除时机 |
| FR-2202 | 设计要点 4：`recovery_list`、提示条 |
| FR-2203 | 设计要点 4：`mergeTabs` 不依赖 `restoreTabs` |
| FR-2204 | 快照写入程序数据目录，不碰原文件；失败只提示一次 |
| FR-2205 | 设计要点 5：四个记入点 |
| FR-2206 | 设计要点 6：对话框 |
| FR-2207、FR-2208 | 设计要点 2：保留规则与去重 |
| FR-2209 | 使用指南新增一节并更新数据位置表 |
| NFR-2201 | 快照在计时器回调中执行，且跳过未变化的文档；按 `checklist.md` 在 1MB 文档上测量按键耗时 |
| NFR-2202 | `write_atomic` 增加 `sync_all`；历史先写正文、后写索引 |
| NFR-2203 | 只写 `app_local_data_dir` |
| NFR-2204 | 差异算法为自研纯 JS 小模块，零依赖 |

## IPC 契约变更

| 方法 | 方向 | 说明 |
|---|---|---|
| `recovery_write(id: String, snap: { path?: String, untitledNo: u32, order: u32, active: bool, cursor?: u64, bom: bool, eol: String, content: String })` | 前端 → 后端 | 原子写入 `recovery/<id>.json`；Rust 补 `savedAt`、`diskHash`。错误：id 非法、写入失败（返回错误文本） |
| `recovery_remove(id: String)` | 前端 → 后端 | 删除一个快照；不存在时视为成功 |
| `recovery_clear()` | 前端 → 后端 | 删除全部快照（正常退出时） |
| `recovery_list() -> Vec<{ id, path?, untitledNo, order, active, cursor?, bom, eol, content, savedAt, diskChanged: bool, diskMissing: bool, disk?: String }>` | 前端 → 后端 | 启动时列出残留快照；`disk` 为磁盘当前内容（存在时），供设定 `saved` 基准与比较差异；损坏的快照文件跳过并移到 `recovery/corrupt/` |
| `history_add(path: String, content: String, source: "external" \| "discarded" \| "before-restore") -> { added: bool, skipped?: "duplicate" \| "too-large" \| "bundled" }` | 前端 → 后端 | 记入一个版本并按保留规则清理；只接受 Markdown 路径 |
| `history_list(path: String) -> { versions: [{ id, time, source, size }], tooLarge: bool }` | 前端 → 后端 | 最新在前 |
| `history_read(path: String, id: String) -> String` | 前端 → 后端 | 版本原始内容（UTF-8 lossy）；id 必须属于该路径的索引 |
| `history_clear(path: String)` | 前端 → 后端 | 删除该文件的全部历史 |
| `save_file`（已有） | 前端 → 后端 | 行为增加：成功后以 `save` 记入历史再返回；改为异步命令（不在主线程执行），保存之间以全局锁串行化；返回值不变 |

`capabilities/default.json` 不变：以上均为应用自定义命令，不涉及插件权限。

## 测试策略

- **Rust 单元测试**：
  - 快照：写入、列出、删除往返；非法 id（`../x`、空串、过长）被拒绝；`diskChanged` 与 `diskMissing` 判定；损坏 JSON 被隔离。
  - 历史：记入后去重；第 51 个版本触发清理；注入 `now` 验证 90 天清理；超过 10MB 跳过；路径大小写与分隔符不同时映射到同一个键；先写正文后写索引时孤立文件被清扫；内置目录路径被拒绝。
  - `write_atomic` 的既有测试继续通过。
- **Node 单元测试**：`line-diff`（空文档、全增、全删、交错修改、超过上限）；`recovery.createScheduler`（用假时钟验证 2 秒防抖与 5 秒上限、变干净时转为删除）；`recovery.mergeTabs`（会话与恢复重叠、未命名插入、`restoreTabs` 关闭、活动标签选择）；`ExternalChange` 新增状态的文案与按钮数量。
- **手动验证**（`checklist.md`，Windows 与 macOS 各一遍）：任务管理器 / `kill -9` 强制结束；断电模拟（虚拟机强制关机）；US1–US4 全部场景；1MB 文档连续输入一分钟的卡顿与原文件修改时间；磁盘写满（只读卷或配额）时的提示。

## 体积影响

零新增依赖。前端约 3 个新脚本，合计约 15KB（未压缩），Rust 代码增量可忽略。安装包与免安装版仍远低于上限（宪章 VII）。

## 风险

- **`sync_all` 使每次保存多一次落盘**：保存耗时增加几毫秒（机械硬盘更多），换来断电安全，影响所有保存路径。在 `checklist.md` 中记录 1MB 文件保存耗时，前后对比。
- **大文档快照的序列化开销**：1MB 文本经 IPC 约需几毫秒。只在停止输入后或每 5 秒执行，且跳过未变化的文档；10MB 以上的文档在 025 中会以源代码模式打开，快照频率不变，需在 checklist 中实测。
- **快照内容为明文**：与原文件同样敏感，存放在用户自己的程序数据目录。使用指南写明位置与清除方法（随正常保存或退出自动删除，历史可在对话框中清除）。
- **卸载时勾选“删除应用程序数据”会同时删除历史**：使用指南中说明。
- **路径键大小写**：历史键按不区分大小写处理。macOS 上若用户使用区分大小写的 APFS 卷，两个仅大小写不同的文件会共用历史。这种情况极少，接受此限制，不做特殊处理。

## 未决问题

没有需要用户另行决策的问题。以下两处 spec 未写明的细节，本计划按保守方式处理，评审时确认即可：
  1. spec 未提“撤销回到未修改状态”：本计划在这种情况下也删除快照，避免下次启动误报恢复。
  2. 恢复的文件已被删除时，提示条只给“知道了”，不提供“查看差异”（没有可比较的磁盘版本）。
