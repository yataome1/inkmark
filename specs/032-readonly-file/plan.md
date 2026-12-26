# 实施计划：打开系统只读文件自动进入只读模式

**分支**: `032-readonly-file` | **规格**: [spec.md](spec.md)

## 摘要
在 Rust 读取本地文档与监测外部修改时，通过标准库 `fs::metadata(p)?.permissions().readonly()` 检测操作系统只读属性并随 `readOnly` 字段返回前端；前端直接复用既有 `tab.readOnly` 只读保护机制（标签与状态栏“只读”标识、拦截编辑/修改命令、只读态块级操作栏与右键菜单、另存为后自动解除只读），并区分内置「使用指南」与普通系统只读文件的提示文案。

## 技术上下文
| 项 | 选择 |
|---|---|
| 涉及进程 | Rust 后端（`fileops.rs`、`lib.rs`、`watcher.rs`）+ 前端渲染进程（`app.js`） |
| 新增依赖 | 无（使用 Rust `std::fs::Metadata::permissions().readonly()`，Windows/macOS 跨平台原生支持） |
| 测试方式 | Rust 单元测试（`fileops::tests::is_readonly_reflects_file_permissions` + 既有 `watcher` 测试更新）+ `npm run lint` / `npm test` + `npm start` 手动验收 |

## 宪章检查
| 原则 | 结论 |
|---|---|
| I 规格先行 | ✅ 已完成 `spec.md` 评审与批准，按 plan/tasks 实施 |
| II 离线 | ✅ 纯本地文件系统元数据查询，无网络访问 |
| III Markdown 唯一真相 | ✅ 不修改文件内容或磁盘权限位 |
| IV 不丢数据 | ✅ 只读态禁止静默修改；另存为走既有 `write_atomic` 原子写入 |
| V 安全默认 | ✅ 不新增任何 Tauri capability，不修改系统文件权限 |
| VI 简单 | ✅ 复用现有 `readOnly` 体系与 `Doc`/`FileChange` 结构，无新增设置项 |
| VII 轻量 | ✅ 零新增第三方依赖 |

## 变更文件
- `src-tauri/src/fileops.rs` —— 新增 `pub fn is_readonly(p: &Path) -> bool` 与单元测试 `is_readonly_reflects_file_permissions`
- `src-tauri/src/lib.rs` —— `Doc` 增加 `#[serde(rename = "readOnly")] read_only: bool`，`read_file` 填充 `fileops::is_readonly(&p)`，`open_bundled` 填 `false`
- `src-tauri/src/watcher.rs` —— `FileChange` 增加可选字段 `read_only: Option<bool>`（`#[serde(rename = "readOnly", skip_serializing_if = "Option::is_none")]`），`modified` 事件同步携带 `Some(fileops::is_readonly(&path_buf))`
- `src/app.js` —— `docFields` 合并 `bundled === 'guide' || !!doc?.readOnly`；`readOnlyHint` 按是否内置指南区分提示文案；`saveDoc` 另存为解除只读时保留 `tab.doc.source`；`applyExternalReload`、`reloadCurrentFromDisk`、`handleFileChanged` 支持同步刷新 `tab.readOnly`

## 设计要点
1. **只读检测（FR-3201）**：`fileops::is_readonly(p)` 调用 `fs::metadata(p).map(|m| m.permissions().readonly()).unwrap_or(false)`。Windows 检查 `FILE_ATTRIBUTE_READONLY`，macOS/Unix 检查所有写权限位；元数据读取失败时保守回退 `false`，不阻断正常打开。macOS 另外检查锁定标志（`st_flags` 的 `UF_IMMUTABLE` / `SF_IMMUTABLE`）与 `access(W_OK)`，后者只认 `EACCES`、`EROFS`：`EPERM` 也可能来自系统隐私保护，不据此判为只读。
2. **统一复用只读态（FR-3202–FR-3204）**：前端已有完整的 `tab.readOnly` 链路（`tabTitle`、状态栏 `updateStatus`、CodeMirror `EditorState.readOnly` + `changeFilter`、`READ_ONLY_BLOCKED`、只读块操作栏/右键菜单、另存为重建可编辑 `doc`）。只需在 `docFields` 接入 `!!doc?.readOnly` 并区分 `readOnlyHint()` 文案。
3. **重载同步（FR-3205）**：`applyExternalReload(tab, content, statusText, readOnly)` 当 `typeof readOnly === 'boolean' && readOnly !== tab.readOnly` 时重建 `tab.doc` 并更新 `tab.readOnly` 与标签标题，使外部解除或新增只读属性后重载立即生效。

## IPC 契约变更
| 方法 / 事件 | 方向 | 说明 |
|---|---|---|
| `read_file` 返回 `Doc` | 后端 → 前端 | 新增 `readOnly: boolean` 字段，表示磁盘文件是否只读 |
| `open_bundled` 返回 `Doc` | 后端 → 前端 | 同 `Doc` 结构，固定 `readOnly: false`（指南只读由 `bundled === 'guide'` 决定） |
| `file-changed` 事件 `FileChange` | 后端 → 前端 | `kind === "modified"` 时附带可选 `readOnly: boolean` 字段 |

## 风险
- **Windows 下单元测试清理只读文件**：测试中将临时文件设为只读后，必须在测试退出前恢复 `set_readonly(false)`，否则 Windows 清理临时目录会报权限错误；在测试内显式恢复并校验。
- **macOS 访达“锁定”标志**：`std::fs::Permissions::readonly()` 在 Unix 只检查写权限位（`chmod -w`），识别不了锁定与只读卷；1.2.x macOS 回归发现后按设计要点 1 补充检查。
- **所在文件夹不可写**：文件本身可写时仍按可编辑打开，保存失败时弹出报错。检查文件夹权限可能受系统隐私保护影响而误判，故不检查。
