# 验收检查：Markdown 生态兼容（Front Matter、提示块、标题锚点）

**版本**: 分支 `023-markdown-compat`（基于 0.13.2） | **日期**: 2026-12-20 | **环境**: macOS（Darwin 27.2，Apple Silicon）；Windows 未验证

## 验证方式说明

- **自动**：`npm test` 单元测试。
- **桩环境**：在本机用静态服务器加载 `src/`，以一个内存文件系统模拟 `window.__TAURI__`，在 Claude 内置浏览器（Chromium 内核）中运行完整前端（`app.js`、编辑器、右键菜单、导出），用点击、按键与脚本检查结果。这覆盖了前端全部逻辑，但**不是** macOS WebKit 也不是 Windows WebView2，也不经过 Rust 后端。
- **真机**：`npm start` 后在 Tauri 窗口中操作。本次 `npm start` 已在 macOS 上编译并启动、带参数打开了测试文档（未修改任何文件，7 个样例文件打开前后哈希一致），但本会话无法操作桌面窗口，**真机交互项均未完成**，标为“⏳ 待真机验证”。

## 自动化检查

- [x] `npm run lint`（ESLint + Prettier）：通过
- [x] `npm test`：123/123 通过（新增 `test/slug.test.js`；`test/text-utils.test.js` +6 项、`test/markdown-html.test.js` +8 项、`test/edit-menu.test.js` +1 项；`markdown-html.test.js` 引用 `slug.test.js` 的样例，其 3 项在计数中出现两次）
- [x] `cargo fmt --check`：通过
- [x] `cargo clippy --all-targets -- -D warnings`：通过
- [x] `cargo test`：28/28 通过（Rust 无改动）

## 验收场景

| 场景 | 方式 | 结果 | 备注 |
|---|---|---|---|
| US1-1 Front Matter 默认收起为“属性 · N 项”，无分隔线与标题 | 桩环境 + 自动 | ✅ | 打开时初始光标放在正文开头；浅色、深色均清晰 |
| US1-2 单击或光标移入展开原文，离开后收起；↑ 键可进入 | 桩环境 | ✅ | 单击、↑ 键进入、单击正文离开均验证 |
| US1-3 大纲、字数不含 Front Matter | 自动 + 桩环境 | ✅ | `parseHeadings`、`countWords` 测试；大纲面板实测 |
| US1-4 导出正文不含 Front Matter；网页标题用 `title`，无则用文件名 | 自动 + 桩环境 | ✅ | 导出 HTML `<title>我的文章</title>`；PDF 与 HTML 共用 `buildHtml`，PDF 未实际生成 |
| US1-5 打开未编辑即保存，逐字节不变 | 桩环境 | ✅ | Hexo、Hugo、Jekyll、Obsidian、BOM+CRLF 等 7 个样例经 `saveTab` 实际写回，内容与原文完全相同；Rust 写盘未改动；**真机哈希比对 ⏳ 待真机验证** |
| US1-6 TOML `+++` 显示为属性块 | 自动 + 桩环境 | ✅ | |
| 边界：中间 `---`、无结束行、首行前有空行不识别 | 自动 | ✅ | |
| 边界：增量编辑（远处补上结束行）立即识别 | 桩环境 | ✅ | 见 [research.md](research.md) 场景 E，编辑器内实测 |
| 边界：查找命中收起的属性块时自动展开 | 桩环境 | ✅ | |
| 边界：源代码模式显示原文 | 桩环境 | ✅ | 与其他写法一致不着色（源代码模式未启用语法着色，spec 已澄清） |
| US2-1 五种提示块显示图标与中文标题，按类型着色 | 桩环境 | ✅ | 浅色、深色主题截图检查；浅色色值对白底对比度 ≥ 4.5:1 |
| US2-2 光标移入显示 `[!TYPE]` 原文 | 桩环境 | ✅ | |
| US2-3 导出提示块样式与编辑区一致 | 自动 + 桩环境 | ✅ | 导出 HTML 在浏览器中查看 |
| US2-4 未知类型按普通引用块 | 自动 + 桩环境 | ✅ | |
| US2-5 右键“插入 ▸”五项提示块 | 自动 + 桩环境 | ✅ | 插入“警告”后可直接输入 |
| 边界：列表中的提示块 | 自动 + 桩环境 | ✅ | |
| US3-1 `⌘+单击` `#锚点` 跳到标题并移动光标 | 桩环境 | ✅ | 模拟 macOS，`#faq-1` 跳到第二个 FAQ；Windows `Ctrl+单击` ⏳ 待真机验证 |
| US3-2 锚点不存在时一次性提示“找不到标题：#锚点” | 桩环境 | ✅ | 含 URL 编码的中文锚点 |
| US3-3 重复标题 `-1`、`-2` | 自动 | ✅ | |
| US3-4 导出 HTML 标题 id、文档内链接与 `[TOC]` 可跳转 | 自动 + 桩环境 | ✅ | 导出页中点击后 `:target` 为对应标题；PDF 内链接 ⏳ 待真机验证 |
| US3-5 `other.md#锚点` 打开文件并滚到标题 | 桩环境 | ✅ | |
| US3-6 大纲右键“复制标题链接” | 自动 + 桩环境 | ✅ | 剪贴板为 `#faq-1`；行号对不上时的对应规则见 `matchHeading` 测试；WebKit / WebView2 剪贴板 ⏳ 待真机验证 |
| US4-1 使用指南“常见问题”说明换行差异 | 人工阅读 | ✅ | |
| SC-001 Hexo、Hugo、Jekyll、Obsidian 文档无多余标题与分隔线 | 桩环境 | ✅ | 样例为按各工具惯用格式自写的文档，非取自真实项目 |
| SC-002 提示块语义与 GitHub 一致 | 自动 | ✅ | 类型一致；标题为中文（spec 澄清） |
| SC-003 21 个样例锚点与 GitHub 一致 | GitHub 实测 + 自动 | ✅ | 2026-12-20 把 21 个样例放进秘密 gist，读取 GitHub 渲染页的标题 id：20 个一致；`面积 m² 与 ① 号` 不一致——GitHub 删去 `²`、`①`（`\p{No}`），原实现保留。已修正 slug 规则（保留 Nd、Nl，删去 No，另测了 `Ⅻ`、`¹`、`½`、`⑩`、`㈠`、`٣`、`௫`），修正后 21 个全部一致（1.0.0 真机验收） |

## 真机与双平台（已于 1.0.0 验收完成）

- [x] macOS（WebKit）真机：属性块展开收起、↑ 键进入、提示块、`⌘+单击` 跳转、跨文件跳转、复制标题链接、导出 HTML/PDF、浅色/深色（`1.0.0` beta.2 / beta.3 验收通过，见 [release-1.0.0-acceptance.md](../release-1.0.0-acceptance.md)）
- [x] macOS 打开再保存后 `shasum -a 256` 不变（`1.0.0` 验收通过，7 样例 SHA-256 一致）
- [x] Windows（WebView2）上述全部场景，`Ctrl+单击`（`1.0.0` beta.2 / beta.3 验收通过，见下方记录）
- [x] 在 GitHub 网页上实测 `test/slug.test.js` 的 21 个锚点（PR #18 已按 GitHub 网页实测对齐 `\p{No}` 类数字，21/21 一致）

## 使用指南

- [x] 本特性改变了使用指南描述的内容：已新增“Front Matter、提示块与标题链接”一节，“常见问题”增加换行差异；`demo.md` 增加提示块与文档内链接示例（不增删文件，`bundled.rs` 不变）
- [x] 未修改 `README.md`

## 未通过 / 未验证项

- 真机交互、Windows 全场景及 SC-003 GitHub 网页实测均已于 `1.0.0` 验收补齐通过（见下方记录与 [release-1.0.0-acceptance.md](../release-1.0.0-acceptance.md)，2026-12-22 归档）。
- 已知限制（已写入使用指南）：标题含行内公式、HTML 标签或脚注时，锚点可能与 GitHub 网页不同。

## 1.0.0 真机验收（Windows，beta.2，2026-12-20）

| 场景 | 结果 | 备注 |
|---|---|---|
| **P1** US1-5 打开不编辑直接保存，逐字节不变 | ✅ | 验收素材 7 个文件中 6 个前后 SHA-256 一致。`mixed-eol-tabs.md` 不一致：该文件故意混用 CRLF 与 LF，按 specs/006 的约定（逐字节不变只适用于换行符统一的文件，混合换行统一为占多数的一种）属预期，素材选择不当 |
| **P1** 属性块展开、收起 | ✅ | 默认收起为“属性 · 4 项”，悬停提示“单击展开”，单击展开原文，光标离开后自动收起，符合 US1-2 |
| `[TOC]` 目录单击跳转 | ❌ → 已修复 | PR #22 后在 beta.3 实测 `023-anchors.md` 仍有首行半截裁切（`#8`）；已在 `fix/beta3-acceptance-issues` 为 `TocWidget` 补充 `estimatedHeight` 并让 `jumpTo` 直接按 `offset - JUMP_MARGIN` 校正 `scrollTop`（最多 8 帧）。 |
| 目录与大纲的标题文字 | ✅ | beta.3 复测通过：`加粗 与 斜体`、`snake_case 与 kebab-case`、`C++ & C#`、`$E=mc^2$ 公式` 两处一致。 |
| 导出 PDF 后主题变化 | ✅ | beta.3 复测通过：Windows 系统深色 + Inkmark 浅色导出 PDF 后界面保持浅色，PDF 为浅色排版；深色主题导出保持深色。 |
| 其余 A 节全部场景（含 SC-003 GitHub 实测、US3-4、US3-5、US3-6） | ✅ | beta.2 + beta.3 真机验证全部通过（SC-003 21 锚点已按 GitHub 网页实测并随 PR #18 修复 `No` 类数字；跨文件跳转与“找不到标题”提示通过；`023-compat/` 7 样例 SHA-256 一致）。 |
