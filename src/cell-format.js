// 纯函数：表格单元格内的行内 Markdown 文本格式切换与清除（specs/021 FR-2102）。
// 浏览器中挂到 window.CellFormat，Node 中供测试 require。
(function (root) {
  'use strict';

  const WRAPS = {
    bold: ['**', '**'],
    italic: ['*', '*'],
    underline: ['<u>', '</u>'],
    strike: ['~~', '~~'],
    highlight: ['==', '=='],
    'inline-code': ['`', '`'],
    math: ['$', '$'],
  };

  function isDoubleStar(s, pos) {
    return pos >= 0 && s.slice(pos, pos + 2) === '**';
  }

  /** 检查 [from, to] 是否已被 open/close 包裹：返回 'outer' | 'inner' | false */
  function wrapKind(text, from, to, open, close = open) {
    const hasOuter =
      from >= open.length &&
      text.slice(from - open.length, from) === open &&
      text.slice(to, to + close.length) === close &&
      !(open === '*' && isDoubleStar(text, from - 2) && isDoubleStar(text, to));
    if (hasOuter) return 'outer';

    const hasInner =
      to - from >= open.length + close.length &&
      text.slice(from, from + open.length) === open &&
      text.slice(to - close.length, to) === close &&
      !(open === '*' && isDoubleStar(text, from) && isDoubleStar(text, to - 2));
    if (hasInner) return 'inner';

    return false;
  }

  function toggleWrap(text, from, to, open, close = open) {
    const kind = wrapKind(text, from, to, open, close);
    if (kind === 'outer') {
      return {
        text: text.slice(0, from - open.length) + text.slice(from, to) + text.slice(to + close.length),
        from: from - open.length,
        to: to - open.length,
      };
    }
    if (kind === 'inner') {
      return {
        text: text.slice(0, from) + text.slice(from + open.length, to - close.length) + text.slice(to),
        from,
        to: to - open.length - close.length,
      };
    }
    return {
      text: text.slice(0, from) + open + text.slice(from, to) + close + text.slice(to),
      from: from + open.length,
      to: to + open.length,
    };
  }

  function insertLink(text, from, to) {
    const sel = text.slice(from, to);
    const next = `${text.slice(0, from)}[${sel}]()${text.slice(to)}`;
    const pos = sel ? from + sel.length + 3 : from + 1;
    return { text: next, from: pos, to: pos };
  }

  /** 清除行内格式标记，保留纯文本、<br> 换行与转义竖线 \| */
  function stripInline(s) {
    let cur = s;
    let prev;
    do {
      prev = cur;
      cur = cur
        .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
        .replace(/<u>([\s\S]*?)<\/u>/gi, '$1')
        .replace(/\*\*([\s\S]+?)\*\*/g, '$1')
        .replace(/__([\s\S]+?)__/g, '$1')
        .replace(/~~([\s\S]+?)~~/g, '$1')
        .replace(/==([\s\S]+?)==/g, '$1')
        .replace(/\*([^*\n]+?)\*/g, '$1')
        .replace(/`([^`\n]+?)`/g, '$1')
        .replace(/\$([^\s$][^$\n]*?[^\s$]|[^\s$])\$/g, '$1');
    } while (cur !== prev);
    return cur;
  }

  function clearFormat(text, from, to) {
    if (from === to) {
      const clean = stripInline(text);
      return { text: clean, from: clean.length, to: clean.length };
    }
    const clean = stripInline(text.slice(from, to));
    return { text: text.slice(0, from) + clean + text.slice(to), from, to: from + clean.length };
  }

  function applyFormat(text, from, to, kind) {
    if (kind === 'link') return insertLink(text, from, to);
    if (kind === 'clear') return clearFormat(text, from, to);
    const pair = WRAPS[kind];
    if (!pair) return { text, from, to };
    return toggleWrap(text, from, to, pair[0], pair[1]);
  }

  function isActive(text, from, to, kind) {
    const pair = WRAPS[kind];
    return pair ? !!wrapKind(text, from, to, pair[0], pair[1]) : false;
  }

  const api = { WRAPS, wrapKind, toggleWrap, insertLink, stripInline, clearFormat, applyFormat, isActive };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.CellFormat = api;
})(this);
