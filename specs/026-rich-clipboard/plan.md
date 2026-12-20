# 实施计划：富文本粘贴转 Markdown 与复制为富文本

**分支**: `026-rich-clipboard` | **规格**: [spec.md](spec.md) | **创建日期**: 2026-12-20 | **目标版本**: 1.0.0（2026-12-20 由 1.1.0 调整，见 .specify/memory/versioning.md）

## 摘要

- **粘贴（US1）**：新增纯函数模块 `src/html-to-md.js`，用浏览器内置 `DOMParser`（惰性解析，不加载、不执行）把剪贴板 `text/html` 转为 Markdown，写法与工具栏一致；表格复用 `PasteTable` 的网格逻辑（specs/020）。图片：网络地址原样保留；`data:` 内嵌图片与系统临时目录中的本机图片保存到图片文件夹。一次粘贴只派发一次事务，即一步撤销。
- **复制为富文本（US2）**：新增 `src/rich-copy.js`。用现有 `Render.renderDocument` 渲染选区，或在无选区时渲染整篇（不含 Front Matter）。按固定的浅色样式表把样式内联到每个元素；代码高亮的 class 换成颜色；公式与 Mermaid 栅格化为 PNG；本地图片转为 `data:` 内嵌。最后由新增的 Rust 命令 `clipboard_write_rich` 同时写入 HTML 与 Markdown 源码两种格式。
- **不新增第三方依赖**，Cargo 不新增依赖或 feature。安装包增量约 20KB JS 加数 KB Rust。

## 技术上下文

| 项 | 选择 |
|---|---|
| 涉及进程 | 前端（`html-to-md.js`、`rich-copy.js`、`editor.js`、`edit-menu.js`、`app.js`）；Rust（新增 1 个剪贴板写入命令、1 个临时图片保存命令） |
| 新增依赖 | 无。转换规则自写（NFR-2603）；未选 Turndown（约 25KB），原因是还要按本项目写法逐条改造，且与 020 的表格规则重复 |
| 测试方式 | `node --test`：HTML→Markdown 规则、安全清洗、纯文本判定、样式内联、CF_HTML 头部偏移（Rust 单测）；手动：checklist 中 5 种来源 × 5 个粘贴目标 |

## 宪章检查

| 原则 | 结论 | 说明 |
|---|---|---|
| I 规格先行 | ✅ | spec 已批准；本 plan 的 R1–R4 原型若推翻方案，先改 spec |
| II 离线 | ✅ | 网络图片不下载（FR-2603）；栅格化只用本地 KaTeX 字体，以 `data:` 内联，不发请求（NFR-2602） |
| III Markdown 唯一真相 | ✅ | 粘贴只写入标准 Markdown，下划线、上下标除外：`<u>`、`<sup>`、`<sub>` 是 spec 规定的写法；复制为富文本不改文档 |
| IV 不丢数据 | ✅ | 粘贴为单一事务，可一步撤销；超限时退回纯文本粘贴，不截断内容 |
| V 安全默认 | ✅ | `DOMParser` 不执行脚本；转换器按白名单产出，脚本、样式、表单、事件属性一律不进入结果；链接只放行 `http(s)`、`mailto`；本机图片只接受系统临时目录下的图片扩展名文件；不新增 capability |
| VI 简单 | ✅ | 无新配置项、无“粘贴时询问”；富文本样式固定，不提供主题 |
| VII 轻量 | ✅ | 零依赖；增量 < 50KB |

## 变更文件

| 文件 | 类型 | 职责 |
|---|---|---|
| `src/html-to-md.js` | 新增 | `HtmlToMd.convert(html, { parseHtml, tableUtils }) → { kind: 'markdown' \| 'plain' \| 'too-large', markdown, images }`；纯函数，Node 中可注入解析器测试 |
| `src/paste-table.js` | 修改 | 拆出 `gridFromTable(tableEl, hiddenClasses)` 和 `hiddenClassesFromDoc` 并导出，供 `html-to-md.js` 复用；`fromHtml` 行为不变 |
| `src/rich-copy.js` | 新增 | `RichCopy.inlineStyles(doc)`：按样式表内联、替换 hljs class；`RichCopy.build(markdown, deps) → { html, text, skipped }`：渲染、栅格化、图片嵌入的编排 |
| `src/export.js` | 修改 | 导出已有的 `katexCss()`（字体已改写为 `data:`），结果缓存，供 `rich-copy.js` 复用 |
| `src/editor.js` | 修改 | `paste` 处理器在 `tryPasteHtmlTable` 之后接入 `tryPasteRich`；新增 `copySource()`，返回选区或整篇（去掉 Front Matter）的 Markdown |
| `src/edit-menu.js` | 修改 | 右键菜单“复制为富文本”；Windows 上右键粘贴读到的 html 走同一入口 |
| `src/app.js` | 修改 | `KEYMAP` 新增 `'Mod+Shift+C': ['copy-rich']`；`COMMANDS['copy-rich']`；粘贴图片保存回调扩展为批量 |
| `src/shortcuts.js`、`src/platform-keys.js` | 修改 | 登记“复制为富文本”（FR-2608） |
| `src/platform.js` | 修改 | `clipboardWriteRich(html, text)`、`saveClipImage(path)` |
| `src/index.html` | 修改 | 引入 `html-to-md.js`（在 `paste-table.js` 之后）和 `rich-copy.js` |
| `src-tauri/src/menu.rs` | 修改 | 编辑菜单“复制为富文本”，快捷键 `Shift+Mod+C`；只读文档也可用 |
| `src-tauri/src/lib.rs` | 修改 | 注册 `clipboard_write_rich`、`save_clip_image` |
| `src-tauri/src/sys/macos.rs` | 修改 | `put_rich`：`NSPasteboard` 先 `clearContents`，再对 `NSPasteboardTypeHTML` 与 `NSPasteboardTypeString` 各调用一次 `setString:forType:` |
| `src-tauri/src/sys/windows.rs` | 修改 | `put_rich`：`RegisterClipboardFormatW("HTML Format")` 写 CF_HTML（带 `StartHTML/EndHTML/StartFragment/EndFragment` 头），同时写 `CF_UNICODETEXT`；复用现有的打开重试 |
| `resources/samples/使用指南.md` | 修改 | 新增“粘贴与复制”一节；“数据与隐私”补充图片会进入剪贴板（FR-2608） |
| `test/html-to-md.test.js` | 新增 | 见“测试” |
| `test/rich-copy.test.js` | 新增 | 样式内联、hljs 颜色映射、图片上限判定 |
| `src/commands.js` | 修改 | 命令目录（specs/024）登记“复制为富文本”，`test/commands.test.js` 检查与 `menu.rs` 一致 |
| `test/shortcuts.test.js`、`test/edit-menu.test.js` | 修改 | 新菜单项与快捷键一致性 |
| `test/fixtures/clipboard/`、`.prettierignore` | 新增 / 修改 | 剪贴板样本原样保存，不经 Prettier 格式化 |

## 设计要点

### 1. 粘贴判定顺序（`editor.js` 的 `paste` 处理器）

```
只读 → 提示并拦截（不变）
“粘贴为纯文本”标记 → 纯文本（不变）
光标在代码 / 公式 / 表格内（isPlainPasteContext）→ 交给默认处理（FR-2602）
html 仅为一张表格 → PasteTable（020，不变，含合并单元格提示）
html 存在 → HtmlToMd.convert
    kind = plain     → 交给默认处理（即纯文本）
    kind = too-large → 纯文本 + 状态栏“内容过大，已按纯文本粘贴”
    kind = markdown  → preventDefault，保存图片后单次派发
无 html、有图片文件 → onPasteImages（011，不变）
```

“仅为一张表格”的判定：去掉空白文本节点和 `<style>`、`<meta>` 后，body 下只有一个 `<table>`，与 Excel、WPS 表格、Google 表格的剪贴板结构一致。这样 020 的全部验收场景不经过新代码（SC-003）。

### 2. HTML → Markdown 转换器

- **预处理**：超过 2MB 时直接返回 `too-large`。删除 `script`、`style`、`template`、`noscript`、`iframe`、`object`、`embed`、`form` 控件、注释，以及 Word 的条件注释和 `<o:p>`。属性只读取 `href`、`src`、`alt`、`title`、`class`（取代码语言用），以及用于识别 Word / Google 列表的 `style`、`start`、`type`、`checked`，其余属性忽略。转换器只拼接字符串，不把任何节点插回 DOM，因此不存在执行路径（FR-2605）。
- **规则**：

| HTML | Markdown |
|---|---|
| `h1`–`h6`；Google 文档的 `p role=heading aria-level`；飞书的 `div[data-heading]` 按 R2 实测补充 | `#`…`######` |
| `b`、`strong`、`font-weight >= 600` 的 span（Google 文档用 span 表示粗体，但最外层是 `<b style="font-weight:normal">`，须先排除） | `**…**`；按 CommonMark 定界规则不成立时为 `<strong>…</strong>`（见下文“强调标记”） |
| `i`、`em`、`font-style:italic` | `*…*`，不成立时 `<em>` |
| `s`、`del`、`strike`、`line-through` | `~~…~~`，不成立时 `<del>` |
| `u`、`text-decoration:underline`（链接内除外） | `<u>…</u>` |
| `sup`、`sub` | `<sup>`、`<sub>` |
| `code`（不在 `pre` 内）；`font-family` 为等宽字体的 span（R2 确认） | `` `…` ``，内容含反引号时加长定界符 |
| `pre`，或连续的等宽 `div`；语言取 `class="language-x"`、`lang-x`、`data-language` | ```` ```x ```` |
| `a[href]`，协议仅限 `http`、`https`、`mailto` 和相对锚点 `#` | `[文字](地址)`；不允许的协议只保留文字 |
| `img` | 见第 3 节 |
| `ul`、`ol`（`start`）、`li`；嵌套每级缩进 2 空格（`ol` 内为标记宽度）；`li` 首个子元素为 `input[type=checkbox]` 时 | `- `、`1. `、`- [ ] ` / `- [x] `；`li` 中的多个段落之间空一行；相邻的两个同种列表之间插入 `<!-- -->`，否则 Markdown 会合成一个列表 |
| Word 的 `p.MsoListParagraph` 和 `mso-list:l0 level2` | 按 level 还原嵌套列表（R2 实测） |
| `blockquote` | `> ` |
| `hr` | `---` |
| `table` | `PasteTable.gridFromTable` → `TableUtils.formatTable`；单元格文字中的 `\`、`<`、`[`、`]` 转义（020 的表格粘贴同样受益） |
| KaTeX（`annotation[encoding=application/x-tex]`） | `$…$`、`$$…$$`；TeX 会提前结束公式（行内含未转义的 `$`、换行、以数字或空白开头、以反斜杠结尾；块级含单独的 `$$` 行）时写为行内代码或 ```` ```tex ```` 代码块 |
| `br` | 段落内为 `\` 加换行（硬换行）；表格单元格内交由 020 处理为 `<br>` |
| `video`、`audio`、`iframe` | 有 `src` 时写为链接 `[文字或地址](src)`，否则只取文字 |
| 其他（`div`、`span`、`section`、`font`…） | 透明，只取内容；块级元素之间补空行 |

- **转义**：文本中会被误解析的字符按位置最小化转义，包括行首的 `#`、`>`、`-`、`+`、`1.`，以及任意位置的 `*`、`_`、`` ` ``、`\`、`|`（仅在表格内）。`<`、`[`、`]` 一律转义，不看前后文字：转义按单个文本节点进行，相邻节点拼接后可能组成 `<img onerror…>` 或 `[文字](javascript:…)`（PR #14 审查 H1）。不对中文标点做任何处理。
- **强调标记**：`**`、`*`、`~~`、`==` 先以占位符输出，组装段落时按 CommonMark 的左右定界规则检查前后字符（标点、空白、其他）；任一端不成立（如 `**注意：**内容`、`中文**(注)**中文`）时整对改写为 `<strong>`、`<em>`、`<del>`、`<mark>`。相邻的标记无论写成哪种都以标点开头和结尾，按标点判断（审查 M1）。
- **自身生成的富文本**：“复制为富文本”的 HTML 最外层带 `data-inkmark` 属性，粘贴时识别后按 `plain` 处理（剪贴板中的纯文本即原 Markdown），不把公式、图表再转为图片（审查 L1）。
- **空白**：折叠 HTML 排版空白；`&nbsp;` 转为普通空格；全文末尾去掉多余空行；块与块之间只留一个空行（NFR-2604：与工具栏插入的写法一致）。
- **“实为纯文本”的判定（FR-2602）**：转换中记录是否产出了任何 Markdown 结构，即标题、强调、链接、列表、引用、代码块、表格或图片中的任意一种。一种都没有时返回 `plain`，粘贴 `text/plain`，这样就保留了 VS Code、终端、聊天软件里的原样缩进和空格。VS Code 复制出的 HTML 是 `<div style="white-space:pre">` 加着色 span，属于这种情况。另外，`white-space: pre` 的最外层容器整体视为纯文本。
- **自身复制（边界情况）**：CodeMirror 的复制只写 `text/plain`，因此走纯文本分支，结果与原文一致。R3 在两个平台上实测确认。
- **超限**：转换结果超过 1 万行时返回 `too-large`。

### 3. 粘贴中的图片（FR-2603）

| `src` | 处理 |
|---|---|
| `http:`、`https:` | `![alt](原地址)`，不下载 |
| `data:image/(png\|jpeg\|gif\|webp\|bmp);base64,…` | 解码后调用现有的 `save_image(name, bytes)` 保存到图片文件夹 |
| `file:///…`（Word for Windows 的 `msohtmlclip`、WPS 的临时文件） | 新命令 `save_clip_image(path)`：规范化路径后必须位于 `std::env::temp_dir()` 之下，且扩展名为图片，否则拒绝。拒绝的理由：网页可在剪贴板 HTML 中放入任意 `file://` 地址，若不加限制，就可以把本机任意图片复制进图片文件夹 |
| 无 `src`（macOS：WebKit 会移除跨应用粘贴中 `file://` 图片的地址，research R3） | 计为无法读取，跳过并计数 |
| `blob:`、`webkit-fake-url:`、`cid:` 等 | R3 未在本机出现：计为无法读取，跳过并计数 |

只有图片、没有文字的 HTML，且剪贴板 `files` 中有图片时（浏览器“复制图片”），交给现有的粘贴图片流程（specs/011），与改动前一致。

转换器先输出占位符 `\u0000IMG{n}\u0000`，同时返回 `images[]`。`editor.js` 先 `preventDefault`，再用 `Promise.allSettled` 保存全部图片（与现有粘贴图片保持一致的命名规则），然后替换占位符：失败的图片整行删去，其余替换为完整路径。替换完成后，**把从粘贴开始时选区起经过的变更映射到当前位置**（`TextUtils.mapPasteRange`：空选区与选区边缘的输入留在范围外；修改落在选区内部时收缩为修改之后的空点，用户在等待期间输入的文字不会被替换，审查 M2），用一次 `isolated(view, dispatch)` 插入，保证一步撤销（FR-2604）。保存期间若文档切换了标签，放弃插入，并在状态栏提示“粘贴已取消”。有失败的图片时提示一次“N 张图片无法读取，已跳过”。

### 4. 复制为富文本（FR-2606、FR-2607）

```
copySource()   选区非空 → 选区文本；否则整篇并去掉 Front Matter（TextUtils.frontMatter）
↓
Render.renderDocument(md, sources) 现有导出流程：已清洗，Mermaid 为 SVG；sources 按顺序收集图表源码
↓ localizeImages                 现有：解析本地图片的实际路径
RichCopy.build:
  ① 公式 .katex / .katex-display → PNG（R1）
  ② Mermaid <svg>（导出流程已渲染，浅色）→ rasterizeSvg，2 倍分辨率，白底（research R1）；失败时回退为图表源码（审查 L3）
  ③ 本地 <img> → api.readImage(path, 10MB) → data:；单张 > 10MB（Rust 不读取，报“图片过大”）或累计 > 30MB 时保留 file 地址并计数
  ⑤ 最外层 <div data-inkmark="1">，粘贴回 Inkmark 时识别（审查 L1）
  ④ inlineStyles：按 STYLE 表给 h1–h6、p、a、blockquote、ul、ol、li、table、th、td、pre、code、hr、img 写 style；
     hljs-* class → 颜色（来自 github.min.css，构建时不解析，手工转写约 20 个 token 色）；删去全部 class
↓
api.clipboardWriteRich(html, md)   一次性写入 HTML 与纯文本两种格式
↓
状态栏：“已复制为富文本”，或“已复制为富文本，N 张图片过大未嵌入”
```

- **为什么由 Rust 写剪贴板，而不用 `navigator.clipboard.write`**：从原生菜单触发时，前端没有用户手势，WebKit 会拒绝写入。即使从快捷键触发，栅格化 20 个公式也可能超过 WebKit 允许的手势时限。由 Rust 写入，不受这两点限制，两个平台的行为也一致。现有的 `copy_image_file` 已采用同样做法。
- **样式值**：取自设计系统浅色主题的变量值，构建时写成常量，不读取运行时 CSS，也就不受深色主题影响（US2-7）。字体栈为系统中文字体，代码块使用等宽字体。
- **公式栅格化（R1）**：把 KaTeX 的 HTML 和 `katexCss()`（字体已转为 `data:`）放进 `<svg><foreignObject>`，以 `data:` 地址（`blob:` 地址会污染画布，research R1）转为图片，再画到 canvas，导出 2 倍分辨率的 PNG。测量时容器不折行（`white-space: nowrap`）。`img` 设置 `width`、`height` 为显示尺寸，`alt` 为 LaTeX 源码。行内公式加 `vertical-align` 与基线对齐。单个公式失败时保留 `<code>源码</code>`，不中断复制（边界情况）。
- **性能（NFR-2601）**：公式逐个栅格化（并发时 WebKit 偶有字形缺失，见 research R1），图表与本地图片并发处理，并发上限为 4；整个过程是异步的，不阻塞输入。执行期间状态栏显示“正在复制…”。

### 5. 快捷键核实（US2-1）

| 组合 | 现有占用 | 结论 |
|---|---|---|
| `Ctrl+Shift+C`（Windows） | `KEYMAP` 无（含 024、025 分支）；WebView2 的 DevTools 检查快捷键只在开发构建启用；搜狗 / 微软拼音默认无此组合 | 可用 |
| `⇧⌘C`（macOS） | `KEYMAP` 与 `MAC_KEYS` 均无；在 WKWebView 中无系统含义（Safari 的“显示颜色”只是应用菜单，Inkmark 没有） | 可用 |

最终采用 `Mod+Shift+C`，`menu.rs` 显示为 `Shift+Mod+C`，并登记在 `shortcuts.js` 与命令目录 `commands.js`（specs/024）中。`platform-keys.js` 的 macOS 例外表无需新增（`⇧⌘C` 两平台写法一致）。合并 024 后复核：`KEYMAP` 中无 `Mod+Shift+C`；025（PR #13）新增的是 `Alt+C/W/R` 与 `Mod+Alt+Enter`，不冲突。

### 6. 右键菜单与只读

- 编辑区右键菜单的“复制”下方新增“复制为富文本”。只读文档也显示，因为复制不改动文档（边界情况）。
- Windows 上右键“粘贴”的 `pasteIntoEditor` 读到的 `html` 会传给 `pasteClipboard`，`pasteClipboard` 中增加与 `paste` 处理器相同的 `tryPasteRich` 分支，保证两个入口一致（020 FR-2010 的原则）。macOS 上右键粘贴本身就走原生 `paste:`，经同一个 `paste` 处理器，无需改动。

## IPC 契约变更

| 命令 | 方向 | 参数 → 返回 | 说明 |
|---|---|---|---|
| `clipboard_write_rich` | 前端 → Rust | `{ html: String, text: String }` → `()` | async 命令，不在主线程阻塞（审查 L5）；清空剪贴板，同时写入 HTML（macOS 为 `public.html`，Windows 为 CF_HTML）与 Unicode 文本（Windows 换行为 CRLF，审查 L4）；html 上限 64MB，超过时返回错误 |
| `save_clip_image` | 前端 → Rust | `{ path: String }` → `String`（保存后的完整路径） | 仅接受规范化后位于系统临时目录下、不超过 20MB 的图片文件；其余同 `save_image_from_path`。这一限制只防护富文本粘贴流程本身：已有的 `save_image_from_path`（011 拖入图片）本就接受任意图片路径，前端被攻破时不能靠本命令阻止读取本机图片（审查 L8） |
| `read_image`（012，修改） | 前端 → Rust | `{ path: String, max?: u64 }` → 字节 | 先取 metadata：不是普通文件（设备文件、管道，如指向 `/dev/zero` 的 `x.png`）或超过上限时直接报错，不读取；上限为 `max` 与 64MB 中较小者，超过时错误为“图片过大”。复制为富文本传入单张上限 10MB，据此计入“未嵌入”（审查 M4） |

不改 capabilities；asset 协议的授权范围不变。

## 测试

- `test/html-to-md.test.js`（沿用 `paste-table.test.js` 中轻量的 DOM 解析器，抽到 `test/helpers/dom.js` 共用）：
  - 每条规则至少 1 例；嵌套列表 3 层；有序列表的 `start`；任务列表。
  - 来源夹具：从 Chrome 网页、Word（Windows / mac）、WPS、飞书、Google 文档各取一段真实剪贴板 HTML，存为 `test/fixtures/clipboard/*.html`，并与期望的 Markdown 对拍。夹具由 R2 采集，经脱敏后提交。
  - 安全：`<script>`、`onerror`、`javascript:`、`data:text/html` 链接、`<style>`、`<form>` 均不出现在结果中。
  - 纯文本判定：VS Code、终端、只有 `<span>` 的 HTML 返回 `plain`。
  - 转义：`*`、`_`、行首 `#`、`1.` 在普通文本中不被解析为格式；把结果交给 markdown-it 渲染后，文本与原文一致。
  - 往返：对 `resources/samples` 中的文档执行 `markdown-it → HTML → HtmlToMd`，比较渲染后的 HTML 结构，保证 Inkmark 自己导出的 HTML 能粘贴回来。
  - 超限：大于 2MB、超过 1 万行时返回 `too-large`。
- `test/rich-copy.test.js`：样式内联后不残留 `class`；hljs 颜色映射；图片上限的计数；`copySource` 去掉 Front Matter。
- Rust：`windows.rs` 的 CF_HTML 头部偏移计算拆成纯函数 `cf_html(fragment) -> Vec<u8>`，用 `#[cfg(test)]` 校验各偏移处的字节，该测试与平台无关；`save_clip_image` 拒绝临时目录以外路径和非图片文件的判定函数，同样做成纯函数测试。
- 手动（checklist）：US1 的 5 种来源、US2 的 5 个目标，以及 011 / 020 / 021 的粘贴场景回归。

## 研究项（实现前先做，结论写入 research.md）

| 编号 | 问题 | 方法 | 若结论为否 |
|---|---|---|---|
| R1 | WKWebView（macOS 12+）把含 `foreignObject` 的 SVG 画到 canvas 后，canvas 是否被污染，即 `toBlob` 是否可用；WebView2 是否可用 | 最小原型：一个 KaTeX 公式 → PNG，两平台各跑一次 | macOS 改用 `WKWebView.takeSnapshot(with:)` 截取离屏渲染区域，需启用 objc2-web-kit 的 `WKSnapshotConfiguration` feature，不新增 crate；仍不可行时公式降级为 `alt` 中的 LaTeX 源码，先改 spec 再实现 |
| R2 | 5 种来源的真实剪贴板 HTML 结构：Word 列表、Google 文档粗体、飞书标题 / 代码块、WPS | 在两平台采集剪贴板 HTML，存为夹具 | 按实测补充规则表 |
| R3 | WebKit 粘贴他处复制的带图内容时，`img src` 是什么（`webkit-fake-url`、`blob`？），`clipboardData.files` 是否带图；CodeMirror 复制是否只写 `text/plain` | 原型：粘贴 Word、网页、截图混合内容 | 无法取得图片字节时，该图按失败跳过并计数，spec 不变 |
| R4 | 公众号、飞书、Gmail、Outlook、Word 是否接受 `data:` 图片的 HTML | 用 R1 原型写入剪贴板，在各目标中粘贴 | 某个目标不接受时，在使用指南中注明该目标需单独插入图片（无图床属于 spec 不在范围的内容），并修订 SC-002 的目标表 |

R1、R4 的结论决定 US2 能否按 spec 交付，所以它们排在 tasks 的最前面。US1 不依赖 R1、R4，可与之并行。

## 风险

- **公众号对 `data:` 图片的处理（R4）**：公众号编辑器对外部图片会尝试转存，`data:` 图片可能被丢弃。这是 SC-002 中最可能不达标的一项，须尽早实测。
- **来源 HTML 多变**：Word、飞书的结构会随版本变化。夹具测试固定当前行为；规则表只覆盖 spec 列出的格式，其余一律透明处理，降级为文字，不会丢内容。
- **转义过度或不足**：过度会让源码难看，不足会产生意外格式。以“markdown-it 渲染后文本与原文一致”作为测试口径。
- **CF_HTML 偏移错误**：Windows 端偏移算错时，目标程序读取不到内容。偏移计算写成纯函数并有单测；手动验证时覆盖 Word 与 Outlook。
- **与 024 / 025 的合并**：`KEYMAP`、`menu.rs`、`shortcuts.js` 三处都会冲突。本分支在 #12、#13 合并后再并入 main，然后解决冲突；设计系统不涉及（本 spec 不新增 UI 组件，只新增菜单项）。
