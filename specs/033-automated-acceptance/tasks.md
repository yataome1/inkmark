# 任务清单：真实应用自动验收与发布门槛

**输入**: [spec.md](spec.md)、[plan.md](plan.md)
**格式**: `[ID] [P?] [Story] 描述` —— `[P]` 表示可并行（不同文件、无依赖）。

## 阶段 0：先验证没有把握的部分

任一项不成立，先按 plan 的应对办法处理；需要降低要求的，先修订规格。结论写入 `research.md`。

- [x] T001 macOS：在 `e2e.rs` 中操作“另存为”与“选择文件夹”对话框，设置路径并确认
- [x] T002 [P] macOS CI：从 `.dmg` 安装普通构建，由 Node 启动 `osascript` 读取窗口标题并正常退出
- [x] T003 [P] Windows CI：静默安装 1.2.3，覆盖安装新版，静默卸载；确认设置保留、用户文档仍在
- [x] T004 [P] Windows CI：以普通权限启动测试构建，用环境变量开启调试端口

## 阶段 1：基础

- [x] T005 `e2e` 特性下的设置目录改为 `app_config_dir()`（`src-tauri/src/lib.rs`）；增加 Rust 测试：Windows 菜单项不注册快捷键
- [x] T006 `src-tauri/src/e2e.rs`：截图（可选依赖 `block2`）、滚轮、写入剪贴板、文件选择对话框
- [x] T007 [P] `test/e2e/windows.mjs`、`windows.ps1`：截图、滚轮、写入剪贴板、文件选择对话框
- [x] T008 `test/e2e/app.mjs`：不带文件启动、再次启动、强制结束；非 CI 环境拒绝非测试构建；本机为管理员身份时报错
- [x] T009 [US1][US5] 从 `run.mjs` 分出 `runner.mjs`：重试一次、不稳定、未执行即失败、失败时保存现场、`acceptance.json` 与摘要表格；单元测试 `test/e2e-runner.test.js`
- [x] T010 [US1] `npm run e2e`：构建测试版并执行，支持 `--only`、`--repeat`

## 阶段 2：首批场景（用户故事 1、5）

每批在两个平台的 CI 上通过后再开始下一批。标 ★ 的属于高风险：合并前临时破坏对应功能，确认场景失败，结果记入 `research.md`。

- [x] T011 [US1] 迁移场景 2★、4★、10★、16 到 `test/e2e/scenarios/`
- [x] T012 [US1] 文件：场景 1、3★、8★、9★
- [x] T013 [US1] 恢复与历史：场景 6★、7★
- [x] T014 [US1] 编辑：场景 5★、11★、18
- [x] T015 [US1] 渲染与图表：场景 12、15★
- [x] T016 [US1] 表格与粘贴：场景 13、14
- [x] T017 [US1] 快捷键、工作区与滚动：场景 17★、19、20
- [x] T018 [US5] `test/e2e/defects.mjs`：放回“历史缺陷”表中的 6 个缺陷，确认对应场景失败（SC-3302）

## 阶段 3：PR 与每日检查（用户故事 1）

- [x] T019 [US1] 判断是否只改文档的脚本与单元测试；判断出错时照常执行
- [x] T020 [US1] `.github/workflows/e2e.yml`：PR 执行 Windows，每天执行 macOS（无变化则跳过），手动执行可选重复次数与放回缺陷；删除 `e2e-prototype.yml`
- [x] T021 [US1] 实测 PR 检查总时长不超过 15 分钟（NFR-3303）；每个平台执行 20 次，不稳定率不超过 1%（NFR-3305）

## 阶段 4：验收记录与发布规则（用户故事 3、4）

- [x] T022 [P] [US4] `scripts/acceptance.mjs`：P1 场景覆盖、人工项类别与结果；单元测试
- [x] T023 [US3] `scripts/release-check.mjs` 与 `npm run release:check`：plan 第 8 节全部规则，每条一个违规样例（SC-3304）
- [x] T024 [US4] 人工项短列表 `specs/release-1.3.0-manual.md`：只建表头，由 1.3.0 的各规格填写

## 阶段 5：发布流程（用户故事 2）

- [x] T025 [US2] `test/e2e/package.mjs`：三种安装包的检查；程序中不含控制接口（NFR-3301）
- [x] T026 [US2] 公开条件、草稿附件摘要的比较、是否应当重跑，写成脚本并有单元测试；包括“任一检查缺失即不公开”“已执行且失败的不得放行”
- [x] T027 [US2] `.github/workflows/release.yml`：规则、构建、草稿、检查、确认、公开；从 `ci.yml` 移出原有发布任务
- [x] T028 [US2] `.github/workflows/release-retry.yml`：只重跑没有分到机器的任务，最多 5 次
- [x] T029 [US2] `.github/workflows/release-override.yml`：写明原因与没有执行的检查

## 阶段 6：规则与合并

- [x] T030 `versioning.md`、`constitution.md`、`AGENTS.md`、`spec-template.md` 的修订（FR-3315），核对总条数不增加；依赖 PR #29 合并
- [x] T031 `npm run lint`、`npm test`、`cargo fmt --check`、`cargo clippy`（有无 `e2e` 特性各一次）、`cargo test`
- [x] T032 按 plan 第 9 节的表格为本规格的 P1 场景加标注，规格状态改为“已实现”，覆盖检查通过
- [x] T033 （需同意）[US2] 损坏版本演练：在本分支上推送启动即失败的 `1.3.0-beta.1`，确认始终没有公开；完成后删除草稿与标签（SC-3303）
- [x] T034 由没有参与实现的会话做一次独立验证：只给规格与代码，不给实现过程的结论；发现的问题处理后再合并

## 阶段 7：合并后的演练

定时、流程结束后触发的工作流只在 `main` 上生效，因此放在合并之后。标“需同意”的任务（含 T033），执行前先取得维护者同意。

- [x] T035 （需同意）新建 `release` 环境；把 `e2e-windows` 加入必需检查
- [x] T036 （需同意）[US2] beta 演练：`1.3.0-beta.1` 走通草稿、检查、公开；核对公开文件的 SHA-256 与构建证明；确认再次发布同一版本被拒绝（SC-3303）
- [ ] T037 确认每日 macOS 检查按时执行，`release-retry.yml` 在发布流程结束后启动；结论写入 `research.md`
- [ ] T038 1.3.0 发布一个月后，对照 SC-3305 的三项决定保留、精简或撤销

## 依赖

- 阶段 0 完成后才开始阶段 1；T001 影响 T006、T012、T017，T002 与 T003 影响 T025，T004 影响 T008、T010。
- T009 → 阶段 2 → T018 → T020 → T021。
- T022 → T023 → T027；T025、T026 → T027 → T028、T029。阶段 4 可以与阶段 2 并行。
- T033、T034 是合并的前提；T035 至 T037 是发布 1.3.0 的前提。
