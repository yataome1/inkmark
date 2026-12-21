// 纯函数：将剪贴板中的电子表格/网页 HTML 表格转换为标准 GFM Markdown 表格（specs/020 FR-2001..2007）。
// 浏览器中挂到 window.PasteTable，Node 中供测试 require。
(function (root) {
  'use strict';

  const MAX_ROWS = 500;
  const MAX_COLS = 50;
  const SKIP_TAGS = new Set(['IMG', 'SVG', 'STYLE', 'SCRIPT', 'NOSCRIPT', 'OBJECT', 'IFRAME', 'VIDEO', 'AUDIO']);
  const BLOCK_TAGS = new Set(['P', 'DIV', 'LI', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'BLOCKQUOTE']);

  const hasDisplayNone = (style) => /\bdisplay\s*:\s*none\b/i.test(style || '');

  function hiddenClassesFromDoc(doc) {
    const out = new Set();
    const styles = doc.querySelectorAll ? doc.querySelectorAll('style') : [];
    for (const s of styles) {
      const css = s.textContent || '';
      for (const m of css.matchAll(/\.([A-Za-z0-9_-]+)\s*\{[^}]*\bdisplay\s*:\s*none\b[^}]*\}/gi)) {
        out.add(m[1]);
      }
    }
    return out;
  }

  function isHidden(el, hiddenClasses) {
    if (!el || el.nodeType !== 1) return false;
    if (el.hasAttribute && el.hasAttribute('hidden')) return true;
    if (hasDisplayNone(el.getAttribute && el.getAttribute('style'))) return true;
    const cls = el.getAttribute && el.getAttribute('class');
    if (cls && hiddenClasses.size) {
      for (const c of cls.trim().split(/\s+/)) {
        if (hiddenClasses.has(c)) return true;
      }
    }
    return false;
  }

  function directRows(table) {
    const rows = [];
    const pushRows = (parent) => {
      for (const child of parent.children || []) {
        const tag = (child.tagName || '').toUpperCase();
        if (tag === 'TR') rows.push(child);
        else if (tag === 'THEAD' || tag === 'TBODY' || tag === 'TFOOT') pushRows(child);
      }
    };
    pushRows(table);
    return rows;
  }

  function hiddenColIndices(table, hiddenClasses) {
    const hidden = new Set();
    let idx = 0;
    const scan = (parent) => {
      for (const child of parent.children || []) {
        const tag = (child.tagName || '').toUpperCase();
        if (tag === 'COLGROUP') {
          scan(child);
        } else if (tag === 'COL') {
          const span = Math.max(1, parseInt(child.getAttribute && child.getAttribute('span'), 10) || 1);
          if (isHidden(child, hiddenClasses)) {
            for (let i = 0; i < span; i++) hidden.add(idx + i);
          }
          idx += span;
        }
      }
    };
    scan(table);
    return hidden;
  }

  function isSafeHref(href) {
    return /^(https?:|mailto:)/i.test(href);
  }

  function encodeHref(href) {
    return href.replace(/\s+/g, '%20').replace(/\|/g, '%7C').replace(/\)/g, '%29');
  }

  function extractNodeText(node, hiddenClasses) {
    if (!node) return '';
    if (node.nodeType === 3) {
      // \ < [ ] 转义：相邻文本拼接后不能组成 HTML 标签或链接（specs/026 审查 H1/M3）
      return (node.nodeValue || '')
        .replace(/\r?\n/g, ' ')
        .replace(/\u00a0/g, ' ')
        .replace(/[\\<[\]]/g, '\\$&');
    }
    if (node.nodeType !== 1) return '';
    const tag = (node.tagName || '').toUpperCase();
    if (SKIP_TAGS.has(tag) || isHidden(node, hiddenClasses)) return '';
    if (tag === 'BR') return '\n';
    if (tag === 'A') {
      const href = ((node.getAttribute && node.getAttribute('href')) || '').trim();
      const inner = extractChildren(node, hiddenClasses).replace(/\s+/g, ' ').trim();
      if (href && isSafeHref(href)) {
        const label = inner || href;
        return `[${label}](${encodeHref(href)})`;
      }
      return inner;
    }
    const inner = extractChildren(node, hiddenClasses);
    if (BLOCK_TAGS.has(tag)) return inner.trim() ? `\n${inner}\n` : '';
    return inner;
  }

  function extractChildren(parent, hiddenClasses) {
    let out = '';
    for (const child of parent.childNodes || []) {
      out += extractNodeText(child, hiddenClasses);
    }
    return out;
  }

  /** 将单个单元格的原始提取文本整理为 GFM 单元格字符串：换行转 <br>，转义 | */
  function formatCellText(raw) {
    const lines = raw.split('\n').map((l) => l.replace(/[ \t]+/g, ' ').trim());
    while (lines.length && !lines[0]) lines.shift();
    while (lines.length && !lines[lines.length - 1]) lines.pop();
    if (!lines.length) return '';
    return lines
      .filter((l, i, arr) => l || (i > 0 && arr[i - 1]))
      .join('<br>')
      .replace(/\|/g, '\\|');
  }

  /** 裁剪首尾全空行与首尾全空列（FR-2006） */
  function trimGrid(rows) {
    let top = 0;
    let bottom = rows.length - 1;
    const isEmptyRow = (r) => r.every((c) => !c);
    while (top <= bottom && isEmptyRow(rows[top])) top++;
    while (bottom >= top && isEmptyRow(rows[bottom])) bottom--;
    if (top > bottom) return [];
    const sliced = rows.slice(top, bottom + 1);
    const colCount = Math.max(...sliced.map((r) => r.length));
    let left = 0;
    let right = colCount - 1;
    const isEmptyCol = (c) => sliced.every((r) => !r[c]);
    while (left <= right && isEmptyCol(left)) left++;
    while (right >= left && isEmptyCol(right)) right--;
    if (left > right) return [];
    return sliced.map((r) => Array.from({ length: right - left + 1 }, (_, i) => r[left + i] || ''));
  }

  /** 从 DOM 文档中提取顶层 <table> 为规范化网格（忽略隐藏行/列、展开合并单元格） */
  function extractTableFromDoc(doc) {
    const table = doc && doc.querySelector ? doc.querySelector('table') : null;
    if (!table) return null;
    return gridFromTable(table, hiddenClassesFromDoc(doc));
  }

  /** 单个 <table> 元素 → { rows, merged }；富文本粘贴（specs/026）对文档中的每个表格复用 */
  function gridFromTable(table, hiddenClasses = new Set()) {
    if (isHidden(table, hiddenClasses)) return null;
    const hiddenCols = hiddenColIndices(table, hiddenClasses);
    const trList = directRows(table).filter((tr) => !isHidden(tr, hiddenClasses));
    if (!trList.length) return null;

    const grid = [];
    const hiddenCellMask = [];
    const occupied = [];
    let merged = false;
    let maxCols = 0;

    for (let r = 0; r < trList.length; r++) {
      if (!grid[r]) grid[r] = [];
      if (!hiddenCellMask[r]) hiddenCellMask[r] = [];
      if (!occupied[r]) occupied[r] = [];
      let c = 0;
      const cells = [...(trList[r].children || [])].filter((el) => {
        const tag = (el.tagName || '').toUpperCase();
        return tag === 'TD' || tag === 'TH';
      });
      for (const td of cells) {
        while (occupied[r][c]) c++;
        const rawRowspan = Math.max(1, parseInt(td.getAttribute && td.getAttribute('rowspan'), 10) || 1);
        const rawColspan = Math.max(1, parseInt(td.getAttribute && td.getAttribute('colspan'), 10) || 1);
        const rowspan = Math.min(rawRowspan, trList.length - r);
        const colspan = Math.min(rawColspan, MAX_COLS + 10);
        if (rowspan > 1 || colspan > 1) merged = true;
        const cellHidden = isHidden(td, hiddenClasses);
        const text = cellHidden ? '' : formatCellText(extractChildren(td, hiddenClasses));

        for (let dr = 0; dr < rowspan; dr++) {
          const rr = r + dr;
          if (!grid[rr]) grid[rr] = [];
          if (!hiddenCellMask[rr]) hiddenCellMask[rr] = [];
          if (!occupied[rr]) occupied[rr] = [];
          for (let dc = 0; dc < colspan; dc++) {
            const cc = c + dc;
            occupied[rr][cc] = true;
            hiddenCellMask[rr][cc] = cellHidden;
            grid[rr][cc] = dr === 0 && dc === 0 ? text : '';
          }
        }
        c += colspan;
        if (c > maxCols) maxCols = c;
      }
    }

    if (!maxCols) return null;
    // 过滤隐藏列（<col display:none> 或整列单元格均为 display:none）
    const keepCols = [];
    for (let c = 0; c < maxCols; c++) {
      if (hiddenCols.has(c)) continue;
      const allHidden = grid.every((_, r) => hiddenCellMask[r]?.[c] === true);
      if (!allHidden) keepCols.push(c);
    }
    if (!keepCols.length) return null;

    const visibleRows = grid.map((row) => keepCols.map((c) => row[c] || ''));
    return { rows: visibleRows, merged };
  }

  /** 将二维网格转换为最终粘贴结果（FR-2001、FR-2002、FR-2004、FR-2006、FR-2007） */
  function convertGrid(rawRows, { merged = false, tableUtils = root.TableUtils } = {}) {
    const rows = trimGrid(rawRows);
    if (!rows.length) return { kind: 'empty' };
    const rowCount = rows.length;
    const colCount = rows[0].length;
    if (rowCount === 1 && colCount === 1) return { kind: 'single' };
    if (rowCount > MAX_ROWS || colCount > MAX_COLS) {
      return { kind: 'too-large', rows: rowCount, cols: colCount };
    }
    // 1×N 单行多列：自动补充一行空数据行以满足 GFM 表格语法（FR-2002）
    const finalRows = rowCount === 1 ? [rows[0], Array(colCount).fill('')] : rows;
    const align = Array(colCount).fill(null);
    const markdown = tableUtils.formatTable({ firstPrefix: '', prefix: '', align, rows: finalRows });
    return { kind: 'table', markdown, merged, rows: rowCount, cols: colCount };
  }

  /**
   * 入口：把剪贴板 HTML 转为 GFM 表格结果对象。
   * 返回：{ kind: 'none' | 'empty' | 'single' | 'too-large' | 'table', markdown?, merged?, rows?, cols? }
   */
  function fromHtml(html, opts = {}) {
    if (!html || !/<table\b/i.test(html)) return { kind: 'none' };
    const parseHtml = opts.parseHtml || ((h) => new DOMParser().parseFromString(h, 'text/html'));
    const doc = parseHtml(html);
    const extracted = extractTableFromDoc(doc);
    if (!extracted) return { kind: 'none' };
    return convertGrid(extracted.rows, { merged: extracted.merged, tableUtils: opts.tableUtils || root.TableUtils });
  }

  /** 解析 TSV（制表符分隔）多格纯文本 */
  function parseTsv(text) {
    if (!text || !text.includes('\t')) return null;
    const lines = text.replace(/\r\n/g, '\n').replace(/\n+$/, '').split('\n');
    const rows = lines.map((line) => line.split('\t').map((c) => formatCellText(c)));
    return rows.length ? rows : null;
  }

  /**
   * 解析剪贴板中的多格表格数据（specs/028 FR-2803、FR-2804）：
   * 优先识别 Inkmark 自身复制的表格（data-inkmark="table"），其次 HTML <table>，最后 TSV。
   * 返回：{ kind: 'none' | 'single' | 'too-large' | 'grid', rows?, fromInkmark?, hasHeader?, rawMd? }
   */
  function parseGrid(html, text, opts = {}) {
    const tableUtils = opts.tableUtils || root.TableUtils;
    if (html && /data-inkmark=["']table["']/i.test(html) && text && tableUtils) {
      const rawMd = text.replace(/\r\n/g, '\n').trim();
      const parsed = tableUtils.parseTable(rawMd);
      const rows = parsed.rows;
      const colCount = rows[0]?.length || 0;
      if (rows.length > MAX_ROWS || colCount > MAX_COLS) return { kind: 'too-large', rows: rows.length, cols: colCount };
      if (rows.length === 1 && colCount === 1) return { kind: 'single' };
      const hasHeader = !/data-inkmark-header=["']0["']/i.test(html);
      return { kind: 'grid', rows, fromInkmark: true, hasHeader, rawMd };
    }
    let rawRows = null;
    if (html && /<table\b/i.test(html)) {
      const parseHtml = opts.parseHtml || ((h) => new DOMParser().parseFromString(h, 'text/html'));
      const extracted = extractTableFromDoc(parseHtml(html));
      if (extracted) rawRows = extracted.rows;
    } else if (text && text.includes('\t')) {
      rawRows = parseTsv(text);
    }
    if (!rawRows) return { kind: 'none' };
    const rows = trimGrid(rawRows);
    if (!rows.length) return { kind: 'none' };
    const colCount = rows[0].length;
    if (rows.length === 1 && colCount === 1) return { kind: 'single' };
    if (rows.length > MAX_ROWS || colCount > MAX_COLS) return { kind: 'too-large', rows: rows.length, cols: colCount };
    return { kind: 'grid', rows, fromInkmark: false, hasHeader: true };
  }

  const api = {
    MAX_ROWS,
    MAX_COLS,
    formatCellText,
    trimGrid,
    hiddenClassesFromDoc,
    extractTableFromDoc,
    gridFromTable,
    convertGrid,
    fromHtml,
    parseTsv,
    parseGrid,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.PasteTable = api;
})(this);
