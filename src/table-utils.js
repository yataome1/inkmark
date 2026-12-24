// 纯函数：GFM 表格的解析、变换与排版（FR-201..207）。浏览器中挂到 window.TableUtils，Node 中供测试 require。
// 模型：{ firstPrefix, prefix, align: ('left'|'center'|'right'|null)[], rows: string[][] }，rows[0] 为表头。
(function (root) {
  const WIDE = /[ᄀ-ᅟ⺀-〾ぁ-㏿㐀-䶿一-鿿가-힣豈-﫿︰-﹏＀-｠￠-￦]|[\u{1F300}-\u{1FAFF}\u{20000}-\u{3FFFD}]/u;

  const displayWidth = (s) => [...s].reduce((w, c) => w + (WIDE.test(c) ? 2 : 1), 0);

  /** 按未转义的 | 拆分（GFM：行内代码中的 | 同样要转义才算内容） */
  function splitRow(line) {
    const s = line.trim().replace(/^\|/, '');
    const cells = [];
    let cur = '';
    for (let i = 0; i < s.length; i++) {
      if (s[i] === '\\' && i + 1 < s.length) {
        cur += s[i] + s[i + 1];
        i++;
      } else if (s[i] === '|') {
        cells.push(cur.trim());
        cur = '';
      } else {
        cur += s[i];
      }
    }
    if (cur.trim()) cells.push(cur.trim());
    return cells;
  }

  /** 单元格编辑框中的文字写回源码的形式：换行变空格，未转义的 | 加反斜杠（按前导反斜杠奇偶性判断） */
  const cellSource = (text) => text.replace(/\r?\n/g, ' ').replace(/(\\*)\|/g, (m, bs) => (bs.length % 2 === 0 ? `${bs}\\|` : m));

  /**
   * 编辑框中的文字与源码单元格是否一致。源码按 splitRow 去掉首尾空白，比较时同样忽略：
   * 否则删到或输入到末尾空格时会判为不同而重设编辑框，光标跳到开头。
   */
  const sameCellText = (shown, text) => cellSource(shown).trim() === text;

  function alignOf(cell) {
    const left = cell.startsWith(':');
    const right = cell.endsWith(':');
    if (left && right) return 'center';
    return right ? 'right' : left ? 'left' : null;
  }

  function parseTable(md) {
    const lines = md.split('\n');
    const firstPrefix = /^[\s>]*(?:[-*+]\s+|\d+[.)]\s+)?/.exec(lines[0])[0];
    const prefix = lines.length > 1 ? /^[\s>]*/.exec(lines[1])[0] : '';
    const cut = (line, i) => line.slice(i === 0 ? firstPrefix.length : Math.min(prefix.length, /^[\s>]*/.exec(line)[0].length));
    const [head, delimiter, ...body] = lines.map(cut);
    const header = splitRow(head);
    const columns = header.length;
    const delimCells = delimiter ? splitRow(delimiter) : [];
    const align = Array.from({ length: columns }, (_, c) => alignOf(delimCells[c] || ''));
    const fit = (cells) => Array.from({ length: columns }, (_, c) => cells[c] || '');
    return { firstPrefix, prefix, align, rows: [header, ...body.map((l) => fit(splitRow(l)))] };
  }

  function pad(text, width, align) {
    const space = width - displayWidth(text);
    if (align === 'right') return ' '.repeat(space) + text;
    if (align === 'center') return ' '.repeat(Math.floor(space / 2)) + text + ' '.repeat(Math.ceil(space / 2));
    return text + ' '.repeat(space);
  }

  function delimiterCell(width, align) {
    if (align === 'center') return `:${'-'.repeat(width - 2)}:`;
    if (align === 'right') return `${'-'.repeat(width - 1)}:`;
    if (align === 'left') return `:${'-'.repeat(width - 1)}`;
    return '-'.repeat(width);
  }

  /** 输出标准 GFM 表格，各列按显示宽度（中日韩计 2）对齐，对齐方式写在分隔行 */
  function formatTable({ firstPrefix, prefix, align, rows }) {
    const widths = align.map((a, c) => Math.max(a === 'center' ? 5 : a ? 4 : 3, ...rows.map((r) => displayWidth(r[c]))));
    const line = (cells) => `| ${cells.join(' | ')} |`;
    const head = line(rows[0].map((t, c) => pad(t, widths[c], align[c])));
    const delimiter = line(widths.map((w, c) => delimiterCell(w, align[c])));
    const body = rows.slice(1).map((r) => prefix + line(r.map((t, c) => pad(t, widths[c], align[c]))));
    return [firstPrefix + head, prefix + delimiter, ...body].join('\n');
  }

  const columnsOf = (m) => m.align.length;
  const emptyRow = (m) => Array(columnsOf(m)).fill('');
  const moved = (list, from, to) => {
    const out = [...list];
    out.splice(to, 0, out.splice(from, 1)[0]);
    return out;
  };
  const inserted = (list, at, value) => [...list.slice(0, at), value, ...list.slice(at)];
  const removed = (list, at) => list.filter((_, i) => i !== at);

  const canDeleteRow = (m, r) => r >= 1 && m.rows.length > 2;
  const canDeleteCol = (m) => columnsOf(m) > 1;

  /** at 为新行的下标；支持 at === 0 在表头上方插入新表头（specs/021 FR-2106） */
  const insertRow = (m, at) => (at < 0 || at > m.rows.length ? m : { ...m, rows: inserted(m.rows, at, emptyRow(m)) });
  const deleteRow = (m, r) => (canDeleteRow(m, r) ? { ...m, rows: removed(m.rows, r) } : m);
  const moveRow = (m, from, to) => (from < 1 || to < 1 || to >= m.rows.length ? m : { ...m, rows: moved(m.rows, from, to) });
  const insertCol = (m, at) => ({ ...m, align: inserted(m.align, at, null), rows: m.rows.map((r) => inserted(r, at, '')) });
  const deleteCol = (m, c) => (canDeleteCol(m) ? { ...m, align: removed(m.align, c), rows: m.rows.map((r) => removed(r, c)) } : m);
  const moveCol = (m, from, to) =>
    to < 0 || to >= columnsOf(m) ? m : { ...m, align: moved(m.align, from, to), rows: m.rows.map((r) => moved(r, from, to)) };
  const setAlign = (m, c, align) => ({ ...m, align: m.align.map((a, i) => (i === c ? align : a)) });

  /** rows 含表头；至少表头 + 1 行数据、1 列（FR-207）。在右侧/下方增删，已有内容保留 */
  function resize(m, rows, cols) {
    const r = Math.max(rows, 2);
    const c = Math.max(cols, 1);
    const fit = (cells) => Array.from({ length: c }, (_, i) => cells[i] ?? '');
    return {
      ...m,
      align: Array.from({ length: c }, (_, i) => m.align[i] ?? null),
      rows: Array.from({ length: r }, (_, i) => fit(m.rows[i] ?? [])),
    };
  }

  const createTable = (rows, cols) => resize({ firstPrefix: '', prefix: '', align: [], rows: [] }, rows, cols);

  /** 按表格选区（整表 / 连续行 / 连续列 / 矩形单元格区域）切片（specs/028 FR-2801、FR-2802） */
  function sliceSelection(m, sel = { axis: 'all' }) {
    if (!sel || sel.axis === 'all') {
      return { align: [...m.align], rows: m.rows.map((r) => [...r]), hasHeader: true };
    }
    if (sel.axis === 'rect') {
      const loR = Math.max(0, Math.min(sel.r0, sel.r1));
      const hiR = Math.min(m.rows.length - 1, Math.max(sel.r0, sel.r1));
      const loC = Math.max(0, Math.min(sel.c0, sel.c1));
      const hiC = Math.min(m.align.length - 1, Math.max(sel.c0, sel.c1));
      return {
        align: m.align.slice(loC, hiC + 1),
        rows: m.rows.slice(loR, hiR + 1).map((r) => r.slice(loC, hiC + 1)),
        hasHeader: loR === 0,
      };
    }
    if (sel.axis === 'row') {
      const lo = Math.max(0, Math.min(sel.from, sel.to));
      const hi = Math.min(m.rows.length - 1, Math.max(sel.from, sel.to));
      return { align: [...m.align], rows: m.rows.slice(lo, hi + 1).map((r) => [...r]), hasHeader: lo === 0 };
    }
    if (sel.axis === 'col') {
      const lo = Math.max(0, Math.min(sel.from, sel.to));
      const hi = Math.min(m.align.length - 1, Math.max(sel.from, sel.to));
      return { align: m.align.slice(lo, hi + 1), rows: m.rows.map((r) => r.slice(lo, hi + 1)), hasHeader: true };
    }
    return { align: [...m.align], rows: m.rows.map((r) => [...r]), hasHeader: true };
  }

  /** 将切片格式化为标准 GFM Markdown 表格 */
  function formatSelectionMarkdown(slice) {
    return formatTable({ firstPrefix: '', prefix: '', align: slice.align, rows: slice.rows });
  }

  /** 在单元格 (startR, startC) 处粘贴 M×N 网格数据，超出边界自动扩充行列（specs/028 FR-2804） */
  function pasteGrid(m, startR, startC, grid) {
    if (!grid || !grid.length) return m;
    const gridCols = Math.max(...grid.map((r) => r.length));
    if (!gridCols) return m;
    const needRows = Math.max(m.rows.length, startR + grid.length);
    const needCols = Math.max(m.align.length, startC + gridCols);
    const base = resize(m, needRows, needCols);
    const rows = base.rows.map((r) => [...r]);
    for (let dr = 0; dr < grid.length; dr++) {
      for (let dc = 0; dc < grid[dr].length; dc++) {
        rows[startR + dr][startC + dc] = cellSource(String(grid[dr][dc] ?? '')).trim();
      }
    }
    return { ...base, rows };
  }

  const escHtml = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

  /** 生成浅色内联样式 HTML 表格，带 data-inkmark="table" 来源标记（specs/028 FR-2803） */
  function buildTableHtml(slice, renderInline) {
    const cellHtml = (text) => (renderInline ? renderInline(text) : escHtml(text).replace(/&lt;br\s*\/?&gt;/gi, '<br>'));
    const alignCss = (a) => (a ? `text-align:${a};` : '');
    const tdStyle = 'border:1px solid #d0d7de;padding:6px 12px;vertical-align:top;';
    const thStyle = `${tdStyle}background:#f6f8fa;font-weight:600;`;
    const rowHtml = (cells, tag) =>
      `<tr>${cells
        .map((c, i) => `<${tag} style="${tag === 'th' ? thStyle : tdStyle}${alignCss(slice.align[i])}">${cellHtml(c)}</${tag}>`)
        .join('')}</tr>`;
    const head = slice.hasHeader && slice.rows.length ? `<thead>${rowHtml(slice.rows[0], 'th')}</thead>` : '';
    const bodyRows = slice.hasHeader ? slice.rows.slice(1) : slice.rows;
    const body = bodyRows.length ? `<tbody>${bodyRows.map((r) => rowHtml(r, 'td')).join('')}</tbody>` : '';
    // 不硬编码 font-size，让 Excel / Word / WPS / 飞书自然继承目标文档默认字号
    return (
      `<table data-inkmark="table" data-inkmark-header="${slice.hasHeader ? '1' : '0'}" ` +
      `style="border-collapse:collapse;border-spacing:0;line-height:1.6;color:#1f2328;background:#ffffff;">` +
      `${head}${body}</table>`
    );
  }

  const api = {
    displayWidth,
    parseTable,
    formatTable,
    canDeleteRow,
    canDeleteCol,
    insertRow,
    deleteRow,
    moveRow,
    insertCol,
    deleteCol,
    moveCol,
    setAlign,
    resize,
    createTable,
    cellSource,
    sameCellText,
    sliceSelection,
    formatSelectionMarkdown,
    pasteGrid,
    buildTableHtml,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.TableUtils = api;
})(this);
