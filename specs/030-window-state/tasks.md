# 任务清单：记住窗口大小、位置与最大化状态

**分支**: `030-window-state` | **计划**: [plan.md](plan.md)

## 阶段 1：数据模型与多屏校验（US1 / US2）

- [x] T3001 在 `src-tauri/src/settings.rs` 中新增 `WindowState`、`window_state()` 校验读取与 `is_rect_visible()` 多屏可见区判定函数，并补充单元测试（FR-3001、FR-3003）

## 阶段 2：窗口启动恢复与事件防抖保存

- [x] T3002 在 `src-tauri/src/lib.rs` 启动创建主窗口时恢复 `WindowState`（`.visible(false)` → 校验多屏位置 → 按需 `maximize()` → `show()`）（FR-3001、NFR-3001）
- [x] T3003 监听主窗口 `Resized` / `Moved`（400ms 防抖）与 `CloseRequested` 持久化窗口状态，忽略最小化/全屏并在最大化时保留非最大化尺寸（FR-3002、FR-3004）

## 阶段 3：验证与收尾

- [x] T3004 运行 `cargo fmt --check`、`cargo clippy --all-targets -- -D warnings`、`cargo test` 与 `npm run lint`、`npm test`
- [x] T3005 填写 `specs/030-window-state/checklist.md` 并合并至 `main`
