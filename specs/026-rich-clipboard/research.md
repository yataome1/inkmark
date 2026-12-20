# 研究记录：富文本粘贴与复制为富文本

**规格**: [spec.md](spec.md) | **计划**: [plan.md](plan.md) | **日期**: 2026-12-20

本机环境：macOS 27.2.1（Apple Silicon），WKWebView（`AppleWebKit/605.1.15`）；Chromium 156（应用内浏览器，作为 WebView2 同内核的参照）。
原型以临时脚本注入开发版应用（`npm start`，隔离的 `HOME`，不读写用户自己的设置与数据），结果写入临时目录；原型代码未提交。

## R1 公式与图表能否转为 PNG

**结论：可行，按 plan 的 `foreignObject` 方案实现，但 SVG 必须以 `data:` 地址载入，不能用 `blob:` 地址。不需要 plan 的备选方案（`takeSnapshot`），spec 不变。**

| 实验（macOS 开发版应用内） | 结果 |
|---|---|
| KaTeX HTML + 字体已内联为 `data:` 的 `katex.min.css` → `<svg><foreignObject>` → **`data:` 地址** → `<img>` → canvas（2 倍）→ `toBlob` | 成功，字体正确（KaTeX_Main / Math / Size 字形均正常） |
| 同上，SVG 以 **`blob:` 地址** 载入 | 失败：`SecurityError: The operation is insecure.`（画布被污染） |
| Mermaid（默认 HTML 文字标签，SVG 内含 `foreignObject`）→ `blob:` | 失败，同上（与 specs/015 中“复制为图片”须改用纯 SVG 文字的原因一致） |
| Mermaid（默认 HTML 文字标签）→ **`data:`** | 成功，中文标签正常，外观与屏幕一致 |
| Mermaid（`htmlLabels: false`）→ `blob:`（015 现有做法） | 成功 |
| 耗时：单个块级公式 | 约 40ms（首次含字体解码约 100ms） |
| 耗时：20 个公式，并发 4 / 串行 | 124ms / 93ms（远低于 NFR-2601 的 2 秒） |

Chromium 156（应用内浏览器）对照：`data:` 地址的 `foreignObject` SVG 可导出 PNG，`blob:` 地址被污染，与 WebKit 一致。WebView2 与之同内核，**Windows 真机待验证**（checklist 已列）。

实现要点（据此修订 plan 设计要点 4）：

- 栅格化统一写成 `rasterize(svgText, width, height)`（`src/rich-copy.js` 内部函数）：`data:image/svg+xml;charset=utf-8,` + `encodeURIComponent`，画到 2 倍尺寸的白底画布。
- Mermaid 直接用导出流程中已渲染的 SVG（HTML 文字标签，浅色主题），经 `data:` 地址栅格化，不再另外以纯 SVG 文字重新渲染；`ImageMenu.toPng` 不改。
- 测量公式尺寸时容器须 `white-space: nowrap; width: max-content`，块级公式按行内块测量，否则 KaTeX 会在关系符处折行，导致图片被裁切（原型第一轮即出现此问题）。
- **公式逐个栅格化，不并发**：实现阶段在开发版应用中实测，应用刚启动后第一次复制整篇示例文档时，并发 4 生成的行内 `\frac{a}{b}` 图片只有分数线、分子分母缺失（WebKit 在 SVG 图片内嵌字体未就绪时已触发 `onload`）；改为逐个生成后，两次冷启动复制均正常。串行本身也不慢于并发（见上表）。Mermaid 与本地图片仍并发 4。
- 栅格化失败（公式或 Mermaid 的 SVG 无法载入）时回退为源码：PR #14 审查后改为从 `Render.renderDocument` 收集图表源码，此前回退的是 SVG 中的标签文字。开发版应用中模拟图片载入失败验证：Mermaid 与公式均以源码复制。
- **macOS 12 未实测**：本机为 macOS 27，含 `foreignObject` 的 SVG 在较旧 WebKit 上是否同样不污染画布、失败时回退是否正常，列入 checklist 待真机验证（审查 L2）。
- 公式 SVG 每个约 370KB（内联了全部 KaTeX 字体），只在内存中短暂存在，不进入剪贴板；剪贴板中只有 PNG。

## R2 来源剪贴板 HTML 样本

| 来源 | 获取方式 | 结果 |
|---|---|---|
| 浏览器网页（WebKit / Safari 同内核） | 自写测试页（自写短文本）在 WKWebView 中全选并发送系统 `copy:`，再在开发版应用中粘贴，记录粘贴事件看到的 `text/html` | 已采集：`test/fixtures/clipboard/webkit-article.html` |
| Chrome | 应用内浏览器的复制不进入系统剪贴板；驱动本机 Chrome 需要用户授予“自动化”权限 | 未采集，**待真机补充** |
| Word for Mac | AppleScript 驱动 Word 时 Word 停在首次运行对话框，超时；已关闭本次启动的 Word | 未采集，**待真机补充** |
| Word / WPS（Windows）、WPS（Mac）、飞书、Google 文档 | 本机未安装或需登录 | 未采集，**待真机补充** |

观察（WebKit 粘贴来自其他应用的内容）：

- WebKit 在交给网页前已清洗 HTML：`<script>`、`javascript:` 链接被移除；每个块元素带大量计算样式（`style="font-size: medium; font-weight: 400; …"`），空格写为 `<span class="Apple-converted-space">`。转换器须忽略这些样式，只把 `font-weight >= 600`、`font-style: italic` 等少数样式当作格式（plan 已列）。
- 块元素自身的 `font-weight: 400` 不应抵消内部 `<strong>`；`<h1>` 等标题内不再额外加粗。
- 列表、任务列表（`input[type=checkbox]`）、`<pre><code class="language-js">`、表格、`<sub>` / `<sup>` / `<u>` / `<del>` 均保持原标签，规则表可直接覆盖。

未取得真实样本的来源（Word 的 `mso-list` 列表、Google 文档外层 `<b style="font-weight:normal">`、飞书标题），按其公开的剪贴板格式手写最小夹具测试规则，测试中注明“手写”，真机样本补充后替换。

## R3 WebKit 粘贴带图内容时图片的形式

在 macOS 开发版应用中，用自写工具把不同组合写入系统剪贴板，再触发原生粘贴，记录粘贴事件：

| 剪贴板内容 | 网页看到的 `img src` | `clipboardData.files` |
|---|---|---|
| WebKit 复制的网页（含 `data:` 图片和 `https:` 图片） | 原样保留 `data:` 与 `https:` | 空 |
| 仅 `public.html`，图片为 `file:///…`（模拟 Word for Windows 的 `msohtmlclip`、WPS 临时文件；临时目录与其他目录各一张） | **`src` 被移除**，只剩 `alt` | 空 |
| `com.apple.webarchive`，图片为 `file:///…/msohtmlclip/clip_image001.png` 子资源（模拟 Word for Mac、Pages 等提供网页归档的程序） | **WebKit 改写为 `data:image/png;base64,…`**，字节完整 | 空 |
| 网页归档，图片为 `http://` 子资源 | 保留 `http://` 地址 | 空 |
| `public.html`（`<img src="https://…">`）+ `public.png`（浏览器“复制图片”的形式） | 保留 `https:` | 含 `image.png` |

结论：

- macOS 上本机图片只会以 `data:` 地址到达（来自网页归档），按 `data:` 处理即可；没有 `src` 的 `<img>` 计为“无法读取”并提示数量。`blob:`、`webkit-fake-url:` 在本机未出现，保留 plan 中“按顺序对应 `files`”的处理即可，不单独实现。
- `file://` 只会在 Windows（WebView2 不改写剪贴板 HTML）出现，`save_clip_image` 仍按 plan 实现，仅接受系统临时目录下的图片。Windows 上的实际形式**待真机验证**。
- 只有图片、没有文字的 HTML 且 `files` 中有图片时（浏览器“复制图片”），交给现有的粘贴图片流程（specs/011），保存到图片文件夹，与改动前一致（SC-003）。
- 应用的 CSP `connect-src` 不含 `blob:`，`fetch(blob:)` 会被拒绝；无需为此放宽 CSP。
- CodeMirror 6 的复制处理器清空剪贴板数据后只写 `text/plain`（`@codemirror/view` 的 `onCopy`），因此从 Inkmark 复制再粘贴走纯文本分支，不被二次转换。
- “复制为富文本”写入的 HTML 最外层带 `data-inkmark` 属性，粘贴时据此按纯文本处理（PR #14 审查 L1）。开发版应用中以合成粘贴事件验证（得到原 Markdown）；WebKit 跨应用粘贴清洗 HTML 时是否保留该属性未用原生 `⌘V` 实测，**待真机验证**。

## R4 目标应用是否接受 `data:` 图片

无法在本机登录微信公众号、飞书；本机 Word 无法启动到可用状态。按 plan 实现（图片以 `data:` 内嵌），五个目标的粘贴结果全部列入 checklist，**待真机验证**。若某个目标丢弃 `data:` 图片，按 plan 在使用指南中注明并修订 SC-002 的目标表。

## 对 plan 的修订

1. 设计要点 4：栅格化改为 `data:` 地址；Mermaid 用导出流程已渲染的 SVG，不复用 `ImageMenu.toPng`。
2. 设计要点 3：macOS 上无 `src` 的图片计为失败；`blob:` 等按顺序对应 `files` 的处理不单独实现（本机未出现）。
3. 变更文件：`.prettierignore` 增加 `test/fixtures/`，剪贴板样本须原样保存。
4. 024 合并后新增的命令目录 `src/commands.js` 须登记“复制为富文本”（`test/commands.test.js` 检查与 `menu.rs` 一致）。
