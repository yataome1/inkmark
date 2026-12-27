# 贡献指南

感谢你对 Inkmark 的关注！提交代码前请先阅读：

1. [项目宪章](.specify/memory/constitution.md) —— 不可违背的核心原则
2. [AGENTS.md](AGENTS.md) —— 开发流程、目录约定、代码与提交规范

## 开发环境

通用：Node.js ≥ 20（推荐 24）、npm ≥ 10、Git；Rust stable，含 `clippy` 与 `rustfmt`：`rustup component add clippy rustfmt`。

Windows：

- Windows 10/11 x64，已安装 WebView2 运行时（Windows 11 自带）
- Rust 使用 MSVC 工具链
- Visual Studio 2022 生成工具（“使用 C++ 的桌面开发”，含 Windows SDK）

macOS（specs/015）：

- macOS 12 及以上，Xcode 命令行工具：`xcode-select --install`
- 构建通用包需要两个目标：`rustup target add aarch64-apple-darwin x86_64-apple-darwin`

两个平台的代码在同一个仓库中：平台差异在 Rust 的 `sys/`、`pdf/` 平台模块与 `#[cfg(...)]` 中，前端只在 `src/platform-keys.js`（快捷键）与 `src/text-utils.js`（路径）中区分平台。在一个平台上开发时，另一个平台的 Rust 代码不会被编译，由 CI 检查。

```bash
git clone https://github.com/yataome1/inkmark.git
cd inkmark
npm install
npm start
```

首次 `npm start` 会编译 Rust 依赖，需要几分钟。

常用命令：

| 命令 | 作用 |
|---|---|
| `npm start` | 以开发模式启动（`tauri dev`，自动生成 `src/vendor` 中的第三方资源与第三方声明） |
| `npm test` | 前端单元测试 |
| `npm run e2e` | 构建独立的测试版并执行真实应用场景（会占用屏幕焦点；`-- --only 2,4` 只执行部分场景）。macOS 上场景 9、19、20 须在“系统设置 → 隐私与安全性 → 辅助功能”中允许终端 |
| `npm run lint` | ESLint + Prettier 检查 |
| `npm run format` | 自动格式化前端代码 |
| `cd src-tauri && cargo test` | Rust 单元测试 |
| `cd src-tauri && cargo fmt && cargo clippy --all-targets -- -D warnings` | Rust 格式化与检查 |
| `npm run dist` | Windows 发布版：安装包在 `src-tauri/target/release/bundle/nsis/`，免安装版为 `src-tauri/target/release/inkmark.exe` |
| `npm run dist:mac` | macOS 通用发布版：`src-tauri/target/universal-apple-darwin/release/bundle/dmg/` |
| `cd src-tauri && cargo clean` | 清理 Rust 编译缓存目录 `src-tauri/target/`，释放磁盘空间 |

调试前端：开发模式下在窗口中右键 → **检查**，打开 WebView2（Windows）或 Web 检查器（macOS）。

磁盘空间提示：Rust 增量编译缓存不会自动回收，长期切换分支、运行测试或执行 `npm run dist:mac`（会同时生成 `aarch64`、`x86_64` 与 `universal` 目标目录）后，`src-tauri/target/` 可能累积至十余 GB。可随时执行 `cd src-tauri && cargo clean` 全量清理（下次构建会重新编译），或使用 `cargo-sweep`（`cargo sweep --time 7`）按时间清理旧产物。

## 提交新功能

1. 先开 Issue 讨论需求。
2. 按 [AGENTS.md](AGENTS.md) 第 1 节判断级别，新建 `specs/<NNN>-<name>/`，写 `spec.md` 并在 PR 中先评审规格。
3. 规格通过后再实现；高风险功能先补充 `plan.md`、`tasks.md`。
4. PR 需通过 CI；每个 P1 场景须有自动测试或人工项（见 AGENTS.md 第 1 节）。
5. 修改 `README.md` 时同步修改英文版 `README.en.md`。

修复缺陷不需要规格，但须先写能重现缺陷的测试（见 AGENTS.md 第 1 节）。

## 授权与 DCO

- 你提交的代码、文档和素材按本项目的 [MIT 许可证](LICENSE) 提供。
- 每个提交须带 `Signed-off-by`，表示你同意 [开发者原创声明（DCO 1.1）](https://developercertificate.org/)：你有权按上述许可提交这些内容。用 `git commit -s` 自动添加。
- 不要提交来源不明、或许可与 MIT 不兼容的代码、字体、图片等内容；引入第三方内容时在 PR 中说明来源与许可。
- 新增依赖的许可须在允许范围内，否则 `npm run vendor` 会失败（见 `scripts/license-policy.mjs`）。

## 报告问题

使用 Issue 模板，提供 Inkmark 版本、系统版本（Windows 或 macOS）、复现步骤，最好附上能复现问题的最小 Markdown 文件。

安全问题请参考 [SECURITY.md](SECURITY.md)，不要公开提交。
