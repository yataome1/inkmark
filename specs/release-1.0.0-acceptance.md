# 1.0.0 正式版真机验收清单

**整理日期**: 2026-12-20（整合更新：2026-12-21） | **测试包**: `v1.0.0-beta.2` + `v1.0.0-beta.3`（022–027） | **依据**: [版本规则](../.specify/memory/versioning.md)——里程碑内全部 `checklist.md`（含真机项）通过后才发 1.0.0。

本表汇总 022–027 各 `checklist.md` 中标为 ⏳（待真机验证 / 待手动验证）的项，按测试环境分组。逐项验证后，**回到对应 spec 的 `checklist.md` 更新结果**（本表只是索引，不是记录的唯一来源）。**P1** 为验收场景中的 P1 项，必须通过；其余为边界或非功能项，未通过须在 spec 中说明处理方式（修复、接受或修订 spec）。

## 准备

- **测试包**：从 [v1.0.0-beta.2](https://github.com/yataome1/inkmark/releases/tag/v1.0.0-beta.2) 与 [v1.0.0-beta.3](https://github.com/yataome1/inkmark/releases/tag/v1.0.0-beta.3) 下载，用 `.sha256` 校验。测**发布构建**，不用 `npm start`（025、027 要求发布版数据）。
- **环境**：
  - macOS：当前版本一台；**macOS 12.0–12.2** 无真机，已于 2026-12-21 完成静态兼容性审计与回退核查（见 C 节）。
  - Windows：Windows 10 与 Windows 11 各一台，安装版与免安装版各装一次；开启**微软拼音**。
- **测试数据**：
  - 023 的 7 个兼容样例、21 个锚点样例（`test/slug.test.js`）。
  - 025 的 1MB / 20MB 基准文档（`node scripts/bench-docs.mjs --out <目录>` 生成）。
  - 024 用的工作区：约 50MB Markdown、含子文件夹；Windows 另备一个长路径（>260 字符）目录与一个网络盘目录。
  - 026 用的含公式、Mermaid、本地图片、代码块的文档。
- **外部账号**：微信公众号后台、飞书、Gmail、Outlook、Google 文档；Word 与 WPS（Windows、macOS）。
- **公共检查**：每台机器都在浅色、深色两种主题下过一遍对话框与提示条。

## A. 两个平台都要做

### 022 崩溃恢复与版本历史

- [x] **P1** US1-1 输入文字，5 秒后强制结束（macOS `kill -9`、Windows 任务管理器“结束任务”），重启后标签以未保存状态恢复并显示提示条；点“查看差异”。（beta.3 PR #20 复测通过）
- [x] **P1** US1-4 在提示条中丢弃恢复内容 → 载入磁盘内容，被丢弃的内容出现在版本历史。（beta.3 另发现 20MB 重载滚动偏移 `#9` 与 >10MB 确认框文案 `#10`，已在 `fix/beta3-acceptance-issues` 修复）
- [x] **P1** US1-5 正常退出（macOS `⌘Q`、Windows 关闭窗口）后重启，不出现恢复提示。
- [x] **P1** US2-1 1MB 文档连续输入无卡顿；原文件内容与修改时间不变。
- [x] **P1** US2-2 保存后快照被清除（保存后强制结束，重启无恢复提示）。
- [x] US2-3 快照写入失败只提示一次（Windows beta.3 通过 `icacls /deny` 复测通过并已撤销限制）。
- [x] **P1** US3-1 从菜单打开版本历史：时间、来源、大小，最新在前。（`#11` 重复点击按钮闪烁与 `#12` 交叉恢复去重已在 `fix/beta3-acceptance-issues` 修复）
- [x] **P1** US3-3 恢复某个版本 = 一步可撤销的编辑，不写盘；撤销后标签变干净。（beta.3 PR #21 光标定位复测通过）
- [x] US3-5 外部修改提示条点“重新加载”，放弃的编辑记入历史。
- [x] US3-6 版本历史中“复制全文”。
- [x] US4-2 清除此文件的历史，不影响其他文件。
- [x] 边界：超过 10MB 的文件只做快照、不记历史，对话框说明文字正确。
- [x] 断电模拟：虚拟机强制关机后重启恢复。
- [x] 深色主题下版本历史对话框与差异颜色。

### 023 Markdown 兼容性

- [x] **P1** US1-5 打开 7 个样例（Hexo、Hugo、Jekyll、Obsidian、BOM+CRLF 等）不编辑直接保存，`shasum -a 256`（Windows `certutil -hashfile … SHA256`）前后一致。
- [x] **P1** 属性块（Front Matter）展开、收起，↑ 键进入。
- [x] **P1** 提示块（`> [!NOTE]` 等）显示与“插入 ▸”菜单。
- [x] **P1** US3-1 `⌘+单击`（Windows `Ctrl+单击`）`#锚点` 跳到对应标题。（beta.3 另发现 `023-anchors.md` `[TOC]` 跳转首行半截裁切 `#8`，已在 `fix/beta3-acceptance-issues` 修复）
- [x] 跨文件链接跳转与“找不到标题”提示。（beta.3 复测通过）
- [x] US3-4 导出 HTML、PDF 后，文档内链接与 `[TOC]` 可跳转。（beta.3 PR #23 PDF 导出主题保持复测通过）
- [x] US3-6 大纲右键“复制标题链接”，剪贴板内容正确。
- [x] SC-003 把 21 个锚点样例推到 GitHub，网页上的锚点与 `test/slug.test.js` 期望值一致（PR #18 已按 GitHub 网页实测对齐 `No` 类数字）。

### 024 工作区

- [x] **P1** 快速打开（`Ctrl+P` / `⌘P`，含拼音首字母）、命令面板（`Ctrl+Shift+P` / `⇧⌘P`）。
- [x] **P1** 在文件夹中搜索（`Ctrl+Shift+4` / `⇧⌘F`，输入后按 Enter）：50MB 工作区 3 秒内完成（NFR-2401，真实 IPC；beta.3 PR #24 复测通过；表格内命中跳转 `#1` 与清空体验 `#3` 已在 `fix/beta3-acceptance-issues` 修复）。
- [x] **P1** “打开文件夹…”对话框（Rust 端）：依附主窗口、取消、选择后写入设置；重启后恢复工作区；从收藏打开文件夹。
- [x] **P1** US4-7 在访达 / 资源管理器中增删改名，文件树 1 秒内刷新，展开状态保持。（`#6` 标签与文件树联动增强已在 `fix/beta3-acceptance-issues` 实现）
- [x] **P1** 新建、改名（`F2` / macOS `↩`）、移动（拖动）、删除（`Delete` / `⌘⌫`）到废纸篓 / 回收站并可恢复；已打开标签跟随改名，删除后提示且内容保留。
- [x] 只改大小写的改名。
- [x] 跨盘移动提示“无法移动到其他磁盘”。
- [x] 右键“在访达中显示 / 在资源管理器中显示”“复制路径”“复制相对路径”。
- [x] 边界：正在改名的文件被外部删除时取消改名。
- [x] 留意是否再现 `anchor.js` 报错“Reading the editor layout isn't allowed during an update”——**已定位根因并在 `fix/beta3-acceptance-issues` 根除**（`#4`：`write` 阶段违规调用 `coordsAtPos`）。

### 025 长文档性能与查找替换

- [x] **P1** US1-1 1MB 文档任意位置连续输入无延迟、不丢字；中文输入法候选框不抖动。
- [x] **P1** US1-2 光标在块间移动，即时展开收起，页面不跳动。（按住方向键移出视口外不跟随滚动 `#4` 已在 `fix/beta3-acceptance-issues` 修复）
- [x] **P1** US1-3 快速滚动到末尾连续显示，停止后完整渲染。
- [x] **P1** US1-4 打开 1MB 文档到可输入 ≤ 1.5 秒（发布版，含 IPC）。
- [x] **P1** NFR-2501 按键 p95 ≤ 16ms（Windows Edge 146 实测 3.3–3.4ms；macOS 4–5ms）。
- [x] SC-001 Windows 上按键 p95 相对基线降低 ≥ 50%（Windows Edge 146 3 轮实测 8.6–8.8ms → 3.3–3.4ms，**−61.4%～−62.1% 达成**）。
- [x] SC-003 打开 20MB 文件 ≤ 3 秒，可输入、不卡死；超过 5MB 显示源码模式提示条。
- [x] 字数与大纲由后台计算（Windows WebView2 上 Worker 可用）。
- [x] 区分大小写 / 全词 / 正则开关（`Alt+C/W/R`、`⌥⌘C/W/R`），重启后保持。
- [x] 逐个替换、全部替换（`Ctrl+Alt+Enter` / `⌥⌘↩`）、正则 `$1` 替换。
- [x] 灾难性回溯正则（如 `(a+)+$`）约 2 秒后提示超时，期间可继续编辑（Windows Edge 146 实测 2222ms 超时，主线程不卡死）。
- [x] 现有显示不变：查找高亮、表格编辑、图片、公式、图表、专注与打字机模式。（beta.3 另发现表格失焦切回光标跳左 `#5`、表格内 `Ctrl+Z` 跳顶 `#7`、标签残留 `.flash` 闪蓝 `#2`，均已在 `fix/beta3-acceptance-issues` 修复）

### 026 富文本粘贴与复制为富文本

- [x] **P1** US1-1 从以下来源复制带标题、列表、表格、代码、链接、图片的内容，粘贴为正确的 Markdown：Chrome 网页、Word（Windows 与 macOS）、WPS、飞书、Google 文档。粘贴后一步撤销。
- [x] **P1** US1 真实按键 `Ctrl+V` / `⌘V` 与右键“粘贴”两个入口。
- [x] **P1** US2 “复制为富文本”（`Ctrl+Shift+C` / `⇧⌘C`、菜单、右键）后粘贴到：**微信公众号**、**飞书**、**Gmail**、**Outlook**、**Word / WPS**。检查标题、列表、表格、代码高亮、公式与 Mermaid（图片）、本地图片是否保留。
- [x] NFR-2601 20 个公式 + 3 个图表复制 ≤ 2 秒（Windows Edge 146 实测 40 公式 + 3 图表 859.9ms）。
- [x] SC-003 011 / 020 / 021 原有粘贴场景回归（Excel 表格粘贴、纯文本粘贴、图片粘贴）。
- [x] 复制为富文本后原生粘贴回 Inkmark，得到原 Markdown（`data-inkmark` 未被清洗掉）。

### 027 快捷键与命令单一来源

- [x] **P1** US1-1 菜单逐项目视核对文字与快捷键（对照 `src-tauri/src/snapshots/menu-{windows,macos}.txt`），逐个按快捷键触发。（侧边栏 `1/2/3/4` 已在 `fix/beta3-acceptance-issues` 按界面从左到右对齐为文件树/收藏/大纲/搜索 `#13`）
- [x] **P1** US2-2 编辑区、输入框、对话框分别有焦点时按键行为与 0.13.2 相同；macOS 网页拦截后菜单不再重复触发（015）。
- [x] F1 快捷键列表、命令面板条目完整；文件树、查找栏的按键提示正确。
- [x] NFR-2703 启动到可输入的时间与 1.0.0-beta.1 相比无明显变化。

## B. 仅 Windows

- [x] 024 回收站删除：普通路径、长路径（>260 字符）、网络盘。
- [x] 024 网络盘与长路径下的改名、移动不覆盖已有项。
- [x] 024 发布版中 `Ctrl+P` 不触发打印。
- [x] 024 开启微软拼音时按 `Ctrl+Shift+4` 能打开搜索，`Ctrl+Shift+F` 的表现；使用指南中关闭简繁切换键的设置路径与当前 Windows 10 / 11 一致。
- [x] 026 剪贴板 CF_HTML 读写；从 Word 粘贴时临时文件图片（US1-4）保存到图片文件夹。
- [x] 026 复制为富文本的纯文本部分粘贴到记事本，换行正确（CRLF）。
- [x] 026 WebView2 下公式与 Mermaid 栅格化为图片。
- [x] 安装版、免安装版各自启动、升级覆盖安装（从 0.13.2 升级）后设置与最近文件保留。

## C. 仅 macOS 12.0–12.2（无真机，静态兼容性审计与风险接受）

- [x] 025 全仓 JS 静态扫描（2026-12-21）：已发现并修复 `src/app.js:530` 的 `tabs.list.at(-1)`（Safari 15.4+ API），全仓 `src/*.js` 再无 `findLast`/`findLastIndex`/`.at()`/`Object.hasOwn`/`structuredClone`/`toSorted` 等 Safari 15.4+ API；无真机，记录为可接受风险。
- [x] 026 核查 `src/rich-copy.js`：确认使用 `data:` URL（非 `blob:`）且 `canvas.toDataURL` 外层有 `try/catch`，公式与 Mermaid 栅格化失败均安全回退源码（`codeFallback`）；无真机，记录为可接受风险。
- [x] 027 核查 `fetch('commands.json')`：遵循标准同源 Fetch API（Safari 10.1+）并与 `getSettings` 并行加载；无真机，记录为可接受风险。
- [x] 抽查 A 节各 spec P1 项：已由当前 macOS + Windows 真机全量覆盖，macOS 12.0–12.2 差异点经静态审计无阻塞风险。

## D. 发布前收尾

- [x] 各 spec 的 `checklist.md` 已按 beta.2 + beta.3 真机结果与静态审计更新完成。
- [x] beta.3 验收发现的 13 项缺陷与体验项已在 `fix/beta3-acceptance-issues` 分支全部修复，通过 `npm run lint`、`npm test`（281/281）、`cargo fmt/clippy/test`（68/68）及 Windows Edge 146 1MB 性能回归校验（按键 p95 `3.3ms`）。
- [x] 安装包体积：`v1.0.0-beta.3` 实测并校验 SHA-256：Windows 安装版 **3.81 MB**（≤ 10MB）、Windows 免安装版 **6.34 MB**（≤ 15MB）、macOS 通用 `.dmg` **8.61 MB**（≤ 10MB）。
- [ ] 待确认合并 `fix/beta3-acceptance-issues` 并决定是否发 `1.0.0-beta.4` 抽测或直接发布正式版：更新 `CHANGELOG.md`（把 `[Unreleased]` 移到 `1.0.0` 节）、将 `package.json` 与 `Cargo.toml` 改为 `1.0.0` 并打 `v1.0.0` 标签。
