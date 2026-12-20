# 任务清单：长文档性能与查找替换增强

**输入**: [spec.md](spec.md)、[plan.md](plan.md) | **特性分支**: `025-perf-find`
**格式**: `[ID] [P?] [Story] 描述` —— `[P]` 表示可并行（不同文件、无依赖）。

## 阶段 1：基准与基线（NFR-2501、NFR-2502）

- [x] **T2501** `scripts/bench-docs.mjs`：用固定随机种子生成 `bench-1mb.md`（约 1MB、2 万行，200 表格、300 公式、300 代码块、20 Mermaid、约 600 标题）与 `bench-20mb.md`，默认输出到 `os.tmpdir()/inkmark-bench/`
- [x] **T2502** `scripts/bench-probe.js`：控制台测量脚本（按键：开头、中间、末尾各 300 次；块间光标移动 200 次；每次计“派发同步耗时 + 随后一次布局”），输出 p50、p95、最大值；`scripts/bench-webkit.swift`：在 macOS 系统 WebKit（WKWebView，自定义协议加载 `src/`，与 Tauri 相同）中自动打开基准文档并执行探针，输出 JSON
- [x] **T2503** 在合并 022/023 后的 `main` 代码（0.13.2 实现）上测出基线，记入 `research.md` 与 `checklist.md` 的“性能基准”表；同时原型确认 `new Worker('worker.js')` 与 `importScripts` 在自定义协议下可用（plan“风险”）

## 阶段 2：共用匹配模块（与 024 共用）

- [x] **T2504** [US3] `src/search-query.js`：`compile({ text, caseSensitive, wholeWord, regex }) -> { re } | { error }`（字面转义、`g`/`u`/`i` 标志、全词匹配的 CJK 规则，不使用后行断言以兼容 macOS 12 WebKit）；`test/search-query.test.js`。单独提交（提交信息含 `search-query`）并立即推送 `origin/025-perf-find`，供 024 cherry-pick

## 阶段 3：用户故事 1 —— 长文档流畅 (P1)

- [x] **T2505** [US1] `src/block-cache.js`（纯函数）：脏区间收集与合并、条目映射与相交判定、复用/重算决策；`test/block-cache.test.js`（FR-2501）
- [x] **T2506** [US1] `src/live-preview.js`：`blocks` StateField 改为 `{ deco, entries }` 按块增量更新（修改区间、光标进出、查找变化、语法树推进、顶层边界不一致时继续标脏）；`TableWidget` 预计算 `marksKey`；`[TOC]` 仅文档变化时重算标题；`isHidden`、`moveIntoBlock` 读 `deco`；保留 `rebuildAll` 与开发用对拍开关 `LivePreview.verifyIncremental`（FR-2501）
- [x] **T2507** [US1] 用对拍开关在基准文档上执行按键、光标移动、查找、表格编辑、围栏开合、Front Matter、提示块，确认增量结果与整篇重建一致；结果记入 `checklist.md`
- [x] **T2508** [US1] `src/worker.js`、`src/app.js`：字数与大纲改由 Worker 计算（请求编号丢弃过期结果），大纲未变时不重建 DOM，防抖随文档大小调整，Worker 不可用时退回主线程（FR-2503）
- [x] **T2509** [US1] 优化后重新测量，记入 `checklist.md`，核对 SC-001 与 NFR-2501；`live-preview.js` 文件头注释引用基准步骤（NFR-2502）

## 阶段 4：用户故事 2 —— 超大文件保护 (P2)

- [x] **T2510** [US2] `src/find-utils.js`：`utf8Length`；`src/app.js`、`src/external-change.js`、`src/styles.css`：超过 5MB 以源代码模式打开，提示条 `large-file`（“仍切换到即时渲染”“知道了”），`Ctrl+/` 或按钮切换后不再提示；优先级低于外部修改与恢复提示（FR-2502）
- [x] **T2511** [US2] 实测 20MB 文件打开到可输入的时间（SC-003），记入 `checklist.md`（WebKit 桩环境与 macOS Tauri 开发版已测；Windows 与正式版待真机验证）

## 阶段 5：用户故事 3、4 —— 查找选项与替换 (P1)

- [x] **T2512** [US3][US4] `src/find-utils.js`：`collectMatches`（空匹配前进一个码点、上限与 `overflow`、跨 `\0` 丢弃、即时渲染跨行丢弃）、`expandReplacement`（`$1`…`$9`、`$&`、`$$`）；`test/find-utils.test.js`
- [x] **T2513** [US3] `src/find.js`：一律经 `SearchQuery.compile` 构造匹配；正则在 regex Worker 中执行、2 秒超时终止重建；10000 上限与“10000+”；空匹配零宽标记 `.im-find-empty`；即时渲染跨行提示；`visibleText` 按文档缓存（FR-2504、FR-2506）
- [x] **T2514** [US3] `src/index.html`、`src/styles.css`、`src/app.js`、`src-tauri/src/settings.rs`：三个开关按钮（`aria-pressed`、提示含快捷键）、正则错误态、状态保存到 `settings.json` 的 `find`；`refreshFindSoon` 防抖随文档大小调整（FR-2504、FR-2506）
- [x] **T2515** [US4] `src/find.js`、`src/index.html`、`src/app.js`：“替换”按钮与替换框 `Enter`（逐个替换、单独撤销、跳到下一处、跨格式跳过并提示）；“全部替换”支持捕获组与选项、不受 10000 上限限制（FR-2505）
- [x] **T2516** [US3][US4] 快捷键：`KEYMAP`（`Alt+C/W/R` 仅查找栏打开时、`Mod+Alt+Enter` 与菜单相同：替换栏未打开时打开替换栏）、`src/shortcuts.js`、`src/platform-keys.js` 与 `src-tauri/src/menu.rs` 的 MAC 例外表、“编辑 → 全部替换”菜单项；`test/shortcuts.test.js` 扩充（FR-2507）

## 阶段 6：文档与验证

- [x] **T2517** `resources/samples/使用指南.md`：查找选项、逐个替换、正则替换（含 `u` 标志说明）、大文件说明；`CHANGELOG.md` 的 `[Unreleased]`
- [x] **T2518** 运行 `npm run lint`、`npm test`、`cargo fmt --check`、`cargo clippy --all-targets -- -D warnings`、`cargo test`；按 spec 验收场景验证并填写 `checklist.md`（Windows WebView2 测量与真机交互项标为待真机验证）

## 依赖

- T2501 → T2502 → T2503：基线必须在任何性能改动之前测出。
- T2504 最先实现的代码改动（024 依赖），之后接口只做兼容扩展。
- T2505 → T2506 → T2507 → T2509；T2508 与 T2506 互不依赖，但 T2509 需在两者之后。
- T2512 → T2513 → T2514、T2515 → T2516；T2510 依赖 T2512 中的 `utf8Length` 所在文件，可先建 `find-utils.js` 只含 `utf8Length`。
- T2517、T2518 最后。
