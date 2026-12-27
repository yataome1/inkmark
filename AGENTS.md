# AGENTS.md —— 全局约束

本文件是 Inkmark 仓库对**所有贡献者（人类与 AI 编码助手）**的统一约束，优先级仅次于 [项目宪章](.specify/memory/constitution.md)。

## 1. 开发流程（SDD，按风险分级）

| 级别 | 范围 | 要求 |
|---|---|---|
| 琐碎 | 文字、样式微调、依赖小版本升级、不改行为的重构 | 通过第 5 节的检查 |
| 修复 | 行为与规格或用户预期不符 | 先写会失败的测试，再修复；规格有误时才改规格 |
| 普通功能 | 不属于高风险的新功能，或有意改变既有行为 | 约一页的 `spec.md`，评审通过后实现；每个 P1 场景有自动测试或人工项 |
| 高风险 | 写文件、恢复与历史、权限与新增 IPC 命令、编辑内核、新增依赖或随包资源、发布流程 | 另加 `plan.md`（含“宪章检查”表）与 `tasks.md`；技术不确定时先做原型，记入 `research.md` |

- 拿不准时按高一级处理；修复涉及高风险范围时仍按“修复”执行，须改变设计的除外。
- 规格位于 `specs/<NNN>-<kebab-name>/`，从 `.specify/templates/` 复制，编号取最大编号 + 1。`spec.md` 只写做什么、为什么，不写技术细节。
- 合并前所有 P1 验收场景必须通过；spec 与代码不一致视为缺陷。编号 033 及以后不再手工填写 `checklist.md`：在测试的名称或注释中写 `033 US1-1` 表示覆盖该场景，机器做不了的登记到 `specs/release-X.Y.0-manual.md`；实现合并时把规格状态改为“已实现”，由 `npm test` 检查。
- `fix` 提交改动应用代码时须同时包含测试；确实无法自动测试的，在提交说明中单独写一行 `未加测试：<原因>`。CI 用 `scripts/check-fixes.mjs` 检查。

## 2. 目录约定

| 路径 | 内容 | 规则 |
|---|---|---|
| `src/` | 前端（原生 JS，无框架，应用代码不经打包） | 只通过 `platform.js`（`window.inkmark`）访问系统能力；纯函数放 `text-utils.js` 等可测试模块 |
| `src/vendor/` | 构建时由 `npm run vendor` 生成的第三方资源（esbuild 打包的 CodeMirror 与 markdown-it，以及 KaTeX、Mermaid、highlight.js） | 不提交；需要新的第三方资源时修改 `scripts/vendor.mjs` 并说明体积影响 |
| `src-tauri/src/` | Rust 后端 | 唯一可访问文件系统、对话框、原生菜单的位置；新增命令须同步更新 plan 的 IPC 契约表 |
| `src-tauri/capabilities/` | 前端权限 | 按最小权限逐项授予，禁止整体开放 `fs` 等插件 |
| `src-tauri/icons/` | 应用图标 | 只保留 Windows 所需尺寸与 macOS 的 `icon.icns`，由 `scripts/icons.mjs` 生成 |
| `scripts/` | 构建脚本 | |
| `resources/samples/` | 编进程序的使用指南与示例文档（`src-tauri/src/bundled.rs`） | 增删文件须同步 `bundled.rs` 的清单（有测试检查）；功能变化时同步更新使用指南 |
| `test/` | `node --test` 单元测试，文件名 `*.test.js`；Rust 单元测试写在各模块的 `#[cfg(test)]` 中；`test/e2e/` 为真实应用场景 | 高风险功能的场景须在 `test/e2e/defects.mjs` 中有对应的破坏，确认它会失败 |
| `specs/` `.specify/` | SDD 文档与模板 | |
| `.github/` | CI、Issue/PR 模板 | |

不新增顶层目录，除非在 spec/plan 中说明理由。

## 3. 代码约束

- 只实现 spec 中要求的内容：不预留扩展点、不加未被要求的配置项、不为一次性代码做抽象。
- 设计系统（强制）：所有 UI 改动必须遵循 [Inkmark 设计系统](.specify/memory/design-system.md)（统一使用设计变量、按钮层级、模态对话框右上角 `×` 图标关闭按钮、浅色/深色主题一致性），不得引入散落硬编码色值或偏离规范的控件样式。
- 修改范围限于需求所需；沿用现有风格；发现无关问题只记录（Issue），不顺手修改。
- 安全（宪章 V）：CSP 只在 `tauri.conf.json` 中设置；asset 协议只按需授权已打开文档的目录；窗口禁止导航（`lib.rs` 的 `on_navigation`）；外部链接只经 opener 插件且仅限 http(s)；新增 Rust IPC 命令须在 `plan.md` 写明路径/权限边界，不得向前端敞开任意路径读写。
- 离线（宪章 II）：禁止在运行时从网络加载脚本、样式、字体；新增渲染能力必须随包分发。
- 不丢数据（宪章 IV）：写文件统一走 `fileops::write_atomic`（由 Rust 测试守卫）；任何替换当前文档或关闭窗口的操作先调用 `confirmLeave()`；异步保存与关窗流程须防重入，并按操作发起时的文档版本记脏。
- 并发与资源：高频事件（如窗口 `Resized`/`Moved`）禁止直接 `thread::spawn`，须复用常驻防抖线程或异步调度。
- 轻量（宪章 VII）：安装包 ≤ 10MB、免安装版 ≤ 15MB（CI 检查）；新增依赖须在 plan 中说明体积影响。
- 快捷键：快捷键与菜单命令只在 `src/commands.json` 登记（specs/027）：文字、逻辑快捷键、macOS 例外、作用范围、快捷键列表分组都写在一条记录中，按所属菜单的位置插入，不追加在末尾。`menu.rs` 只编排菜单结构并按 id 引用；前端的按键处理、快捷键列表、命令面板由登记表派生。WebView2 有焦点时菜单快捷键不触发，所有全局快捷键仍由前端处理。`npm test` 检查重复按键、冲突的 macOS 例外、未实现的命令和缺少列表显示的快捷键；`cargo test` 按平台检查菜单项与登记表一一对应（菜单引用未登记的 id、登记了 `menu` 却不在该平台菜单中）。
- CodeMirror、markdown-it、KaTeX、Mermaid、highlight.js 版本锁定为精确版本；升级须通过 `npm run e2e`，并重新验证 `checklist.md` 中没有自动覆盖的场景。
- 用户可见文本使用简体中文；代码注释中文或英文均可，但须简洁并在需要时引用需求号（如 `FR-011`）。
- 风格：前端由 Prettier + ESLint，Rust 由 rustfmt（`max_width = 120`）+ clippy（`-D warnings`）强制。

## 4. 提交与分支

- 分支：`<NNN>-<kebab-name>`（与 spec 目录同名），修复用 `fix/<描述>`；只改文档、不改应用代码的（如同时提交多份 spec 供评审、修订宪章或规则）用 `docs/<描述>`。
- 提交信息：[Conventional Commits](https://www.conventionalcommits.org/zh-hans/)，如 `feat(editor): 支持打字机模式 (T018)`、`fix(export): …`、`docs(spec): …`。
- 版本：语义化版本，按 [版本规则](.specify/memory/versioning.md) 执行（自 022 起）：
  - 次版本号对应一个**里程碑**（可含多个 spec），不再一个 spec 一个次版本号；spec 头部写明 **目标版本**。
  - 发布时同步更新 `package.json` 与 `src-tauri/Cargo.toml` 的版本和 `CHANGELOG.md`（须严格遵循 [版本规则](.specify/memory/versioning.md) 第 6 节的面向用户精简轻幽默风格），`npm run release:check -- X.Y.Z` 通过后打 `vX.Y.Z` 标签，CI 检查通过后公开安装包。

## 5. 必须通过的检查

```bash
npm run lint
npm test
cd src-tauri && cargo fmt --check && cargo clippy --all-targets -- -D warnings && cargo test
npm run e2e   # 真实应用场景；PR 中由 CI 在 Windows 上执行。界面改动另用 npm start 查看效果
```
