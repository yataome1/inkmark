// 纯函数：剪贴板 HTML → Markdown（specs/026 FR-2601..2605）。浏览器中挂到 window.HtmlToMd，Node 中供测试 require。
// 只读取文字与少数白名单属性并拼接字符串，不把任何节点插回 DOM，脚本、样式、事件属性没有执行或写入的途径（FR-2605）。
/* eslint-disable no-control-regex -- 占位符与硬换行标记用控制字符，原文中不会出现（已折叠为空白） */
(function (root) {
  'use strict';

  const MAX_HTML = 2 * 1024 * 1024;
  const MAX_LINES = 10000;
  const BR = '\u0001'; // 段落内的硬换行，组装段落时转为 `\` 加换行
  const OPEN = '\u0002'; // 强调标记的占位（后跟种类字母），组装段落时按左右字符决定写法（审查 M1）
  const CLOSE = '\u0003';
  const DELIM = {
    b: ['**', '<strong>', '</strong>'],
    i: ['*', '<em>', '</em>'],
    s: ['~~', '<del>', '</del>'],
    m: ['==', '<mark>', '</mark>'],
  };
  const PUNCT = /[\p{P}\p{S}]/u;
  const placeholder = (n) => `\u0000IMG${n}\u0000`;
  const PLACEHOLDER_RE = /\u0000IMG(\d+)\u0000/g;

  // 整个丢弃（含其中的文字）：脚本、样式、表单控件等（FR-2605）
  const SKIP = new Set([
    'SCRIPT', 'STYLE', 'TEMPLATE', 'NOSCRIPT', 'HEAD', 'TITLE', 'META', 'LINK', 'BASE', 'OBJECT', 'EMBED', 'SVG', 'CANVAS',
    'INPUT', 'SELECT', 'TEXTAREA', 'BUTTON', 'OPTION', 'DATALIST', 'MAP', 'AREA', 'PARAM', 'SOURCE', 'TRACK', 'DIALOG', 'COLGROUP',
  ]); // prettier-ignore
  const BLOCK = new Set([
    'ADDRESS', 'ARTICLE', 'ASIDE', 'BLOCKQUOTE', 'BODY', 'CENTER', 'DD', 'DETAILS', 'DIV', 'DL', 'DT', 'FIELDSET', 'FIGCAPTION',
    'FIGURE', 'FOOTER', 'FORM', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'HEADER', 'HGROUP', 'HR', 'HTML', 'LI', 'MAIN', 'NAV', 'OL',
    'P', 'PRE', 'SECTION', 'SUMMARY', 'TABLE', 'UL', 'LEGEND',
  ]); // prettier-ignore
  const MONO =
    /monospace|consolas|courier|menlo|monaco|source code|sf mono|fira (code|mono)|jetbrains|ubuntu mono|roboto mono|inconsolata/i;
  const WORD_CHAR = /[\p{L}\p{N}]/u;

  const kids = (n) => Array.from(n.childNodes || []); // 浏览器中为 NodeList，没有数组方法
  const tagOf = (n) => (n && n.nodeType === 1 ? (n.tagName || '').toUpperCase() : '');
  const attr = (el, name) => (el.getAttribute ? el.getAttribute(name) : null);
  const styleOf = (el) => (attr(el, 'style') || '').toLowerCase();
  const styleProp = (style, prop) => {
    const m = new RegExp(`(?:^|;)\\s*${prop}\\s*:\\s*([^;]+)`).exec(style);
    return m ? m[1].trim() : '';
  };
  const classOf = (el) => ` ${attr(el, 'class') || ''} `;
  const hasClass = (el, c) => classOf(el).includes(` ${c} `);
  const isBlank = (s) => !s.replace(/[\s\u00a0]/g, '');

  function isHidden(el, ctx) {
    if (el.hasAttribute && el.hasAttribute('hidden')) return true;
    const style = styleOf(el);
    if (/(^|;)\s*display\s*:\s*none/.test(style) || /(^|;)\s*visibility\s*:\s*hidden/.test(style)) return true;
    if (/mso-hide\s*:\s*all/.test(style) || /mso-list\s*:\s*ignore/.test(style)) return true; // Word 列表的序号文字
    if (ctx.hidden.size) {
      for (const c of (attr(el, 'class') || '').trim().split(/\s+/)) if (ctx.hidden.has(c)) return true;
    }
    return false;
  }

  // ---------------------------------------------------------------- 转义（plan 设计要点 2）

  /** 普通文字中会被误解析为格式的字符按位置最小化转义；行首的 # > - + 1. 在组装段落时处理 */
  function escapeText(s) {
    let out = '';
    for (let i = 0; i < s.length; i++) {
      const c = s[i];
      const prev = s[i - 1] || '';
      const next = s[i + 1] || '';
      if (c === '\\' || c === '*' || c === '`') out += '\\' + c;
      else if (c === '_') out += WORD_CHAR.test(prev) && WORD_CHAR.test(next) ? c : '\\_';
      else if (c === '$')
        out += /[\s\d]/.test(next) || !next ? c : '\\$'; // 行内公式须 $ 后紧跟非空白非数字
      else if ((c === '~' || c === '=') && (prev === c || next === c))
        out += '\\' + c; // ~~删除线~~、==高亮==
      // < [ ] 一律转义：相邻文本节点拼接后不能组成 HTML 标签或链接（审查 H1）
      else if (c === '<' || c === '[' || c === ']') out += '\\' + c;
      else if (c === '&' && /^&(#\d+|#x[0-9a-f]+|[a-z][a-z0-9]*);/i.test(s.slice(i))) out += '\\&';
      else out += c;
    }
    return out;
  }

  /** 行首字符的转义：组装后的段落行只可能因原文文字而以这些字符开头 */
  function escapeLineStart(line) {
    return line
      .replace(/^(#{1,6})(?=\s|$)/, '\\$1')
      .replace(/^([>+-])(?=\s|$)/, '\\$1')
      .replace(/^>/, '\\>')
      .replace(/^(\d+)([.)])(?=\s|$)/, '$1\\$2')
      .replace(/^(=+|-+)\s*$/, '\\$1');
  }

  function encodeUrl(url) {
    return url.trim().replace(/[\s()<>]/g, (c) => ({ '(': '%28', ')': '%29' })[c] || encodeURIComponent(c));
  }

  const safeHref = (href) => /^(https?:|mailto:)/i.test(href) || /^#[^\s]*$/.test(href);
  const escapeAlt = (s) =>
    s
      .replace(/[\s\u00a0]+/g, ' ')
      .trim()
      .replace(/[[\]\\]/g, '\\$&');

  /** 首尾空白与硬换行移到标记外：` **x** ` 而非 `** x **`（CommonMark 不认后者） */
  function wrap(inner, open, close = open) {
    const m = /^([\s\u0001]*)([\s\S]*?)([\s\u0001]*)$/.exec(inner);
    if (!m[2]) return inner;
    return m[1] + open + m[2] + close + m[3];
  }

  /** CommonMark 的字符分类：空白（含行首尾、硬换行）、标点（含其他标记与图片占位）、其他 */
  function charType(text, i) {
    const c = text[i];
    if (c === undefined || c === BR || /\s/.test(c)) return 'space';
    if (c === '\u0000' || PUNCT.test(c)) return 'punct';
    if (i > 0 && (text[i - 1] === OPEN || text[i - 1] === CLOSE)) return 'punct'; // 标记的种类字母
    return 'other';
  }

  /**
   * 把强调占位写成 Markdown 标记；按 CommonMark 定界规则不成立时（如 `**注意：**内容`）改写为 HTML 标签。
   * 相邻的标记无论写成哪种都以标点开头和结尾，因此按标点判断。
   */
  function resolveDelims(text) {
    if (!text.includes(OPEN)) return text;
    const pairs = new Map();
    const stack = [];
    for (let i = 0; i < text.length; i++) {
      if (text[i] === OPEN) stack.push(i);
      else if (text[i] === CLOSE) pairs.set(stack.pop(), i);
    }
    const typeAt = (i) => (text[i] === OPEN || text[i] === CLOSE ? 'punct' : charType(text, i));
    const html = new Set();
    for (const [o, c] of pairs) {
      const before = typeAt(o - 1);
      const after = typeAt(o + 2);
      const left = after !== 'space' && (after !== 'punct' || before !== 'other');
      const inner = typeAt(c - 1);
      const next = typeAt(c + 2);
      const right = inner !== 'space' && (inner !== 'punct' || next !== 'other');
      if (!left || !right) html.add(o).add(c);
    }
    let out = '';
    for (let i = 0; i < text.length; i++) {
      if (text[i] === OPEN || text[i] === CLOSE) {
        const [md, open, close] = DELIM[text[i + 1]];
        out += html.has(i) ? (text[i] === OPEN ? open : close) : md;
        i++;
      } else out += text[i];
    }
    return out;
  }

  // ---------------------------------------------------------------- 行内

  function inlineFormats(el, tag, ctx) {
    const style = styleOf(el);
    const weight = styleProp(style, 'font-weight');
    const numeric = parseInt(weight, 10);
    const normalWeight = weight === 'normal' || weight === 'lighter' || (numeric && numeric < 600);
    const deco = styleProp(style, 'text-decoration') + ' ' + styleProp(style, 'text-decoration-line');
    const valign = styleProp(style, 'vertical-align');
    const family = styleProp(style, 'font-family');
    return {
      bold: !ctx.inHeading && ((tag === 'B' || tag === 'STRONG') ? !normalWeight : weight === 'bold' || weight === 'bolder' || numeric >= 600), // prettier-ignore
      italic: tag === 'I' || tag === 'EM' || /italic|oblique/.test(styleProp(style, 'font-style')),
      strike: tag === 'S' || tag === 'DEL' || tag === 'STRIKE' || /line-through/.test(deco),
      underline: !ctx.inLink && (tag === 'U' || tag === 'INS' || /underline/.test(deco)),
      sup: tag === 'SUP' || valign === 'super',
      sub: tag === 'SUB' || valign === 'sub',
      mark: tag === 'MARK',
      code: tag === 'CODE' || tag === 'KBD' || tag === 'SAMP' || tag === 'TT' || MONO.test(family),
    };
  }

  function codeSpan(text) {
    const body = text.replace(/[\s\u00a0]+/g, ' ');
    if (!body.trim()) return body;
    const longest = Math.max(0, ...(body.match(/`+/g) || []).map((r) => r.length));
    const fence = '`'.repeat(longest + 1);
    const pad = body.startsWith('`') || body.endsWith('`') ? ' ' : '';
    return fence + pad + body + pad + fence;
  }

  function texOf(el) {
    const walk = (n) => {
      for (const c of n.childNodes || []) {
        if (tagOf(c) === 'ANNOTATION' && /tex/i.test(attr(c, 'encoding') || '')) return c.textContent;
        if (c.nodeType === 1) {
          const r = walk(c);
          if (r !== null) return r;
        }
      }
      return null;
    };
    return walk(el);
  }

  /** TeX 能否原样写成 $…$：与 markdown-html.js 的行内公式规则一致，且不能含未转义的 $ 与换行（审查 H2） */
  function inlineTexOk(tex) {
    if (/[\s\d$]/.test(tex[0] || ' ') || /\s$/.test(tex) || /\n/.test(tex)) return false;
    for (let i = 0; i < tex.length; i++) {
      if (tex[i] === '\\') i++;
      else if (tex[i] === '$') return false;
    }
    return !/(^|[^\\])(\\\\)*\\$/.test(tex); // 以奇数个反斜杠结尾会吃掉闭合的 $
  }

  /** 块级 TeX 中不能有单独一行 $$（会提前结束公式块） */
  const blockTexOk = (tex) => !tex.split('\n').some((l) => l.trim().startsWith('$$') || l.trimEnd().endsWith('$$'));

  function imageMd(el, ctx) {
    const alt = escapeAlt(attr(el, 'alt') || attr(el, 'title') || '');
    let src = (attr(el, 'src') || '').trim();
    if (src.startsWith('//')) src = 'https:' + src;
    ctx.structure = true;
    ctx.imageCount++;
    if (/^https?:/i.test(src)) return `![${alt}](${encodeUrl(src)})`;
    // data:、file: 及无法读取的地址交给调用方保存或计为失败（FR-2603）
    const kind = /^data:image\/(png|jpe?g|gif|webp|bmp);base64,/i.test(src) ? 'data' : /^file:/i.test(src) ? 'file' : 'none';
    ctx.images.push({ kind, src: kind === 'none' ? '' : src, alt: alt.replace(/\\(.)/g, '$1') });
    return placeholder(ctx.images.length - 1);
  }

  function mediaMd(el, ctx) {
    let src = (attr(el, 'src') || '').trim();
    if (!src) {
      const source = kids(el).find((c) => tagOf(c) === 'SOURCE' && attr(c, 'src'));
      if (source) src = attr(source, 'src').trim();
    }
    const text = (el.textContent || '').replace(/[\s\u00a0]+/g, ' ').trim();
    if (/^https?:/i.test(src)) {
      ctx.structure = true;
      ctx.hasText = true;
      return `[${escapeText(text || src)}](${encodeUrl(src)})`;
    }
    if (text) ctx.hasText = true;
    return escapeText(text);
  }

  function inlineOf(node, ctx) {
    if (node.nodeType === 3) {
      const text = (node.nodeValue || '').replace(/[\u0000-\u0008\u000e-\u001f]/g, '').replace(/[\s\u00a0]+/g, ' ');
      if (!isBlank(text)) ctx.hasText = true;
      return escapeText(text);
    }
    if (node.nodeType !== 1) return '';
    const tag = tagOf(node);
    if (SKIP.has(tag) || isHidden(node, ctx)) return '';
    if (tag === 'BR') return BR;
    if (tag === 'IMG') return imageMd(node, ctx);
    if (tag === 'IFRAME' || tag === 'VIDEO' || tag === 'AUDIO') return mediaMd(node, ctx);
    if (hasClass(node, 'katex') || tag === 'MATH') {
      const tex = texOf(node);
      if (tex !== null && tex.trim()) {
        ctx.structure = true;
        ctx.hasText = true;
        return inlineTexOk(tex.trim()) ? `$${tex.trim()}$` : codeSpan(tex.trim());
      }
      if (tag === 'MATH') return escapeText((node.textContent || '').trim());
    }
    if (tag === 'A') return linkOf(node, ctx);

    const f = inlineFormats(node, tag, ctx);
    if (f.code && !ctx.inCode) {
      const text = node.textContent || '';
      if (isBlank(text)) return text ? ' ' : '';
      ctx.structure = true;
      ctx.hasText = true;
      return codeSpan(text);
    }
    const sub = { ...ctx };
    if (f.bold) sub.inBold = true;
    if (f.italic) sub.inItalic = true;
    if (f.strike) sub.inStrike = true;
    if (f.underline) sub.inUnderline = true;
    let out = '';
    for (const c of node.childNodes || []) out += inlineOf(c, sub);
    syncCtx(ctx, sub);
    if (isBlank(out.replace(/\u0001/g, ''))) return out;
    const before = out;
    if (f.sub) out = wrap(out, '<sub>', '</sub>');
    if (f.sup) out = wrap(out, '<sup>', '</sup>');
    if (f.mark) out = wrap(out, OPEN + 'm', CLOSE + 'm');
    if (f.underline && !ctx.inUnderline) out = wrap(out, '<u>', '</u>');
    if (f.strike && !ctx.inStrike) out = wrap(out, OPEN + 's', CLOSE + 's');
    if (f.italic && !ctx.inItalic) out = wrap(out, OPEN + 'i', CLOSE + 'i');
    if (f.bold && !ctx.inBold) out = wrap(out, OPEN + 'b', CLOSE + 'b');
    if (out !== before) ctx.structure = true;
    return out;
  }

  /** 子上下文中累计的结果写回 */
  function syncCtx(ctx, sub) {
    ctx.structure = sub.structure;
    ctx.hasText = sub.hasText;
    ctx.imageCount = sub.imageCount;
  }

  function linkOf(el, ctx) {
    const href = (attr(el, 'href') || '').trim();
    const sub = { ...ctx, inLink: true };
    let text = '';
    for (const c of el.childNodes || []) text += inlineOf(c, sub);
    syncCtx(ctx, sub);
    if (ctx.inLink || !href || !safeHref(href)) return text; // 不允许的协议只保留文字（FR-2605）
    const label = text.replace(/\u0001/g, ' ').trim();
    if (!label) return text;
    ctx.structure = true;
    return `[${label}](${encodeUrl(href)})`;
  }

  // ---------------------------------------------------------------- 块

  const blockMemo = new WeakMap();
  /** 行内元素中含块元素时（如 Google 文档最外层的 <b>），按透明的块容器处理 */
  function hasBlockInside(el) {
    if (blockMemo.has(el)) return blockMemo.get(el);
    let found = false;
    for (const c of el.childNodes || []) {
      if (c.nodeType !== 1) continue;
      const t = tagOf(c);
      if (BLOCK.has(t) || isMathBlock(c) || hasBlockInside(c)) {
        found = true;
        break;
      }
    }
    blockMemo.set(el, found);
    return found;
  }

  const isMathBlock = (el) =>
    hasClass(el, 'katex-display') || hasClass(el, 'math-block') || (tagOf(el) === 'MATH' && attr(el, 'display') === 'block');
  const wordListInfo = (el) => {
    const style = styleOf(el);
    const m = /mso-list\s*:\s*l(\d+)\s+level(\d+)/.exec(style);
    if (m) return { list: m[1], level: Number(m[2]) };
    return /(^|\s)MsoListParagraph/.test(attr(el, 'class') || '') ? { list: '0', level: 1 } : null;
  };

  function isMonoBlock(el) {
    if (tagOf(el) !== 'P' && tagOf(el) !== 'DIV') return false;
    let text = false;
    const walk = (n, mono) => {
      for (const c of n.childNodes || []) {
        if (c.nodeType === 3) {
          if (!isBlank(c.nodeValue || '')) {
            if (!mono) return false;
            text = true;
          }
        } else if (c.nodeType === 1) {
          const t = tagOf(c);
          if (BLOCK.has(t) || t === 'IMG') return false;
          if (!walk(c, mono || MONO.test(styleProp(styleOf(c), 'font-family')))) return false;
        }
      }
      return true;
    };
    return walk(el, MONO.test(styleProp(styleOf(el), 'font-family'))) && text;
  }

  /** 代码块文字：保留换行与缩进；<br> 与块元素之间换行 */
  function codeText(el) {
    let out = '';
    const walk = (n) => {
      for (const c of n.childNodes || []) {
        if (c.nodeType === 3) out += (c.nodeValue || '').replace(/\r\n?/g, '\n').replace(/\u00a0/g, ' ');
        else if (c.nodeType === 1) {
          const t = tagOf(c);
          if (t === 'BR') out += '\n';
          else if (!SKIP.has(t)) {
            const block = BLOCK.has(t);
            if (block && out && !out.endsWith('\n')) out += '\n';
            walk(c);
            if (block && !out.endsWith('\n')) out += '\n';
          }
        }
      }
    };
    walk(el);
    return out.replace(/\n+$/, '');
  }

  function fence(code, lang = '') {
    const longest = Math.max(2, ...(code.match(/`{3,}/g) || []).map((r) => r.length));
    const f = '`'.repeat(longest + 1);
    return `${f}${lang}\n${code}\n${f}`;
  }

  function codeLang(pre) {
    const code = kids(pre).find((c) => tagOf(c) === 'CODE');
    for (const el of [pre, code, pre.parentNode].filter((x) => x && x.nodeType === 1)) {
      const m = /(?:^|\s)(?:language|lang|highlight-source)-([\w#+.-]+)/.exec(attr(el, 'class') || '');
      if (m) return m[1].toLowerCase();
      const d = attr(el, 'data-language') || attr(el, 'data-lang');
      if (d && /^[\w#+.-]+$/.test(d)) return d.toLowerCase();
    }
    return '';
  }

  function finishParagraph(inline) {
    const lines = resolveDelims(inline)
      .replace(/[ \t\n\r\f]+/g, ' ')
      .split(BR)
      .map((l) => l.trim());
    while (lines.length && !lines[0]) lines.shift();
    while (lines.length && !lines[lines.length - 1]) lines.pop();
    if (!lines.length) return '';
    return lines.map(escapeLineStart).join('\\\n');
  }

  const indentLines = (text, width) =>
    text
      .split('\n')
      .map((l, i) => (i === 0 || !l ? l : ' '.repeat(width) + l))
      .join('\n');

  function leadingCheckbox(li) {
    let node = li;
    for (let depth = 0; depth < 4 && node; depth++) {
      const first = kids(node).find((c) => (c.nodeType === 3 ? !isBlank(c.nodeValue || '') : c.nodeType === 1));
      if (!first || first.nodeType !== 1) return null;
      if (tagOf(first) === 'INPUT') return (attr(first, 'type') || '').toLowerCase() === 'checkbox' ? first : null;
      node = first;
    }
    return null;
  }

  function listMd(list, ctx) {
    const ordered = tagOf(list) === 'OL';
    let n = ordered ? parseInt(attr(list, 'start'), 10) : 0;
    if (ordered && !(n >= 0)) n = 1;
    const items = [];
    let lastWidth = 2;
    for (const c of list.childNodes || []) {
      const t = tagOf(c);
      if (t === 'UL' || t === 'OL') {
        // Google 文档等把嵌套列表直接放在 <ul> 下：接在上一项后面
        const nested = listMd(c, ctx);
        if (!nested) continue;
        if (items.length) items[items.length - 1] += '\n' + ' '.repeat(lastWidth) + indentLines(nested, lastWidth);
        else items.push(nested);
        continue;
      }
      if (c.nodeType === 1 && (SKIP.has(t) || isHidden(c, ctx))) continue;
      if (c.nodeType === 3 && isBlank(c.nodeValue || '')) continue;
      const marker = ordered ? `${n++}.` : '-';
      lastWidth = marker.length + 1;
      const box = t === 'LI' ? leadingCheckbox(c) : null;
      const task = box ? (box.hasAttribute('checked') ? '[x] ' : '[ ] ') : '';
      const body = t === 'LI' ? joinBlocks(blocks(c, ctx), '\n') : finishParagraph(inlineOf(c, ctx));
      if (!body && !task) continue;
      items.push(`${marker} ${task}${indentLines(body, lastWidth)}`.trimEnd());
    }
    if (items.length) ctx.structure = true;
    return items.join('\n');
  }

  /** Word 的列表段落（mso-list:lN levelM）还原为嵌套列表（plan 规则表） */
  function wordListMd(run, ctx) {
    const stack = [];
    const lines = [];
    for (const el of run) {
      const { level } = wordListInfo(el);
      const markerEl = findIgnoreSpan(el);
      const markerText = markerEl ? (markerEl.textContent || '').replace(/[\s\u00a0]+/g, '') : '';
      const ordered = /^(\d+|[a-z]{1,4})[.)]$/i.test(markerText);
      while (stack.length && stack[stack.length - 1].level > level) stack.pop();
      let top = stack[stack.length - 1];
      if (!top || top.level < level) {
        const indent = top ? top.indent + top.width : 0;
        top = { level, indent, width: 2, n: 0 };
        stack.push(top);
      }
      top.n++;
      const marker = ordered ? `${top.n}.` : '-';
      top.width = marker.length + 1;
      const body = finishParagraph(inlineOf(el, ctx));
      lines.push(' '.repeat(top.indent) + `${marker} ${indentLines(body, top.indent + top.width)}`.trimEnd());
    }
    ctx.structure = true;
    return lines.join('\n');
  }

  function findIgnoreSpan(el) {
    for (const c of el.childNodes || []) {
      if (c.nodeType !== 1) continue;
      if (/mso-list\s*:\s*ignore/.test(styleOf(c))) return c;
      const r = findIgnoreSpan(c);
      if (r) return r;
    }
    return null;
  }

  function tableMd(table, ctx) {
    const rows = (table.querySelectorAll ? table.querySelectorAll('tr') : []).length;
    const nested = table.querySelectorAll ? table.querySelectorAll('table').length : 0;
    const cells = table.querySelectorAll ? table.querySelectorAll('td').length + table.querySelectorAll('th').length : 0;
    // 排版用的表格（邮件、旧网页）：只有一格或内含表格时，按透明容器处理每个单元格
    if (nested || cells <= 1 || rows === 0) {
      const out = [];
      for (const cell of [...table.querySelectorAll('td'), ...table.querySelectorAll('th')].filter(
        (td) => !nested || !insideOther(td, table),
      )) {
        out.push(...blocks(cell, ctx));
      }
      return out;
    }
    const grid = ctx.pasteTable.gridFromTable(table, ctx.hidden);
    if (!grid) return [];
    const res = ctx.pasteTable.convertGrid(grid.rows, { merged: grid.merged, tableUtils: ctx.tableUtils });
    if (!isBlank(table.textContent || '')) ctx.hasText = true;
    if (res.kind === 'table') {
      ctx.structure = true;
      return [{ md: res.markdown, para: false }];
    }
    if (res.kind === 'too-large') {
      ctx.structure = true;
      return grid.rows.map((r) => ({ md: escapeLineStart(r.filter(Boolean).join(' ')), para: true }));
    }
    return [];
  }

  /** td 是否属于 table 内部更深一层的表格 */
  function insideOther(td, table) {
    for (let p = td.parentNode; p && p !== table; p = p.parentNode) if (tagOf(p) === 'TABLE') return true;
    return false;
  }

  function blockOf(el, ctx) {
    const tag = tagOf(el);
    if (isMathBlock(el)) {
      const tex = texOf(el);
      if (tex !== null && tex.trim()) {
        ctx.structure = true;
        ctx.hasText = true;
        const body = tex.trim();
        return [{ md: blockTexOk(body) ? `$$\n${body}\n$$` : fence(body, 'tex'), para: false }];
      }
    }
    const heading = /^H([1-6])$/.exec(tag) || (attr(el, 'role') === 'heading' && /^[1-6]$/.exec(attr(el, 'aria-level') || ''));
    if (heading) {
      const level = Number(heading[1] || heading[0]);
      const sub = { ...ctx, inHeading: true };
      const text = finishParagraph(inlineOf(el, sub).replace(/\u0001/g, ' '));
      syncCtx(ctx, sub);
      if (!text) return [];
      ctx.structure = true;
      ctx.hasText = true;
      return [{ md: `${'#'.repeat(level)} ${text.replace(/^\\(#)/, '$1')}`, para: false }];
    }
    if (tag === 'UL' || tag === 'OL') {
      const md = listMd(el, ctx);
      return md ? [{ md, para: false }] : [];
    }
    if (tag === 'LI') {
      const md = listMd({ tagName: 'UL', childNodes: [el], getAttribute: () => null }, ctx);
      return md ? [{ md, para: false }] : [];
    }
    if (tag === 'BLOCKQUOTE') {
      const inner = joinBlocks(blocks(el, ctx), '\n\n');
      if (!inner) return [];
      ctx.structure = true;
      return [
        {
          md: inner
            .split('\n')
            .map((l) => (l ? `> ${l}` : '>'))
            .join('\n'),
          para: false,
        },
      ];
    }
    if (tag === 'PRE') {
      const code = codeText(el);
      if (isBlank(code)) return [];
      ctx.structure = true;
      ctx.hasText = true;
      return [{ md: fence(code, codeLang(el)), para: false }];
    }
    if (tag === 'HR') {
      ctx.structure = true;
      return [{ md: '---', para: false }];
    }
    if (tag === 'TABLE') return tableMd(el, ctx);
    return blocks(el, ctx);
  }

  /** 子节点 → 块列表 [{ md, para }]；连续的行内内容组成段落 */
  function blocks(parent, ctx) {
    const out = [];
    let inline = '';
    const flush = () => {
      const md = finishParagraph(inline);
      if (md) out.push({ md, para: true });
      inline = '';
    };
    const children = parent.childNodes || [];
    for (let i = 0; i < children.length; i++) {
      const node = children[i];
      if (node.nodeType !== 1) {
        inline += inlineOf(node, ctx);
        continue;
      }
      const tag = tagOf(node);
      if (SKIP.has(tag) || isHidden(node, ctx)) continue;
      if (wordListInfo(node)) {
        const run = [node];
        let j = i + 1;
        for (; j < children.length; j++) {
          const c = children[j];
          if (c.nodeType === 3 && isBlank(c.nodeValue || '')) continue;
          if (c.nodeType === 1 && wordListInfo(c)) run.push(c);
          else break;
        }
        flush();
        out.push({ md: wordListMd(run, ctx), para: false });
        i = j - 1;
        continue;
      }
      if (isMonoBlock(node)) {
        const lines = [codeText(node)];
        let j = i + 1;
        for (; j < children.length; j++) {
          const c = children[j];
          if (c.nodeType === 3 && isBlank(c.nodeValue || '')) continue;
          if (c.nodeType === 1 && isMonoBlock(c)) lines.push(codeText(c));
          else break;
        }
        flush();
        ctx.structure = true;
        ctx.hasText = true;
        out.push({ md: fence(lines.join('\n')), para: false });
        i = j - 1;
        continue;
      }
      if (BLOCK.has(tag) || isMathBlock(node) || (!['A'].includes(tag) && hasBlockInside(node))) {
        flush();
        out.push(...blockOf(node, ctx));
      } else {
        inline += inlineOf(node, ctx);
      }
    }
    flush();
    return out;
  }

  /** 列表块的种类：无序（-）或有序（1.）；同种列表相邻时 Markdown 会把它们合成一个 */
  const listKind = (b) => (b.para ? null : (/^ *(-|\d+\.) /.exec(b.md) || [])[1]?.replace(/\d+/, '1') || null);

  /** 段落之间至少空一行（列表项中的多个段落）；相邻的同种列表之间插入空注释隔开（审查 L6） */
  function joinBlocks(list, sep) {
    let out = '';
    let prev = null;
    for (const b of list) {
      if (!b.md) continue;
      if (prev) {
        const kind = listKind(b);
        if (kind && kind === listKind(prev)) out += '\n\n<!-- -->\n\n';
        else out += prev.para && b.para ? '\n\n' : sep;
      }
      out += b.md;
      prev = b;
    }
    return out;
  }

  /** 去掉行尾空白（代码块内除外）、多余空行 */
  function tidy(md) {
    let inFence = null;
    return md
      .split('\n')
      .map((line) => {
        const m = /^\s*(`{3,}|~{3,})/.exec(line);
        if (m) {
          if (!inFence) inFence = m[1];
          else if (m[1].startsWith(inFence[0]) && m[1].length >= inFence.length) inFence = null;
          return line.trimEnd();
        }
        return inFence ? line : line.trimEnd();
      })
      .join('\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  }

  // ---------------------------------------------------------------- 判定

  /** 有意义的内容（忽略空白文字、样式、meta）只有一个顶层表格：交给 specs/020 的表格粘贴 */
  function isTableOnly(body) {
    let tables = 0;
    let other = false;
    const walk = (n) => {
      for (const c of n.childNodes || []) {
        if (other) return;
        if (c.nodeType === 3) {
          if (!isBlank(c.nodeValue || '')) other = true;
        } else if (c.nodeType === 1) {
          const t = tagOf(c);
          if (t === 'TABLE') tables++;
          else if (t === 'IMG') other = true;
          else if (!SKIP.has(t)) walk(c);
        }
      }
    };
    walk(body);
    return tables === 1 && !other;
  }

  /** 来自代码编辑器、IDE 的内容：最外层只有一个保留空白的容器（VS Code 的 white-space:pre、JetBrains 的 <pre>） */
  function isPreformattedRoot(body) {
    let node = body;
    for (let depth = 0; depth < 6; depth++) {
      const list = kids(node).filter((c) => (c.nodeType === 3 && !isBlank(c.nodeValue || '')) || (c.nodeType === 1 && !SKIP.has(tagOf(c))));
      if (list.length !== 1 || list[0].nodeType !== 1) return false;
      node = list[0];
      // 网页中带语言名的代码块仍写为代码块；IDE 复制出的 <pre> 没有语言名
      if (tagOf(node) === 'PRE') return !codeLang(node);
      if (/white-space\s*:\s*pre/.test(styleOf(node))) return true;
    }
    return false;
  }

  /**
   * 剪贴板 HTML → Markdown。
   * 返回 { kind: 'markdown' | 'image-only' | 'plain' | 'table-only' | 'too-large', markdown?, images?, inline? }
   *  - plain：没有任何 Markdown 结构（或来自代码编辑器），应粘贴 text/plain（FR-2602）
   *  - image-only：只有图片没有文字；剪贴板另有图片文件时交给粘贴图片流程（specs/011）
   *  - images：[{ kind: 'data'|'file'|'none', src, alt }]，markdown 中以占位符出现，由 fillImages 替换
   *  - inline：结果只是一个段落，可插入到行内
   */
  function convert(html, opts = {}) {
    if (!html || !html.trim()) return { kind: 'plain' };
    if (html.length > MAX_HTML) return { kind: 'too-large' };
    // Inkmark“复制为富文本”生成的内容：剪贴板中的纯文本就是原 Markdown，不再二次转换（审查 L1）
    if (/<[^>]*\sdata-inkmark[\s=>]/i.test(html)) return { kind: 'plain' };
    const parse = opts.parseHtml || ((h) => new DOMParser().parseFromString(h, 'text/html'));
    const pasteTable = opts.pasteTable || root.PasteTable;
    const doc = parse(html);
    const body = doc.body || doc;
    if (isTableOnly(body)) return { kind: 'table-only' };
    if (isPreformattedRoot(body)) return { kind: 'plain' };
    const ctx = {
      images: [],
      imageCount: 0,
      structure: false,
      hasText: false,
      hidden: pasteTable.hiddenClassesFromDoc(doc),
      pasteTable,
      tableUtils: opts.tableUtils || root.TableUtils,
    };
    const list = blocks(body, ctx);
    const markdown = tidy(joinBlocks(list, '\n\n'));
    if (!ctx.structure || !markdown) return { kind: 'plain' };
    if (markdown.split('\n').length > MAX_LINES) return { kind: 'too-large' };
    const kind = ctx.imageCount && !ctx.hasText ? 'image-only' : 'markdown';
    return { kind, markdown, images: ctx.images, inline: list.length === 1 && list[0].para };
  }

  /** 用保存后的地址替换图片占位符；urls[i] 为 null 的图片删去，留下的空行一并清理 */
  function fillImages(markdown, images, urls) {
    return tidy(
      markdown.replace(PLACEHOLDER_RE, (_m, i) => {
        const url = urls[Number(i)];
        return url ? `![${escapeAlt(images[Number(i)].alt || '')}](${encodeUrl(url)})` : '';
      }),
    );
  }

  const api = { MAX_HTML, MAX_LINES, convert, fillImages, escapeText };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.HtmlToMd = api;
})(this);
