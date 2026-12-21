// 表格操作界面（FR-201..207、FR-216）：工具条、尺寸选择器、右键菜单、快捷键、行列拖动。
// 每次操作只替换这张表格的文字，一步撤销；其他内容不重新渲染。
/* global CM, ContextMenu, TableUtils, CellFormat, PasteTable, Render */
'use strict';

(function (root) {
  const T = TableUtils;
  const { isolateHistory } = CM;
  let statusHandler = null;
  let selectedWrap = null;

  const tableOf = (wrap) => wrap.firstChild;

  const cellElement = (wrap, r, c) => {
    const table = tableOf(wrap);
    const row = table.rows[Math.min(r, table.rows.length - 1)];
    return row?.cells[Math.min(c, row.cells.length - 1)] || null;
  };

  function getCellSelection(td) {
    const sel = getSelection();
    if (!sel || !sel.rangeCount || !td.contains(sel.anchorNode) || !td.contains(sel.focusNode)) {
      const len = td.textContent.length;
      return { from: len, to: len };
    }
    const range = sel.getRangeAt(0);
    const pre = document.createRange();
    pre.selectNodeContents(td);
    pre.setEnd(range.startContainer, range.startOffset);
    const from = pre.toString().length;
    pre.setEnd(range.endContainer, range.endOffset);
    const to = pre.toString().length;
    return from <= to ? { from, to } : { from: to, to: from };
  }

  function setCellSelection(td, from, to) {
    td.focus({ preventScroll: true });
    const sel = getSelection();
    if (!td.firstChild) {
      sel.selectAllChildren(td);
      sel.collapseToEnd();
      return;
    }
    const node = td.firstChild;
    const max = node.nodeValue ? node.nodeValue.length : 0;
    const range = document.createRange();
    range.setStart(node, Math.max(0, Math.min(from, max)));
    range.setEnd(node, Math.max(0, Math.min(to, max)));
    sel.removeAllRanges();
    sel.addRange(range);
  }

  function formatCell(wrap, kind, snapshot) {
    const table = tableOf(wrap);
    if (table.view.state.readOnly) return;
    const { r, c } = wrap.cell;
    const td = cellElement(wrap, r, c);
    if (!td) return;
    if (document.activeElement !== td) focusCell(wrap, r, c);
    const text = td.textContent;
    const sel = snapshot || getCellSelection(td);
    const res = CellFormat.applyFormat(text, sel.from, sel.to, kind);
    if (res.text !== text) {
      td.textContent = res.text;
      setCellSelection(td, res.from, res.to);
      td.dispatchEvent(new Event('input', { bubbles: true }));
    } else {
      setCellSelection(td, res.from, res.to);
    }
  }

  function focusCell(wrap, r, c) {
    const td = cellElement(wrap, r, c);
    if (!td) return;
    td.focus({ preventScroll: true });
    td.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    const sel = getSelection();
    sel.selectAllChildren(td);
    sel.collapseToEnd();
  }

  /** transform(model) 返回新模型，null 表示删除表格；target 为操作后聚焦的 { r, c } */
  function applyEdit(wrap, transform, target) {
    const { view, widget } = tableOf(wrap);
    const from = view.posAtDOM(wrap);
    const to = from + widget.source.length;
    const next = transform(T.parseTable(widget.source));
    const insert = next ? T.formatTable(next) : '';
    if (insert !== widget.source) {
      view.dispatch({ changes: { from, to, insert }, annotations: isolateHistory.of('full'), userEvent: 'input' });
    }
    if (next && target) {
      focusCell(wrap, target.r, target.c);
      wrap.cell = target;
      refreshToolbar(wrap);
    } else if (!next) {
      view.focus();
    }
  }

  const modelOf = (wrap) => T.parseTable(tableOf(wrap).widget.source);

  // ---------------------------------------------------------------- 尺寸选择器（FR-201）

  const GRID = 10;
  const MAX_ROWS = 50;
  const MAX_COLS = 20;
  let closePicker = null;

  function openPicker(x, y, { rows, cols }, onPick) {
    closePicker?.();
    const box = document.createElement('div');
    box.className = 'im-picker';
    box.setAttribute('role', 'dialog');
    box.setAttribute('aria-label', '表格大小');
    const grid = document.createElement('div');
    grid.className = 'im-picker-grid';
    const cells = [];
    for (let r = 1; r <= GRID; r++) {
      for (let c = 1; c <= GRID; c++) {
        const cell = document.createElement('div');
        cell.className = 'im-picker-cell';
        cell.dataset.r = r;
        cell.dataset.c = c;
        grid.append(cell);
        cells.push(cell);
      }
    }
    const field = (label, value, max) => {
      const input = document.createElement('input');
      input.type = 'number';
      input.min = 1;
      input.max = max;
      input.value = value;
      input.title = label;
      input.setAttribute('aria-label', label);
      return input;
    };
    const rowInput = field('行数', rows, MAX_ROWS);
    const colInput = field('列数', cols, MAX_COLS);
    const form = document.createElement('div');
    form.className = 'im-picker-form';
    form.append(rowInput, ' 行 × ', colInput, ' 列');
    box.append(grid, form);

    const paint = (r, c) =>
      cells.forEach((el) => el.classList.toggle('on', Number(el.dataset.r) <= Number(r) && Number(el.dataset.c) <= Number(c)));
    const syncInputs = (r, c) => {
      rowInput.value = r;
      colInput.value = c;
      paint(r, c);
    };
    const clamp = (v, max) => Math.min(Math.max(Number(v) || 1, 1), max);
    const previous = document.activeElement;
    const close = () => {
      closePicker = null;
      box.remove();
      document.removeEventListener('pointerdown', outside, true);
      previous?.focus?.();
    };
    const outside = (e) => {
      if (!box.contains(e.target)) close();
    };
    const confirm = (r, c) => {
      close();
      onPick(clamp(r, MAX_ROWS), clamp(c, MAX_COLS));
    };
    closePicker = close;

    grid.addEventListener('pointerover', (e) => {
      if (e.target.dataset.r) syncInputs(e.target.dataset.r, e.target.dataset.c);
    });
    grid.addEventListener('click', (e) => {
      if (e.target.dataset.r) confirm(e.target.dataset.r, e.target.dataset.c);
    });
    for (const input of [rowInput, colInput]) input.addEventListener('input', () => paint(rowInput.value, colInput.value));
    box.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Escape') close();
      else if (e.key === 'Enter') confirm(rowInput.value, colInput.value);
    });

    paint(rows, cols);
    box.style.left = '0';
    box.style.top = '0';
    document.body.append(box);
    const size = box.getBoundingClientRect();
    box.style.left = `${Math.max(0, Math.min(x, innerWidth - size.width))}px`;
    box.style.top = `${Math.max(0, Math.min(y, innerHeight - size.height))}px`;
    rowInput.focus();
    rowInput.select();
    document.addEventListener('pointerdown', outside, true);
  }

  // ---------------------------------------------------------------- 菜单与工具条

  function menuItems(wrap, snapshot) {
    const table = tableOf(wrap);
    const readOnly = table.view.state.readOnly;
    const m = modelOf(wrap);
    const { r, c } = wrap.cell;
    const last = m.rows.length - 1;
    const columns = m.align.length;
    const td = cellElement(wrap, r, c);
    const cellText = td && document.activeElement === td ? td.textContent : m.rows[r]?.[c] || '';
    const sel = snapshot || (td && document.activeElement === td ? getCellSelection(td) : { from: cellText.length, to: cellText.length });
    const hasSel = sel.from !== sel.to;
    const curAlign = m.align[c] || null;
    const edit = (transform, target) => () => applyEdit(wrap, transform, target);
    const fmt = (kind) => () => formatCell(wrap, kind, sel);
    const cellExec = (cmd) => () => {
      if (!td) return;
      setCellSelection(td, sel.from, sel.to);
      document.execCommand(cmd);
    };
    const cellPaste = () => {
      if (!td || readOnly) return;
      setCellSelection(td, sel.from, sel.to);
      if (root.PlatformKeys?.currentOs() === 'macos' && root.inkmark?.pasteNative) {
        root.inkmark.pasteNative();
        return;
      }
      navigator.clipboard?.readText().then((text) => {
        if (!text) return;
        setCellSelection(td, sel.from, sel.to);
        document.execCommand('insertText', false, text);
        td.dispatchEvent(new Event('input', { bubbles: true }));
      });
    };

    const items = [
      {
        label: '文本格式',
        disabled: readOnly,
        children: [
          { label: '加粗', shortcut: 'Mod+B', checked: CellFormat.isActive(cellText, sel.from, sel.to, 'bold'), action: fmt('bold') },
          { label: '斜体', shortcut: 'Mod+I', checked: CellFormat.isActive(cellText, sel.from, sel.to, 'italic'), action: fmt('italic') },
          {
            label: '下划线',
            shortcut: 'Mod+U',
            checked: CellFormat.isActive(cellText, sel.from, sel.to, 'underline'),
            action: fmt('underline'),
          },
          {
            label: '删除线',
            shortcut: 'Alt+Shift+5',
            checked: CellFormat.isActive(cellText, sel.from, sel.to, 'strike'),
            action: fmt('strike'),
          },
          { label: '高亮', checked: CellFormat.isActive(cellText, sel.from, sel.to, 'highlight'), action: fmt('highlight') },
          '-',
          {
            label: '行内代码',
            shortcut: 'Mod+Shift+`',
            checked: CellFormat.isActive(cellText, sel.from, sel.to, 'inline-code'),
            action: fmt('inline-code'),
          },
          { label: '行内公式', checked: CellFormat.isActive(cellText, sel.from, sel.to, 'math'), action: fmt('math') },
          { label: '超链接', shortcut: 'Mod+K', action: fmt('link') },
          '-',
          { label: '清除格式', action: fmt('clear') },
        ],
      },
      '-',
      { label: '剪切', shortcut: 'Mod+X', disabled: readOnly || !hasSel, action: cellExec('cut') },
      { label: '复制', shortcut: 'Mod+C', disabled: !hasSel, action: cellExec('copy') },
      { label: '粘贴', shortcut: 'Mod+V', disabled: readOnly, action: cellPaste },
      { label: '粘贴为纯文本', shortcut: 'Mod+Shift+V', disabled: readOnly, action: cellPaste },
      { label: '全选', shortcut: 'Mod+A', action: () => td && setCellSelection(td, 0, td.textContent.length) },
      '-',
      {
        label: '行',
        disabled: readOnly,
        children: [
          { label: '上方插入行', action: edit((x) => T.insertRow(x, r), { r, c }) },
          { label: '下方插入行', shortcut: 'Mod+Enter', action: edit((x) => T.insertRow(x, r + 1), { r: r + 1, c }) },
          '-',
          { label: '上移行', disabled: r <= 1, action: edit((x) => T.moveRow(x, r, r - 1), { r: r - 1, c }) },
          { label: '下移行', disabled: r === 0 || r === last, action: edit((x) => T.moveRow(x, r, r + 1), { r: r + 1, c }) },
          '-',
          {
            label: '删除行',
            shortcut: 'Mod+Shift+Backspace',
            disabled: !T.canDeleteRow(m, r),
            action: edit((x) => T.deleteRow(x, r), { r: Math.min(r, last - 1), c }),
          },
        ],
      },
      {
        label: '列',
        disabled: readOnly,
        children: [
          { label: '左侧插入列', action: edit((x) => T.insertCol(x, c), { r, c }) },
          { label: '右侧插入列', action: edit((x) => T.insertCol(x, c + 1), { r, c: c + 1 }) },
          '-',
          { label: '左移列', disabled: c === 0, action: edit((x) => T.moveCol(x, c, c - 1), { r, c: c - 1 }) },
          { label: '右移列', disabled: c === columns - 1, action: edit((x) => T.moveCol(x, c, c + 1), { r, c: c + 1 }) },
          '-',
          ...ALIGNS.map(([label, align]) => ({
            label,
            checked: curAlign === align,
            action: edit((x) => T.setAlign(x, c, align), { r, c }),
          })),
          '-',
          { label: '删除列', disabled: !T.canDeleteCol(m), action: edit((x) => T.deleteCol(x, c), { r, c: Math.min(c, columns - 2) }) },
        ],
      },
      '-',
      { label: '删除表格', disabled: readOnly, action: edit(() => null) },
    ];
    // specs/028 FR-2801、FR-2802：右键菜单提供复制表格（有连续行/列选区时额外提供复制所选范围）
    const copyEntries = [{ label: '复制表格', action: () => copyTable(wrap, { axis: 'all' }) }];
    if (wrap.selection && wrap.selection.axis !== 'all') {
      copyEntries.unshift({
        label: selectionLabel(wrap.selection),
        shortcut: 'Mod+C',
        action: () => copyTable(wrap, wrap.selection),
      });
    }
    items.splice(items.length - 1, 0, ...copyEntries);
    return items;
  }

  function selectionLabel(sel) {
    if (!sel || sel.axis === 'all') return '复制表格';
    if (sel.axis === 'rect') {
      const rows = Math.abs(sel.r1 - sel.r0) + 1;
      const cols = Math.abs(sel.c1 - sel.c0) + 1;
      return `复制所选 ${rows}×${cols} 区域`;
    }
    const n = Math.abs(sel.to - sel.from) + 1;
    return sel.axis === 'row' ? `复制所选 ${n} 行` : `复制所选 ${n} 列`;
  }

  /** 多格式复制表格或选中区域（specs/028 FR-2803）：HTML（浅色内联样式）+ GFM Markdown */
  async function copyTable(wrap, sel = { axis: 'all' }) {
    const slice = T.sliceSelection(modelOf(wrap), sel);
    const md = T.formatSelectionMarkdown(slice);
    const html = T.buildTableHtml(slice, root.Render ? (s) => Render.renderInline(s) : null);
    try {
      if (root.inkmark?.clipboardWriteRich) await root.inkmark.clipboardWriteRich(html, md);
      else if (navigator.clipboard?.writeText) await navigator.clipboard.writeText(md);
      let msg = '已复制表格';
      if (sel.axis === 'rect') msg = `已复制 ${slice.rows.length}×${slice.align.length} 区域`;
      else if (sel.axis === 'row') msg = `已复制 ${slice.rows.length} 行`;
      else if (sel.axis === 'col') msg = `已复制 ${slice.align.length} 列`;
      statusHandler?.(msg);
    } catch {
      statusHandler?.('无法写入剪贴板');
    }
  }

  function selectionBounds(wrap, sel) {
    const table = tableOf(wrap);
    const maxR = table.rows.length - 1;
    const maxC = (table.rows[0]?.cells.length || 1) - 1;
    if (!sel) return null;
    if (sel.axis === 'all') return { loR: 0, hiR: maxR, loC: 0, hiC: maxC };
    if (sel.axis === 'rect') {
      return { loR: Math.min(sel.r0, sel.r1), hiR: Math.max(sel.r0, sel.r1), loC: Math.min(sel.c0, sel.c1), hiC: Math.max(sel.c0, sel.c1) };
    }
    if (sel.axis === 'row') return { loR: Math.min(sel.from, sel.to), hiR: Math.max(sel.from, sel.to), loC: 0, hiC: maxC };
    if (sel.axis === 'col') return { loR: 0, hiR: maxR, loC: Math.min(sel.from, sel.to), hiC: Math.max(sel.from, sel.to) };
    return null;
  }

  function paintSelection(wrap) {
    const table = tableOf(wrap);
    const b = selectionBounds(wrap, wrap.selection);
    [...table.rows].forEach((tr, r) => {
      [...tr.cells].forEach((td, c) => {
        const on = !!b && r >= b.loR && r <= b.hiR && c >= b.loC && c <= b.hiC;
        td.classList.toggle('im-cell-sel', on);
        td.classList.toggle('im-sel-top', on && r === b.loR);
        td.classList.toggle('im-sel-bottom', on && r === b.hiR);
        td.classList.toggle('im-sel-left', on && c === b.loC);
        td.classList.toggle('im-sel-right', on && c === b.hiC);
      });
    });
  }

  function setSelection(wrap, sel) {
    if (selectedWrap && selectedWrap !== wrap) clearSelection(selectedWrap);
    wrap.selection = sel;
    selectedWrap = sel ? wrap : null;
    paintSelection(wrap);
  }

  function clearSelection(wrap) {
    if (!wrap?.selection) return;
    wrap.selection = null;
    if (selectedWrap === wrap) selectedWrap = null;
    paintSelection(wrap);
  }

  const ALIGNS = [
    ['左对齐', 'left'],
    ['居中', 'center'],
    ['右对齐', 'right'],
  ];

  function resizeFromPicker(wrap, x, y) {
    const m = modelOf(wrap);
    const { r, c } = wrap.cell;
    openPicker(x, y, { rows: m.rows.length, cols: m.align.length }, (rows, cols) =>
      applyEdit(wrap, (cur) => T.resize(cur, rows, cols), { r: Math.min(r, rows - 1), c: Math.min(c, cols - 1) }),
    );
  }

  const TOOLBAR_ICONS = {
    resize:
      '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.45" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2.25" y="2.25" width="11.5" height="11.5" rx="2"/><line x1="2.25" y1="6.5" x2="13.75" y2="6.5"/><line x1="8" y1="6.5" x2="8" y2="13.75"/></svg>',
    left: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" aria-hidden="true"><line x1="2.5" y1="4" x2="13.5" y2="4"/><line x1="2.5" y1="8" x2="9.5" y2="8"/><line x1="2.5" y1="12" x2="12" y2="12"/></svg>',
    center:
      '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" aria-hidden="true"><line x1="2.5" y1="4" x2="13.5" y2="4"/><line x1="4.5" y1="8" x2="11.5" y2="8"/><line x1="3.25" y1="12" x2="12.75" y2="12"/></svg>',
    right:
      '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" aria-hidden="true"><line x1="2.5" y1="4" x2="13.5" y2="4"/><line x1="6.5" y1="8" x2="13.5" y2="8"/><line x1="4" y1="12" x2="13.5" y2="12"/></svg>',
    copy: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.45" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="5.5" y="5.5" width="8" height="8" rx="1.6"/><path d="M10.5 5.5V3.8A1.3 1.3 0 0 0 9.2 2.5H3.8A1.3 1.3 0 0 0 2.5 3.8v5.4a1.3 1.3 0 0 0 1.3 1.3h1.7"/></svg>',
    del: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.45" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2.75 4.5h10.5"/><path d="M6 4.5V3.25A1 1 0 0 1 7 2.25h2a1 1 0 0 1 1 1V4.5"/><path d="M4.25 4.5l.65 8.1a1.3 1.3 0 0 0 1.3 1.15h3.6a1.3 1.3 0 0 0 1.3-1.15l.65-8.1"/></svg>',
    more: '<svg viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><circle cx="3.5" cy="8" r="1.2"/><circle cx="8" cy="8" r="1.2"/><circle cx="12.5" cy="8" r="1.2"/></svg>',
  };

  function buildToolbar(wrap) {
    const bar = document.createElement('div');
    bar.className = 'im-table-toolbar';
    const button = (icon, title, onClick, cls = '') => {
      const b = document.createElement('button');
      b.type = 'button';
      if (cls) b.className = cls;
      b.innerHTML = TOOLBAR_ICONS[icon];
      b.title = title;
      b.setAttribute('aria-label', title);
      // 不抢走单元格的焦点
      b.addEventListener('mousedown', (e) => e.preventDefault());
      b.addEventListener('click', () => onClick(b));
      bar.append(b);
      return b;
    };
    const sep = () => {
      const s = document.createElement('span');
      s.className = 'im-table-sep';
      s.setAttribute('aria-hidden', 'true');
      bar.append(s);
    };
    const below = (b) => {
      const rect = b.getBoundingClientRect();
      return [rect.left, rect.bottom + 4];
    };
    button('resize', '调整大小', (b) => resizeFromPicker(wrap, ...below(b)));
    sep();
    wrap.alignButtons = [
      ['left', '左对齐', 'left'],
      ['center', '居中', 'center'],
      ['right', '右对齐', 'right'],
    ].map(([icon, title, align]) => {
      const b = button(icon, title, () => applyEdit(wrap, (x) => T.setAlign(x, wrap.cell.c, align), wrap.cell));
      b.dataset.align = align;
      return b;
    });
    sep();
    button('copy', '复制表格', () => copyTable(wrap, { axis: 'all' }));
    button('del', '删除表格', () => applyEdit(wrap, () => null), 'danger');
    button('more', '更多', (b) => ContextMenu.show(...below(b), menuItems(wrap)));
    return bar;
  }

  function refreshToolbar(wrap) {
    const current = modelOf(wrap).align[wrap.cell.c];
    for (const b of wrap.alignButtons) b.classList.toggle('on', b.dataset.align === current);
    // 上方空间不足时放到表格下方（R3）
    const { view } = tableOf(wrap);
    wrap.classList.toggle('toolbar-below', wrap.getBoundingClientRect().top - view.scrollDOM.getBoundingClientRect().top < 56);
  }

  // ---------------------------------------------------------------- 行列拖动（FR-205）

  function buildHandles(wrap) {
    const table = tableOf(wrap);
    const handle = (cls, title) => {
      const el = document.createElement('div');
      el.className = `im-handle ${cls}`;
      el.title = title;
      el.textContent = '⠿';
      el.hidden = true;
      wrap.append(el);
      return el;
    };
    const rowHandle = handle('im-handle-row', '拖动以移动行');
    const colHandle = handle('im-handle-col', '拖动以移动列');
    const line = document.createElement('div');
    line.className = 'im-drop-line';
    line.hidden = true;
    wrap.append(line);
    let hover = null;
    const origin = () => wrap.getBoundingClientRect();

    wrap.addEventListener('pointerover', (e) => {
      const td = e.target.closest?.('td,th');
      if (!td || wrap.dragging) return;
      hover = { r: Number(td.dataset.r), c: Number(td.dataset.c) };
      const base = origin();
      const row = td.parentElement.getBoundingClientRect();
      const cell = td.getBoundingClientRect();
      rowHandle.hidden = hover.r === 0;
      rowHandle.style.top = `${row.top - base.top + row.height / 2 - 9}px`;
      colHandle.hidden = false;
      colHandle.style.left = `${cell.left - base.left + cell.width / 2 - 9}px`;
    });
    wrap.addEventListener('pointerleave', () => {
      if (!wrap.dragging) rowHandle.hidden = colHandle.hidden = true;
    });

    const drag = (el, axis) => {
      el.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        el.setPointerCapture(e.pointerId);
        wrap.dragging = true;
        const from = axis === 'row' ? hover.r : hover.c;
        let to = from;
        const rects = () => (axis === 'row' ? [...table.rows].slice(1) : [...table.rows[0].cells]).map((n) => n.getBoundingClientRect());
        const first = axis === 'row' ? 1 : 0;
        const move = (ev) => {
          const list = rects();
          const pos = axis === 'row' ? ev.clientY : ev.clientX;
          let slot = list.findIndex((r) => pos < (axis === 'row' ? r.top + r.height / 2 : r.left + r.width / 2));
          if (slot === -1) slot = list.length;
          const base = origin();
          const box = table.getBoundingClientRect();
          line.hidden = false;
          if (axis === 'row') {
            const y = slot < list.length ? list[slot].top : list[list.length - 1].bottom;
            line.style.cssText = `left:${box.left - base.left}px;top:${y - base.top - 1}px;width:${box.width}px;height:2px`;
          } else {
            const x = slot < list.length ? list[slot].left : list[list.length - 1].right;
            line.style.cssText = `left:${x - base.left - 1}px;top:${box.top - base.top}px;width:2px;height:${box.height}px`;
          }
          // slot 是移除前的插入位置；向后移动时移除自身后下标减一
          const insertAt = slot + first;
          to = insertAt > from ? insertAt - 1 : insertAt;
        };
        const up = () => {
          el.removeEventListener('pointermove', move);
          el.removeEventListener('pointerup', up);
          wrap.dragging = false;
          line.hidden = true;
          rowHandle.hidden = colHandle.hidden = true;
          if (to === from) return;
          if (axis === 'row') applyEdit(wrap, (x) => T.moveRow(x, from, to), { r: to, c: hover.c });
          else applyEdit(wrap, (x) => T.moveCol(x, from, to), { r: hover.r, c: to });
        };
        el.addEventListener('pointermove', move);
        el.addEventListener('pointerup', up);
      });
    };
    drag(rowHandle, 'row');
    drag(colHandle, 'col');
  }

  // ---------------------------------------------------------------- 接入表格小部件

  function attach(wrap) {
    const table = tableOf(wrap);
    wrap.cell = { r: 0, c: 0 };
    wrap.append(buildToolbar(wrap));
    buildHandles(wrap);
    table.addEventListener('focusin', (e) => {
      const td = e.target.closest('td,th');
      if (!td) return;
      wrap.cell = { r: Number(td.dataset.r), c: Number(td.dataset.c) };
      wrap.classList.add('active');
      refreshToolbar(wrap);
    });
    table.addEventListener('focusout', (e) => {
      if (!e.relatedTarget || !wrap.contains(e.relatedTarget)) wrap.classList.remove('active');
    });
    table.addEventListener('contextmenu', (e) => {
      const td = e.target.closest('td,th');
      if (!td) return;
      e.preventDefault();
      const r = Number(td.dataset.r);
      const c = Number(td.dataset.c);
      if (document.activeElement !== td) focusCell(wrap, r, c);
      else wrap.cell = { r, c };
      const snapshot = getCellSelection(td);
      ContextMenu.show(e.clientX, e.clientY, menuItems(wrap, snapshot));
    });
    let nextPlainPaste = false;
    // Obsidian 风格表内框选（specs/028 FR-2802）：单元格内拖动保持原生文字选区，一旦跨入其他单元格即切为矩形框选
    table.addEventListener('mousedown', (e) => {
      if (e.button !== 0) return;
      const startTd = e.target.closest('td,th');
      if (!startTd || !table.contains(startTd)) return;
      clearSelection(wrap);
      const r0 = Number(startTd.dataset.r);
      const c0 = Number(startTd.dataset.c);
      let selectingCells = false;
      const onMove = (ev) => {
        const curTd = document.elementFromPoint(ev.clientX, ev.clientY)?.closest?.('td,th');
        if (!curTd || !table.contains(curTd)) return;
        const r1 = Number(curTd.dataset.r);
        const c1 = Number(curTd.dataset.c);
        if (!selectingCells && r1 === r0 && c1 === c0) return;
        if (!selectingCells) {
          selectingCells = true;
          table.style.userSelect = 'none';
          if (document.activeElement && table.contains(document.activeElement)) document.activeElement.blur();
        }
        getSelection()?.removeAllRanges();
        ev.preventDefault();
        setSelection(wrap, { axis: 'rect', r0, c0, r1, c1 });
      };
      const onUp = () => {
        table.style.userSelect = '';
        window.removeEventListener('mousemove', onMove);
        window.removeEventListener('mouseup', onUp);
      };
      window.addEventListener('mousemove', onMove);
      window.addEventListener('mouseup', onUp);
    });
    table.addEventListener('input', () => clearSelection(wrap));
    table.addEventListener('keydown', (e) => {
      const mod = root.PlatformKeys?.currentOs() === 'macos' ? e.metaKey : e.ctrlKey;
      if (mod && e.shiftKey && e.key.toLowerCase() === 'v') {
        nextPlainPaste = true;
      }
      if (e.key !== 'Tab' || e.ctrlKey || e.altKey) return;
      e.preventDefault();
      move(wrap, e.shiftKey ? -1 : 1);
    });
    // 单元格内多格网格粘贴（specs/028 FR-2804）：超出自动扩充行列，一步撤销；单格与纯文本粘贴保持原行为
    table.addEventListener('paste', (e) => {
      const plainOnly = nextPlainPaste;
      nextPlainPaste = false;
      if (plainOnly || table.view.state.readOnly || !root.PasteTable?.parseGrid) return;
      const td = e.target.closest('td,th');
      if (!td) return;
      const html = e.clipboardData?.getData('text/html') || '';
      const text = e.clipboardData?.getData('text/plain') || '';
      const parsed = PasteTable.parseGrid(html, text, { tableUtils: T });
      if (parsed.kind === 'too-large') {
        statusHandler?.('表格过大，已按纯文本粘贴');
        return;
      }
      if (parsed.kind !== 'grid') return;
      e.preventDefault();
      e.stopPropagation();
      const r = Number(td.dataset.r);
      const c = Number(td.dataset.c);
      applyEdit(wrap, (m) => T.pasteGrid(m, r, c, parsed.rows), { r, c });
    });
  }

  // 全局监听连续行/列/整表选区的 Ctrl+C / Esc 与外部点击清除（specs/028 US2）
  if (typeof document !== 'undefined') {
    document.addEventListener('keydown', (e) => {
      if (!selectedWrap) return;
      if (e.key === 'Escape') {
        clearSelection(selectedWrap);
        return;
      }
      const mod = root.PlatformKeys?.currentOs() === 'macos' ? e.metaKey : e.ctrlKey;
      if (mod && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'c') {
        e.preventDefault();
        copyTable(selectedWrap, selectedWrap.selection);
      }
    });
    document.addEventListener('pointerdown', (e) => {
      if (selectedWrap && !selectedWrap.contains(e.target) && !e.target.closest?.('.im-menu')) {
        clearSelection(selectedWrap);
      }
    });
  }

  /** Tab 在单元格间移动；最后一个单元格新增一行（FR-204） */
  function move(wrap, delta) {
    const m = modelOf(wrap);
    const columns = m.align.length;
    const index = wrap.cell.r * columns + wrap.cell.c + delta;
    if (index < 0) return;
    if (index >= m.rows.length * columns) {
      const r = m.rows.length;
      applyEdit(wrap, (x) => T.insertRow(x, r), { r, c: 0 });
      return;
    }
    focusCell(wrap, Math.floor(index / columns), index % columns);
  }

  /** 表格结构变化后恢复焦点（撤销等） */
  function restoreFocus(wrap) {
    focusCell(wrap, wrap.cell.r, wrap.cell.c);
  }

  const activeWrap = () => document.activeElement?.closest?.('.im-table-wrap') || null;

  const COMMANDS = {
    'table-insert-row': (wrap) =>
      applyEdit(wrap, (x) => T.insertRow(x, Math.max(wrap.cell.r, 0) + 1), { r: wrap.cell.r + 1, c: wrap.cell.c }),
    'table-delete-row': (wrap) => {
      const { r, c } = wrap.cell;
      const m = modelOf(wrap);
      if (T.canDeleteRow(m, r)) applyEdit(wrap, (x) => T.deleteRow(x, r), { r: Math.min(r, m.rows.length - 2), c });
    },
  };

  function command(name) {
    const wrap = activeWrap();
    if (wrap) COMMANDS[name](wrap);
  }

  /** 插入后聚焦新表格第一个表头单元格（US1-1） */
  function focusTableAt(view, pos) {
    requestAnimationFrame(() => {
      const wrap = [...view.contentDOM.querySelectorAll('.im-table-wrap')].find((w) => {
        const from = view.posAtDOM(w);
        return from <= pos && pos <= from + tableOf(w).widget.source.length;
      });
      if (wrap) focusCell(wrap, 0, 0);
    });
  }

  function format(kind) {
    const wrap = activeWrap();
    if (wrap) formatCell(wrap, kind);
  }

  root.TableUi = {
    attach,
    restoreFocus,
    command,
    format,
    isActive: () => !!activeWrap(),
    openPicker,
    focusTableAt,
    setStatus: (fn) => (statusHandler = fn),
    copyTable,
    setSelection,
  };
})(this);
