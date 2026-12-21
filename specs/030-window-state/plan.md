# 实施计划：记住窗口大小、位置与最大化状态

**分支**: `030-window-state` | **规格**: [spec.md](spec.md)

## 摘要
在 Rust 后端 `settings.rs` 新增可序列化的 `WindowState` 结构与纯函数校验/可见区判定逻辑，在 `lib.rs` 中启动创建主窗口时以 `.visible(false)` 应用恢复尺寸、校验多屏位置、按需最大化后再显示（避免闪屏），并通过 `WindowEvent::Resized` / `Moved` 防抖（400ms）与 `CloseRequested` 立即持久化，兼顾正常退出与崩溃恢复。

## 技术上下文
| 项 | 选择 |
|---|---|
| 涉及进程 | 仅 Rust 后端（`src-tauri/src/settings.rs`、`src-tauri/src/lib.rs`） |
| 新增依赖 | 无（全部使用 Tauri 2 原生窗口与显示器 API） |
| 测试方式 | Rust 单元测试（合法性校验、多屏可见区判定、最小化/最大化保留非最大化尺寸、`settings.json` 兼容）+ 真机复核 |

## 宪章检查
| 原则 | 结论 |
|---|---|
| I 规格先行 | ✅ 先完成 `spec.md` 评审，再写 `plan.md` 与 `tasks.md` |
| II 离线 | ✅ 纯本地持久化到既有 `settings.json` |
| III Markdown 唯一真相 | ✅ 不涉及文档内容 |
| IV 不丢数据 | ✅ 复用现有设置写盘逻辑，不破坏已有配置字段 |
| V 安全默认 | ✅ 不改动 CSP 与前端权限 |
| VI 简单 | ✅ 无多余设置开关，不引入第三方 window-state 插件 |
| VII 轻量 | ✅ 零新增 Crate，安装包体积增量 < 2KB |

## 变更文件
- `src-tauri/src/settings.rs` —— 新增 `WindowState` 结构、`window_state()` 读取校验方法、`is_rect_visible()` 多屏可见区纯函数及单元测试（FR-3001、FR-3003）。
- `src-tauri/src/lib.rs` —— 启动时恢复窗口尺寸、位置与最大化状态（`.visible(false)` 后显示防闪屏）；监听 `Resized` / `Moved` 防抖 400ms 保存、`CloseRequested` 立即落盘；忽略最小化与全屏状态；最大化时保留先前的非最大化尺寸与位置（FR-3002、FR-3004、NFR-3001）。

## 设计要点
- **防高 DPI 漂移（SC-001）**：尺寸统一以逻辑像素（`inner_size().to_logical(scale_factor)`）保存，与 `WebviewWindowBuilder::inner_size(w, h)` 单位一致；位置以物理像素（`outer_position()`）保存并用 `available_monitors()` 校验至少 `100×60` 像素落在某一显示器可见区域内。
- **最大化还原尺寸（US2-2）**：处于最大化时只把 `maximized` 置为 `true`，不覆写之前记录的非最大化 `(width, height, x, y)`，保证启动时先按非最大化尺寸创建再调用 `win.maximize()`，点击还原按钮能回到合理尺寸。
- **防抖写盘（FR-3002）**：使用 `AtomicU64` 递增代际号 + 400ms 延迟线程，连续拖动期间不高频写盘，停止 400ms 后自动落盘（崩溃后仍可恢复）。

## IPC 契约变更
无（窗口状态完全由 Rust 后端管理，不新增前端 IPC 命令）。

## 风险
- **多屏坐标为负数**（副屏在主屏左侧或上方）：坐标使用有符号 `i32`，校验逻辑支持负坐标显示器。
