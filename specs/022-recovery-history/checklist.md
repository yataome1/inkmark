# 验收检查：崩溃恢复与本地版本历史

**版本**: `022-recovery-history`（基于 `v0.13.2`，提交 `d5340ef`） | **日期**: 2026-12-20 | **环境**: macOS 27.2（Apple Silicon，`tauri dev` 调试构建，WebKit）；Windows 未实测

**说明**：本机的自动化工具没有“辅助功能”权限，无法向 Inkmark 窗口发送按键与点击，因此需要输入文字或点击菜单、按钮的场景只能由单元测试覆盖，桌面端操作标为“待手动验证”。下表“桌面实测”只包括不需要输入就能触发的路径：外部修改、外部删除、`kill -9` 强制结束后重启，以及手工放置的快照文件（格式与程序写入的相同）。实测使用独立的 `HOME`，没有读写用户自己的设置与数据。

| 场景 | 方式 | 结果 | 备注 |
|---|---|---|---|
| US1-1 已有文件未保存修改，强制结束后恢复并显示提示条 | 单元 + 桌面实测（部分） | ✅ / ⏳ | 外部删除使标签变为未保存后约 2 秒写入快照；`kill -9` 后重启，标签以未保存状态恢复，内容为结束前的编辑内容。“查看差异”对话框在浏览器预览中核对了排版；在应用内点击按钮待手动验证。“输入文字 → 5 秒后强制结束”的路径因无法发送按键，由 `recovery.test.js` 调度测试覆盖，待手动验证 |
| US1-2 未命名文档恢复为“未命名”标签 | 桌面实测（手工快照） | ✅ | 手工放置的未命名快照恢复为“未命名-3”标签，显示未保存圆点；按 `⌘S` 另存待手动验证 |
| US1-3 磁盘文件在此期间被改过 | 单元 + 桌面实测（手工快照） | ✅ | 提示条显示“已恢复上次未保存的修改，磁盘上的文件在此期间已变化。”与“查看差异”（主按钮）、“丢弃恢复内容”；`recovery::tests::detects_disk_changed_and_missing` 覆盖判定 |
| US1-4 丢弃恢复内容后载入磁盘内容，被丢弃内容进入历史 | 待手动验证 | ⏳ | 需要点击按钮与确认对话框 |
| US1-5 正常退出后不出现恢复提示 | 待手动验证 | ⏳ | 代码路径：Windows 关闭窗口与 macOS `quitApp` 在 `settleDirty` 通过后 `recovery_clear`，关闭标签逐个删除；需要 `⌘Q` 与对话框操作 |
| US2-1 持续输入无卡顿，原文件不变 | 单元 + 桌面实测（部分） | ✅ / ⏳ | 写快照后原文件内容与修改时间不变（`recovery::tests::write_list_remove_round_trip` 与实测）；快照命令为异步命令，不在主线程执行。1MB 文档连续输入的按键耗时待手动测量 |
| US2-2 保存后清除快照 | 待手动验证 | ⏳ | `saveTab` 成功后 `recovery_remove`；需要按键保存 |
| US2-3 快照写入失败只提示一次 | 待手动验证 | ⏳ | 按错误文本去重；未构造磁盘写满环境 |
| US3-1 版本历史列表（时间、来源、大小，最新在前） | 单元 + 浏览器预览 | ✅ / ⏳ | `history::tests::records_lists_and_reads_newest_first`；对话框排版在浏览器预览（桩数据）中核对；从菜单打开待手动验证 |
| US3-2 差异（新增、删除行标色）与全文切换 | 单元 + 浏览器预览 | ✅ | `line-diff.test.js`（最短编辑、随机往返、超过上限、折叠）；预览中核对标色与切换 |
| US3-3 恢复此版本为一步可撤销编辑，不写盘 | 待手动验证 | ⏳ | `editor.replaceDoc` 用 `isolateHistory` 包裹，只替换正文、不改标签格式（评审修正），撤回后标签变干净；需要点击 |
| US3-4 外部修改重新加载前的内容记入历史 | 桌面实测 | ✅ | 外部程序改写干净标签的文件后，历史中出现来源为 `external` 的版本，正文为重载前的磁盘内容（保留 CRLF，大小 29 字节） |
| US3-5 提示条“重新加载”放弃的编辑记入历史 | 待手动验证 | ⏳ | 需要先输入再点击 |
| US3-6 复制全文 | 待手动验证 | ⏳ | |
| US4-1 超过 50 个版本或 90 天清理最旧的版本 | 单元 | ✅ | `keeps_at_most_fifty_versions`、`drops_versions_older_than_ninety_days`、`sweep_removes_orphan_bodies` |
| US4-2 清除此文件的历史，不影响其他文件 | 单元 | ✅ / ⏳ | `read_rejects_unknown_ids_and_clear_is_per_file`；对话框中操作待手动验证 |
| US4-3 使用指南写明保存位置与清除方法 | 检查 | ✅ | 新增“恢复与版本历史”一节，Windows 与 macOS 数据位置表已更新；`guide.test.js` 检查“文件 → 版本历史…”菜单路径存在 |
| 边界：内置文档不写快照、没有版本历史 | 单元 + 代码检查 | ✅ | 前端 `snapshotEligible` 排除内置与只读文档；后端 `history_allowed` 排除 `help/` 目录 |
| 边界：相同内容不重复记录 | 单元 | ✅ | `skips_duplicates_and_large_files` |
| 边界：超过 10MB 只做快照，不记历史 | 单元 | ✅ / ⏳ | 后端跳过并在列表中返回 `tooLarge`；对话框说明文字待手动验证 |
| 边界：多个文档同时恢复，顺序与活动标签 | 单元 + 桌面实测 | ✅ | 三个快照按原顺序恢复（a.md、b.md、未命名-3）；把 `active` 标记改到 b.md 后重启，激活的是 b.md |
| 边界：快照属于已被删除的文件 | 桌面实测 | ✅ | 提示条为“已恢复上次未保存的修改，原文件已不存在，按 ⌘S 可保存回原路径。”，只有“知道了” |
| 边界：换行符与 BOM | 单元 + 桌面实测 | ✅ | 快照记下 `eol: "\r\n"`；历史正文保留 BOM 与 CRLF（`records_lists_and_reads_newest_first`） |
| 边界：撤销回到未修改状态时删除快照 | 单元 | ✅ | `snapshotAction` 用例 |
| NFR-2202 `write_atomic` 落盘同步 | 单元 + 测量 | ✅ | 1MB 文件原子保存（本机 APFS SSD，各 20 次）：不落盘中位数 0.68ms / p90 2.51ms；`sync_all` 后中位数 4.00ms / p90 11.86ms |
| 断电模拟（虚拟机强制关机） | 待真机验证 | ⏳ | |
| Windows 上全部场景（任务管理器结束进程等） | 待真机验证 | ⏳ | Windows 专属代码只经 CI 构建与测试 |
| 深色主题下的版本历史对话框与差异色 | 待手动验证 | ⏳ | 已为两种主题定义 `--diff-add-bg`、`--diff-del-bg`，未实际查看深色效果 |

## 自动化检查汇总

- `npm run lint`（ESLint + Prettier）：✅ 通过
- `npm test`：✅ 121 / 121 通过（新增 `test/line-diff.test.js`、`test/recovery.test.js`、`test/history-dialog.test.js`，扩充 `test/external-change.test.js`）
- `cargo fmt --check`：✅ 通过
- `cargo clippy --all-targets -- -D warnings`：✅ 通过（macOS）
- `cargo test`：✅ 42 / 42 通过（新增 `recovery::tests` 4 个、`history::tests` 8 个（含索引读取失败不丢历史）、`tests::save_records_history_before_returning_in_save_order`、`watcher::tests::known_hash_follows_reads_saves_and_reloads`）

## 使用指南

- [x] 本特性新增了菜单“文件 → 版本历史…”与数据位置，已同步更新 `resources/samples/使用指南.md`
- [x] 未修改 `README.md`

## 未通过 / 未验证项

- 标为 ⏳ 的场景需要在应用中输入、点击或在 Windows 上操作，本机未能验证，合并前须按上表手动补测（含 Windows 真机与断电模拟）。

## 1.0.0 真机验收发现的问题（2026-12-20）

| 现象 | 环境 | 处理 |
|---|---|---|
| 在超过 10MB 的文件中编辑后强制结束，重启后激活的是最左边较早编辑过的标签，光标在文档开头 | Windows，beta.2 → beta.3 | ✅ 已复测通过（beta.3：20MB 文件输入 5 秒强制结束重启，活动标签与光标定位均正确）。 |
| 恢复此版本后光标跑到文档末尾（US3-3） | Windows，beta.2 → beta.3 | ✅ 已复测通过（beta.3：光标停在差异处，可 `Ctrl+Z` 撤销）。 |

## 1.0.0-beta.2 / beta.3 真机验收与修复收尾（2026-12-21）

- **全量真机验收（Windows / macOS，beta.2 + beta.3）**：US1-1、US1-4、US1-5、US2-1、US2-2、US2-3（Windows `icacls /deny` 实测单次提示）、US3-1、US3-3、US3-5、US3-6、US4-2、>10MB 边界、虚拟机断电模拟、深色主题差异色均已真机验证通过 ✅；Windows 11 NTFS SSD 实测 `write_atomic` 1MB × 20 次中位数 `1.89ms` / p90 `2.41ms`。
- **beta.3 复测新发现并已在 `fix/beta3-acceptance-issues` 修复**：
  - `#9` 20MB 文件“丢弃恢复内容”重载后滚动位置偏移 → `editor.reloadDoc` 改按光标 `head` 视口相对位置恢复滚动；
  - `#10` >10MB 文件“丢弃恢复内容”确认框文案误称会保存版本历史 → 超过 10MB 时改口提示不会保存历史、丢弃后无法找回；
  - `#11` 版本历史重复点击/双击当前已选中项导致按钮闪烁 → `history-dialog.js` 跳过重复选择同一项；
  - `#12` 交叉恢复多个已有历史版本时 `before-restore` 刷屏 → `history.rs` 改为检查内容哈希是否已存在于该文件历史中（新增 `before_restore_deduplicates_against_any_existing_version` 单测，同步修订 FR-2208）。

## 写快照中途异常退出（T2219，2026-12-27）

| 场景 | 方式 | 结果 | 说明 |
|---|---|---|---|
| 只有已写完的临时文件时恢复 | 单元 + macOS 真实应用 | ✅ | 临时文件一出现就强制结束，再启动：修改前 4 次都没有恢复，修改后 4 次都恢复 |
| 与较早的快照相比取较新者；较旧、只写了一半的清除 | 单元 | ✅ | `recovery::tests` 新增 5 项，其中 4 项在修改前失败 |
| 读取失败、名称不符的文件保留 | 单元 | ✅ | `keeps_unreadable_and_unrelated_files` |
| Windows 真实应用 | 待验证 | ⏳ | 只在 macOS 上执行过 |
