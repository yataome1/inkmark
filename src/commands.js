// 命令目录（specs/024 FR-2403）：命令面板只收录已有的菜单命令。id 与菜单 id 相同（`命令` 或 `命令:参数`），
// label 与菜单文字一致，keys 为逻辑快捷键（显示时按平台转换）；与 menu.rs 一致由 test/commands.test.js 保证。
// 菜单“最近打开”的动态项与系统预置项（剪切、复制、粘贴、全选、隐藏、最小化等）不在其中。
'use strict';

(function (root) {
  const C = (id, label, menu, keys, os) => ({ id, label, menu, ...(keys ? { keys } : {}), ...(os ? { os } : {}) });

  const list = [
    C('new', '新建', '文件', 'Mod+N'),
    C('open', '打开…', '文件', 'Mod+O'),
    C('open-folder', '打开文件夹…', '文件', 'Mod+Shift+O'),
    C('quick-open', '快速打开…', '文件', 'Mod+P'),
    C('clear-recent', '清除最近打开', '文件 › 最近打开'),
    C('toggle-favorite-current', '收藏当前文件', '文件'),
    C('image-folder', '图片文件夹…', '文件'),
    C('import-images', '收入图片文件夹', '文件'),
    C('save', '保存', '文件', 'Mod+S'),
    C('save-as', '另存为…', '文件', 'Mod+Shift+S'),
    C('save-all', '全部保存', '文件', 'Mod+Alt+S'),
    C('version-history', '版本历史…', '文件'),
    C('close-tab', '关闭标签', '文件', 'Mod+W'),
    C('close-others', '关闭其他标签', '文件'),
    C('close-all', '关闭全部标签', '文件'),
    C('reopen-tab', '重新打开关闭的标签', '文件', 'Mod+Shift+T'),
    C('toggle-restore-tabs', '启动时恢复上次的标签', '文件'),
    C('export-html', 'HTML…', '文件 › 导出'),
    C('export-pdf', 'PDF…', '文件 › 导出'),
    C('export-share', '可分享副本…', '文件 › 导出'),
    C('default-editor', '设为默认 Markdown 编辑器…', '文件', '', 'windows'),
    C('default-editor', '设为默认 Markdown 编辑器…', 'Inkmark', '', 'macos'),
    C('quit', '退出', '文件', '', 'windows'),
    C('quit', '退出 Inkmark', 'Inkmark', 'Mod+Q', 'macos'),

    C('undo', '撤销', '编辑', 'Mod+Z', 'macos'),
    C('redo', '重做', '编辑', 'Mod+Y', 'macos'),
    C('copy-rich', '复制为富文本', '编辑', 'Mod+Shift+C'),
    C('paste-plain', '粘贴为纯文本', '编辑', 'Mod+Shift+V'),
    C('find', '查找', '编辑', 'Mod+F'),
    C('replace', '替换', '编辑', 'Mod+H'),
    C('replace-all', '全部替换', '编辑', 'Mod+Alt+Enter'),
    C('search-in-folder', '在文件夹中搜索', '编辑', 'Mod+Shift+F'),

    ...[1, 2, 3, 4, 5, 6].map((n) => C(`heading:${n}`, `${n} 级标题`, '段落', `Mod+${n}`)),
    C('paragraph', '段落', '段落', 'Mod+0'),
    C('table', '表格', '段落', 'Mod+T'),
    C('code-block', '代码块', '段落', 'Mod+Shift+K'),
    C('math-block', '公式块', '段落', 'Mod+Shift+M'),
    C('quote', '引用', '段落', 'Mod+Shift+Q'),
    C('ordered-list', '有序列表', '段落', 'Mod+Shift+['),
    C('list', '无序列表', '段落', 'Mod+Shift+]'),
    C('check', '任务列表', '段落', 'Mod+Shift+X'),
    C('line', '水平分割线', '段落', 'Mod+Shift+-'),

    C('bold', '加粗', '格式', 'Mod+B'),
    C('italic', '斜体', '格式', 'Mod+I'),
    C('underline', '下划线', '格式', 'Mod+U'),
    C('strike', '删除线', '格式', 'Alt+Shift+5'),
    C('inline-code', '行内代码', '格式', 'Mod+Shift+`'),
    C('link', '超链接', '格式', 'Mod+K'),

    C('command-palette', '命令面板…', '视图', 'Mod+Shift+P'),
    C('source-mode', '源代码模式', '视图', 'Mod+/'),
    C('toggle-sidebar', '显示/隐藏侧边栏', '视图', 'Mod+Shift+L'),
    C('sidebar-outline', '大纲', '视图', 'Mod+Shift+1'),
    C('sidebar-favorites', '收藏', '视图', 'Mod+Shift+2'),
    C('sidebar-files', '文件树', '视图', 'Mod+Shift+3'),
    C('focus-mode', '专注模式', '视图', 'F8'),
    C('typewriter-mode', '打字机模式', '视图', 'F9'),
    C('fullscreen', '全屏', '视图', 'F11'),
    C('next-tab', '下一个标签', '视图 › 标签', 'Ctrl+Tab'),
    C('prev-tab', '上一个标签', '视图 › 标签', 'Ctrl+Shift+Tab'),
    C('move-tab:1', '向右移动标签', '视图 › 标签', 'Ctrl+Shift+PageDown'),
    C('move-tab:-1', '向左移动标签', '视图 › 标签', 'Ctrl+Shift+PageUp'),
    ...[1, 2, 3, 4, 5, 6, 7, 8].map((n) => C(`goto-tab:${n}`, `第 ${n} 个标签`, '视图 › 标签', `Alt+${n}`)),
    C('goto-tab:9', '最后一个标签', '视图 › 标签', 'Alt+9'),
    C('zoom-in', '放大', '视图', 'Mod+='),
    C('zoom-out', '缩小', '视图', 'Mod+-'),
    C('zoom-reset', '实际大小', '视图', 'Mod+Shift+9'),

    C('theme:system', '跟随系统', '主题'),
    C('theme:light', '浅色', '主题'),
    C('theme:dark', '深色', '主题'),

    C('open-bundled:guide', '使用指南', '帮助'),
    C('open-bundled:demo', 'Markdown 示例文档', '帮助'),
    C('shortcuts', '键盘快捷键', '帮助', 'F1'),
    C('link:changelog', '更新日志', '帮助'),
    C('link:issues', '报告问题', '帮助'),
    C('link:releases', '获取新版', '帮助'),
    C('link:home', '项目主页', '帮助'),
    C('third-party', '第三方声明', '帮助'),
    C('about', '关于 Inkmark', '帮助', '', 'windows'),
    C('about', '关于 Inkmark', 'Inkmark', '', 'macos'),
  ];

  /** 当前平台的命令 */
  const forOs = (os) => list.filter((c) => !c.os || c.os === os);

  const api = { list, forOs };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Commands = api;
})(this);
