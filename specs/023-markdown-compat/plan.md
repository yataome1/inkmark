# 实施计划：Markdown 生态兼容（Front Matter、提示块、标题锚点）

**分支**: `023-markdown-compat` | **规格**: [spec.md](spec.md) | **目标版本**: 1.0.0 | **创建日期**: 2026-12-20

## 摘要

三项能力都只改“显示与导出”，不改文档文本：

1. **Front Matter**：一个纯函数 `TextUtils.frontMatter(text)` 识别文档开头的 YAML / TOML 区段。编辑区通过 lezer 块解析器生成 `FrontMatter` 节点，渲染为可展开的属性块；导出端增加一条 markdown-it 块规则，输出为空。大纲、字数统计、导出网页标题都使用同一个函数。
2. **提示块**：编辑区在 `Blockquote` 节点上加行装饰，并把 `[!TYPE]` 换成标题小部件；导出端增加一条 markdown-it core 规则，改写 `blockquote_open`。配色新增 5 个设计变量。
3. **标题锚点**：在 `markdown-html.js` 中新增 GitHub 兼容的 slug 纯函数和按文档生成标题列表的 `headings()`。编辑区跳转、大纲“复制标题链接”、导出标题 id、`[TOC]` 都使用它。

不新增第三方依赖，不新增 IPC 命令。

## 技术上下文

| 项 | 选择 |
|---|---|
| 涉及进程 | 仅前端（WebView）；Rust 不变 |
| 新增依赖 | 无。不引入 `markdown-it-front-matter`、`markdown-it-github-alerts`、`github-slugger`、YAML/TOML 解析库，全部自写小规则（NFR-2303） |
| 测试方式 | `node --test` 单元测试（front matter 识别、slug、导出渲染）+ `checklist.md` 手动验收（编辑区显示、跳转、双主题、两个平台） |
| 依赖版本 | `@lezer/markdown` 1.8.1、`markdown-it` 15.0.3（已锁定精确版本，不变） |

## 宪章检查

| 原则 | 结论 | 说明 |
|---|---|---|
| I 规格先行 | ✅ | 实现全部对应 FR-2301～FR-2308；spec 已批准（2026-12-20） |
| II 离线 | ✅ | 提示块图标为自绘内联 SVG，不加载外部资源；导出 HTML 仍为单文件 |
| III Markdown 唯一真相 | ✅ | 属性块、提示块、锚点只是装饰和导出时的变换，编辑器文本不变，打开再保存逐字节一致（NFR-2301）。换行规则保持现状（spec 澄清） |
| IV 不丢数据 | ✅ | 不涉及写文件；插入提示块走现有 `insertBlock`，一步可撤销 |
| V 安全默认 | ✅ | 编辑区仍不放开原生 HTML；导出端的提示块标题与 TOC 文本经 `escapeHtml`，仍经过 `renderDocument` 的清洗（NFR-2302）；`#锚点` 跳转不导航窗口，跨文件只打开 Markdown 文件（沿用现有 `openLink`） |
| VI 简单 | ✅ | 不加设置项；属性块只显示原文，不做键值编辑；只支持 GitHub 的 5 种提示块 |
| VII 轻量 | ✅ | 约 +6KB 未压缩 JS/CSS，安装包体积影响可忽略 |

## 变更文件

| 文件 | 变更 | 需求 |
|---|---|---|
| `src/text-utils.js` | 新增 `frontMatter(text)`；`parseHeadings`、`countWords` 跳过 Front Matter | FR-2301、FR-2302 |
| `src/markdown-html.js` | 新增 `slugify`、`createSlugger`、`frontMatterRule`、`alertRule`；`tocRule` 改用 slug；`create()` 返回值增加 `headings(markdown)` | FR-2301、FR-2303、FR-2305 |
| `src/render.js` | 向 `MarkdownHtml.create` 传入 `frontMatter`；暴露 `Render.headings(markdown)` | FR-2305、FR-2306 |
| `src/live-preview.js` | `syntax.parseBlock` 新增 `FrontMatter`；`buildBlocks` 渲染属性块；`buildInline` 渲染提示块；`visibleText` 处理两者 | FR-2301、FR-2303 |
| `src/editor.js` | `format.alert(type)`；新增 `jumpToLine(line)`（滚动并把光标放到行首）；markdown 语言放入 `Compartment`，Front Matter 由无变有时重新配置（见“风险”） | FR-2301、FR-2304、FR-2306 |
| `src/edit-menu.js` | “插入 ▸”末尾加分隔线和 5 个提示块项 | FR-2304 |
| `src/app.js` | `openLink` 支持 `#锚点` 与 `文件.md#锚点`；大纲右键“复制标题链接”；`exportAs` 网页标题取 Front Matter `title` | FR-2302、FR-2306、FR-2307 |
| `src/export.js` | `DOC_CSS` 增加提示块样式（浅色） | FR-2303 |
| `src/styles.css` | 新增 5 个 `--alert-*` 变量（浅色 / 深色）、`.im-frontmatter`、`.im-alert*` 样式 | FR-2301、FR-2303 |
| `.specify/memory/design-system.md` | 色彩表增加 `--alert-*`，版本升至 1.5.0（022 先合并占用 1.4.0，按约定顺延） | 设计系统同步 |
| `resources/samples/使用指南.md`、`resources/samples/demo.md` | 新增写法说明和示例；“常见问题”增加换行规则差异 | FR-2308 |
| `test/text-utils.test.js`、`test/markdown-html.test.js`、`test/slug.test.js`（新增） | 单元测试 | 见“测试策略” |

## 设计要点

### 1. Front Matter 识别（FR-2301、FR-2302）

**唯一判定函数** `TextUtils.frontMatter(text)`：纯函数，只看文档前 64KB。返回 `null` 或 `{ lang: 'yaml' | 'toml', end, endLine, body, keys, title }`。

- 第一行（编辑器文本已由 `DocFormat.split` 去掉 BOM）去掉行尾空白后必须恰好是 `---` 或 `+++`。
- 往下找结束行：YAML 为 `---` 或 `...`，TOML 为 `+++`。找不到时返回 `null`，按普通 Markdown 显示（spec 边界情况）。
- `keys`：区段内位于第 0 列、形如 `key:` 或 `key =` 的行数，用于属性块显示“属性 · N 项”。
- `title`：取第一个 `title:` / `title =` 行的值，去掉成对的引号。不做完整的 YAML/TOML 解析，语法错误也不报错（spec 边界情况）。

**编辑区（lezer）**：在 `LivePreview.syntax` 中增加：

- `defineNodes: [{ name: 'FrontMatter', block: true }]`
- `parseBlock`：`{ name: 'FrontMatter', before: 'HorizontalRule', parse(cx, line) {…} }`。只在 `cx.lineStart === 0 && cx.depth === 1`（`Document` 本身计入深度，见 [research.md](research.md)）时尝试。lezer 只能预读一行，没有多行预读接口，所以用 `cx.input.read(0, 65536)` 调用 `TextUtils.frontMatter` 得到结束位置，再逐行 `cx.nextLine()` 消费到结束行，产出 `cx.elt('FrontMatter', 0, end)`。`cx.input` 在 1.8.1 的运行时中存在，但 TypeScript 类型里是私有字段，见“风险”。
- 有了 `FrontMatter` 节点，原来被误识别的 `HorizontalRule` 和 `SetextHeading2` 就不会再产生。`headingsOf`、编辑区的 `[TOC]` 小部件、行内装饰都会自动正确。

**属性块装饰**：在 `buildBlocks` 中处理 `FrontMatter`，方式与 `MathBlock` 类似。

- 收起：用块级 `Decoration.replace` 换成 `FrontMatterWidget`，显示一行“属性 · N 项”，使用等宽字体、`--code-bg` 底色。鼠标按下时把光标放进区段首行（复用 `BlockWidget` 的 mousedown 写法），即展开。
- 打开文档时光标默认在位置 0，会落在区段内使其展开；因此 `newState` 在文档含 Front Matter 时把初始光标放在区段之后（正文开头），属性块默认收起（US1-1）。不改动文本。
- 展开：光标或选区触及区段，或查找的当前匹配位于区段内时展开。展开后不替换，`buildInline` 给区段所有行加 `im-code im-frontmatter` 行样式，显示原文、可直接编辑；光标离开后恢复收起（US1-2）。
- `moveIntoBlock` 需要能识别 `FrontMatterWidget`，让上下方向键可以进入属性块。

**查找（spec 边界情况）**：`visibleText` 不隐藏 Front Matter 的文字，即时渲染模式下的查找也能匹配到。即时渲染模式下 `Finder.show` 不移动光标，所以展开条件中加入“当前匹配在区段内”（`Finder.ranges(state)` 中 `current` 为真的那一项）。

**源代码模式**：不经过即时渲染装饰，显示原文，不额外处理。编辑器没有启用 `syntaxHighlighting`，源代码模式中任何 Markdown 写法都不着色，Front Matter 与之一致（spec 边界情况已澄清）。

**大纲与字数（US1-3）**：`parseHeadings(markdown)` 从 `frontMatter(markdown)?.endLine + 1` 行开始解析，返回的行号仍是全文行号；`countWords` 先去掉 `body` 部分。

**导出（US1-4）**：`markdown-html.js` 新增块规则 `frontMatterRule`，用 `md.block.ruler.before('table', 'front_matter', …)` 注册。只在 `startLine === 0` 且 `state.blkIndent === 0` 时生效，判定通过 `create()` 注入的 `frontMatter` 函数，与编辑区共用 `TextUtils.frontMatter`。规则产出的 token 渲染为空字符串。`app.js` 的 `exportAs` 用 `TextUtils.frontMatter(md)?.title || 文件名` 作为 `buildHtml` 的 `title`，HTML 和 PDF 都适用。

### 2. 提示块（FR-2303、FR-2304）

**判定**：`Blockquote` 的第一个子块是 `Paragraph`，其第一行（去掉 `>` 和空白之后）匹配 `/^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]\s*$/i`。未知类型或标记后还有文字时，按普通引用块显示（US2-4）。嵌套在列表或引用中的也识别。

**编辑区**：在 `buildInline` 中，遇到 `Blockquote` 且判定命中时：

- 给区段内每一行加 `im-alert im-alert-<type>` 行样式，覆盖普通的 `im-quote` 左边框颜色。
- 光标或选区不在块内时，把 `[!TYPE]` 替换为 `AlertTitleWidget`：自绘 16px 内联 SVG 图标加中文标题（注意 / 提示 / 重要 / 警告 / 当心）。光标在块内时显示原文标记，标记加 `im-marker`（US2-2）。
- `visibleText` 中把 `[!TYPE]` 作为隐藏区间处理，查找不匹配这段标记。
- 图标用几何路径自行绘制，不复制 GitHub Octicons，避免许可问题（参照 specs/010 的做法）。

**导出**：新增 core 规则 `alertRule`，放在 `block` 之后、`inline` 之前。它遍历 token 找到 `blockquote_open → paragraph_open → inline` 的组合；命中时：

- 给 `blockquote_open` 加 `class="markdown-alert markdown-alert-<type>"`；
- 删掉 inline 内容的第一行。若段落因此为空，连同段落一起删掉；
- 插入一个 `html_block` 标题 `<p class="markdown-alert-title">…</p>`。标题文字是固定的中文常量，图标 SVG 也是固定常量。

**样式与设计变量**：`styles.css` 新增 5 个变量，浅色 / 深色两组。色值在实现时用对比度检查定稿，正文文字对 `--bg` 的对比度不低于 4.5:1：

| 变量 | 用途 | 浅色（初值） | 深色（初值） |
|---|---|---|---|
| `--alert-note` | 注意 | `#4a7dff`（同 `--accent`） | `#6b95ff` |
| `--alert-tip` | 提示 | `#1f9d55` | `#3fb871` |
| `--alert-important` | 重要 | `#8250df` | `#a37ff0` |
| `--alert-warning` | 警告 | `#b7791f` | `#d29a3a` |
| `--alert-caution` | 当心 | `#d1453b` | `#f06a5f` |

提示块的左边框和标题使用对应变量，背景不着色，与设计系统“低饱和、内容优先”一致。导出的 `DOC_CSS` 是独立的浅色样式表，不能引用应用的 CSS 变量，因此直接写入上表的浅色值；`export.js` 中已有硬编码配色，属于既有的例外。同时更新 `design-system.md`。

**插入（US2-5）**：`editor.format.alert(type)` 调用 `insertBlock(view, '> [!NOTE]\n> ', '')`。`ContextMenu` 只支持一级子菜单（`openSub` 只维护一个 `activeSub`），所以不做三级菜单，而是在“插入 ▸”末尾加分隔线和 5 项“提示块：注意 / 提示 / 重要 / 警告 / 当心”。

### 3. 标题锚点（FR-2305～FR-2307）

**slug 算法**（`MarkdownHtml.slugify`，与 GitHub 网页一致；2026-12-20 实测后修订第 3 步）：

1. 取标题的纯文本，规则同 GitHub 网页的 `textContent`：保留行内代码内容和链接文字；去掉格式标记；图片不计入（markdown-it 的 `image` token 跳过）；行内公式取源码。
2. 转小写（`toLowerCase()`）。
3. 删除不属于 `\p{L}\p{M}\p{Nd}\p{Nl}\p{Pc}`、空格和 `-` 的字符，用 `/[^\p{L}\p{M}\p{Nd}\p{Nl}\p{Pc} -]/gu`。中文标点（Unicode 标点类）和 emoji 会被删除，`_` 属于 `Pc`，保留。`²`、`½`、`①` 等其他数字（`\p{No}`）GitHub 网页会删除（与 github-slugger 不同），全角数字（Nd）与罗马数字 `Ⅻ`（Nl）保留。
4. 每个空格替换为 `-`，不合并连续空格，不去掉首尾的 `-`。标题文本本身已去掉首尾空白。

`createSlugger()` 返回一个带计数的函数：slug 已出现过时依次尝试 `slug-1`、`slug-2`…，直到不冲突（FR-2305、US3-3）。

**按文档生成标题列表**：`create()` 的返回值从函数改为同一个函数并附加属性 `headings(markdown)`。`render(markdown)` 的调用方式不变。`headings` 用同一个 markdown-it 实例 `md.parse`（不渲染），得到 `[{ level, text, slug, line }]`，其中 `line` 取 `token.map[0]`。因为解析器和导出时相同，Front Matter 规则也一样，所以编辑区和导出的锚点必然一致。只在点击链接或复制链接时调用，不进入输入路径。

**导出 id 与 `[TOC]`**：`tocRule` 改为用 `createSlugger()` 给每个 `heading_open` 设置 `id`，目录项的 `href` 指向同一个 slug。原来的 `h-N` 编号不再使用。

**编辑区跳转（US3-1、US3-2、US3-5）**：在 `app.js` 的 `openLink(url)` 中增加两个分支：

- `#锚点`：先对锚点做 `decodeURIComponent`；在 `Render.headings(editor.getValue())` 中先精确匹配 slug，再不区分大小写匹配；找到后调用 `editor.jumpToLine(line)`（`LivePreview.jumpTo` 加上把光标设到行首）。找不到时用 `showStatus('找不到标题：#…')` 给出一次性提示。
- `文件.md#锚点`：先 `await openPath(...)`，打开后（或切换到已有标签后）在新的当前文档中执行同样的查找。打开的标签可能需要异步载入：最多等 5 秒，超时也一次性提示“找不到标题：#…”；文件打不开时已有提示，不再重复。
- `Ctrl+单击`（`data-href` 来自 `URL` 节点）和右键“打开链接”都已经走 `openLink`，不需要额外修改。

**复制标题链接（US3-6）**：给大纲的 `li` 增加 `contextmenu` 事件，弹出 `ContextMenu.show` 菜单，只有一项“复制标题链接”。由纯函数 `TextUtils.matchHeading` 按大纲项的行号在 `Render.headings()` 中找到对应项，复制 `#slug`，并提示“已复制标题链接”。大纲显示仍用 `TextUtils.parseHeadings`，它更快；两者用行号对应。

### 4. 使用指南与示例（FR-2308）

- 使用指南新增“Front Matter、提示块与标题链接”一节。
- “常见问题”新增一条：单个回车在 Inkmark 中换行，在 GitHub 等平台上不换行（US4）。
- `demo.md` 增加 5 种提示块和一个文档内链接示例。Front Matter 必须位于文档开头，示例文档不加，只在指南中写出示例代码。
- 不增删文件，`bundled.rs` 清单不变。

## FR / NFR 对应

| 需求 | 设计位置 |
|---|---|
| FR-2301 | 设计要点 1：`frontMatter`、lezer `FrontMatter`、属性块、大纲与字数、导出规则 |
| FR-2302 | `exportAs` 取 `frontMatter().title` |
| FR-2303 | 设计要点 2：编辑区行装饰与标题小部件、导出 `alertRule`、`--alert-*` 变量 |
| FR-2304 | `format.alert` 与“插入 ▸”菜单项 |
| FR-2305 | `slugify`、`createSlugger`、`tocRule`、`headings()` |
| FR-2306 | `openLink` 的两个新分支 |
| FR-2307 | 大纲右键菜单 |
| FR-2308 | 设计要点 4 |
| NFR-2301 | 只用装饰和导出变换；单元测试断言导出不改原文；checklist 检查“打开再保存”文件哈希不变 |
| NFR-2302 | 导出仍 `html: true` 加清洗；标题文字使用常量；TOC 文本经过转义 |
| NFR-2303 | 不新增依赖 |

## IPC 契约变更

无。

## 测试策略

**单元测试（`npm test`）**

- `text-utils.test.js`：
  - `frontMatter` 的识别：YAML 以 `---` 或 `...` 结束、TOML、无结束标记、第一行前有空行、中间位置的 `---`、空区段、`title` 带引号或不带引号、超过 64KB；
  - `parseHeadings`、`countWords` 跳过 Front Matter。
- `markdown-html.test.js`：
  - Front Matter 不出现在 HTML 中；
  - 5 种提示块的 class 与标题、未知类型按普通引用、标记后有文字时不识别、嵌套在列表中、标题后的段落保留；
  - 标题 id 为 slug，重复标题加 `-1`、`-2`；`[TOC]` 的 href 与 id 一致；
  - `headings()` 返回的行号正确，含 Front Matter 时也正确。
- `slug.test.js`（新增）：20 个以上样例（含 `²`、`①` 等其他数字字符），覆盖中英文混排、中英文标点、emoji、行内代码、链接、`_`、连续空格、全角字符、重复标题。期望值在 GitHub 网页上实测得到，来源记录在 `checklist.md`（SC-003）。

**手动验收（`checklist.md`）**：按 spec 各验收场景逐条验证，在 Windows（WebView2）和 macOS（WebKit）、浅色和深色主题下各做一遍。重点检查：

- 属性块的展开和收起、上下方向键进出属性块；
- 查找命中 Front Matter 时自动展开；
- 提示块的光标进出、插入菜单；
- `Ctrl+单击` 跳转（含 URL 编码的中文锚点）、跨文件跳转；
- 导出 HTML 与 GitHub 网页的对照；
- 用 Hexo、Hugo、Jekyll、Obsidian 的样例文档验证 SC-001；
- 打开再保存，文件哈希不变。

## 体积影响

不新增依赖。新增约 3KB JS（规则、slug、小部件）和约 2KB CSS，加上约 1KB 内联 SVG 常量，安装包体积变化可以忽略（宪章 VII）。

## 风险

- **lezer 私有字段 `cx.input`**：多行预读依赖这个运行时字段，TypeScript 类型中不公开。应对措施：
  - 版本已锁定为 1.8.1，升级时必须重跑 checklist（AGENTS.md）；
  - 在 `FrontMatter` 解析器中加防御：`cx.input` 不存在时返回 `false`，退回现有行为，不会崩溃；
  - 实现的第一个任务先做原型，验证这个字段可用，以及增量解析的表现（见下一条）。
- **增量解析复用旧片段**：原型已证实（[research.md](research.md)）：结束行补在离首行较远处时，lezer 在块起点先尝试复用旧片段，开头的 `HorizontalRule` 被复用，不能立即识别为 Front Matter。`ensureSyntaxTree` 只会继续已有的增量解析，无法丢弃旧片段，因此改为：`editor.js` 把 `markdown(...)` 放进一个 `Compartment`，并用 `EditorState.transactionExtender` 在“修改前文档无 Front Matter、修改后有”时，于同一事务中附加 `compartment.reconfigure(markdown(...))`，语言状态重建后从头解析。只在修改落在前 64KB 且新文档首行为 `---` / `+++` 时才调用 `frontMatter` 判定，不影响普通输入。反方向（Front Matter 消失）不需要处理：修改位于 `FrontMatter` 节点内，该节点不会被复用。
- **slug 与 GitHub 不一致的边缘情况**：行内公式、HTML 标签、脚注引用在 GitHub 上的 `textContent` 可能和这里取的文本不同。以 20 个样例为准，超出样例的差异记为已知限制，写进使用指南。
- **大纲行号对应**：`parseHeadings` 与 markdown-it 对极端写法（如缩进的 setext 标题）的判断可能不一致，导致“复制标题链接”找不到对应项。行号对不上时，只有同文字的标题在两边数目相同才按序号对应（重复标题仍得到 `-1`、`-2`）；否则提示“无法确定标题链接”，不会复制错误的链接。

## 发现的 spec 问题（不阻塞，可在 tasks 前确认）

- **提示块入口**：US2-5 写的是“段落 ▸”或“插入 ▸”中的“提示块”下级菜单。现有右键菜单只支持一级子菜单，计划只在“插入 ▸”中直接列出 5 项。建议把 spec 改为“在‘插入 ▸’中选择提示块类型”。
- **导出提示块的标题**：导出 HTML 中的标题为中文（与编辑区一致），GitHub 网页上是英文的 Note、Tip 等。SC-002 写的是“语义一致”，可以接受，在此记录。
- **设计系统**：spec 没有提到要新增配色变量。按 AGENTS.md 第 3 节，需要同步修订 `design-system.md`（022 合并后为 1.4.0 → 1.5.0），已列入变更文件。
