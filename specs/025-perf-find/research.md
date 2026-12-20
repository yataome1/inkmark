# 调研记录：长文档性能与查找替换增强

## R1 基线测量（T2503）

**代码**：合并 022、023 后的 `main`（e233680，即 0.13.2 的即时渲染实现加 022/023），尚未做任何 025 改动。

**环境**：MacBook Pro（Mac15,7，Apple M3 Pro，18GB 内存），macOS 27.2.1，系统 WebKit 22625.2.8.11.9（WKWebView）。

**方法**（plan 设计要点 8）：

1. `node scripts/bench-docs.mjs` 生成 `bench-1mb.md`（1.06MB，19997 行：200 表格、150 块公式与 150 行内公式、300 代码块、20 Mermaid、600 标题）与 `bench-20mb.md`（20.00MB，454026 行）。
2. `swift scripts/bench-webkit.swift <文档>`：WKWebView 窗口（1280×860）经自定义协议加载 `src/`，`window.__TAURI__` 为内存桩，用 `openPath` 打开文档，执行 `scripts/bench-probe.js`：
   - **按键**：在文档 1%、50%、97% 处的段落末尾各连续派发 300 次单字符插入（`userEvent: 'input.type'`），每次之间等一帧；
   - **块间移动**：在文档中部的表格、块公式、Mermaid 图及其上方段落之间轮流移动光标 200 次；
   - 每次计 `view.dispatch` 的同步耗时加随后一次 `view.measure()`（读写布局，强制排版）的耗时；
   - **字数与大纲**：主线程 `updatePanels()` 的同步耗时 10 次；
   - **打开**：`openPath` 开始到文档显示后的第一帧（桩环境，不含 Rust 读文件与 IPC）。
3. WebKit 的 `performance.now()` 精度为 1ms，因此数值为整数毫秒。

**结果**（1MB，连续 3 次，单位 ms）：

| 指标 | 第 1 次 | 第 2 次 | 第 3 次 |
|---|---|---|---|
| 按键 p50 / p95 / 最大（三处合计 900 次） | 6 / 8 / 32 | 6 / 8 / 32 | 6 / 8 / 32 |
| 　开头 p95 | 4 | 4 | 4 |
| 　中间 p95 | 7 | 7 | 7 |
| 　末尾 p95 | 8 | 9 | 8 |
| 块间移动 p50 / p95 / 最大 | 9 / 13 / 15 | 9 / 13 / 15 | 9 / 13 / 15 |
| 字数与大纲刷新 p95 | 19 | 18 | 19 |
| 打开到可输入 | 81 | 87 | 85 |

**20MB**（即时渲染打开，30 次按键/处）：打开 572ms；按键 p95 113ms（中间 64、末尾 121）；字数与大纲刷新 389ms。

**观察**：

- 按键耗时随光标位置增加：语法树只解析到可视区之后约 100KB，越靠后需要整篇重建的块越多。
- 在这台机器上基线已低于 16ms，但 SC-001 仍以 p95 降低 50% 为目标；块间移动（13ms）离预算最近。
- 字数与大纲刷新（约 18ms，20MB 时约 390ms）在输入停顿 250ms 后于主线程执行，期间的按键会被挡住，这是 FR-2503 要消除的。

## R2 Worker 在自定义协议下的可用性（T2503，plan“风险”）

- **macOS WKWebView**：`scripts/bench-webkit.swift` 与 Tauri 一样用自定义协议（`inkmark://localhost/`）提供 `src/`。`new Worker('worker.js')` 与其中的 `importScripts('text-utils.js', 'search-query.js', 'find-utils.js')` 均可用：基准文档的大纲（600 项）和字数（221216 词 · 589583 字符）由 Worker 返回，与主线程计算结果相同。
- **Tauri CSP**：未设置 `worker-src`，回退到 `script-src 'self'`，同源 Worker 脚本允许。
- **Windows WebView2**：未测（本机无 Windows），待真机验证；`new Worker` 抛错或脚本加载失败（`onerror`）时退回主线程计算（设计要点 3、5）。
- **RegExp 子类**：`search-query.js` 的全词匹配用 RegExp 子类实现（不用后行断言），结构化克隆会丢失子类，因此发往 Worker 的是查找条件，Worker 内重新 `compile`。
