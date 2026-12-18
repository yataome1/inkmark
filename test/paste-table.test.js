// 从电子表格粘贴转 Markdown 表格与单元格 <br> 安全渲染测试（specs/020 FR-2001..2007）
const test = require('node:test');
const assert = require('node:assert/strict');
const MarkdownIt = require('markdown-it');
const TableUtils = require('../src/table-utils');
const PasteTable = require('../src/paste-table');
const MarkdownHtml = require('../src/markdown-html');

// 轻量 HTML → DOM 解析器（仅用于 Node 单元测试，浏览器中直接用原生 DOMParser）
const VOID_TAGS = new Set(['BR', 'COL', 'IMG', 'HR', 'INPUT', 'META', 'LINK']);

function decodeEntities(s) {
  return s
    .replace(/&nbsp;/gi, '\u00a0')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'");
}

function makeElement(tagName, attrs = {}) {
  const el = {
    nodeType: 1,
    tagName: tagName.toUpperCase(),
    attrs,
    childNodes: [],
    get children() {
      return this.childNodes.filter((n) => n.nodeType === 1);
    },
    get textContent() {
      return this.childNodes.map((n) => (n.nodeType === 3 ? n.nodeValue : n.textContent)).join('');
    },
    getAttribute(name) {
      return Object.prototype.hasOwnProperty.call(this.attrs, name.toLowerCase()) ? this.attrs[name.toLowerCase()] : null;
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
      return out;
    },
  };
  return el;
}

function parseAttrs(raw) {
  const attrs = {};
  for (const m of raw.matchAll(/([A-Za-z0-9_:-]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g)) {
    attrs[m[1].toLowerCase()] = m[2] ?? m[3] ?? m[4] ?? '';
  }
  return attrs;
}

function parseHtml(html) {
  const doc = makeElement('DOCUMENT');
  const stack = [doc];
  const tokenRe = /<!--[\s\S]*?-->|<\/([A-Za-z0-9]+)\s*>|<([A-Za-z0-9]+)([^>]*?)(\/?)>|([^<]+)/g;
  for (const m of html.matchAll(tokenRe)) {
    const [, closeTag, openTag, attrStr, selfClose, text] = m;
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
      stack[stack.length - 1].childNodes.push(el);
      if (!selfClose && !VOID_TAGS.has(el.tagName)) stack.push(el);
    } else if (text) {
      stack[stack.length - 1].childNodes.push({ nodeType: 3, nodeValue: decodeEntities(text) });
    }
  }
  return doc;
}

const fromHtml = (html) => PasteTable.fromHtml(html, { parseHtml, tableUtils: TableUtils });

test('M×N 常规表格（含中文、数字格式、公式显示值）转为对齐 GFM 表格且统一默认对齐', () => {
  const html = `
    <table>
      <tr><th style="text-align:center">项目</th><th style="text-align:right">金额</th><th>占比</th></tr>
      <tr><td>办公用品</td><td x:num="1234.5" x:fmla="=SUM(B2:B3)">¥1,234.50</td><td>12.5%</td></tr>
      <tr><td>差旅费</td><td>#DIV/0!</td><td>0%</td></tr>
    </table>`;
  const res = fromHtml(html);
  assert.equal(res.kind, 'table');
  assert.equal(res.merged, false);
  const lines = res.markdown.split('\n');
  assert.equal(lines.length, 4);
  // 分隔行不含冒号，统一默认对齐（FR-2002）
  assert.doesNotMatch(lines[1], /:/);
  assert.match(lines[2], /办公用品.*¥1,234\.50.*12\.5%/);
  assert.match(lines[3], /差旅费.*#DIV\/0!.*0%/);
});

test('N×1 单列多行默认转为 1 列表格（FR-2001）', () => {
  const html = '<table><tr><td>标题</td></tr><tr><td>第一项</td></tr><tr><td>第二项</td></tr></table>';
  const res = fromHtml(html);
  assert.equal(res.kind, 'table');
  assert.equal(res.rows, 3);
  assert.equal(res.cols, 1);
  assert.equal(res.markdown.split('\n').length, 4);
});

test('1×N 单行多列自动补 1 行空数据行（FR-2002）', () => {
  const html = '<table><tr><td>姓名</td><td>年龄</td><td>城市</td></tr></table>';
  const res = fromHtml(html);
  assert.equal(res.kind, 'table');
  assert.equal(res.rows, 1);
  assert.equal(res.cols, 3);
  const lines = res.markdown.split('\n');
  assert.equal(lines.length, 3);
  assert.match(lines[2], /^\|\s+\|\s+\|\s+\|$/);
});

test('1×1 单个单元格（含单个合并单元格）不转表格（FR-2001、FR-2004）', () => {
  assert.equal(fromHtml('<table><tr><td>单个值</td></tr></table>').kind, 'single');
  assert.equal(fromHtml('<table><tr><td colspan="2" rowspan="2">合并单格</td></tr><tr></tr></table>').kind, 'single');
});

test('合并单元格按 colspan/rowspan 展开：值留左上角，其余留空并标记 merged（FR-2004）', () => {
  const html = `
    <table>
      <tr><td colspan="2">汇总</td><td>备注</td></tr>
      <tr><td rowspan="2">华东</td><td>上海</td><td>A</td></tr>
      <tr><td>杭州</td><td>B</td></tr>
    </table>`;
  const res = fromHtml(html);
  assert.equal(res.kind, 'table');
  assert.equal(res.merged, true);
  const parsed = TableUtils.parseTable(res.markdown);
  assert.deepEqual(parsed.rows, [
    ['汇总', '', '备注'],
    ['华东', '上海', 'A'],
    ['', '杭州', 'B'],
  ]);
});

test('单元格内换行、超链接、管道符转义与跳过图片（FR-2003、FR-2005）', () => {
  const html = `
    <table>
      <tr><td>名称</td><td>详情</td></tr>
      <tr>
        <td>第一行<br>第二行</td>
        <td><a href="https://example.com/a|b)">官网</a> | <a href="javascript:alert(1)">危险</a><img src="file:///x.png"></td>
      </tr>
    </table>`;
  const res = fromHtml(html);
  assert.equal(res.kind, 'table');
  const parsed = TableUtils.parseTable(res.markdown);
  assert.equal(parsed.rows[1][0], '第一行<br>第二行');
  assert.equal(parsed.rows[1][1], '[官网](https://example.com/a%7Cb%29) \\| 危险');
});

test('忽略筛选隐藏行、隐藏列与 <style> 隐藏类，并裁剪首尾空行列（FR-2006）', () => {
  const html = `
    <style>.hid { display: none; }</style>
    <table>
      <colgroup><col><col style="display:none"><col></colgroup>
      <tr><td></td><td></td><td></td><td></td></tr>
      <tr><td>A</td><td>隐藏列1</td><td>B</td><td></td></tr>
      <tr style="display:none"><td>隐藏行</td><td>x</td><td>y</td><td></td></tr>
      <tr class="hid"><td>隐藏类行</td><td>x</td><td>y</td><td></td></tr>
      <tr><td>1</td><td>隐藏列2</td><td>2</td><td></td></tr>
      <tr><td></td><td></td><td></td><td></td></tr>
    </table>`;
  const res = fromHtml(html);
  assert.equal(res.kind, 'table');
  const parsed = TableUtils.parseTable(res.markdown);
  assert.deepEqual(parsed.rows, [
    ['A', 'B'],
    ['1', '2'],
  ]);
});

test('超过 500 行或 50 列返回 too-large（FR-2007）', () => {
  const manyRows = Array.from({ length: 501 }, (_, i) => [`r${i}`, 'v']);
  assert.equal(PasteTable.convertGrid(manyRows, { tableUtils: TableUtils }).kind, 'too-large');
  const manyCols = [Array.from({ length: 51 }, (_, i) => `c${i}`), Array.from({ length: 51 }, () => '1')];
  assert.equal(PasteTable.convertGrid(manyCols, { tableUtils: TableUtils }).kind, 'too-large');
});

test('brInlineRule 在 html:false 下仅放行 <br>，阻止其他 HTML 且不影响行内代码（FR-2005）', () => {
  const md = new MarkdownIt({ html: false, linkify: false });
  md.inline.ruler.after('backticks', 'table_br', MarkdownHtml.brInlineRule);

  assert.equal(md.renderInline('第一行<br>第二行<br/>第三行<BR />第四行'), '第一行<br>\n第二行<br>\n第三行<br>\n第四行');
  assert.equal(md.renderInline('`<br>`'), '<code>&lt;br&gt;</code>');
  assert.equal(md.renderInline('<script>alert(1)</script>'), '&lt;script&gt;alert(1)&lt;/script&gt;');
  assert.equal(md.renderInline('<br onclick="x">'), '&lt;br onclick=&quot;x&quot;&gt;');
});
