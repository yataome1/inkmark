// 右键菜单的统一入口（specs/014）：编辑区、输入框、其他区域选中的文字。
// 标签、文件树、收藏、表格、图片有各自的菜单并已 preventDefault，这里跳过（FR-1405）。
/* global ContextMenu, ImageMenu, Render, CellFormat, PlatformKeys, Registry, LivePreview, RichCopy */
'use strict';

(function (root) {
  const sep = '-';
  /** 菜单项显示的快捷键取自命令登记表（specs/027）；剪切、复制、粘贴、全选为系统项，写字面值 */
  const keyOf = (id) => Registry.keysOf(id)[0];
  const ALERT_ITEMS = [
    ['note', '注意'],
    ['tip', '提示'],
    ['important', '重要'],
    ['warning', '警告'],
    ['caution', '当心'],
  ];

  /** Mermaid 图表与块级公式的对象专属右键菜单（specs/031 FR-3111）；纯函数，便于测试 */
  function blockItems({ kind, readOnly }) {
    if (kind === 'mermaid') {
      return [
        { label: '编辑图表', command: 'edit-block', disabled: readOnly },
        sep,
        { label: '复制图表源码', command: 'copy-block-source' },
        { label: '复制为图片', command: 'copy-block-image' },
        sep,
        { label: '删除图表', command: 'delete-block', disabled: readOnly },
      ];
    }
    return [
      { label: '编辑公式', command: 'edit-block', disabled: readOnly },
      sep,
      { label: '复制公式源码', command: 'copy-block-source' },
      { label: '复制为图片', command: 'copy-block-image' },
      sep,
      { label: '删除公式', command: 'delete-block', disabled: readOnly },
    ];
  }

  /** 编辑区菜单（FR-1402、FR-1403、FR-2109）；纯函数，便于测试 */
  function editorItems({ hasSelection, canUndo, canRedo, readOnly, link, math, mermaid, activeFormats = {} }) {
    const top = [];
    if (link) top.push({ label: '打开链接', command: 'open-link' }, { label: '复制链接地址', command: 'copy-link' });
    if (math) top.push({ label: '复制公式', command: 'copy-math' });
    if (mermaid) top.push({ label: '复制图表源码', command: 'copy-mermaid' }, { label: '复制为图片', command: 'copy-mermaid-image' });
    return [
      ...(top.length ? [...top, sep] : []),
      {
        label: '文本格式',
        disabled: readOnly,
        children: [
          { label: '加粗', shortcut: keyOf('bold'), checked: !!activeFormats.bold, command: 'format:bold' },
          { label: '斜体', shortcut: keyOf('italic'), checked: !!activeFormats.italic, command: 'format:italic' },
          { label: '下划线', shortcut: keyOf('underline'), checked: !!activeFormats.underline, command: 'format:underline' },
          { label: '删除线', shortcut: keyOf('strike'), checked: !!activeFormats.strike, command: 'format:strike' },
          { label: '高亮', checked: !!activeFormats.highlight, command: 'format:highlight' },
          sep,
          { label: '行内代码', shortcut: keyOf('inline-code'), checked: !!activeFormats['inline-code'], command: 'format:inline-code' },
          { label: '行内公式', checked: !!activeFormats.math, command: 'format:math' },
          { label: '超链接', shortcut: keyOf('link'), command: 'format:link' },
          sep,
          { label: '清除格式', command: 'format:clear-format' },
        ],
      },
      {
        label: '段落',
        disabled: readOnly,
        children: [
          ...[1, 2, 3, 4, 5, 6].map((n) => ({ label: `${n} 级标题`, shortcut: keyOf(`heading:${n}`), command: `heading:${n}` })),
          { label: '段落', shortcut: keyOf('paragraph'), command: 'format:paragraph' },
          sep,
          { label: '引用', shortcut: keyOf('quote'), command: 'format:quote' },
          { label: '有序列表', shortcut: keyOf('ordered-list'), command: 'format:ordered-list' },
          { label: '无序列表', shortcut: keyOf('list'), command: 'format:list' },
          { label: '任务列表', shortcut: keyOf('check'), command: 'format:check' },
        ],
      },
      {
        label: '插入',
        disabled: readOnly,
        children: [
          { label: '表格', shortcut: keyOf('table'), command: 'insert-table' },
          { label: '代码块', shortcut: keyOf('code-block'), command: 'format:code-block' },
          { label: '公式块', shortcut: keyOf('math-block'), command: 'format:math-block' },
          { label: '水平分割线', shortcut: keyOf('line'), command: 'format:line' },
          sep,
          // specs/023 FR-2304：右键菜单只支持一级子菜单，提示块类型直接列出
          ...ALERT_ITEMS.map(([type, name]) => ({ label: `提示块：${name}`, command: `alert:${type}` })),
        ],
      },
      sep,
      { label: '撤销', shortcut: keyOf('undo'), command: 'undo', disabled: readOnly || !canUndo },
      { label: '重做', shortcut: keyOf('redo'), command: 'redo', disabled: readOnly || !canRedo },
      sep,
      { label: '剪切', shortcut: 'Mod+X', command: 'cut', disabled: readOnly || !hasSelection },
      { label: '复制', shortcut: 'Mod+C', command: 'copy', disabled: !hasSelection },
      // specs/026：没有选区时复制整篇；只读文档也可用
      { label: '复制为富文本', shortcut: keyOf('copy-rich'), command: 'copy-rich' },
      { label: '粘贴', shortcut: 'Mod+V', command: 'paste', disabled: readOnly },
      { label: '粘贴为纯文本', shortcut: keyOf('paste-plain'), command: 'paste-plain', disabled: readOnly },
      { label: '全选', shortcut: 'Mod+A', command: 'select-all' },
    ];
  }

  /** 输入框菜单（FR-1404） */
  function inputItems({ hasSelection, readOnly }) {
    return [
      { label: '撤销', shortcut: keyOf('undo'), command: 'undo', disabled: readOnly },
      sep,
      { label: '剪切', shortcut: 'Mod+X', command: 'cut', disabled: readOnly || !hasSelection },
      { label: '复制', shortcut: 'Mod+C', command: 'copy', disabled: !hasSelection },
      { label: '粘贴', shortcut: 'Mod+V', command: 'paste', disabled: readOnly },
      sep,
      { label: '全选', shortcut: 'Mod+A', command: 'select-all' },
    ];
  }

  // 图表中的文字默认用 HTML 排版，画到画布会被视为跨源；复制为图片时另行渲染为纯 SVG 文字（plan）
  const PLAIN_LABELS = '%%{init: {"htmlLabels": false, "flowchart": {"htmlLabels": false}}}%%\n';

  /** 先同步调用 clipboard.write，图片以 Promise 交给剪贴板（WebKit 要求，供右键菜单与悬停操作栏共用） */
  function copyMermaidImage(el, host) {
    const theme = matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'default';
    // 只取图表本身：操作栏的图标也是 svg，且排在图表之前
    const { width, height } = (el.querySelector('.im-block-body svg') || el).getBoundingClientRect();
    const size = { clientWidth: Math.round(width * 2), clientHeight: Math.round(height * 2) };
    const background = getComputedStyle(host).backgroundColor;
    const png = Render.renderMermaid(PLAIN_LABELS + el.dataset.source, theme).then((svg) =>
      ImageMenu.toPng(new TextEncoder().encode(svg), 'svg', size, background),
    );
    return navigator.clipboard.write([new ClipboardItem({ 'image/png': png })]);
  }

  function copyMathImage(el) {
    const png = RichCopy.formulaToPngBlob(el.querySelector('.katex'));
    return navigator.clipboard.write([new ClipboardItem({ 'image/png': png })]);
  }

  function copyBlockImage(el, host) {
    return el.classList.contains('im-mermaid') ? copyMermaidImage(el, host) : copyMathImage(el);
  }

  /**
   * @param {{ host: HTMLElement, editor: () => object, readOnly: () => boolean, openLink: (url: string) => void,
   *   onInsertTable?: () => void, onStatus: (text: string) => void, onCopyRich?: () => void,
   *   onEditBlock?: (info: object) => void, onDeleteBlock?: (info: object) => void, nativePaste?: () => Promise<void> }} o
   *   nativePaste：macOS 上“粘贴”交给系统（与 ⌘V 相同），避免 WebKit 读剪贴板时弹出确认按钮（specs/015）
   */
  function attach({ host, editor, readOnly, openLink, onInsertTable, onStatus, onCopyRich, onEditBlock, onDeleteBlock, nativePaste }) {
    const bind = (list, run) =>
      list.map((i) => (i === sep ? i : i.children ? { ...i, children: bind(i.children, run) } : { ...i, action: () => run(i.command) }));
    const show = (x, y, items, run) => ContextMenu.show(x, y, bind(items, run));
    // fn 须同步调用：剪贴板写入要在点击的同一时刻发生（WebKit，specs/015 T1521）
    const guarded = (fn, done) =>
      new Promise((resolve) => resolve(fn())).then(
        () => done && onStatus(done),
        (e) => onStatus(`操作失败：${e.message || e}`),
      );
    const writeText = (text, done) => guarded(() => navigator.clipboard.writeText(text), done);

    async function pasteIntoEditor(plainOnly = false) {
      if (plainOnly) {
        editor().pasteText(await navigator.clipboard.readText());
        return;
      }
      const items = await navigator.clipboard.read();
      let html = '';
      let text = '';
      const files = [];
      for (const item of items) {
        if (!html && item.types.includes('text/html')) html = await (await item.getType('text/html')).text();
        if (!text && item.types.includes('text/plain')) text = await (await item.getType('text/plain')).text();
        const type = item.types.find((t) => t.startsWith('image/'));
        if (type) files.push(new File([await item.getType(type)], `image.${type.slice(6).replace('jpeg', 'jpg')}`, { type }));
      }
      editor().pasteClipboard({ html, text, files });
    }

    function blockMenu(x, y, blockEl) {
      const ed = editor();
      const info = LivePreview.blockInfoAt?.(ed.view, blockEl);
      if (!info) return;
      show(x, y, blockItems({ kind: info.kind, readOnly: readOnly() }), (cmd) => {
        const run = {
          'edit-block': () => onEditBlock?.(info),
          'copy-block-source': () => writeText(info.source, info.kind === 'mermaid' ? '已复制图表源码' : '已复制公式源码'),
          'copy-block-image': () => guarded(() => copyBlockImage(blockEl, host), '已复制图片'),
          'delete-block': () => onDeleteBlock?.(info),
        };
        run[cmd]?.();
      });
    }

    function editorMenu(x, y, target) {
      const blockEl = target?.closest('.im-block.im-mermaid, .im-block.im-math');
      if (blockEl) return blockMenu(x, y, blockEl);
      const ed = editor();
      const { state } = ed.view;
      const { from, to } = state.selection.main;
      const line = state.doc.lineAt(from);
      const sameLine = state.doc.lineAt(to).number === line.number;
      const activeFormats = {};
      if (sameLine && root.CellFormat) {
        for (const k of Object.keys(CellFormat.WRAPS)) {
          activeFormats[k] = CellFormat.isActive(line.text, from - line.from, to - line.from, k);
        }
      }
      const link = target?.closest('.im-link')?.dataset.href;
      const math = target?.closest('.im-math')?.dataset.source;
      const mermaid = target?.closest('.im-mermaid');
      const ctx = {
        hasSelection: from !== to,
        canUndo: ed.canUndo(),
        canRedo: ed.canRedo(),
        readOnly: readOnly(),
        link,
        math,
        mermaid: mermaid?.dataset.source,
        activeFormats,
      };
      show(x, y, editorItems(ctx), (cmd) => {
        ed.focus();
        if (cmd.startsWith('format:')) return ed.format[cmd.slice(7)]();
        if (cmd.startsWith('heading:')) return ed.format.heading(Number(cmd.slice(8)));
        if (cmd.startsWith('alert:')) return ed.format.alert(cmd.slice(6));
        const run = {
          'insert-table': () => (onInsertTable ? onInsertTable() : ed.format.table()),
          'open-link': () => openLink(link),
          'copy-link': () => writeText(link, '已复制链接地址'),
          'copy-math': () => writeText(math, '已复制公式'),
          'copy-mermaid': () => writeText(mermaid.dataset.source, '已复制图表源码'),
          'copy-mermaid-image': () => guarded(() => copyMermaidImage(mermaid, host), '已复制图片'),
          undo: () => ed.undo(),
          redo: () => ed.redo(),
          cut: () => document.execCommand('cut'), // 由编辑器自己的剪贴板处理，与 Ctrl+X 相同
          copy: () => document.execCommand('copy'),
          'copy-rich': () => onCopyRich?.(),
          paste: () => guarded(nativePaste || (() => pasteIntoEditor(false))),
          'paste-plain': () =>
            guarded(() => {
              if (nativePaste) {
                ed.preparePlainPaste();
                return nativePaste();
              }
              return pasteIntoEditor(true);
            }),
          'select-all': () => ed.selectAll(),
        };
        run[cmd]();
      });
    }

    function inputMenu(x, y, input) {
      const ctx = { hasSelection: input.selectionStart !== input.selectionEnd, readOnly: input.readOnly || input.disabled };
      show(x, y, inputItems(ctx), (cmd) => {
        input.focus();
        if (cmd === 'select-all') return input.select();
        if (cmd !== 'paste') return document.execCommand(cmd);
        if (nativePaste) return guarded(nativePaste);
        guarded(async () => {
          input.setRangeText(await navigator.clipboard.readText(), input.selectionStart, input.selectionEnd, 'end');
          input.dispatchEvent(new Event('input', { bubbles: true }));
        });
      });
    }

    // 右键按下时编辑器会把光标移入公式、图表并展开源码，先拦截（用户故事 1 场景 8）
    host.addEventListener(
      'mousedown',
      (e) => {
        if (PlatformKeys.isContextClick(e) && e.target.closest?.('.im-math, .im-block')) {
          e.preventDefault();
          e.stopPropagation();
        }
      },
      true,
    );

    // Ctrl+单击（macOS）的 contextmenu 事件 button 为 0，与键盘触发相同，用此前的按下事件区分
    let clicked = false;
    document.addEventListener('mousedown', (e) => (clicked = PlatformKeys.isContextClick(e)), true);
    document.addEventListener('keydown', () => (clicked = false), true);

    document.addEventListener('contextmenu', (e) => {
      if (e.defaultPrevented) return;
      const input = e.target.closest?.('input:not([type]), input[type=text], textarea');
      const text = getSelection().toString();
      if (host.contains(e.target) && !host.hidden) {
        // Shift+F10、菜单键触发时没有鼠标位置，放在光标处（FR-1406）
        const keyboard = e.button !== 2 && !clicked;
        const at = keyboard && editor().view.coordsAtPos(editor().view.state.selection.main.head);
        editorMenu(at ? at.left : e.clientX, at ? at.bottom : e.clientY, keyboard ? null : e.target);
      } else if (input) inputMenu(e.clientX, e.clientY, input);
      else if (text) show(e.clientX, e.clientY, [{ label: '复制', shortcut: 'Mod+C', command: 'copy' }], () => writeText(text));
      else return; // 不显示菜单；发布版的内核菜单已关闭（FR-1401）
      e.preventDefault();
    });
  }

  const api = { attach, blockItems, editorItems, inputItems, copyMermaidImage, copyBlockImage };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.EditMenu = api;
})(this);
