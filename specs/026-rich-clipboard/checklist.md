# 验收检查：富文本粘贴转 Markdown 与复制为富文本

**版本**: `026-rich-clipboard`（基于 main 合并 025 / 1.0.0-beta.1 之后，含 PR #14 审查修复） | **日期**: 2026-12-20 | **环境**: macOS 27.2（Apple Silicon，开发版 `npm start`，隔离 HOME）；Windows 未实测

**说明**：

- **单元**：`npm test`（273 项）与 `cargo test`（64 项，macOS）全部通过；`npm run lint`、`cargo fmt --check`、`cargo clippy --all-targets -- -D warnings` 通过。Windows 专用代码（`sys/windows.rs` 的 `put_rich`）本机无法编译，只由 CI 检查。
- **应用内验证**：在真实的开发版应用（WebKit）中，用只在本地使用、不提交的探针脚本向编辑区派发合成的 `paste` / `keydown` / `contextmenu` 事件并调用应用自己的函数，剪贴板写入走真实 IPC，结果用系统剪贴板工具读取。粘贴的数据来自 research R3 在真实粘贴中记录的内容（WebKit 文章、内嵌图片、webarchive、`file://` 图片）。
- **未做**：本机自动化无法让 Inkmark 成为前台窗口，没有用真实按键 `⌘V` / `⇧⌘C` 实测；没有在五个目标应用（微信公众号、飞书、Gmail、Outlook、Word / WPS）中粘贴；Windows 全部未测。这些标为 ⏳ 待真机验证。

| 场景 | 方式 | 结果 | 备注 |
|---|---|---|---|
| US1-1 带格式内容转换为 Markdown（标题、强调、链接、嵌套列表、任务列表、引用、分隔线、代码块含语言、表格） | 单元 + 应用内验证 | ✅ | `html-to-md.test.js` 35 项；WebKit 真实夹具在应用中粘贴，结果与预期一致 |
| US1-1 来源：Chrome、Word（Windows / macOS）、WPS、飞书、Google 文档 | 手动 | ⏳ | 待真机验证；Word 与 Google 文档目前只有手写夹具（research R2） |
| US1-2 样式丢弃；`<u>`、`<sup>`、`<sub>` 保留 | 单元 | ✅ | |
| US1-3 网络图片保留地址，不下载 | 单元 + 应用内验证 | ✅ | WebKit 夹具中的 https 图片原样写入 |
| US1-4 内嵌图片存入图片文件夹；读取失败的跳过并提示数量 | 单元 + 应用内验证 | ✅ | `data:` 图片与 webarchive 子资源存入图片文件夹；`file://` 图片被 WebKit 去掉地址，状态栏“2 张图片无法读取，已跳过” |
| US1-4 Windows 剪贴板中的本机临时文件图片（Word） | 手动 | ⏳ | 待真机验证；`save_clip_image` 只接受系统临时目录下 20MB 以内的图片，Rust 单测覆盖 |
| US1-5 一次 `⌘Z` 恢复到粘贴前 | 应用内验证 | ✅ | 合成粘贴后 `undo` 一次回到空文档 |
| US1-6 纯文本或只有纯文本的带格式内容按纯文本粘贴 | 单元 + 应用内验证 | ✅ | 只含 `text/plain`、整段 `<pre>` 无语言等情况 |
| US1-7 `⇧⌘V` / 右键“粘贴为纯文本”行为不变 | 单元 | ✅ | 原有测试通过；右键菜单中该项仍在 |
| US1 真实按键 `⌘V` 与右键“粘贴”入口 | 手动 | ⏳ | 两个入口共用 `tryPasteRich`，代码路径已由合成事件覆盖；真实按键待真机验证 |
| US2-1 选中内容复制，状态栏“已复制为富文本” | 应用内验证 | ✅ | 快捷键（合成 `⇧⌘C` keydown）与 `copyRich` 均写入选中部分的 HTML 与 Markdown；右键菜单显示“复制为富文本 ⇧⌘C” |
| US2-2 无选区复制整篇，不含 Front Matter | 单元 + 应用内验证 | ✅ | 剪贴板纯文本不含 Front Matter，也无多余空行 |
| US2-3 公式与 Mermaid 转为图片，清晰度不低于屏幕 | 应用内验证 | ✅ | 2 倍 PNG；在浏览器中目视检查行内 / 块级公式、图表；行内公式按基线对齐 |
| US2-4 本地图片内嵌；网络图片保留地址 | 单元 + 应用内验证 | ✅ | 本地 PNG 为 `data:` 地址；超限规则由 `planImages` 单测覆盖 |
| US2-5 代码块等宽、底色、高亮颜色内联 | 单元 + 应用内验证 | ✅ | hljs 颜色与 `github.min.css` 对照的单测；目视检查 |
| US2-6 纯文本目标得到 Markdown 源码 | 应用内验证 | ✅ | 剪贴板同时有 `public.html` 与 `public.utf8-plain-text` |
| US2-7 深色主题仍按浅色复制 | 应用内验证 | ✅ | 切换到深色主题（`prefers-color-scheme: dark` 生效）后复制，HTML 与浅色主题下完全相同 |
| US2 粘贴到微信公众号、飞书、Gmail、Outlook、Word / WPS（SC-002） | 手动 | ⏳ | 待真机验证 |
| US2 Windows（CF_HTML、WebView2 栅格化） | 手动 | ⏳ | 待真机验证；`cf_html` 偏移有单测 |
| 边界：代码块内粘贴按纯文本 | 单元 + 应用内验证 | ✅ | 代码块中粘贴 `<b>粗</b>` 得到“粗” |
| 边界：源代码模式下粘贴同样转换 | 应用内验证 | ✅ | `<h2>` + 列表 → `## …` 与 `- …` |
| 边界：超过 2MB 按纯文本并提示 | 单元 + 应用内验证 | ✅ | 状态栏“内容过大，已按纯文本粘贴” |
| 边界：脚本、事件属性、`javascript:` 链接丢弃 | 单元 + 应用内验证 | ✅ | 含 `onclick`、`<script>`、`onerror` 与 `javascript:` 链接的粘贴：文档只得到文字，脚本未执行 |
| 边界：视频、嵌入框架保留文字或链接 | 单元 | ✅ | |
| 边界：Inkmark 自己 `⌘C` 再粘贴不二次转换 | 应用内验证 | ✅ | 普通复制只写 `text/plain`，粘贴结果与原文相同 |
| 边界：图片超限保留本机路径并提示 | 单元 | ✅ | `planImages`；提示文字“部分图片过大，未嵌入（N 张）” |
| 边界：公式或图表失败时复制源码 | 代码审查 | ✅ | `codeFallback`；未构造真实失败用例 |
| 边界：只读指南可复制为富文本，不可粘贴 | 应用内验证 | ✅ | 指南中选中后复制成功，编辑器保持只读 |
| NFR-2601 1 万字带格式内容粘贴 ≤ 300ms | 应用内验证 | ✅ | 28ms（macOS 开发版） |
| NFR-2601 20 个公式 + 3 个图表复制 ≤ 2 秒 | 应用内验证 | ✅ | 180ms（macOS 开发版）；Windows 待真机 |
| NFR-2602 不发起网络请求 | 代码审查 | ✅ | `DOMParser` 惰性解析，网络图片只保留地址 |
| SC-003 011 / 020 / 021 原有粘贴场景 | 单元 | ✅ | 原有测试全部通过；表格粘贴仍走 `PasteTable`；真机回归待验证 |
| 快捷键在 KEYMAP、menu.rs、shortcuts.js、commands.js 一致，两平台无冲突 | 单元 | ✅ | 既有一致性测试；`Mod+Shift+C` 在 Windows 为 `Ctrl+Shift+C`、Mac 为 `⇧⌘C`，与现有项及 025 的 `Alt+C/W/R`、`Mod+Alt+Enter` 不冲突 |
| 审查 H1 相邻文本节点拼出 `<img onerror>`、`<style>`、`[x](javascript:)` | 单元 | ✅ | 渲染结果中没有 `img`、`style`、`javascript:` 链接 |
| 审查 H2 TeX 跳出 `$` / `$$` 定界符 | 单元 | ✅ | 写为行内代码或 `tex` 代码块 |
| 审查 M1 `**注意：**内容`、`中文**(注)**中文` 等强调不成立 | 单元 | ✅ | 改写为 `<strong>` 等标签，markdown-it 渲染均为强调；`**粗**体`、`***x***` 仍用 Markdown 标记 |
| 审查 M2 等待图片保存期间在插入点或选区内输入 | 单元 | ✅ | `mapPasteRange` 用 CodeMirror 的 ChangeSet 测试：输入的文字留在插入范围外 |
| 审查 M3 表格单元格中的 `<img onerror>` 与 `[x](javascript:)` | 单元 | ✅ | 026 与 020 两条表格路径都转义 |
| 审查 M4 `read_image` 读取超大文件或设备文件 | 单元 + 应用内验证 | ✅ | Rust 单测：超过上限、目录、指向 `/dev/zero` 的 `zero.png` 均不读取；应用中 11MB 图片保留路径并提示“未嵌入（1 张）” |
| 审查 L1 复制为富文本后粘贴回 Inkmark | 单元 + 应用内验证 | ✅ | 合成粘贴得到原 Markdown；原生 `⌘V` 经 WebKit 清洗后是否保留 `data-inkmark` 待真机验证 |
| 审查 L3 Mermaid 栅格化失败回退 | 应用内验证 | ✅ | 模拟图片载入失败：复制内容为图表源码与公式源码 |
| 审查 L4 Windows 纯文本换行为 CRLF | 单元 | ✅ | `crlf` 纯函数单测；Windows 粘贴到记事本待真机验证 |
| 审查 L5 `clipboard_write_rich` 改为 async | 应用内验证 | ✅ | macOS 复制正常；Windows 待真机验证 |
| 审查 L6 列表项多段、相邻同种列表 | 单元 | ✅ | markdown-it 渲染为两段、两个列表 |
| 审查 L2 macOS 12 真机：含 `foreignObject` 的 SVG 栅格化是否污染画布、失败回退是否正常 | 手动 | ⏳ | 待真机验证（本机为 macOS 27） |

## 使用指南

- [x] 本特性是否改变了 `resources/samples/使用指南.md` 中描述的操作、菜单名称或数据位置？如是，已同步更新指南（新增“粘贴与复制”，“数据与隐私”说明剪贴板中的图片）
- [x] 如修改了 `README.md`，已同步更新英文版 `README.en.md`（未修改 README）

## 未通过 / 未验证项

- 五个目标应用（微信公众号、飞书、Gmail、Outlook、Word / WPS）的粘贴效果：待真机验证。
- 粘贴来源 Chrome、Word（Windows / macOS）、WPS、飞书、Google 文档：待真机验证（research R2）。
- Windows 全部场景（CF_HTML 读写、WebView2 栅格化、Word 临时文件图片、性能）：待真机验证（research R4）。
- 真实按键 `⌘V`、`⇧⌘C` 与鼠标右键：本机自动化无法向 Inkmark 窗口发送按键，只用合成事件验证。
- macOS 12 的栅格化与失败回退（审查 L2）；原生 `⌘V` 粘贴回 Inkmark 时 `data-inkmark` 是否保留（审查 L1）：待真机验证。

## 1.0.0-beta.2 / beta.3 真机验收与修复收尾（2026-12-21）

- **全量真机验收（Windows / macOS，beta.2 + beta.3）**：Chrome / Word / WPS / 飞书 / Google 文档粘贴转 Markdown、真实按键与右键入口、复制为富文本粘贴到微信公众号 / 飞书 / Gmail / Outlook / Word / WPS、NFR-2601（Windows Edge 146 实测 40 公式 + 3 Mermaid 耗时 `859.9ms` ≤ 2s，43 处全部 PNG 栅格化）、011/020/021 粘贴回归、`data-inkmark` 粘回无损还原、Windows CF_HTML / Word 临时图片 / 记事本 CRLF / WebView2 栅格化均已真机验证通过 ✅。
- **macOS 12.0–12.2（审查 L2）**：无真机，已核查 `src/rich-copy.js` 确认使用 `data:` URL（非 `blob:`）且 `canvas.toDataURL` 外层包裹 `try/catch`，公式与 Mermaid 栅格化失败时均安全回退为源码（`codeFallback`），记录为可接受风险。
