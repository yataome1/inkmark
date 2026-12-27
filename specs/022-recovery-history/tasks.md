# 任务清单：崩溃恢复与本地版本历史

**输入**: [spec.md](spec.md)、[plan.md](plan.md)
**格式**: `[ID] [P?] [Story] 描述` —— `[P]` 表示可并行（不同文件、无依赖）。

## 阶段 1：基础设施

- [x] T2201 修改 `src-tauri/src/fileops.rs`：`write_atomic` 在 `rename` 前对临时文件 `sync_all`（NFR-2202），既有测试继续通过
- [x] T2202 [P] 修改 `src-tauri/src/watcher.rs`：新增 `known_hash(path)`，返回最近一次读取、保存或外部重载时的磁盘内容哈希，供快照记录 `diskHash`；补单元测试
- [x] T2203 [P] 新增 `src/line-diff.js`（Myers 行级差异、相同片段折叠、编辑距离上限 5000 返回 `tooLarge`）与 `test/line-diff.test.js`（NFR-2204）

## 阶段 2：用户故事 1、2 —— 恢复快照与启动恢复 (P1)

- [x] T2204 [US1/US2] 新增 `src-tauri/src/recovery.rs`：快照写入、删除、清空、列出；id 严格校验（`^[0-9a-f-]{36}$`）；列出时计算 `diskChanged`、`diskMissing` 并附带磁盘内容；损坏的快照移到 `recovery/corrupt/`；Rust 单元测试（FR-2201、FR-2202、FR-2204）
- [x] T2205 [US1/US2] 修改 `src-tauri/src/lib.rs` 与 `src/platform.js`：注册 `recovery_write`、`recovery_remove`、`recovery_clear`、`recovery_list`，前端暴露对应接口
- [x] T2206 [P] [US1/US2] 新增 `src/recovery.js`：纯函数 `createScheduler`（2 秒防抖 / 5 秒上限、变干净时转为删除）与 `mergeTabs`（会话标签与恢复项合并排序、活动标签选择）；`test/recovery.test.js`（FR-2201、FR-2203）
- [x] T2207 [P] [US1/US3] 修改 `src/editor.js`：新增 `replaceDoc(text)`（一次可撤销的整篇替换）、`docRevision(doc)`、`setSavedText(doc, text)`（以磁盘内容为已保存基准）
- [x] T2208 [P] [US1] 修改 `src/external-change.js`：提示条新增 `recovered`、`recovered-changed`、`recovered-deleted` 三种状态；扩充 `test/external-change.test.js`
- [x] T2209 [US1/US2] 修改 `src/app.js`（及 `src/index.html` 引入脚本）：标签 `recoveryId`、快照调度与删除时机（保存、关闭、正常退出、撤销回原样）、写入失败一次性提示、启动时恢复并与 FR-811 会话合并、提示条“查看差异”“丢弃恢复内容”

## 阶段 3：用户故事 3 —— 版本历史 (P1)

- [x] T2210 [US3/US4] 新增 `src-tauri/src/history.rs`：版本记入（先正文后索引）、相同内容去重、超过 10MB 跳过、保留 50 个 / 90 天、列出、读取、清除、启动清扫（孤立正文与空目录）；路径键与前端 `pathKey` 一致；排除内置文档目录；Rust 单元测试（FR-2205、FR-2207、FR-2208）
- [x] T2211 [US3] 修改 `src-tauri/src/lib.rs` 与 `src/platform.js`：注册 `history_add`、`history_list`、`history_read`、`history_clear`；`save_file` 成功后以 `save` 记入历史；`setup` 中启动后台清扫线程
- [x] T2212 [US3] 修改 `src-tauri/src/menu.rs`：“文件”菜单新增“版本历史…”（无快捷键），`TabMenu` 增加 `can_history`
- [x] T2213 [US3/US4] 新增 `src/history-dialog.js`，修改 `src/index.html`、`src/styles.css`、`.specify/memory/design-system.md`：版本历史对话框（列表、差异 / 全文切换、恢复此版本、复制全文、清除此文件的历史、超过 10MB 的说明）与“与磁盘版本比较”视图；新增设计变量 `--diff-add-bg`、`--diff-del-bg`（FR-2206）
- [x] T2214 [US3] 修改 `src/app.js`：命令 `version-history`（加入 `DOCUMENT_COMMANDS`）、`can_history` 菜单状态；记入点 `external`（干净标签外部重载前）、`discarded`（提示条“重新加载”与“丢弃恢复内容”）、`before-restore`（恢复此版本前）；恢复版本后 `format` 取该版本的 BOM 与换行符

## 阶段 4：用户故事 4 与文档 (P2)

- [x] T2215 [US4] 修改 `resources/samples/使用指南.md`：新增“恢复与版本历史”一节，更新 Windows 与 macOS 两张数据位置表（FR-2209）
- [x] T2216 修改 `CHANGELOG.md` 的 `[Unreleased]`：记录用户可见变更

## 阶段 5：验证

- [x] T2217 运行全套检查：`npm run lint`、`npm test`、`cargo fmt --check`、`cargo clippy --all-targets -- -D warnings`、`cargo test`
- [x] T2218 按 `spec.md` 验收场景在本机 macOS 上验证（含 `kill -9` 强制结束后恢复、1MB 文档保存耗时前后对比），记录于 `checklist.md`；Windows 真机项已于 1.0.0-beta.2/beta.3/beta.4 完成验证

## 阶段 6：修复（2026-12-27）

- [x] T2219 [US1] 修改 `src-tauri/src/recovery.rs`、`commands/doc.rs`：启动时恢复已写完的临时快照，清除不完整或较旧的（FR-2202）；先写会失败的 Rust 测试

## 依赖

- T2204 依赖 T2202；T2205 依赖 T2204
- T2209 依赖 T2205–T2208
- T2211 依赖 T2210；T2213 依赖 T2203
- T2214 依赖 T2209、T2211–T2213
- T2215、T2216 依赖功能实现完成（T2214）
- T2217 依赖 T2201–T2216；T2218 依赖 T2217
