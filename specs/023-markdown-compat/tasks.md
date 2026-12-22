# 任务清单：Markdown 生态兼容（Front Matter、提示块、标题锚点）

**输入**: [spec.md](spec.md)、[plan.md](plan.md) | **特性分支**: `023-markdown-compat`
**格式**: `[ID] [P?] [Story] 描述` —— `[P]` 表示可并行（不同文件、无依赖）。

## 阶段 1：原型验证（plan“风险”）

- [x] **T2301** 原型：在 Node 中用 `@lezer/markdown` 1.8.1 验证 `cx.input` 多行预读可用，以及首行 `---` 后补结束行时增量解析能否立即识别 `FrontMatter`；结论写入 `research.md`，不可行时按 plan 的降级方案先修订 plan

## 阶段 2：共用纯函数与导出（基础）

- [x] **T2302** [US1] `src/text-utils.js`：新增 `frontMatter(text)`（YAML `---`…`---`/`...`、TOML `+++`…`+++`，前 64KB，`keys`、`title`）；`parseHeadings`、`countWords` 跳过 Front Matter；`test/text-utils.test.js` 补测试（FR-2301、FR-2302）
- [x] **T2303** [P] [US3] `src/markdown-html.js`：新增 `slugify`、`createSlugger`（GitHub 规则，重复加 `-N`）；新增 `test/slug.test.js` 20 个样例（FR-2305、SC-003）
- [x] **T2304** [US1][US2][US3] `src/markdown-html.js`、`src/render.js`：`frontMatterRule`（输出为空）、`alertRule`（5 种提示块，标题中文常量、自绘 SVG 图标）、`tocRule` 改用 slug 设置标题 `id`、`create()` 返回值附加 `headings(markdown)`；`render.js` 注入 `TextUtils.frontMatter` 并暴露 `Render.headings`；`test/markdown-html.test.js` 补测试（FR-2301、FR-2303、FR-2305、NFR-2302）

## 阶段 3：用户故事 1 —— Front Matter (P1)

- [x] **T2305** [US1] `src/live-preview.js`、`src/styles.css`：lezer `FrontMatter` 块解析（`cx.input` 缺失时退回）；收起为“属性 · N 项”小部件、点击或光标进入展开为 `im-code im-frontmatter` 原文行；查找当前匹配在区段内时展开；`moveIntoBlock` 识别属性块（FR-2301）
- [x] **T2306** [US1] `src/app.js`：`exportAs` 网页标题取 Front Matter `title`，无则用文件名（FR-2302）

## 阶段 4：用户故事 2 —— 提示块 (P1)

- [x] **T2307** [US2] `src/styles.css`、`.specify/memory/design-system.md`、`src/export.js`：新增 `--alert-*` 浅色/深色变量（对比度检查定稿）、`.im-alert*` 与导出 `.markdown-alert*` 样式；设计系统升至 1.5.0（022 已占用 1.4.0）（FR-2303）
- [x] **T2308** [US2] `src/live-preview.js`：`Blockquote` 命中提示块时加 `im-alert im-alert-<type>` 行样式，光标不在块内时 `[!TYPE]` 换成图标加中文标题小部件，光标在块内显示原文标记；`visibleText` 隐藏标记（FR-2303）
- [x] **T2309** [US2] `src/editor.js`、`src/edit-menu.js`、`src/app.js`、`test/edit-menu.test.js`：`format.alert(type)`；“插入 ▸”末尾加分隔线与 5 项提示块（FR-2304）

## 阶段 5：用户故事 3 —— 标题锚点 (P1)

- [x] **T2310** [US3] `src/editor.js`、`src/app.js`：`editor.jumpToLine(line)`；`openLink` 支持 `#锚点` 与 `文件.md#锚点`，找不到时一次性提示“找不到标题：#锚点”（FR-2306）
- [x] **T2311** [US3] `src/app.js`：大纲右键“复制标题链接”，按行号对应 `Render.headings()`，找不到时按文本匹配，仍找不到则提示失败（FR-2307）

## 阶段 6：用户故事 4 与文档 (P3)

- [x] **T2312** [US4] `resources/samples/使用指南.md`、`resources/samples/demo.md`：新增 Front Matter、提示块、标题链接写法；“常见问题”补换行规则差异（FR-2308）

## 阶段 7：验证与发布准备

- [x] **T2313** 运行 `npm run lint`、`npm test`、`cargo fmt --check`、`cargo clippy --all-targets -- -D warnings`、`cargo test`；按 spec 验收场景在 macOS 与 Windows 真机手动验证，填写 `checklist.md`（自动化检查与双平台真机验收均已于 `1.0.0` 通过，见 `checklist.md` 与 [release-1.0.0-acceptance.md](../release-1.0.0-acceptance.md)，2026-12-22 归档）
- [x] **T2314** `CHANGELOG.md` 的 `[Unreleased]` 写入用户可见变更

## 依赖

- T2301 决定 T2305 的实现方式，最先完成。
- T2302 → T2304（导出规则注入 `frontMatter`）→ T2305、T2306。
- T2303 → T2304 → T2310、T2311。
- T2307 → T2308（样式变量）；T2309 独立于 T2308。
- T2312 在功能完成后编写；T2313、T2314 最后。
