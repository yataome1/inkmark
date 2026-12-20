// 轻量 HTML → DOM 解析器（仅用于 Node 单元测试，浏览器中直接用原生 DOMParser，specs/020、026）。
// 只实现转换器用到的接口：nodeType、tagName、childNodes、children、nodeValue、textContent、
// getAttribute、hasAttribute、querySelector(All)（仅标签名）、body。
'use strict';

const VOID_TAGS = new Set(['AREA', 'BASE', 'BR', 'COL', 'EMBED', 'HR', 'IMG', 'INPUT', 'LINK', 'META', 'SOURCE', 'TRACK', 'WBR']);
const RAW_TEXT = new Set(['SCRIPT', 'STYLE', 'TEXTAREA', 'TITLE']);
// 遇到这些开始标签时，自动闭合同名的未闭合元素（足够应付剪贴板 HTML 中省略的 </p>、</li>）
const AUTO_CLOSE = { P: ['P'], LI: ['LI'], TR: ['TR', 'TD', 'TH'], TD: ['TD', 'TH'], TH: ['TD', 'TH'], OPTION: ['OPTION'] };

const NAMED = { nbsp: '\u00a0', amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", copy: '©', hellip: '…', mdash: '—', ndash: '–' };

function decodeEntities(s) {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
    if (e[0] === '#') {
      const code = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : m;
    }
    return NAMED[e.toLowerCase()] ?? m;
  });
}

/** 与浏览器的 NodeList / HTMLCollection 一样只能按下标与迭代访问，没有数组方法：测试能发现误用 */
function nodeList(arr) {
  const list = { length: arr.length, item: (i) => arr[i] ?? null, [Symbol.iterator]: () => arr[Symbol.iterator]() };
  arr.forEach((n, i) => (list[i] = n));
  return list;
}

function makeElement(tagName, attrs = {}) {
  const kids = [];
  return {
    nodeType: 1,
    tagName: tagName.toUpperCase(),
    attrs,
    kids,
    parentNode: null,
    get childNodes() {
      return nodeList(kids);
    },
    get children() {
      return nodeList(kids.filter((n) => n.nodeType === 1));
    },
    get textContent() {
      return kids.map((n) => (n.nodeType === 3 ? n.nodeValue : n.nodeType === 1 ? n.textContent : '')).join('');
    },
    get body() {
      return this.querySelector('body') || this;
    },
    getAttribute(name) {
      const k = name.toLowerCase();
      return Object.prototype.hasOwnProperty.call(this.attrs, k) ? this.attrs[k] : null;
    },
    hasAttribute(name) {
      return Object.prototype.hasOwnProperty.call(this.attrs, name.toLowerCase());
    },
    querySelector(sel) {
      return this.querySelectorAll(sel)[0] || null;
    },
    querySelectorAll(sel) {
      const want = sel.toUpperCase();
      const out = [];
      const walk = (node) => {
        for (const c of node.children) {
          if (c.tagName === want) out.push(c);
          walk(c);
        }
      };
      walk(this);
      return out; // 浏览器返回 NodeList；调用方只迭代
    },
  };
}

function parseAttrs(raw) {
  const attrs = {};
  for (const m of raw.matchAll(/([A-Za-z_:][-A-Za-z0-9_:.]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g)) {
    const k = m[1].toLowerCase();
    if (!(k in attrs)) attrs[k] = decodeEntities(m[2] ?? m[3] ?? m[4] ?? '');
  }
  return attrs;
}

function parseHtml(html) {
  const doc = makeElement('#document');
  const stack = [doc];
  const top = () => stack[stack.length - 1];
  const append = (node) => {
    node.parentNode = top();
    top().kids.push(node);
  };
  const tokenRe =
    /<!--[\s\S]*?-->|<![^>]*>|<\?[^>]*>|<\/([A-Za-z][\w:-]*)\s*>|<([A-Za-z][\w:-]*)((?:"[^"]*"|'[^']*'|[^'">])*?)(\/?)>|([^<]+)|</g;
  let m;
  while ((m = tokenRe.exec(html))) {
    const [tok, closeTag, openTag, attrStr, selfClose, text] = m;
    if (closeTag) {
      const upper = closeTag.toUpperCase();
      for (let i = stack.length - 1; i > 0; i--) {
        if (stack[i].tagName === upper) {
          stack.length = i;
          break;
        }
      }
    } else if (openTag) {
      const el = makeElement(openTag, parseAttrs(attrStr || ''));
      const closes = AUTO_CLOSE[el.tagName];
      if (closes) {
        for (let i = stack.length - 1; i > 0; i--) {
          const t = stack[i].tagName;
          if (closes.includes(t)) {
            stack.length = i;
            break;
          }
          if (['UL', 'OL', 'TABLE', 'TBODY', 'THEAD', 'DIV', 'BLOCKQUOTE', 'BODY'].includes(t)) break;
        }
      }
      append(el);
      if (RAW_TEXT.has(el.tagName) && !selfClose) {
        const end = html.toLowerCase().indexOf(`</${el.tagName.toLowerCase()}`, tokenRe.lastIndex);
        const stop = end === -1 ? html.length : end;
        const raw = html.slice(tokenRe.lastIndex, stop);
        if (raw)
          el.kids.push({
            nodeType: 3,
            nodeValue: el.tagName === 'TEXTAREA' || el.tagName === 'TITLE' ? decodeEntities(raw) : raw,
            parentNode: el,
          });
        tokenRe.lastIndex = stop;
      } else if (!selfClose && !VOID_TAGS.has(el.tagName)) {
        stack.push(el);
      }
    } else if (text !== undefined) {
      append({ nodeType: 3, nodeValue: decodeEntities(text) });
    } else if (tok === '<') {
      append({ nodeType: 3, nodeValue: '<' });
    }
    // 注释、<!DOCTYPE>、<![if …]>、<?xml …?>：与浏览器一样不产生元素
  }
  return doc;
}

module.exports = { parseHtml, decodeEntities };
