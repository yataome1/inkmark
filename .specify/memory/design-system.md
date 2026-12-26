# Inkmark 设计系统 (Design System)

版本: 1.8.0 | 创建日期: 2026-11-30 | 最近修订: 2026-12-21

本文件定义 Inkmark 的统一视觉语言、设计变量（Design Tokens）与核心组件规范。所有后续 UI 迭代（规格、计划与实现）必须遵循本设计系统，优先级仅次于 [项目宪章](constitution.md)。

---

## 1. 设计原则

1. **纸墨克制，内容优先**：编辑区永远是视觉主角；侧边栏、标签栏、状态栏与提示条保持低饱和度中性色，避免多余装饰与高饱和色块干扰阅读和写作。
2. **原生质感，双主题一致**：尊重操作系统字体与浅色 / 深色偏好（`prefers-color-scheme`），所有组件必须同时在浅色与深色模式下具备清晰对比度。
3. **层级明确，操作克制**：同一视图或对话框中主操作（Primary）最多 1 个；关闭、返回、收起等辅助动作退居次级或图标层级。
4. **克制无干扰的交互反馈**：所有按钮默认与聚焦状态不显示突兀的蓝色外框；在 Inkmark 自带的所有二级界面（关于、MIT 许可证、第三方声明、键盘快捷键、图片文件夹、设为默认 Markdown 编辑器、版本历史、起始页）中按 `Tab` 键不得出现元素被选中的外框（`outline: none; box-shadow: none;`），交互反馈以柔和的背景悬停态（`--hover`）与 `Esc` 关闭为主。

---

## 2. Design Tokens（与 `src/styles.css` 严格同步）

禁止在业务 CSS 中随意编写散落的硬编码色值；新增界面必须优先使用以下语义变量：

### 2.1 色彩语义（Color）

![色彩语义变量双主题色卡](assets/tokens-color.png)

| Token | 浅色模式 (Light) | 深色模式 (Dark) | 用途 |
|---|---|---|---|
| `--bg` | `#ffffff` | `#1e1f22` | 编辑区、主内容区、对话框与输入框背景 |
| `--sidebar-bg` | `#f6f7f9` | `#191a1c` | 侧边栏、标签栏、顶部提示条、查找框背景 |
| `--fg` | `#333333` | `#d4d6da` | 主正文、标题、按钮主文字 |
| `--muted` | `#8a8f98` | `#868a91` | 次级说明文字、状态栏、未激活标签与图标默认色 |
| `--border` | `#e3e5e8` | `#2d2f33` | 分割线、卡片与控件边框 |
| `--hover` | `#e9ecf0` | `#2a2c30` | 列表行、按钮、图标按钮悬停态背景 |
| `--accent` | `#4a7dff` | `#6b95ff` | 品牌强调色、主按钮背景、焦点环、未保存圆点、链接色 |
| `--code-bg` | `#f3f4f6` | `#2a2c30` | 行内代码、代码块、路径展示卡片背景 |
| `--mark-bg` | `#fff3a3` | `#6b5900` | Markdown `==高亮==` 背景 |
| `--diff-add-bg` | `#e3f5e8` | `#1d3a28` | 版本差异中新增行的背景（specs/022） |
| `--diff-del-bg` | `#fde8e8` | `#45252a` | 版本差异中删除行的背景（specs/022） |
| `--alert-note` | `#3a6cf0` | `#6b95ff` | 提示块“注意”的左边框、图标与标题 |
| `--alert-tip` | `#18834a` | `#3fb871` | 提示块“提示” |
| `--alert-important` | `#8250df` | `#a37ff0` | 提示块“重要” |
| `--alert-warning` | `#9a6516` | `#d29a3a` | 提示块“警告” |
| `--alert-caution` | `#d1453b` | `#f06a5f` | 提示块“当心” |
| `--danger` | `#d1453b` | `#f06a5f` | 错误提示文字，如文件树命名框下的原因（1.6.0，specs/024）；输入有误时的边框与说明文字，如查找栏“正则表达式有误”（1.7.0，specs/025） |

`--danger` 只用于错误边框与紧邻的错误说明文字，不做大面积底色；色值与 `--alert-caution` 相同，对 `--bg`、`--sidebar-bg` 的对比度均不低于 4.5:1。

`--alert-*`（1.5.0，specs/023）只用于提示块的左边框、图标与标题文字，背景不着色，保持“低饱和、内容优先”；两组色值对各自 `--bg` 的对比度均不低于 4.5:1。导出 HTML 的样式表是独立文件、不能引用应用变量，直接写入浅色值（`src/export.js`）。图标为自绘几何线条图形，随标题颜色（`currentColor`）。

### 2.2 字体与字号（Typography）

| 类别 | Token / 规范 | 字号 |
|---|---|---|
| 界面字体 | `--font-ui`: `'Segoe UI', 'Microsoft YaHei UI', sans-serif` | 基准 `14px` |
| 正文字体 | `--font-body`: `'Segoe UI', 'Microsoft YaHei', 'PingFang SC', sans-serif` | 随编辑区排版 |
| 等宽字体 | `--font-mono`: `Consolas, 'Microsoft YaHei', monospace` | 路径 / 代码 `13px` |
| 模态对话框标题 | `font-weight: 600` | `15px` |
| 提示条 / 说明 / 标签 | `line-height: 1.6` | `13px` |
| 状态栏 / 辅助元信息 | `white-space: nowrap` | `12px` |

### 2.3 间距、尺寸与圆角（Spacing & Radius）

- **间距标尺**：基于 `4px` 网格（`4 / 6 / 8 / 12 / 16 / 20px`）。
- **顶栏高度**：`--header-height: 38px`（侧边栏顶部与标签栏等高对齐；对话框内并排分栏的标题栏同样使用，底色为 `--sidebar-bg`）。
- **圆角**：
  - 按钮、输入框、小型图标按钮：`4px`–`6px`
  - 浮动工具条（如 `#findbar`）、标签顶部：`6px`
  - 模态对话框（`<dialog>`）：`10px`
- **遮罩**：模态对话框 `::backdrop` 统一为 `rgba(0, 0, 0, 0.35)`。

---

## 3. 核心组件规范

### 3.1 按钮体系

![按钮体系与 Do / Don't 交互规范](assets/components-buttons.png)

| 类型 | 类名 / 样式要点 | 使用规范 |
|---|---|---|
| **主按钮 (Primary)** | `.about-button.primary` / `button.primary`：`background: var(--accent); border-color: var(--accent); color: #fff;` | 对话框或提示条的核心推荐操作，**同一区域最多 1 个** |
| **次按钮 (Secondary)** | `.about-button`：`border: 1px solid var(--border); background: var(--bg); color: var(--fg);`，悬停 `--hover` | 常规操作（如“重新检测”“保留当前内容”“打开文件夹”） |
| **危险按钮 (Danger)** | `.about-button.danger`：次按钮样式，文字为 `var(--danger)` | 会丢弃内容且需要用户明确选择的操作（如“放弃修改”）；不得使用主按钮样式，与主按钮之间至少隔一个按钮 |
| **禁用态 (Disabled)** | `.about-button:disabled`：`opacity: 0.5`，不响应悬停与点击 | 操作暂不可用时（如版本内容仍在读取）使用，不隐藏按钮 |
| **链接按钮 (Link)** | `.about-link` / `.link-button`：无边框透明背景，`color: var(--accent)` | 跳转或轻量次级入口 |
| **图标关闭按钮 (Icon Close)** | `.dialog-close`：`28×28px`，无边框透明背景，圆角 `6px`，默认 `color: var(--muted)`，悬停 `background: var(--hover); color: var(--fg)`，居中渲染 crisp `×` 几何图标 | **所有模态对话框右上角必须使用此 `×` 图标按钮**，附带 `aria-label="关闭"` 与 `title="关闭 (Esc)"`；**禁止在对话框右上角使用“关闭”文字按钮** |

- **快捷键提示**：按钮的快捷键写在 `title` 悬停提示中，格式为“名称 (快捷键)”并按平台显示（如“完成 (Ctrl+Enter)”），不在对话框中常驻显示快捷键文字。
- **底部栏**：有操作按钮的对话框使用 `.dialog-footer`：左侧 `.dialog-footer-note` 说明，右侧按钮组，主按钮在最右。
- **状态表达**：“尚未设置”这类正常状态用说明文字，不用警告色块；警告色只用于需要用户处理的异常。
- **就地确认**：对话框内需要再次确认时，原地替换底部按钮区，不叠加第二排按钮。

### 3.2 模态对话框（`<dialog>`）

![模态对话框、非阻塞提示条与状态栏双主题规范](assets/components-surfaces.png)

- **结构**：统一采用 `.about-frame` → `.about-header`（左标题 + 右侧可选“返回” + 右上角 `.dialog-close` `×` 按钮）+ `.about-body`（内边距 `20px`，内容区可纵向滚动）。
- **宽度档位**：
  - 紧凑引导 / 确认框：`min(520px, calc(100vw - 48px))`（如 `#default-editor`）
  - 标准信息 / 设置框：`min(720px, calc(100vw - 48px))`（如 `#about`、`#image-folder`、`#history`）
- **交互**：必须支持 `Esc` 关闭与点击遮罩（backdrop）关闭；打开时按钮区对齐在正文底部（`.image-folder-actions`，`gap: 8px`）。

### 3.3 非阻塞提示条（Banner，如 `#external-bar`）

- 放置在标签栏下方、编辑区上方，绝不遮挡正文且不抢占编辑器输入焦点。
- 背景 `--sidebar-bg`，底边框 `1px solid var(--border)`，单行两端对齐（左文案 + 右按钮组，最多 2 个按钮）。
- 按钮按 3.1 分级：主按钮最多 1 个；“知道了”这类轻量关闭可用链接按钮（`#external-bar button.link`，如大文件提示条，1.7.0，specs/025）。

### 3.4 状态栏（`#statusbar`）

- 单行不换行；左到右依次为「编辑模式」「持续状态（只读 · 专注 · 打字机）」「一次性提示（4 秒自动消失，过长省略）」「字数统计」。
- 持续状态与一次性提示严格分栏，互不覆盖。

### 3.5 品牌与文件图标规范

![品牌应用图标与专属 Markdown 文件关联图标规范](assets/icons-spec.png)

![macOS Dock 应用图标尺寸规范（优化前后对比）](assets/macos-dock-icon-spec.png)

- **应用图标**：圆角正方形白底 + 品牌蓝 `#2F6BEA` `#` + 活力橙 `#FF9F0A` 光标 `|`；安装程序与主程序默认均使用 `inkmark.svg`。
- **文件关联图标**：竖版折角白纸 + 品牌蓝 `M↓` 徽章（方案 A，`doc-md.svg`），形态上与正方形应用图标清晰区分。
- **多尺寸策略**：所有系统图标均由纯几何离线 SVG 生成（不依赖系统字体），`16 / 24 / 32px` 使用小图简化版（`*-small.svg`），`48 / 64 / 128 / 256px` 使用大图完整版。
- **跨平台画布与注册规范**：
  - **Windows**：应用图标（`icon.ico` / `icon.png`）100% 铺满画布；主程序图标位于 Tauri 默认 PE 资源 ID `32512`，专属文档图标（`doc-md.ico`）必须使用大于 `32512` 的资源 ID（`32513`），避免抢占 PE 索引 0；NSIS 钩子与程序内注册同步覆写 `Software\Classes\Markdown\DefaultIcon` 与 `Software\Classes\Inkmark.Markdown\DefaultIcon`。
  - **macOS（Apple HIG）**：应用图标源图仍共用单一真相源 `scripts/icon/inkmark.svg`，但由 `scripts/icons.mjs` 在生成 `icon.icns` 时自动缩放至 `824×824`（`1024×1024` 画布四周各留 **`100px`** 透明安全边距，比例约 80.5%）并添加柔和底部投影，确保在 Dock 与启动台中与原生应用齐平；文档图标 `doc-md.icns` 随包置于 `Contents/Resources/`，并在 `src-tauri/Info.plist` 中同时声明 `CFBundleDocumentTypes` 与 `UTImportedTypeDeclarations`。

### 3.6 快速面板（快速打开、命令面板，1.6.0，specs/024）

- **定位**：非模态浮层（不用 `<dialog>`，不加遮罩），位于编辑区顶部居中：`top: calc(var(--header-height) + 8px)`，宽 `min(560px, 100% - 48px)`。
- **外观**：背景 `--bg`，`1px solid var(--border)`，圆角 `6px`，阴影 `0 4px 16px rgba(0, 0, 0, 0.18)`，内边距 `6px`。
- **结构**：上方输入框（`4px` 圆角，聚焦时边框为 `--accent`，不显示外框）；下方结果列表最多 50 项、最高 `min(420px, 50vh)` 可滚动。
- **结果项**：主文字 `14px`；右侧所属菜单与快捷键 `12px` `--muted`（取自命令登记表 `src/commands.json`，按平台显示，1.7.1，specs/027）；第二行相对路径 `12px` `--muted`，过长省略。当前项背景 `--hover`；不可用项 `opacity: 0.5`、不可执行。
- **高亮**：匹配字符用 `--accent` 文字色加粗，不加背景色（与 `==高亮==` 区分）；侧边栏“搜索”页的结果高亮相同。
- **交互**：`↑` `↓` 选择，`Enter` 执行，`Esc` 或点击外部关闭，关闭后焦点回到原位置。因不是模态对话框，**不设右上角 `×` 按钮**。

### 3.7 文件树编辑态（1.6.0，specs/024）

- **选中行**：背景 `--hover`；文件树有焦点时左侧加 `2px` `--accent` 竖线。
- **内联命名框**：输入框边框 `--accent`、圆角 `4px`、背景 `--bg`；错误原因显示在框下方，`12px` `--danger`。
- **拖动**：被拖动的行 `opacity: 0.5`；可放下的文件夹行背景 `--hover` 并加 `1px` `--accent` 内描边。

### 3.8 查找栏（`#findbar`，1.7.0，specs/025）

- 浮动工具条：背景 `--sidebar-bg`，边框 `--border`，圆角 `6px`；按钮为无边框图标按钮，悬停 `--hover`。
- 选项开关（`.find-toggle`，specs/025）：紧跟查找输入框，文字 `Aa`、`ab`（下划线）、`.*`，等宽字体 `12px`，默认 `--muted`；按下态 `aria-pressed="true"`，`--hover` 底色加 `--accent` 文字。提示（`title`）写名称与当前平台的快捷键（取自命令登记表 `src/commands.json`，按平台显示，1.7.1，specs/027）。
- 错误态：输入框边框与 `#find-count` 文字用 `--danger`，不高亮任何结果。

### 3.9 界面图标体系（UI Icons，1.8.0）

- **唯一来源**：所有界面控件图标统一收归 `src/icons.js`（静态 HTML 按钮保持同规格内联 SVG），禁止混用系统 Emoji（如 `🗑 📁 📄`）或字重不一的 Unicode 符号。
- **几何语言（极简细线）**：`viewBox="0 0 16 16"`，`fill="none"`，`stroke="currentColor"`，`stroke-width="1.45"`–`1.6`，`stroke-linecap="round"`，`stroke-linejoin="round"`，圆角 `1.5px`–`2px`，离线零依赖，高 DPI 像素级锐利。
- **色彩规则**：默认继承 `--muted`（按钮悬停切换 `--fg`）；激活态使用 `--accent`（如表格对齐、当前文件树行）；危险操作悬停态使用 `--danger`（如表格删除按钮）；已收藏星标沿用暖金色 `#e8a73c`（`starFilled` 实心星标）。
- **文件树对齐规则**：每一行 `.tree .row` 固定为「`14px` 折叠箭头槽（`.icon`，文件行保留同宽空槽）+ `15px` 类型图标槽（`.type-icon`，文件夹 `folder` / `folderOpen`，文件 `fileText`）+ 文件名（`.name`）+ 右侧 `20px` 星标按钮（`.star`）」，确保同级文件夹与文件的图标和文字左边缘严格垂直对齐。
- **表格悬浮操作栏**：采用分组分隔线（`.im-table-sep`）区分为「调整大小｜左/中/右对齐｜复制/删除/更多」，按钮统一 `26×24px` 居中展示 `15×15px` SVG。

---

## 4. 治理

- 新增或修改任何界面组件前，须先核对本设计系统；若确需引入新 Token 或新组件模式，须先更新本文件并递增版本号（语义化版本）。
