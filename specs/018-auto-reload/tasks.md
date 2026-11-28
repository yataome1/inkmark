# 任务清单：自动检测外部文件修改并重新加载

**输入**: [spec.md](spec.md)、[plan.md](plan.md)
**格式**: `[ID] [P?] [Story] 描述` —— `[P]` 表示可并行（不同文件、无依赖）。

## 阶段 1：后端监测基础设施

- [x] T1801 新增 `src-tauri/src/watcher.rs`：实现纯标准库元数据轮询、防抖合并、SHA-256 内容去重、原子替换空窗过滤与自身保存快照同步（FR-1801、FR-1804、FR-1805、FR-1808、FR-1809）
- [x] T1802 修改 `src-tauri/src/lib.rs`：在 `AppState` 挂载 `Watcher`，注册 `watch_files` 命令，`read_file`/`save_file` 同步快照，启动后台监测线程并向主窗口推送 `file-changed` 事件
- [x] T1803 [P] 修改 `src/platform.js`：暴露 `watchFiles(paths)` 与 `onFileChanged(cb)`

## 阶段 2：前端重载、冲突提示条与多标签集成（US1 / US2 / US3 / US4）

- [x] T1804 [P] [US1/US4] 修改 `src/editor.js`：支持 `createDoc` 保留源码模式，新增 `reloadDoc(doc, text)`（保持滚动位置与模式）与 `markUnsaved(doc)`（支持外部删除标记未保存）
- [x] T1805 [P] [US1/US2/US4] 新增 `src/external-change.js`：封装外部变更状态决策纯函数与顶部非阻塞提示条组件
- [x] T1806 [P] [US2/US4] 修改 `src/index.html` 与 `src/styles.css`：在编辑区顶部增加 `#external-bar` 提示条及其浅色/深色主题样式
- [x] T1807 [US1/US2/US3/US4] 修改 `src/app.js`：在标签加载/打开/保存/另存为/关闭时同步 `watchFiles`，监听 `onFileChanged` 处理自动重载、脏冲突提示条、后台标签同步及外部删除保护

## 阶段 3：测试与验证

- [x] T1808 [P] 在 `src-tauri/src/watcher.rs` 中补充 Rust 单元测试（外部修改、原子替换、同内容忽略、自身保存抑制、外部删除与重建、停止监测）
- [x] T1809 [P] 新增 `test/external-change.test.js`：覆盖干净/脏/活动/后台标签的修改与删除决策及提示条交互
- [x] T1810 运行全套检查：`npm run lint`、`npm test`、`cargo fmt --check`、`cargo clippy --all-targets -- -D warnings`（确认新增代码零告警）、`cargo test`
- [x] T1811 按 `spec.md` 验收场景记录验证结果于 `specs/018-auto-reload/checklist.md`

## 依赖

- T1802 依赖 T1801
- T1807 依赖 T1803、T1804、T1805、T1806
- T1810 依赖 T1801–T1809
