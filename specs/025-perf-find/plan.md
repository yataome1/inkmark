# 实施计划：长文档性能与查找替换增强

**分支**: `025-perf-find`（基于 `main`，在 023 合并后实现） | **规格**: [spec.md](spec.md) | **目标版本**: 1.0.0 | **创建日期**: 2026-12-20

## 摘要

**性能**：即时渲染的块级装饰从“每次修改、每次移动光标都整篇重建”改为按块缓存，只重算受影响的块。

- 受影响的块包括：修改区间内的块、光标进出的块、查找匹配有变化的块，以及后台解析新推进到的区域。
- 行内装饰原本就只算可视区域，保持不变。
- 字数和大纲的计算移到 Web Worker，不再占用输入线程。
- 超过 5MB 的文件默认以源代码模式打开，并显示提示条。
- 新增可重复执行的基准：`scripts/bench-docs.mjs` 生成基准文档，`scripts/bench-probe.js` 在 WebView 控制台中测量 p95。

**查找替换**：

- 查找栏新增三个开关：区分大小写、全词匹配、正则表达式。新增“替换”按钮（逐个替换），支持 `$1`…`$9`、`$&`、`$$`。
- 所有查找都经由与 024 共用的 `SearchQuery.compile()` 构造匹配用的 `RegExp`，保证编辑区查找与工作区搜索的语义一致。
- 用户输入的正则在 Worker 中执行，超时 2 秒就终止 Worker，以此处理灾难性回溯。
- 开关状态保存在 `settings.json` 的 `find` 字段。

不新增第三方依赖，不新增 IPC 命令。

## 技术上下文

| 项 | 选择 |
|---|---|
| 涉及部分 | 前端（`live-preview.js`、`find.js`、`app.js` 等）；Rust 只改 `settings.rs` 默认值，以及 `menu.rs` 中的 macOS 例外表与“全部替换”菜单项 |
| 新增依赖 | 无。使用 `@codemirror/state` 的 `ChangeSet.iterChangedRanges` 与 `mapPos`（已打包进 `vendor/cm.js`），以及浏览器自带的 `Worker`、`RegExp` |
| 共用模块 | `src/search-query.js`：接口 `compile({ text, caseSensitive, wholeWord, regex }) -> { re } \| { error }`，与 024 共用。谁先实现谁创建该文件，另一方复用 |
| CSP | 不变：`worker-src` 未设置时回退到 `script-src 'self'`，允许 `new Worker('worker.js')`（同源文件）；不使用 blob Worker |
| 测试方式 | `node --test` 测纯函数：块缓存的脏区间计算、`compile`、匹配收集、替换串展开、UTF-8 字节数；基准脚本加控制台探针测 p95；`checklist.md` 手动验收 |

## 宪章检查

| 原则 | 结论 |
|---|---|
| I 规格先行 | ✅ spec 已批准（2026-12-20）。设计逐条对应 FR-2501–FR-2507、NFR-2501–NFR-2503。有几处需要改 spec，见“需改 spec 的地方” |
| II 离线 | ✅ Worker 脚本随包分发，无网络 |
| III Markdown 唯一真相 | ✅ 性能改动只影响装饰的计算方式，文档文本不变；替换仍是用户发起的编辑，一次可撤销 |
| IV 不丢数据 | ✅ 不涉及写文件；大文件以源代码模式打开，不影响保存与保真；正则超时只终止查找，不影响编辑 |
| V 安全默认 | ✅ 不改 CSP 与权限；Worker 只接收文本与 `RegExp`，不访问系统能力 |
| VI 简单 | ✅ 5MB 阈值固定、超时固定，不加设置项；匹配规则只有一份（`search-query.js`），与 024 共用；不做在选区内查找、查找历史、保留大小写的替换 |
| VII 轻量 | ✅ 新增约 12KB 未压缩 JS，体积影响可忽略（NFR-2503） |

## 变更文件

```
src/block-cache.js        新（纯函数，Node 可测）：块条目的映射、脏区间合并与判定、复用/重算决策
src/live-preview.js       改：blocks StateField 改为 { deco, entries } 并按块增量更新；TableWidget 预计算 marksKey；
                          headingsOf 仅在存在 [TOC] 时按需计算；isHidden / moveIntoBlock 读 deco
src/search-query.js       新或复用（与 024 共用，纯函数，Node 可测）：compile({ text, caseSensitive, wholeWord, regex })
                          -> { re } | { error }；字面转义、标志、全词匹配的 CJK 规则都在这里
src/find-utils.js         新（纯函数，Node 可测）：collectMatches（exec 循环、空匹配、上限、跨 \0 / 跨行过滤）、
                          expandReplacement、utf8Length
src/worker.js             新：Web Worker 脚本，importScripts('text-utils.js', 'find-utils.js')；处理 panels 与 regex 两类任务
src/find.js               改：查找选项；一律经 SearchQuery.compile 构造匹配；用户正则经 Worker；空匹配；10000 上限；
                          replaceOne；replaceAll 支持捕获组
src/app.js                改：查找栏开关与持久化、替换按钮、快捷键；字数与大纲改由 Worker 计算、大纲未变时不重建 DOM；
                          超过 5MB 以源代码模式打开及其提示条；查找刷新的防抖随文档大小调整
src/external-change.js    改：提示条新增 large-file 状态
src/index.html            改：查找栏增加三个开关与“替换”按钮；引入 search-query.js、find-utils.js
src/styles.css            改：.find-toggle（按下态）、正则错误态、空匹配标记 .im-find-empty
src/platform-keys.js      改：MAC 例外表增加 Alt+C/W/R → Alt+Mod+C/W/R
src/shortcuts.js          改：快捷键列表新增四项
src-tauri/src/menu.rs     改：MAC_KEYS 与 platform-keys 同步（测试检查一致性）；“编辑”菜单新增“全部替换”（Mod+Alt+Enter）
src-tauri/src/settings.rs 改：defaults() 增加 "find": { "caseSensitive": false, "wholeWord": false, "regex": false }
scripts/bench-docs.mjs    新：生成基准文档（1MB / 2 万行与 20MB），纯 node，固定随机种子
scripts/bench-probe.js    新：在开发版 WebView 控制台中粘贴执行的测量脚本，输出 p50 / p95
scripts/bench-webkit.swift 新：macOS 上自动测量用的 WKWebView 壳（系统 WebKit，自定义协议加载 src/，与 Tauri 相同），
                          不打包进安装包
resources/samples/使用指南.md 改：查找选项、逐个替换、正则替换、大文件说明
test/block-cache.test.js、test/find-utils.test.js（新），test/search-query.test.js（新或由 024 创建后补充用例），
test/shortcuts.test.js（扩充）
```

## 设计要点

### 1. 现状瓶颈（FR-2501）

`blocks` StateField 在以下情况调用 `buildBlocks(tr.state)`：`docChanged`、`tr.selection`（包括每一次方向键）、查找高亮变化、语法树推进。`buildBlocks` 每次都做这些事：

- **遍历整棵语法树**的块级节点（列表和引用会递归进去）。
- **对每个表格**调用 `tableModel`：逐行切片解析单元格，再为每格计算查找匹配。
- **为每个块新建部件对象**，最后用 `Decoration.set(out, true)` 排序。
- **CodeMirror 比较新旧装饰**时，对每个部件调用 `eq`。`TableWidget.eq` 每次都对整张表的 `marks` 做 `JSON.stringify`，在 200 个表格的基准文档上，这是每次按键都要付出的固定成本。
- **对含 `[TOC]` 的文档**，每次都重算全部标题（`headingsOf`）。

此外还有两处输入期间的开销：

- **后台解析推进时**：语法树在后台继续解析长文档的过程中，每推进一段都触发一次整篇重建。
- **查找栏打开时**：每次输入停顿 150ms 后，`Finder.refresh` 都对全文重建 `visibleText`（`ensureSyntaxTree` 到文末，再整体排序隐藏区间）。

`buildInline` 只遍历 `view.visibleRanges`，成本与可视区成正比，本计划不改。

### 2. 块级装饰按块缓存（FR-2501）

**数据结构**：StateField 的值改为 `{ deco: DecorationSet, entries: Entry[] }`。`entries` 按位置排序，一个条目对应一个产生块级装饰的节点（MathBlock、FencedCode、Table、`[TOC]` 段落，023 合并后加上 FrontMatter）：

```
Entry = { from, to, name, active, matchKey, ranges: Range<Decoration>[] }
```

其中 `from`、`to` 为整行边界。

**更新规则**：每个事务按下列步骤处理，判定逻辑都是 `block-cache.js` 中的纯函数。

1. **映射**：对 `docChanged` 的事务，用 `tr.changes.mapPos` 映射所有条目和它们的 `ranges`。若映射后某条目与修改区间相交，标为脏。
2. **收集脏区间**，并合并成有序、不重叠的区间表：
   - 修改区间：`tr.changes.iterChangedRanges((fA, tA, fB, tB) => …)` 中的 `[fB, tB]`，扩展到整行。
   - 光标变化：新旧选区各自所在的块（旧选区先映射到新文档）。这样只有被进入或离开的块需要切换 `active`。
   - 查找变化（`Finder.changed(tr)`）：新旧匹配集合中，`current` 标记或位置不同的匹配所在的块。
   - 语法树推进（文档未变而 `syntaxTree` 不同）：`[旧树 length, 新树 length]`。另外，若新树中某个顶层块的边界与映射后的条目不一致（如新输入的 ```` ``` ```` 把下方整段变成代码块），从该处起标脏，直到边界重新一致为止。
   - 修改还会改变它**上方**的块（PR #13 审查）：GFM 表格分隔行把上一行变成表头，并结束再上一行所在的段落（普通的 `[toc]` 行因此成为目录块）；setext 下划线把整段变成标题；删掉 Front Matter、围栏等跨过修改处的块的结束行，整块重新解释。因此重扫的起点取以下几处中最靠前的：修改前一行所在块的开头；与该块之间没有空行的前一个块的开头；映射后的旧条目中起点之前或跨过起点的最后一个条目的开头。隔着空行的更前面的块不受影响。
   - Front Matter 的判定（023）会读到 lezer 不知道的后文，复用旧树时它可能在远处修改后才出现或消失：新树开头的 Front Matter 与旧条目不同时，从文档开头重扫（只比较条目，成本与块数成正比）。
3. **扫描顶层块**：用 `tree.iterate` 只遍历块级节点，不进入段落等叶块，并跳过整段落在脏区间之外、且与条目边界一致的节点。这种扫描的成本与块数成正比，在基准文档上约 1 万个节点，且不读取文本。
   - 对脏区间内的节点，按原有规则重新生成装饰，逻辑与现在的 `buildBlocks` 分支相同，只是改为对单个节点执行。
   - 对干净节点，直接复用原条目的 `ranges`。
4. **重新组装**：只有至少一个条目变化时才用 `RangeSetBuilder` 按序重建 `deco`；条目都没变化时返回原值，CodeMirror 不会再逐个比较部件。

**特殊情况**：

- **主题切换等刷新**：`refresh` 效果（主题变化、输入法结束、拖选结束）仍然整篇重建，这类情况很少发生。
- **输入法组合期间**：与现在相同，只映射装饰，不重算（`input.type.compose`）。
- **拖选期间**：与现在相同，`dragging` 为真时只映射。
- **`[TOC]`**：目录依赖全文标题。只在文档有 `[TOC]` 条目时，并且在 `docChanged` 而非单纯移动光标时，才重算 `headingsOf`，标题的 `key` 变了才重建 `TocWidget`。
- **`TableWidget`**：在构造时预先算好 `marksKey` 字符串，`eq` 只比较字符串。

**不采用“只算可视区”**：块级部件影响文档高度，可视区外若不放部件，滚动时高度会跳变，从而破坏锚定（FR-606）和滚动条。因此块级装饰仍覆盖全文，只是改为增量计算。

**兼容性检查**：

| 功能 | 影响与处理 |
|---|---|
| 锚定（`anchor.js`，FR-606） | 不依赖 `blocks` 的内部结构；`isHidden` 改为读 `field.deco` |
| 上下方向键进入块（`moveIntoBlock`） | 改为读 `field.deco`，判断 `BlockWidget`（023 合并后另加 `FrontMatterWidget`） |
| 查找高亮 | 表格单元格的高亮在块内，按第 2 步的“查找变化”标脏；文本高亮由 `Finder.extension` 提供，不受影响 |
| 表格编辑（`TableWidget.updateDOM`） | 只有被编辑的表格是脏块，其余表格的部件不被比较、不重绘（US1-5） |
| 打字机 / 专注模式 | 是独立的 `transactionExtender` 和 ViewPlugin，不受影响 |
| 023 的 FrontMatter | 作为一个块条目，展开条件为光标在区段内或当前查找匹配在区段内，与第 2 步的两类脏区间一致 |
| 023 的提示块 | 在 `buildInline` 中，可视区范围内计算，不受影响 |
| Mermaid | `svgDone` 缓存与 300ms 防抖不变；块未变时连部件都不重建，避免重复调用 `updateDOM` |

**正确性核对开关**：保留整篇重建函数 `rebuildAll`。在开发版中，可以在控制台设置 `LivePreview.verifyIncremental = true`，每次增量更新后再整篇重建一次，比较两者的块条目与装饰。这个开关只用于实现阶段核对正确性，默认关闭，不是用户设置。

### 3. 大纲与字数不阻塞输入（FR-2503）

- **改为 Worker 计算**：现在 `onChange` 经 250ms 防抖后执行 `updatePanels`，在主线程上做 `getValue`、`countWords`、`parseHeadings` 并重建大纲 DOM。改为：
  - `editor.getValue()` 仍在主线程（1MB 约 1–2ms），把文本 `postMessage` 给常驻的 panels Worker；
  - Worker 中 `importScripts('text-utils.js')` 计算 `{ words, chars, headings }` 后返回。023 对 Front Matter 的跳过逻辑在 `text-utils.js` 中，自动生效；
  - 用请求编号丢弃过期结果。
- **大纲不变时不重建**：比较 `headings` 的键（级别、文字、行号），未变时不重建大纲 DOM。
- **防抖随文档大小调整**：`< 200KB` 时 250ms；更大时 800ms。
- **Worker 不可用时**（创建失败）：退回主线程计算，防抖改为 800ms。
- `requestIdleCallback` 在 macOS 12 的 WebKit 上不可用，因此不使用。

### 4. 超过 5MB 的文件（FR-2502）

- **判定**：`FindUtils.utf8Length(content)` 计算文件字节数（20MB 约 20ms，只算一次），超过 `5 * 1024 * 1024` 即为大文件。判定发生在 `docFields`，适用于所有打开入口：打开、恢复标签、懒加载、外部重载。
- **打开方式**：大文件调用 `editor.createDoc(body, readOnly, true)`，即以源代码模式创建（已有参数）。标签上记 `largeFile: true`，提示条状态为 `large-file`。
- **提示条**：复用 `ExternalChange.createBanner`，新增 `large-file` 状态（设计系统 3.3：最多 2 个按钮）：

  | 状态 | 文案 | 按钮 |
  |---|---|---|
  | `large-file` | 文件较大，已用源代码模式打开以保证流畅。 | 仍切换到即时渲染（次按钮）· 知道了（链接按钮） |

  - 点“仍切换到即时渲染”或按 `Ctrl+/`：执行 `toggleSourceMode`，并把标签的 `largeNotice` 设为已处理，不再提示（US2-2）。
  - 优先级：外部修改（018）和恢复提示（022）先显示，`large-file` 最后显示。
  - 022 也会给 `external-change.js` 增加状态，两边只各自在 `show` 的分支中加一项，合并时容易解决冲突。
- **20MB 文件**（SC-003）：源代码模式没有即时渲染装饰；语法高亮的解析由 CodeMirror 在后台按时间片进行；字数和大纲在 Worker 中计算。主线程只剩 IPC 读取、`DocFormat.split` 和 `EditorState.create`，预计 3 秒内可以输入，checklist 中实测。

### 5. 查找选项（FR-2504、FR-2506）

**状态**：`app.js` 的 `findOptions = { caseSensitive, wholeWord, regex }`。启动时从 `state.settings.find` 读取；切换时立即生效（重新查找），并调用 `api.setSettings({ find })` 持久化（US3-6）。`settings.rs` 的 `defaults()` 增加 `find`。`set_settings` 已支持任意顶层字段，IPC 不变。

**界面**（`index.html`、`styles.css`）：

- 查找输入框右侧放三个 `button.find-toggle`，文字分别为 `Aa`、`ab`（带下划线）、`.*`。用 `aria-pressed` 表示开关状态，`title` 中写名称和快捷键。按下态用 `--accent` 文字和 `--hover` 底色。
- `compile` 返回 `{ error }` 时，输入框加错误态边框（使用设计系统现有的错误色变量，没有则在设计系统中登记），`#find-count` 显示 `error` 的文字“正则表达式有误”，不高亮任何结果（US3-5）。
- 遵循设计系统，不引入硬编码色值。

**构造匹配：一律经由 `SearchQuery.compile`**（与 024 共用）。

- 调用 `SearchQuery.compile({ text, caseSensitive, wholeWord, regex })`，得到 `{ re }` 或 `{ error }`。
- `re` 已带好所需的标志（`g`、`u` 等；不区分大小写时含 `i`）。正则关闭时，`text` 被转义为字面模式。
- 全词匹配的规则也在 `compile` 中实现，两份规格共用：
  - 匹配一端的字符是 CJK（汉字、平假名、片假名、谚文）时，这一端不加限制；
  - 否则相邻字符不能是单词字符（`[\p{L}\p{N}_]`，CJK 视为边界）。
  - 因此查找 `test` 不匹配 `testing`，但匹配 `中test文`；纯中文查找词不受全词选项限制（US3-3）。
- `find.js` 不再自己处理大小写折叠，也不再使用 `SearchCursor` 的 `normalize`。即时渲染模式原来的 `fold` 逻辑由 `re` 的 `i` 标志取代。`fold` 原本用来保证大小写折叠后下标不变；`RegExp` 直接在原文上匹配，下标天然一致，所以不再需要。

**执行**：查找对象（haystack）按模式确定：

- 源代码模式：`state.doc.toString()`。1MB 文档约 1ms，20MB 约 20–40ms，只在查找时执行，有防抖。
- 即时渲染模式：`LivePreview.visibleText(state).text`，与现在相同。

匹配由 `FindUtils.collectMatches(haystack, re, { limit, rendered })` 收集，是一个 `exec` 循环，返回 `[{ from, to, groups }]` 和是否超出上限 `overflow`：

- **正则关闭**：`re` 是转义后的字面模式，加全词的零宽断言，不会发生灾难性回溯，直接在主线程执行。
- **正则开启**：把 `re`（`RegExp` 可结构化克隆）和查找对象 `postMessage` 给专用的 regex Worker，在 Worker 中执行同一个 `collectMatches`。
- 即时渲染模式下，跨越 `\0` 边界的匹配丢弃；含 `\n` 的匹配也丢弃，并提示“即时渲染模式下不支持跨行匹配”（spec 边界情况）。

**空匹配**：`collectMatches` 遇到空匹配时，`lastIndex` 前进一个码点，避免死循环。

- 计数和跳转照常；跳到空匹配时，源代码模式把光标放在该处。
- 空匹配无法用 mark 装饰显示，改用零宽部件 `.im-find-empty`（左边框 2px）标出。

**10000 上限**（spec 边界情况）：

- 高亮只取前 10000 个，计数显示 `10000+`；
- “全部替换”另外发起一次不限数量的查找，替换全部匹配。

**灾难性回溯与超时**：JS 正则一旦开始执行就无法中断，所以：

- 用户正则一律在专用的 regex Worker 中执行，主线程设 2 秒计时器。超时就 `worker.terminate()` 后重建 Worker，查找栏显示“正则表达式执行超时，已停止”，不高亮。编辑不受影响（FR-2506）。
- 查找框输入时防抖 150ms。有新请求时，若上一请求还在执行，直接终止重建 Worker，不排队。
- 语法错误由 `compile` 在主线程报告（编译本身不会回溯），有错就不发给 Worker。
- Worker 不可用时，退回主线程执行，并只对 200KB 以下的文档启用正则，否则提示“文档过大，无法在此环境使用正则查找”。正常环境中不会走到这一步。

**结果与文档的对应**（PR #13 审查）：正则在 Worker 中执行期间用户可能继续编辑，旧结果的位置不能用于新文档。

- 每次查找记下所基于的文档；返回时文档已变就重新查找，落定的匹配一定对应当前文档，并在同一同步段内派发标记或选区（不越界）。
- `step`、`replaceOne` 在匹配不对应当前文档时先重新查找；`replaceOne` 从确认到派发之间没有 `await`。
- 查找标记的 StateField 记下当前匹配的位置并随修改映射，重新查找后据此找回“当前项”。
- “全部替换”进行中，其后的查找与刷新排在它之后，不会取消它；它结束时清除查找，排队的刷新随之作废，保留“已替换 N 处”的提示。只有关闭查找栏（`clear`）会使它放弃。

**文档变化后的刷新**：

- `refreshFindSoon` 的防抖随文档大小调整：`< 200KB` 时 150ms，更大时 600ms。
- `visibleText` 按 `state.doc` 缓存：文档未变时重复查找、切换开关都不重建。

### 6. 逐个替换与捕获组（FR-2505）

- **界面**：替换框旁新增“替换”按钮，位于“全部替换”之前。在替换框中按 `Enter` 等同于“替换”；`Mod+Alt+Enter` 等同于“全部替换”。
- **`Finder.replaceOne(view, opts, replacement)`**：
  1. 取当前匹配。即时渲染模式下若它跨越格式（`crossesFormat`），跳过并提示“已跳过跨格式匹配”，然后跳到下一个。
  2. 正则模式下，替换串用 `FindUtils.expandReplacement(replacement, match.text, groups)` 展开：`$1`…`$9`、`$&`、`$$`；其他 `$` 原样保留，`$10` 视为 `$1` 加上 `0`。正则关闭时，替换串按原样插入，不做展开。
  3. 用一个事务替换当前这一处，加 `isolateHistory.of('full')`，使每次替换都能单独撤销（US4-2）。
  4. 重新查找，激活位置不小于替换后结束处的第一个匹配。
- **`replaceAll`**：沿用“一个事务、一次撤销、跳过跨格式匹配”。正则模式下每处都按自己的捕获组展开。区分大小写和全词选项也生效（US4-4）。
- **空匹配的替换**：源代码模式允许（在该处插入）；即时渲染模式跳过（spec 边界情况）。

### 7. 快捷键（FR-2504、FR-2505、FR-2507）

| 命令 | 逻辑写法 | Windows | macOS | 生效条件 |
|---|---|---|---|---|
| 区分大小写 | `Alt+C` | `Alt+C` | `⌥⌘C`（MAC 例外表 `Alt+C → Alt+Mod+C`） | 查找栏打开时 |
| 全词匹配 | `Alt+W` | `Alt+W` | `⌥⌘W` | 同上 |
| 正则表达式 | `Alt+R` | `Alt+R` | `⌥⌘R` | 同上 |
| 全部替换 | `Mod+Alt+Enter` | `Ctrl+Alt+Enter` | `⌥⌘↩` | 与“编辑 → 全部替换”相同：替换栏未打开（或查找框为空）时打开替换栏，否则全部替换。macOS 上原生菜单的快捷键在替换栏关闭时也会触发，两个平台按菜单的行为统一 |

冲突核对结果：

- **Windows**：菜单访问键是 `(&F)`、`(&E)`、`(&P)`、`(&O)`、`(&V)`、`(&T)`、`(&H)`，与 `C`、`W`、`R` 不冲突。`Alt+1…9` 已在使用，说明 WebView2 有焦点时 `Alt+字母` 能进入 `KEYMAP`。`Ctrl+Alt` 在部分键盘布局上等同于 AltGr，但 `AltGr+Enter` 不输入字符，没有影响。
- **macOS**：`⌥` 加字母会输入特殊字符（如 `⌥C` 输入 `ç`），所以改用 `⌥⌘`。`⌥⌘C`、`⌥⌘W`、`⌥⌘R` 都不是系统级快捷键。Inkmark 菜单中“关闭全部标签”没有快捷键，所以 `⌥⌘W` 不冲突。`⌥⌘↩` 未被占用。
- **触发条件**：查找栏关闭时这些按键不拦截，交给系统和输入法。

**登记位置**：`KEYMAP`、`shortcuts.js`（F1）、`platform-keys.js` 与 `menu.rs` 的 MAC 例外表（`test/shortcuts.test.js` 检查两者一致）。菜单只新增“编辑 → 全部替换”，三个开关不进菜单，见“需改 spec 的地方”。

### 8. 基准与测量（NFR-2501、NFR-2502）

**生成**：`node scripts/bench-docs.mjs [--out <目录>]`。默认输出到 `os.tmpdir()/inkmark-bench/`，不进仓库，也不新增顶层目录。用固定随机种子生成两个文件：

- `bench-1mb.md`：约 1MB、2 万行，含 200 个表格（5 列 × 6 行）、300 个公式（行内与块级各半）、300 个代码块（js、py、rust 等，每个 5–15 行）、20 个 Mermaid 图（流程图、时序图）、约 600 个标题，以及中英混排段落和列表。
- `bench-20mb.md`：以段落和代码块为主，重复同类内容到 20MB。

**测量**：用开发版 `npm start` 打开基准文档，在 Web 检查器的控制台中粘贴 `scripts/bench-probe.js` 并执行。`app.js` 顶层的 `let editor` 在控制台可以访问。

- **按键**：在开头、中间、末尾各连续派发 300 次插入单个字符的事务，带 `userEvent: 'input.type'`，用 `requestAnimationFrame` 节拍模拟连续输入。每次记录两项相加：`view.dispatch` 的同步耗时，以及到下一次 `requestMeasure` 读写完成的耗时。
- **块切换**：在相邻的块（表格、公式、图表）之间来回派发 200 次光标移动，计法同上。
- **打开到可输入**：用 `performance.now()` 从 `openPath` 开始，到 `editor.focus()` 后的第一个 `requestAnimationFrame`。
- **输出**：p50、p95、最大值。

Event Timing API 在 WebKit 上不可用，所以两个平台统一使用上述方法。真实键盘的手感另外在 checklist 中人工确认。

**macOS 自动测量**（实现阶段补充）：在 Tauri 窗口里粘贴控制台脚本需要人工操作，不便重复执行。`swift scripts/bench-webkit.swift <基准文档>` 打开一个 WKWebView 窗口，用自定义协议加载 `src/`（与 Tauri 在 macOS 上加载前端的方式相同），以内存桩代替 `window.__TAURI__` 打开基准文档，自动执行 `bench-probe.js` 并把结果打印为 JSON。它测的是同一个系统 WebKit 与同一套前端代码，但不经过 Rust 后端与 IPC，因此“打开到可输入”不含磁盘读取与 IPC 时间，checklist 中如实注明。Windows 上仍按控制台方式测量。

**记录与回归门槛**：

- 第一个任务在 `main`（0.13.2 的实现）上测出基线，记入 `checklist.md` 的“性能基准”表，包括机型、系统和 WebView 版本。
- 实现后再测，SC-001 要求 p95 至少降低 50%，并满足 NFR-2501。
- NFR-2502：以后修改 `live-preview.js`、`anchor.js`、`find.js` 时须重新执行基准，p95 退化超过 20% 视为缺陷。执行方式是在本特性的 checklist 中写明步骤，并在 `live-preview.js` 文件头注释中引用。是否把它加进 PR 模板，见“需改 spec 的地方”。

### 9. FR / NFR 对应

| 需求 | 设计 |
|---|---|
| FR-2501 | 设计要点 2 |
| FR-2502 | 设计要点 4 |
| FR-2503 | 设计要点 3 |
| FR-2504 | 设计要点 5、7 |
| FR-2505 | 设计要点 6 |
| FR-2506 | 设计要点 5：`compile` 报错、10000 上限、Worker 超时 |
| FR-2507 | 设计要点 7；使用指南更新 |
| NFR-2501 | 设计要点 2、3、5（防抖与缓存）；按设计要点 8 测量 |
| NFR-2502 | 设计要点 8 |
| NFR-2503 | 无新依赖 |

## IPC 契约变更

无新增命令。`get_settings` 和 `set_settings` 的返回值增加 `find` 字段（`settings.rs` 的默认值），旧设置文件合并默认值后自动补齐。

## 测试策略

**单元测试（`npm test`）**

- `block-cache.test.js`：
  - 脏区间合并：相交、相邻、包含；
  - 映射后条目与修改区间相交时判为脏；
  - 只移动光标时，只有新旧光标所在的块变脏；
  - 语法树推进区间；
  - 顶层边界从不一致到重新一致的扫描范围。
- `search-query.test.js`：由先实现的一方创建，另一方补充本规格的用例：
  - 字面转义（`.`、`*`、`(`、`\`）；
  - 大小写；
  - 全词匹配：英文、数字、下划线、CJK 两侧、中英混排、字符串开头与结尾；
  - 正则语法错误返回 `error`；
  - `u` 标志下 `\p{Han}` 可用。
- `find-utils.test.js`：
  - `collectMatches`：空匹配不死循环、上限与 `overflow`、`m` 标志下 `^`、跨 `\0` 丢弃、即时渲染模式下跨行丢弃；
  - `expandReplacement`：`$1`、`$9`、`$&`、`$$`、`$10`、不存在的组、末尾的 `$`；
  - `utf8Length`：ASCII、CJK、emoji。
- `shortcuts.test.js`：新增按键在两个 MAC 表中一致，在各平台上没有重复。

**正确性核对**：实现阶段在基准文档上打开 `verifyIncremental`，执行一轮按键、光标移动和查找，增量结果与整篇重建结果应完全一致。

**对拍与并发的单元测试**（PR #13 审查后补充）：`test/cm-harness.js` 在 node 中用 esbuild 于内存中打包 `scripts/vendor-entry.mjs`（不依赖 `src/vendor`），在 vm 中加载前端脚本：

- `live-preview-incremental.test.js`：表格分隔行使上方 `[toc]` 成为目录块等固定用例，以及固定种子的随机编辑（围栏、`$$`、表格、`[toc]`、Front Matter、列表、多光标、撤销重做、查找），用 `verifyIncremental` 比较条目与装饰；
- `find.test.js`：用延迟回复的 Worker 替身，检查查找、跳转、逐个替换、全部替换期间文档被修改或被并发刷新时不使用过期位置、不被取消。

**手动验收（`checklist.md`，Windows 与 macOS 各一遍）**：

- spec US1–US4 全部场景；
- 性能基准表：基线、实现后、平台、机型；
- 20MB 文件打开到可输入的时间；
- 灾难性回溯：用 `(a+)+$` 查找 30 个 `a` 加 `b`，应提示超时，界面不冻结；
- 0.13.2 已有的查找替换验收场景全部回归（SC-002）。

## 体积影响

新增 `block-cache.js`、`find-utils.js`、`worker.js` 约 10KB（`search-query.js` 与 024 共用，只计一次），`app.js`、`find.js` 改动约 2KB，基准脚本不打包进安装包。体积影响可忽略。

## 风险

- **增量更新的正确性**是最大风险，出错会造成漏渲染或残留部件，尤其是代码围栏开合导致下方结构整体变化的情况。应对：
  - 第 2 步中的“边界不一致就继续标脏，直到重新一致”；
  - `verifyIncremental` 对拍；
  - `refresh` 时整篇重建作为兜底。
- **Worker 在 Tauri 自定义协议下的可用性**：WebView2 与 WKWebView 上 `new Worker('worker.js')`、`importScripts` 的行为需要原型验证，这是第一个任务之一。不可用时按设计要点 3、5 退回主线程。
- **全词匹配的零宽断言与 macOS 12**：若 `compile` 用后行断言（`(?<!…)`）实现 CJK 全词规则，WebKit 要到 Safari 16.4 才支持。macOS 12 可以升级到更新的 Safari/WebKit，但未升级的系统会在 `compile` 时报语法错误。由先实现 `search-query.js` 的一方在原型中确认。若需兼容，可以把左边界改为“消费一个字符的分组，再在 `collectMatches` 中按分组修正 `from`”，接口仍为 `{ re }`，并在 `search-query.js` 中注明。
- **标志 `u` 改变正则语义**：如 `\-` 在 `u` 模式下是语法错误。好处是 `\p{…}` 可用、按码点匹配；代价是少数写法要改。用户会看到“正则表达式有误”，不会出错到别处。在使用指南中说明。
- **测量方法的局限**：探针派发事务，不经过真实键盘事件和输入法，测不到 WebView 自身的事件派发开销。用人工手感验证弥补，checklist 中如实注明。

## 与其他规格的关系

- **023（硬依赖）**：023 会修改 `live-preview.js` 的 `buildBlocks`、`visibleText`、`moveIntoBlock`，并新增 FrontMatter 节点和属性块部件。025 必须在 023 合并后基于最新 `main` 实现，FrontMatter 作为块条目纳入缓存，部件名称按 023 的实际实现对齐。
- **024（共用模块）**：
  - `src/search-query.js` 由 024 与 025 共用。接口固定为 `compile({ text, caseSensitive, wholeWord, regex }) -> { re } | { error }`，其中 `error` 是“正则表达式有误”提示文字，`re` 是带 `g`、`u` 等标志的 `RegExp`，全词匹配的 CJK 规则在其中统一实现。
  - 谁先实现谁创建该文件和 `test/search-query.test.js`，另一方复用并补充用例，不另写匹配规则。
  - 025 的编辑区查找（源代码模式与即时渲染模式）和 024 的工作区搜索都经由它构造匹配，因此三个选项的语义一致（024 FR-2402 要求“与编辑区查找一致”）。
  - 两者另外只在快捷键表和 `app.js` 上有交集，可以并行实现。
- **022**：与 `external-change.js` 的提示条状态（022 增加恢复相关状态，025 增加 `large-file`），以及 `app.js`、`styles.css`、使用指南有交集。两边只各自加项，后合并的一方解决冲突。022 的恢复快照对大文件照常生效，与本规格无关。

## 需改 spec 的地方（需用户决定）

1. **FR-2507“菜单登记”**：三个查找开关只在查找栏打开时有意义，做成原生菜单的复选项，需要新增 IPC 来同步勾选状态，与“不加多余东西”相悖。本计划只把“全部替换”加入“编辑”菜单，三个开关登记在 `KEYMAP`、F1 快捷键列表和按钮提示中。建议把 FR-2507 改为“新增快捷键须登记在 `KEYMAP` 与快捷键列表；对应菜单命令的须同时登记在菜单”。
2. **macOS 的“全部替换”快捷键**：spec 只写了 `Ctrl+Alt+Enter`。本计划按逻辑写法 `Mod+Alt+Enter`，在 macOS 上为 `⌥⌘↩`，建议在 US4-1 中补上。
3. **NFR-2501 的测量口径**：spec 写的是“单次按键的处理时间”，本计划定义为“派发事务的同步耗时加下一次布局测量耗时”，因为 WebKit 上测不到事件级耗时。建议在 spec 中注明以 checklist 中的方法为准。
4. **可选：NFR-2502 回归门槛的执行**：是否在 `.github/PULL_REQUEST_TEMPLATE.md` 中加一条“改动即时渲染须附基准结果”。这属于流程变更，默认不加，只写在 checklist 和代码注释中。
