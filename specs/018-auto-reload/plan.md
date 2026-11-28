# 实施计划：自动检测外部文件修改并重新加载

**分支**: `018-auto-reload`（基于 `main`） | **规格**: [spec.md](spec.md)

## 摘要

在 Rust 后端新增零依赖的文件监测模块 `src-tauri/src/watcher.rs`，通过后台线程周期性检查已打开本地文档的元数据（大小与修改时间）并做防抖稳定确认，再利用已有的 `sys::sha256` 对比内容哈希以过滤无实质变化的事件和自身保存事件，仅在真实修改或确认删除后通过 `file-changed` 事件通知前端。前端新增可测试模块 `src/external-change.js` 封装外部变更决策与顶部非阻塞提示条，在 `src/editor.js` 增加 `reloadDoc` 与 `markUnsaved`，在 `src/app.js` 同步已加载的本地标签列表给后端并响应重载、脏冲突与删除保护。不新增任何第三方依赖，Windows 与 macOS 行为完全一致。

## 技术上下文

| 项 | 选择 |
|---|---|
| 涉及进程 | Rust 后端（`src-tauri/src/`）+ 前端（`src/`，经 `platform.js`） |
| 新增依赖 | 无（纯 Rust 标准库 `std::fs` + `std::thread` + `Condvar`，哈希复用 `crate::sys::sha256`，体积增量 ≈ 0 KB，满足宪章 VII 与 NFR-1803） |
| 测试方式 | Rust 单元测试（`watcher.rs` 覆盖外部修改、原子替换、防抖合并、内容相同忽略、自身保存抑制、外部删除与重建）；前端 `node --test`（`test/external-change.test.js`）；手动按 `checklist.md` 验证 |

## 宪章检查

| 原则 | 结论 |
|---|---|
| I 规格先行 | ✅ `spec.md` 已评审批准 |
| II 离线 | ✅ 纯本地文件系统元数据与读取，无网络访问 |
| III Markdown 唯一真相 | ✅ 仅从磁盘纯 Markdown 文本重载，保留原换行符与 BOM（`DocFormat.split`） |
| IV 不丢数据 | ✅ 脏文档绝不静默覆盖，仅显示非阻塞提示条；文件被外部删除时保留内存内容并标记为未保存 |
| V 安全默认 | ✅ 不改动 `capabilities/default.json`，不开放 `fs` 插件；仅监测前端已打开的文档路径 |
| VI 简单 | ✅ 不加配置项、不做三方合并 UI；无外部 watcher 依赖 |
| VII 轻量 | ✅ 零新增依赖，对安装包与免安装版体积几乎无影响 |

## 变更文件

```
src-tauri/src/watcher.rs       新：本地文档监测器（元数据轮询 + 防抖 + SHA-256 去重 + 自身保存基准同步）
src-tauri/src/lib.rs           改：AppState 挂载 Watcher；新增 watch_files 命令；read_file / save_file 同步快照；启动监测线程推送 file-changed
src/platform.js                改：暴露 watchFiles(paths) 与 onFileChanged(cb)
src/editor.js                  改：新增 reloadDoc(doc, text)（保持滚动位置与源码/预览模式）与 markUnsaved(doc)
src/external-change.js         新：纯函数决策 + 顶部非阻塞提示条组件（modified / deleted）
src/index.html                 改：在 #findbar 与 #editor 之间新增 #external-bar；引入 external-change.js
src/styles.css                 改：#external-bar 样式（适配浅色/深色主题）
src/app.js                     改：标签打开/保存/切换/关闭时同步 watchFiles；监听 onFileChanged 处理自动重载、脏冲突提示条与删除保护
test/external-change.test.js   新：外部变更决策与提示条行为单元测试
```

## 设计要点

1. **为什么选择 Rust 标准库元数据轮询 + 防抖，而非引入 `notify` crate**：
   - Inkmark 同时打开的标签通常为个位数到数十个，每 350ms 对已打开路径做一次 `fs::metadata` 开销极小；没有已打开本地文档时监测线程通过 `Condvar::wait` 休眠（0% CPU）。
   - **零新增依赖**：避免引入跨平台 watcher crate 带来的二进制体积增长、FSEvents/ReadDirectoryChangesW 平台差异及权限边界问题。
   - **天然兼容原子替换（write tmp + rename）**：按路径 `stat` 不受 inode 替换影响；当检测到 `NotFound` 时延迟 1 拍（350ms）确认，过滤原子替换瞬间的空窗期，不误报删除。

2. **防抖与内容哈希去重（FR-1804、FR-1805、FR-1809）**：
   - 每个受监测路径记录：`known_sig: Option<(u64, Option<SystemTime>)>`、`known_hash: Option<[u8; 32]>`、`exists: bool`、`pending: Option<Pending>`。
   - 轮询发现 `sig` 变化时进入 `Pending::Modified { sig, since }`；下一轮（350ms 后）若 `sig` 稳定不变（或自 `since` 起已累计超过 1000ms 以防持续流式写入无限延迟），读取原始字节并计算 `sys::sha256`：
     - 与 `known_hash` 相同 → 仅更新 `known_sig`，不发事件（FR-1805）。
     - 与 `known_hash` 不同 → 更新基准并发送 `file-changed`（`kind: "modified"`，`content` 为 UTF-8 lossy 字符串）。
     - 若读取失败（如短暂独占锁定）→ 保留 `Pending` 下轮重试，不报错不清空。
   - `save_file` 原子写入完成后立即调用 `watcher.record_snapshot(path, bytes)` 更新 `known_sig` 与 `known_hash`，消除自身保存误报（FR-1804）。`read_file` 读取成功后同样缓存/更新快照。

3. **多标签与懒加载（FR-1807）**：
   - 前端在标签打开、懒加载完成、另存为、关闭时调用 `syncWatchFiles()`，向后端同步 `tabs.list.filter(t => t.doc && t.path && !t.bundled).map(t => t.path)`。
   - 未懒加载的恢复标签（`t.doc === null`）无需后台监测，首次切入时 `loadTab` 会直接读取磁盘最新内容。
   - 后端按规范化路径键（Windows 小写 + 统一分隔符，macOS 原样）比对路径，与前端 `TabUtils.pathKey` 对齐。

4. **前端自动重载、脏冲突与外部删除（FR-1802、FR-1803、FR-1806、FR-1808）**：
   - **干净标签 + `modified`**：调用 `editor.reloadDoc(tab.doc, body)` 替换文档内容并重置撤销历史与 `saved` 基准，更新 `tab.format`、`tab.externalState = null`；若为活动标签，保持当前 `scrollTop`（由 `view.requestMeasure` 兜底不越界）与光标 clamp，刷新大纲、字数与查找高亮，并在状态栏显示“文件已在外部更新，已重新加载”。
   - **脏标签 + `modified`**：保留 `tab.doc` 不动，设 `tab.externalState = 'modified'`；活动标签立即显示 `#external-bar`，后台标签切回时由 `showTab` 显示。
     - 点击“重新加载”：重新 `api.readFile(tab.path)` 获取此刻磁盘最新内容，执行重载并关闭提示条，状态栏提示“已重新加载最新内容”。
     - 点击“保留当前内容”：清空 `tab.externalState` 并隐藏提示条；若外部再次修改，提示条重新出现。
     - 执行 `saveTab` 保存成功：清空 `tab.externalState` 并隐藏提示条。
   - **任意状态标签 + `deleted`**：调用 `editor.markUnsaved(tab.doc)`（置 `doc.saved = null`，使 `isDocDirty` 返回 `true`），调用 `syncDirty(tab)` 更新标签未保存红点与窗口标题，设 `tab.externalState = 'deleted'`；活动标签立即显示提示条（“文件已在外部删除或移动，按 Ctrl+S 可重新保存” + “知道了”），后台标签切回时显示。用户按 `Ctrl+S` 重新保存后恢复已保存状态与正常监测。

## IPC 契约变更

| 方法 / 事件 | 方向 | 说明 |
|---|---|---|
| `watch_files(paths: Vec<String>)` | 前端 → 后端 | 同步当前已加载且需监测的本地文档路径列表；空列表时监测线程休眠 |
| `file-changed` (`{ path: String, kind: "modified" \| "deleted", content?: String }`) | 后端 → 主窗口 | 磁盘文件发生实质内容修改或确认被删除时推送给前端 |

## 风险

- **极短时间内外部修改与 `save_file` 竞态**：`save_file` 写入后立即同步快照，且 `watcher` 使用同一把 `Mutex` 保护条目表，避免并发交叉；若前端保存后外部立刻再次修改，下轮轮询能正常捕获。
- **长文档重载时滚动条跳动**：即时渲染下高度由异步装饰/公式/Mermaid 决定，重载前记录 `scrollTop` 并在 `setState` 后立即恢复 + 下一帧 `requestAnimationFrame` 兜底恢复一次，尽量减少跳动。
