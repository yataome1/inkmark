# 实施计划：快捷键与命令单一来源

**分支**: `027-shortcut-registry`（026 合并进 `main`（e48f1be）后切出） | **规格**: [spec.md](spec.md) | **目标版本**: 1.0.0

## 摘要

新增一份随包分发的登记表 `src/commands.json`，作为命令与快捷键的唯一来源（FR-2701）：

- **Rust** 在编译时用 `include_str!` 嵌入它，启动时用已有的 `serde_json` 解析。`menu.rs` 只保留菜单结构，按 id 取文字与快捷键（FR-2702、FR-2706），删除 `MAC_KEYS`。
- **前端** 在启动时 `fetch('commands.json')` 读取。新模块 `src/registry.js`（纯函数，Node 可测）从中派生出 `KEYMAP`、macOS 例外表、“键盘快捷键”列表和命令面板目录（FR-2703）。`shortcuts.js` 与 `commands.js` 删除，`platform-keys.js` 的 `MAC` 改为由登记表填入。
- **检查**（FR-2705）集中在新的 `test/registry.test.js`，Rust 侧只测解析与菜单取值。
- **行为不变**（NFR-2701）：重构前先生成两个平台的快照固件，重构后逐项比较。

不新增依赖，不改 IPC，不改 capabilities，不改用户可见行为。

## 技术上下文

| 项 | 选择 |
|---|---|
| 涉及进程 | 前端（`src/`）+ Rust（`src-tauri/src/menu.rs`） |
| 新增依赖 | 无。`serde`、`serde_json` 已是依赖 |
| 登记表 | `src/commands.json`（JSON，Prettier 按 JSON 格式化） |
| 测试方式 | `node --test`（登记表校验、派生结果、快照对比）；Rust 单元测试（解析、取值、两平台菜单快照）；手动按 `checklist.md` 在两个平台核对菜单与按键 |

## 宪章检查

| 原则 | 结论 |
|---|---|
| I 规格先行 | ✅ `spec.md` 已批准；设计逐条对应 FR-2701–FR-2707、NFR-2701–NFR-2704 |
| II 离线 | ✅ 登记表随包分发：Rust 编译时嵌入，前端从应用自身的 `frontendDist` 读取，不访问网络（FR-2704） |
| III Markdown 唯一真相 | ✅ 不涉及文档内容 |
| IV 不丢数据 | ✅ 不改任何命令的实现；“退出”仍走自定义项与未保存确认；快照对比保证快捷键不变 |
| V 安全默认 | ✅ 不新增 IPC 命令与权限；`fetch` 只读同源静态文件，CSP 的 `connect-src 'self'` 已允许；登记表不可由用户修改（FR-2704） |
| VI 简单 | ✅ 不加设置项，不开放自定义快捷键；净删除约 300 行重复的登记代码 |
| VII 轻量 | ✅ 零新增依赖；见“体积影响”，安装包变化 < 10KB（NFR-2702） |

## 变更文件

```
src/commands.json              新：登记表（唯一来源）
src/registry.js                新：纯函数，从登记表派生 keymap / macExceptions / shortcutGroups / paletteCommands / keysOf
src/platform-keys.js           改：MAC 不再写死，由 setMac(table) 在启动时填入（Node 测试同样从登记表填入）
src/app.js                     改：KEYMAP 改为启动时由 Registry 生成；按键守卫改按记录的 scope 判断
src/shortcuts.js               删：由 Registry.shortcutGroups(os) 取代
src/commands.js                删：由 Registry.paletteCommands(os) 取代
src/about.js                   改：快捷键列表读 Registry
src/palette.js / app.js        改：命令面板目录读 Registry
src/edit-menu.js               改：带快捷键的项改为 keysOf(id)；剪切、复制、粘贴、全选（系统项）仍写字面值
src/file-tree-ops.js           改：F2 / Delete 改为 keysOf('tree-rename') / keysOf('tree-delete')
src/find.js（或 app.js）         改：查找选项按钮的提示文字取 keysOf
src/index.html                 改：加载 registry.js，去掉 shortcuts.js、commands.js
src/tabs.js、src/external-change.js 改：快捷键提示文字使用时再取（登记表载入之后）
src-tauri/src/menu.rs          改：item(id) 从登记表取文字与快捷键；删除 MAC_KEYS；macOS 例外取自记录
src-tauri/src/registry.rs      新：include_str! + serde_json 解析（OnceLock），按 id 与平台查询（`find`）
test/registry.test.js          新：FR-2705 的全部检查、派生结果测试；检查函数在 test/helpers/registry-check.js（不随包分发）
test/helpers/registry.js       新：Node 中加载登记表
test/helpers/command-snapshot.js 新：计算前端快照（重构前读旧代码，重构后读登记表）
test/command-snapshot.test.js  新：NFR-2701 快照对比
test/fixtures/command-snapshot.json  新：重构前生成的前端快照（两平台）
src-tauri/src/snapshots/menu-{macos,windows}.txt  新：重构前生成的菜单快照
test/shortcuts.test.js、test/commands.test.js  删，检查并入 registry.test.js；test/guide.test.js 的菜单文字改为也取自登记表
scripts/command-snapshot.mjs   新：生成前端快照（只在重构前运行一次，之后用于再生成比较）
AGENTS.md §3                   改：快捷键条款（FR-2707）
.specify/memory/design-system.md  改：命令面板、查找选项提示中“快捷键”的来源说明（FR-2707）
```

## 设计要点

### 1. 登记表格式与位置（FR-2701、FR-2704）

**位置**：`src/commands.json`。放在 `src/` 下，前端可直接读取；Rust 用 `include_str!("../../src/commands.json")` 嵌入，不需要在打包时另行复制资源。

**格式**：一个对象，`groups` 定义“键盘快捷键”列表的分组顺序，`commands` 是记录数组，**按菜单顺序、按菜单分组排列**（NFR-2704：新命令插在所属菜单的位置，不集中追加在末尾）。

```json
{
  "groups": ["文件", "标签", "编辑", "段落", "格式", "表格", "文件树", "视图"],
  "commands": [
    { "id": "save", "label": "保存", "menu": "文件", "keys": ["Mod+S"], "list": { "group": "文件" } },
    { "id": "replace", "label": "替换", "menu": "编辑", "keys": ["Mod+H"], "mac": ["Alt+Mod+F"], "list": { "group": "编辑" } },
    { "id": "next-tab", "label": "下一个标签", "menu": "视图 › 标签", "keys": ["Ctrl+Tab", "Ctrl+PageDown"], "list": { "group": "标签" } },
    { "id": "heading:{n}", "each": [1, 6], "label": "{n} 级标题", "menu": "段落", "keys": ["Mod+{n}"], "list": { "group": "段落", "label": "1–6 级标题" } },
    { "id": "find-case", "label": "区分大小写", "keys": ["Alt+C"], "mac": ["Alt+Mod+C"], "scope": "findbar", "list": { "group": "编辑", "where": "查找栏" } },
    { "id": "quit", "label": "退出 Inkmark", "menu": "Inkmark", "keys": ["Mod+Q"], "scope": "menu", "os": "macos" }
  ]
}
```

字段：

| 字段 | 含义 |
|---|---|
| `id` | 命令 id，形如 `命令` 或 `命令:参数`，与菜单 id、命令面板 id 相同 |
| `label` | 菜单与命令面板中的文字 |
| `menu` | 所属菜单的显示路径（命令面板右侧显示）。没有 `menu` 的记录不进菜单与命令面板 |
| `keys` | 逻辑快捷键数组，可空；第一个用于菜单显示，全部进按键处理与列表 |
| `mac` | 与 `keys` 一一对应的 macOS 例外按键，只写需要例外的位置（`null` 表示不例外） |
| `scope` | `global`（默认）/ `cell`（表格单元格内）/ `findbar`（查找栏打开时）/ `tree`（文件树中）/ `editor`（由 CodeMirror 处理，不进 KEYMAP，如撤销重做）/ `menu`（只由原生菜单处理，不进 KEYMAP，如 macOS 的 ⌘Q）/ `display`（只在列表中显示，如 `Mod+滚轮`） |
| `os` | 只在某平台存在（`windows` / `macos`）。同一 id 可有两条记录，各带不同 `os` |
| `each` | 批量展开的范围 `[起, 止]`，`id`、`label`、`keys` 中的 `{n}` 依次替换 |
| `list` | 是否在“键盘快捷键”中显示：`group`、可选 `label`（默认同 `label` 去掉 `…`）、`where`、`order` |

`list.order` 只用于一个特例：“键盘快捷键”（F1）在“视图”组排第一，而它在“帮助”菜单中。组内其余项按记录顺序排列，与现有列表一致（已逐项核对，见要点 7）。

**为什么不用 build.rs 生成 Rust 代码**：

| 方案 | 优点 | 缺点 |
|---|---|---|
| `include_str!` + `serde_json` 运行时解析（采用） | 简单；JSON 改动自动触发重编译；解析约 80 条记录 < 1ms | 拼写错误要到运行（或 cargo test）时才发现，用单元测试兜底 |
| build.rs 生成 `const` 表 | 编译期发现错误，零解析开销 | build.rs 已承担 Windows 资源嵌入，再加代码生成增加复杂度；生成代码难读；收益只有不到 1ms |

**为什么不用 JS 文件做唯一来源**：Rust 无法可靠解析 JS；若在 JS 中嵌 JSON，Prettier（`singleQuote`）会把双引号改成单引号，破坏 JSON。

### 2. 前端加载

`app.js` 现有的启动函数（`(async () => { state.settings = await api.getSettings(); … })()`）中，与 `getSettings` 并行：

```js
const [settings, table] = await Promise.all([api.getSettings(), fetch('commands.json').then((r) => r.json())]);
Registry.load(table); // 填入 PlatformKeys 的 MAC，生成 KEYMAP 等
```

- `KEYMAP` 由 `const` 改为启动时赋值的 `let`。启动完成前 `editor` 为空，按键处理本就直接返回，行为不变。
- `fetch` 读同源静态文件，`connect-src 'self'` 已允许，不改 CSP。若读取失败（只可能是打包缺文件），启动报错显示在现有的错误提示中，CI 的快照测试保证文件存在。
- 不使用同步 XHR，也不经 IPC 传登记表：前者已不推荐，后者多一次往返且要新增命令。
- **先后顺序**：`Registry.load` 之前 `PlatformKeys` 的 macOS 例外表为空，因此顶层代码不得在启动前展开按键。合并后的代码中 `FileTreeOps.create`（`app.js` 顶层调用）在创建时计算 `forOs('F2')`、`forOs('Delete')`，改为按键时由 `keysOf` 取得；`tabs.js` 的“新建标签”“关闭标签”提示（`Mod+N`、`Mod+W`）与外部修改提示条的 `Mod+S`（`app.js` 传给 `ExternalChange.createBanner`）虽然没有 macOS 例外，也改为使用时再取（PR #16 审查后补充），`setMac` 的注释写明这一约束。`PlatformKeys.keymap` 已无调用方，删除。
- **Node 中**：与 `src/` 其他模块一样不使用 `require`，测试经 `test/helpers/registry.js` 加载登记表（设置全局 `PlatformKeys`、`Registry` 并调用 `load`），与浏览器中的启动过程相同。

### 3. 各列表的派生（FR-2702、FR-2703）

| 原列表 | 派生方式 |
|---|---|
| `app.js` 的 `KEYMAP` | `Registry.keymap(os)`：取 `scope` 不为 `tree`、`editor`、`menu`、`display` 的记录，展开 `each`，每个按键映射到 `[命令, 参数]`。参数为纯数字时转为数字（与现在 `['goto-tab', n]`、`['move-tab', -1]` 一致） |
| `platform-keys.js` 的 `MAC` | `Registry.macExceptions()`：由各记录的 `keys[i]` → `mac[i]` 汇总。`PlatformKeys.setMac(table)` 填入，`forOs`、`label` 不变 |
| `shortcuts.js` | `Registry.shortcutGroups()`：按 `groups` 顺序，组内按记录顺序（及 `order`）；`each` 记录合并为一行，按键显示为范围（`Mod+1…6`）；多个 `keys` 各占一行，与现状相同 |
| `commands.js` | `Registry.paletteCommands(os)`：有 `menu` 且适用于该平台的记录，展开 `each`；字段 `{ id, label, menu, keys }` 与现在相同，`keys` 只取第一个 |
| `menu.rs` 的文字与快捷键 | `registry::get(id, os)` 返回 `label` 与第一个按键（含 macOS 例外）；`MAC_KEYS` 删除 |
| `edit-menu.js` 的快捷键文字 | `Registry.keysOf(id)`；剪切、复制、粘贴、全选为系统项，仍写字面值（spec 边界情况） |
| `file-tree-ops.js` 的 F2、Delete | 记录 `tree-rename`、`tree-delete`（`scope: "tree"`），`keysOf` 取按键 |

**按键守卫**：`app.js` 中现在按命令名前缀判断作用范围（`hit[0].startsWith('table-')`、`hit[0] in FIND_TOGGLES`）。改为 KEYMAP 的值附带 `scope`，守卫按 `scope` 判断；`paste-plain`、`FORMAT` 的焦点判断不变。

**菜单结构**（FR-2706）：`menu.rs` 仍编排顺序、分组、分隔线、子菜单、动态“最近打开”、系统预置项与访问键 `(&F)`。每一项改为 `i("save")`，不再写文字与快捷键：

```rust
fn item<R: Runtime>(app: &AppHandle<R>, id: &str) -> tauri::Result<MenuItem<R>> {
    let c = registry::get(id, OS).expect("menu.rs 引用了未登记的 id"); // node 测试保证都已登记
    // Windows：`文字\t快捷键`；macOS：accelerator（已按例外替换，Mod → Cmd）
}
```

勾选项（`toggle-restore-tabs`、`theme:*`）与“收藏当前文件”同样从登记表取初始文字；“取消收藏当前文件”的动态文字留在 `sync` 中（动态菜单，不进登记表）。`sync` 的启用列表不变（不属于本规格）。

### 4. 自动检查（FR-2705）

| 检查 | 位置 |
|---|---|
| 登记表结构合法（必填字段、`mac` 与 `keys` 长度一致、`each` 合法、`groups` 包含所有 `list.group`） | `test/registry.test.js` |
| 同一平台展开后的按键不重复（按 `scope` 分开：`global` 与 `cell`/`findbar` 之间也不得重复，`tree` 单独检查） | `test/registry.test.js`，失败信息列出两条记录的 id 与平台 |
| macOS 例外不与其他按键冲突；同一逻辑按键在两条记录中的例外不同 | `test/registry.test.js` |
| macOS 不占用系统快捷键、⌥ 不单独作修饰键（沿用现有检查；`scope: "menu"` 的 macOS ⌘Q 本就是系统“退出”，跳过） | `test/registry.test.js` |
| 每个登记的命令在前端有实现（`COMMANDS`、`FORMAT`、`link:`，以及 `scope` 为 `findbar`、`cell`、`tree` 的处理表） | `test/registry.test.js`（沿用 `commands.test.js` 的解析方式） |
| `menu.rs` 中每个 `i("…")` 的 id 都已登记，且登记表中每条有 `menu` 的记录都出现在 `menu.rs` 中（两平台合并比较） | `test/registry.test.js`（解析 `menu.rs` 源码） |
| 按平台：`spec(os)` 中的菜单项 id 与登记表中适用于该平台、有 `menu` 的记录一一对应（如删除 Windows 的 `about` 记录即失败） | `src-tauri/src/menu.rs` 的 `#[cfg(test)]`（PR #16 审查后补充） |
| 有快捷键且 `scope` 不是 `menu`、`editor` 的记录必须有 `list`（在“键盘快捷键”中显示）；`editor` 记录的每个按键必须由某条有 `list` 的记录列出（如 `undo` 由 `list-undo` 列出） | `test/registry.test.js`（PR #16 审查后补充，取代旧 `shortcuts.test.js` 的“KEYMAP / 菜单的快捷键都在列表中”） |
| 命令名中的汉字都有拼音首字母（沿用 024） | `test/registry.test.js` |
| 登记表可解析；`item` 取值与例外替换正确 | `src-tauri/src/registry.rs` 的 `#[cfg(test)]` |
| 菜单快照（见要点 5） | `src-tauri/src/menu.rs` 的 `#[cfg(test)]` |

### 5. 快照对比（NFR-2701）

**原则**：先在重构前的代码上生成快照并提交，再开始重构；重构后测试与快照比较，任何差异都失败。

**前端快照** `test/fixtures/command-snapshot.json`，由 `scripts/command-snapshot.mjs` 生成，对 `windows`、`macos` 各一份：

- KEYMAP：从 `app.js` 取出 `KEYMAP` 对象字面量，在 `node:vm` 中用真实的 `PlatformKeys` 求值，得到“平台按键 → [命令, 参数]”。重构后改为调用 `Registry.keymap(os)`，并附加 `scope`（快照只比较按键与命令、参数）。
- macOS 例外表：`PlatformKeys.MAC`。
- 快捷键列表：`SHORTCUTS` 每行的组、文字、显示按键（`PlatformKeys.label`）与 `where`。
- 命令面板：`Commands.forOs(os)` 的 `id`、`label`、`menu`、显示按键。
- 右键菜单与文件树菜单：`edit-menu.js`、`file-tree-ops.js` 中每项的文字与显示按键。

**菜单快照**：菜单由 `#[cfg]` 按平台编译，只能在各自平台生成。做法是在重构前先做一次**不改行为的整理**：把 `build` 拆成纯函数 `fn spec() -> Vec<Node>`（`Node` 为子菜单 / 项 / 勾选项 / 系统项 / 分隔线，含 id、文字、快捷键）和把 `Node` 建成 tauri 菜单的 `fn realize`。`spec()` 可在 `cargo test` 中直接调用，输出为缩进文本，与 `src-tauri/src/snapshots/menu-{os}.txt` 比较。

- `spec(os)` 以平台为参数，不再用 `#[cfg]` 区分两平台的菜单结构（`realize` 传入编译平台），因此两份快照都可在任一平台生成和比较：每个平台的 `cargo test` 都比较两份快照，其中与编译平台相同的一份就是该平台实际建出的菜单。两份快照在本机生成后提交，CI 的 Windows 作业以 Windows 编译结果再比较一次；快照文件不存在时测试输出完整快照并失败。两份都提交后才开始引入登记表。（实施时调整：原计划 Windows 快照从 CI 日志取回，改为参数化后本机生成、CI 校验，效果相同且两平台互相覆盖。）
- 整理本身的正确性：`spec()` 拆分前后，`commands.test.js`（解析 `menu.rs` 的 id、文字、快捷键）结果不变；手动在 macOS 上比较菜单栏截图。

**手动核对**：按 `checklist.md` 在两个平台按一遍全部快捷键（含 macOS 网页拦截后菜单不再触发的情况，spec US2 场景 2）。

### 6. 迁移步骤

1. 生成并提交前端快照；`menu.rs` 拆出 `spec()`，生成并提交两平台菜单快照，加入快照测试（此时全部通过）。
2. 新增 `src/commands.json`（由现有 `commands.js`、`shortcuts.js`、`KEYMAP`、`MAC` 合并而来，可用一次性脚本生成初稿再手工整理）与 `src/registry.js`、`test/registry.test.js`。
3. 前端逐一替换：`MAC` → `KEYMAP` → 快捷键列表 → 命令面板 → 右键菜单与文件树。每一步快照测试通过后提交。
4. Rust：新增 `registry.rs`，`menu.rs` 的 `spec()` 改为按 id 取值，删除 `MAC_KEYS`，菜单快照测试通过后提交。
5. 删除 `shortcuts.js`、`commands.js` 与旧测试中已被取代的部分；更新 `index.html`。
6. 更新 `AGENTS.md` §3 与设计系统（FR-2707）。
7. 验证 SC-001、SC-003、SC-004（见测试策略）。

### 7. 已核对的特殊情况

- **范围快捷键**：`heading:{n}`（1–6）、`goto-tab:{n}`（1–8）用 `each`；`goto-tab:9`“最后一个标签”单独一条。列表中分别显示“1–6 级标题 `Mod+1…6`”“跳到第 1–8 个标签 `Alt+1…8`”。KEYMAP 现在把 `Alt+9` 也映射为 `['goto-tab', 9]`，与单独一条的结果相同。
- **一个命令多个快捷键**：`next-tab`、`prev-tab` 各两个；菜单显示第一个，列表与 KEYMAP 两个都有，与现状一致。
- **只在 macOS 菜单中的撤销、重做**：两条记录 `os: "macos"`、`scope: "editor"`（不进 KEYMAP，由 CodeMirror 处理）；列表需要两个平台都显示，因此另有两条 id 为 `list-undo`、`list-redo`、`scope: "display"`、无 `menu` 的列表记录，保持“一个 id 每平台最多一条”的检查简单。
- **平台不同的同一命令**：`quit`、`default-editor`、`about` 各两条，带不同 `os` 与 `menu`。
- **只在列表中的项**：`Mod+滚轮`（`scope: "display"`），以及表格单元格内的“单元格内换行 `Shift+Enter`”（由 CodeMirror 处理，`scope: "display"`）。
- **文件树**：`tree-rename`（F2，macOS `Enter`）、`tree-delete`（Delete，macOS `Mod+Backspace`），`scope: "tree"`，不进全局按键处理；列表“文件树”组。
- **查找选项**：`find-case`、`find-word`、`find-regex`（`scope: "findbar"`），列表“编辑”组，位于“全部替换”与“在文件夹中搜索”之间。
- **列表中的文字与菜单不同**：“打开” vs “打开…”、“打开文件夹” vs “打开文件夹…”、“命令面板” vs “命令面板…”、“跳到最后一个标签” vs “最后一个标签”。`list.label` 默认取 `label` 并去掉结尾的 `…`，其余用 `list.label` 显式写出。

## IPC 契约变更

无。登记表由前端从静态文件读取，菜单 id 与 `command` 事件不变。

## 测试策略

- **Node**：`registry.test.js`（要点 4 的全部检查；`each`、多快捷键、`order`、`list.label` 的派生；参数转数字）；`command-snapshot.test.js`（与固件逐项相等）；`platform-keys.test.js` 改为先 `setMac(Registry.macExceptions())`。
- **Rust**：`registry.rs`（解析、按平台取值、例外替换、未登记 id 返回错误）；`menu.rs`（`spec()` 与快照文件相等，两平台各在 CI 上跑）。
- **SC-001**：在测试中构造一份临时登记表（复制 `commands.json` 再加一条带快捷键与 macOS 例外的测试命令），断言 `keymap`、`shortcutGroups`、`paletteCommands` 都包含它、macOS 按键正确；Rust 侧用临时表按 id 生成菜单项，断言两平台的文字与快捷键正确。菜单项在菜单中的位置仍由 `menu.rs` 编排（FR-2706），新命令在 `menu.rs` 中只写一处 `i("id")`，不写文字与快捷键。
- **SC-003**：测试中分别注入重复按键、未实现命令、冲突的 macOS 例外，断言校验函数返回的错误列出具体 id 与平台。
- **SC-004**：在临时 Git 仓库中，从同一提交切两个分支，各在不同菜单分组中插入一条记录，合并无冲突（脚本化为 `test/registry.test.js` 中的一条测试，使用系统 `git`，CI 两平台都有）。
- **手动**：两个平台对照快照按全部快捷键；菜单显示文字截图对比；命令面板与“键盘快捷键”对话框目视检查。

## 体积影响

| 部分 | 变化 |
|---|---|
| 前端 | `commands.json` 约 12KB、`registry.js` 约 4KB；删除 `shortcuts.js`（约 4KB）、`commands.js`（约 5KB）与 `KEYMAP`、`MAC`（约 3KB）。净增约 +4KB 未压缩 |
| Rust | 嵌入 JSON 约 12KB，菜单代码与 `MAC_KEYS` 减少约 3KB；`serde_json` 已链接，不增加代码 |
| 合计 | 安装包变化约 +10KB 以内（压缩后更小），满足 NFR-2702；实现后实测并记入 checklist |

启动开销：前端多一次同源 `fetch`（与 `getSettings` 并行），Rust 解析 < 1ms，NFR-2703 在启动计时的误差范围内，实现后按 025 的测量方法记录。

## 对文档的修改（FR-2707）

**AGENTS.md §3** 的“快捷键”条款改为：

> 快捷键与菜单命令只在 `src/commands.json` 登记（specs/027）：文字、逻辑快捷键、macOS 例外、作用范围、快捷键列表分组都写在一条记录中，按所属菜单的位置插入，不追加在末尾。`menu.rs` 只编排菜单结构并按 id 引用；前端的按键处理、快捷键列表、命令面板由登记表派生。WebView2 有焦点时菜单快捷键不触发，所有全局快捷键仍由前端处理。`npm test` 检查重复按键、冲突的 macOS 例外和未实现的命令。

**设计系统**：命令面板结果项与查找选项提示中的“快捷键”说明改为“取自命令登记表，按平台显示”，版本号按当时 main 顺延一个修订号（文字说明，不改视觉）。

## 风险

| 风险 | 应对 |
|---|---|
| 菜单在 Rust 中于窗口创建时构建，早于前端读取登记表 | 两边各自读同一份文件（Rust 编译时嵌入、前端运行时读取），不存在先后依赖；打包时 `frontendDist` 与 Rust 嵌入来自同一提交，CI 快照测试保证一致 |
| Windows 菜单文字格式（`文字\tCtrl+…`、访问键 `(&F)`） | 格式化代码不变，只换数据来源；菜单快照逐字比较 |
| `menu.rs` 拆出 `spec()` 的整理本身改变菜单 | 整理在快照生成之前完成，所以用 `commands.test.js` 的解析结果与 macOS 实机截图验证整理前后一致；整理单独提交 |
| Windows 快照只能在 CI 生成 | 快照缺失时测试打印完整内容并失败，从 CI 日志取回；提交前在 checklist 记录来源运行号 |
| 参数类型：KEYMAP 传数字、菜单与命令面板传字符串 | 派生 KEYMAP 时把纯数字参数转数字，与现状一致；快照比较参数类型 |
| `fetch` 读取失败导致启动后无快捷键 | 只可能是打包遗漏。`frontendDist` 为 `../src`，`commands.json` 与其他前端文件一样嵌入可执行文件，产物中没有单独的文件可查（实施时调整：不在 CI 打包步骤中检查）；改为 Node 测试断言 `app.js` 读取的路径在 `src/` 中存在，Rust 的 `include_str!` 在编译期要求同一文件存在；读取失败时后果与 `getSettings` 失败相同：启动函数中止，窗口保持空白，不会以缺少快捷键的状态静默运行。只可能因打包缺陷发生，由 `npm test`（路径存在）、`cargo test`（`include_str!` 与快照）以及发布作业依赖的 `check` 作业保证 |
| 与进行中的其他分支冲突 | 本规格在 026 合并后立即实现；实现期间若有其他分支新增命令，合并时把它们的登记迁移到 `commands.json` |

## 与 026 的关系

026（PR #14，合并提交 e48f1be）新增“复制为富文本”（`copy-rich`，`Mod+Shift+C`），登记在 `KEYMAP`、`menu.rs`、`shortcuts.js`、`commands.js` 与右键菜单中，`copy-rich` 作为普通记录迁入登记表。`027-shortcut-registry` 由 `docs/027-shortcut-registry`（spec 与 plan）合并 `main` 得到，已对照合并后的代码（024 的 `commands.js` 与文件树快捷键、025 的查找选项与全部替换、026 的复制为富文本）复核本计划。

**不在本次范围**：标签右键菜单与起始页（`app.js`）、标签按钮提示（`tabs.js`）、表格单元格右键菜单（`table.js`）中也写有快捷键字面值。spec 只要求编辑区右键菜单引用登记表，这几处保持不变，另行记录。

## 发现的 spec 问题（需确认）

1. **SC-001 的“1 处”**：按本计划，新命令只需在 `commands.json` 中加一条记录。但若它需要出现在“键盘快捷键”列表中排序特殊的位置，还要写 `list.order`；这仍在同一条记录内，计划按“1 处”理解。
2. **撤销、重做与“单元格内换行”**：它们出现在列表中，但不由全局按键处理（CodeMirror 处理）。计划以 `scope: "editor"` / `"display"` 记录登记，FR-2705 的“已实现”检查对这两类跳过。
3. **快照中的菜单整理**：为能在测试中比较菜单，需要先把 `menu.rs` 拆成“数据 + 构建”两步。这是不改行为的重构，属于本规格范围内的准备工作，计划不另写 spec。
