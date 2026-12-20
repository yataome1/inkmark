# 原型验证：lezer 中的 Front Matter 块解析（T2301）

**日期**: 2026-12-20 | **版本**: `@lezer/markdown` 1.8.1、`@codemirror/language` 6.13.1、`@codemirror/lang-markdown` 6.5.2

## 问题

plan“风险”中的两项：

1. `BlockContext` 的 `cx.input`（TypeScript 类型中为私有字段）在运行时是否可用，能否据此一次读出多行、判断 Front Matter 的结束行；
2. 首行 `---` 已存在、在下方补上结束行时，增量解析能否立即把开头识别为 `FrontMatter`。

## 方法

在 Node 中直接加载仓库 `node_modules` 下的锁定版本：

- **lezer 层**：`parser.configure([GFM, ext])`，`ext` 为 plan 中的 `FrontMatter` 块解析器（`before: 'HorizontalRule'`，用 `cx.input.read(0, 65536)` 求结束位置，再 `cx.nextLine()` 消费到结束行）。比较全量解析与 `TreeFragment.applyChanges` 增量解析的顶层节点。
- **CodeMirror 层**：`EditorState.create({ extensions: markdown({ base: markdownLanguage, extensions: [ext] }) })`，用 `state.update({ changes })` 模拟输入，`ensureSyntaxTree` 取树。

原型脚本只用于本次验证，不入库。

## 结果

| 场景 | 结果 |
|---|---|
| `cx.input` 运行时存在，`cx.input.read` 为函数 | ✅ |
| `cx.depth` 在顶层为 **1**（`Document` 计入），不是 plan 写的 0 | 已修订 plan |
| YAML `---`…`---`、`---`…`...`、TOML `+++`…`+++`、首行带尾随空格 | ✅ 产出 `FrontMatter` |
| 无结束行、文档中间的 `---`、引用块中的 `---` | ✅ 不识别，与现状一致 |
| A：结束行补在第 4 行（靠近首行） | ✅ 增量与全量一致，立即识别 |
| B：在已有 `---` 的文档首行前输入 `---` | ✅ 一致 |
| C：删除结束行 | ✅ 一致（修改位于 `FrontMatter` 节点内，节点不会被复用） |
| D：编辑 Front Matter 内部 | ✅ 一致 |
| **E：结束行补在第 301 行（远离首行）** | ❌ 增量结果为 `HorizontalRule[0,3] SetextHeading2[…]`，全量为 `FrontMatter[0,2297]` |

**原因**：`BlockContext.advance` 在每个块起点**先**调用 `reuseFragment`，后调用块解析器。改动离首行较远时，`TreeFragment` 仍覆盖位置 0，旧树中的 `HorizontalRule[0,3]` 被直接复用，`FrontMatter` 解析器根本没有机会执行。

## 降级方案验证

plan 原拟“在 `updateListener` 中用 `ensureSyntaxTree` 强制从头重新解析”。但 `ensureSyntaxTree` 只会推进当前的增量解析，无法丢弃旧片段，不可行。

改为：把 `markdown(...)` 放进 `Compartment`，用 `EditorState.transactionExtender` 在“修改前无 Front Matter、修改后有”时于同一事务附加 `compartment.reconfigure(markdown(...))`。语言配置变化时 CodeMirror 重建语言状态，从头解析。

| 场景 E | 顶层节点 |
|---|---|
| 不加处理 | `HorizontalRule[0,3] SetextHeading2[4,2297] …` |
| 加 `transactionExtender` | `FrontMatter[0,2297] Paragraph[…] …` ✅ |
| 随后删除结束行 | `HorizontalRule[0,3] Paragraph[4,2293] …` ✅（两种情况一致） |

## 结论

- **可行**。按 plan 用 `cx.input` 实现 `FrontMatter` 块解析器；`cx.input` 缺失时返回 `false`，退回现有行为。深度判断用 `cx.depth === 1`。
- 增量解析问题确实存在，采用上面验证过的 `Compartment` + `transactionExtender` 方案；只在修改落在前 64KB、新文档首行为 `---` / `+++` 时才做判定，普通输入不受影响。
- plan 的“设计要点 1”“变更文件”“风险”已按此修订。
