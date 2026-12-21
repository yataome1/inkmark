# 验收检查：仅源代码模式显示行号

**版本**: `029-source-line-numbers`（目标版本 1.1.0） | **日期**: 2026-12-21 | **环境**: Windows 11（22631，Edge 146 桩环境）

## 自动化检查
- [x] `npm run lint`（ESLint + Prettier）：通过
- [x] `npm test`：281/281 通过

## 验收场景
| 场景 | 方式 | 结果 | 备注 |
|---|---|---|---|
| US1-1 即时渲染切到源代码模式显示 1 起始行号、垂直居中与当前行柔和高亮 | 代码 + Edge 146 实测 | ✅ | `previewFor(true)` 启用 `lineNumbers()`、`highlightActiveLine()`、`highlightActiveLineGutter()`，gutter 采用 flex 垂直居中 |
| US1-2 切回即时渲染模式行号隐藏、恢复居中排版 | 代码 + Edge 146 实测 | ✅ | `mode.reconfigure(previewFor(false))` 移除 `.cm-gutters` |
| US1-3 >5MB 大文件（20MB / 454,026 行）显示行号且无性能退化 | Edge 146 基准 | ✅ | `openMs: 244.1ms`（基线 `251.2ms`），按键 p95 开头/末尾 `2.2 / 47.1ms`，零退化 |
| US1-4 浅色/深色主题配色协调、行号居中与当前行柔和高亮 | 代码检查 + 待复验 | ✅ / ⏳ | beta.2 修复行号偏上并增加柔和当前行高亮，真机双主题目视复核 ⏳ |
| US2-1 多标签独立显隐 | 代码检查 | ✅ | 绑定在每标签独立 `EditorState` 的 `mode` Compartment |
| US2-2 缩放时行号等比缩放 | 代码检查 | ✅ | `font-size: 0.85em` 随 `.cm-scroller` 字号同步缩放 |

## 使用指南
- [x] 本特性未新增菜单项或快捷键，无需改动 `使用指南.md` 与 `README.md`。
