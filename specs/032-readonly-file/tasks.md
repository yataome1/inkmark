# 任务清单：打开系统只读文件自动进入只读模式

**输入**: [spec.md](spec.md)、[plan.md](plan.md)
**格式**: `[ID] [P?] [Story] 描述` —— `[P]` 表示可并行（不同文件、无依赖）。

## 阶段 1：Rust 后端检测
- [x] T001 [US1] 在 `src-tauri/src/fileops.rs` 新增 `is_readonly(p: &Path) -> bool` 与单元测试 `is_readonly_reflects_file_permissions`
- [x] T002 [US1] 在 `src-tauri/src/lib.rs` 为 `Doc` 新增 `read_only`（`readOnly`）字段并在 `read_file` / `open_bundled` 填充
- [x] T003 [US3] 在 `src-tauri/src/watcher.rs` 为 `FileChange` 增加可选 `read_only`（`readOnly`）字段，外部 `modified` 事件携带最新只读状态并同步更新单测

## 阶段 2：前端只读联动
- [x] T004 [US1][US2] 在 `src/app.js` 的 `docFields` 接入 `!!doc?.readOnly`，在 `readOnlyHint` 区分内置指南与普通只读文件提示文案，在 `saveDoc` 另存为解除只读时保留 `tab.doc.source`
- [x] T005 [US3] 在 `src/app.js` 的 `applyExternalReload`、`reloadCurrentFromDisk`、`handleFileChanged` 支持同步刷新磁盘只读状态

## 阶段 3：验证
- [x] T006 运行 `npm run lint`、`npm test` 及 Rust 全量检查（`cargo fmt --check && cargo clippy --all-targets -- -D warnings && cargo test`）
- [x] T007 按 `spec.md` 验收场景整理 `specs/032-readonly-file/checklist.md`
