# 任务清单：富文本粘贴转 Markdown 与复制为富文本

**输入**: [spec.md](spec.md)、[plan.md](plan.md)、[research.md](research.md)
**格式**: `[ID] [P?] [Story] 描述` —— `[P]` 表示可并行（不同文件、无依赖）。

## 阶段 1：研究与准备

- [x] T2601 合并 main（含 024），对照命令目录、快捷键复核 plan
- [x] T2602 R1–R4 原型，结论写入 `research.md`，按结论修订 plan；采集 WebKit 网页剪贴板样本为夹具

## 阶段 2：用户故事 1 —— 粘贴转 Markdown (P1)

- [x] T2603 [P] [US1] `test/helpers/dom.js`：测试用轻量 HTML 解析器（处理注释、`<![if …]>`、实体、空元素），`paste-table.test.js` 改用它
- [x] T2604 [US1] `src/paste-table.js`：导出 `gridFromTable(table, hiddenClasses)`、`hiddenClassesFromDoc`，`fromHtml` 行为不变
- [x] T2605 [US1] `src/html-to-md.js`：标题、段落、换行、强调、删除线、下划线、上下标、行内代码、链接、列表（嵌套、起始序号、任务）、引用、分隔线、代码块（语言）、表格；样式丢弃（FR-2601）
- [x] T2606 [US1] 转义、空白折叠、“实为纯文本”判定（无结构、`white-space: pre`）、仅一张表格判定、超限（2MB、1 万行）（FR-2602、NFR-2604）
- [x] T2607 [US1] 图片：网络地址保留；`data:` 与 `file:` 输出占位符并列入 `images`；无地址计为失败；只有图片的 HTML 判为 `image-only`（FR-2603）
- [x] T2608 [US1] Word `mso-list` 列表、Google 文档外层 `<b style="font-weight:normal">`、等宽字体识别（手写夹具，待真机样本替换）
- [x] T2609 [US1] `test/html-to-md.test.js`：每条规则、安全清洗、纯文本判定、转义（markdown-it 渲染后文本一致）、往返（覆盖 spec 范围语法的文档经 markdown-it 再转回；示例文档含脚注、目录、提示块、Mermaid 等不在范围的语法，未直接使用）、超限、夹具对拍（FR-2605）
- [x] T2610 [US1] Rust `save_clip_image`：只接受规范化后位于系统临时目录下的图片文件、大小上限 20MB；判定函数单测（宪章 V）
- [x] T2611 [US1] `src/platform.js` `saveClipImage`；`src/editor.js` 接入 `tryPasteRich`（Ctrl+V 与右键粘贴两个入口）、行内 / 块级插入、图片保存后一次派发、切换标签取消；`src/app.js` 保存图片回调（FR-2603、FR-2604）
- [x] T2612 [US1] `src/index.html` 引入 `html-to-md.js`

## 阶段 3：用户故事 2 —— 复制为富文本 (P1)

- [x] T2613 [P] [US2] Rust `clipboard_write_rich`：macOS `NSPasteboard` 写 HTML 与纯文本；Windows 写 CF_HTML（`cf_html` 纯函数，偏移单测）与 `CF_UNICODETEXT`；html 上限 64MB
- [x] T2614 [US2] `src/rich-copy.js`：样式表内联（浅色固定值）、hljs 颜色映射、去掉 class；图片上限计数（单张 10MB、合计 30MB）；`test/rich-copy.test.js`
- [x] T2615 [US2] `src/rich-copy.js` 编排：公式与 Mermaid 栅格化（`data:` 地址，2 倍；公式逐个生成，图表与图片并发 4）、本地图片内嵌、失败时保留源码；`src/export.js` 导出 `katexCss`（FR-2607、NFR-2601）
- [x] T2616 [US2] `copySource()`（选区或整篇去掉 Front Matter）；`COMMANDS['copy-rich']`、`KEYMAP` `Mod+Shift+C`、`menu.rs` 编辑菜单、`shortcuts.js`、`commands.js`、右键菜单“复制为富文本”；只读文档可用（FR-2606、FR-2608）
- [x] T2617 [US2] 测试：`shortcuts.test.js`、`commands.test.js`、`edit-menu.test.js` 一致性

## 阶段 4：文档与验证

- [x] T2618 使用指南新增“粘贴与复制”，“数据与隐私”说明图片进入剪贴板；`CHANGELOG.md` `[Unreleased]`
- [x] T2619 `npm run lint`、`npm test`、`cargo fmt --check`、`cargo clippy`、`cargo test`
- [x] T2620 按 spec 验收场景验证，记录于 `checklist.md`（目标应用、Windows 项待真机）

## 阶段 5：PR #14 审查修复

- [x] T2621 [US1] 转义：`<`、`[`、`]` 一律转义，表格单元格文字转义（含 020 的表格粘贴）；会跳出定界符的 TeX 写为代码（审查 H1、H2、M3，FR-2605）
- [x] T2622 [US1] 强调标记按 CommonMark 定界规则检查，不成立时写为 HTML 标签；列表项多段、相邻同种列表（审查 M1、L6）
- [x] T2623 [US1] `TextUtils.mapPasteRange`：等待图片期间用户输入的文字不被替换（审查 M2）
- [x] T2624 [US2] `read_image` 先查 metadata，非普通文件或超过上限不读取；`clipboard_write_rich` 改为 async；Windows 纯文本 CRLF（审查 M4、L5、L4）
- [x] T2625 [US2] 富文本带 `data-inkmark`，粘贴回 Inkmark 按纯文本；Mermaid 失败时回退为源码（审查 L1、L3）
- [x] T2626 使用指南说明超过 2MB 的内容按纯文本粘贴；plan 写明 `save_clip_image` 的防护范围；checklist 增加 macOS 12 真机项（审查 L7、L8、L2）

## 依赖

- T2604 → T2605；T2603 → T2609；T2605–T2608 → T2609 → T2611。
- T2613、T2614 可与阶段 2 并行；T2615 依赖 T2614；T2616 依赖 T2613、T2615。
- 阶段 4 依赖阶段 2、3。
