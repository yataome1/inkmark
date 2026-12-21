# 验收检查：记住窗口大小、位置与最大化状态

**版本**: `030-window-state`（目标版本 1.1.0） | **日期**: 2026-12-21 | **环境**: Windows 11（22631）

## 自动化检查
- [x] `cargo fmt --check`：通过
- [x] `cargo clippy --all-targets -- -D warnings`：通过
- [x] `cargo test`：70/70 通过（新增 `window_state_roundtrip_and_invalid_fallback`、`is_rect_visible_checks_monitors_including_negative_coords`）

## 验收场景
| 场景 | 方式 | 结果 | 备注 |
|---|---|---|---|
| US1-1 首次启动默认 `1200×800` 居中 | 单元 + 代码检查 | ✅ | `window_state()` 为 `None` 时 `DEFAULT_WIN_W/H` + `win.center()` |
| US1-2 自定义尺寸与位置退出重启恢复 | 单元 + 待真机 | ✅ / ⏳ | 逻辑像素保存尺寸、物理像素保存位置，真机 DPI 缩放复核 ⏳ |
| US1-3 崩溃/强制结束后重启恢复 | 代码检查 + 待真机 | ✅ / ⏳ | `Resized`/`Moved` 400ms 防抖自动落盘 |
| US2-1 最大化退出/强制结束重启保持最大化 | 代码检查 + 待真机 | ✅ / ⏳ | `.visible(false)` → `win.maximize()` → `win.show()` 防闪屏 |
| US2-2 最大化启动点“还原”回到最大化前尺寸 | 代码检查 + 待真机 | ✅ / ⏳ | 最大化事件不覆写先前的非最大化 `(width, height, x, y)` |
| US2-3 最小化/全屏不持久化为下次启动状态 | 代码检查 | ✅ | `capture_window_state` 跳过 `is_minimized` 与 `is_fullscreen` |
| 边界：外接屏拔出越界回退主屏居中 | 单元 | ✅ | `is_rect_visible` 覆盖负坐标副屏与越界回退 |
| 边界：异常尺寸/损坏字段回退默认 | 单元 | ✅ | `window_state_roundtrip_and_invalid_fallback` |

## 使用指南
- [x] 本特性未新增菜单项或设置界面，无需改动 `使用指南.md` 与 `README.md`。
