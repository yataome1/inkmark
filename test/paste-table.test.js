// 从电子表格粘贴转 Markdown 表格与单元格 <br> 安全渲染测试（specs/020 FR-2001..2007）
const test = require('node:test');
const assert = require('node:assert/strict');
const MarkdownIt = require('markdown-it');
const TableUtils = require('../src/table-utils');
const PasteTable = require('../src/paste-table');
const MarkdownHtml = require('../src/markdown-html');

const { parseHtml } = require('./helpers/dom');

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

test('parseGrid: 识别 Inkmark 表格、TSV 多格与单格过滤（specs/028 FR-2803/2804）', () => {
  const md = '| A | B |\n| --- | --- |\n| 1 | 2 |';
  const html = '<table data-inkmark="table" data-inkmark-header="1"><thead><tr><th>A</th><th>B</th></tr></thead></table>';
  const r1 = PasteTable.parseGrid(html, md, { tableUtils: TableUtils });
  assert.equal(r1.kind, 'grid');
  assert.equal(r1.fromInkmark, true);
  assert.equal(r1.hasHeader, true);
  assert.deepEqual(r1.rows, [
    ['A', 'B'],
    ['1', '2'],
  ]);

  const r2 = PasteTable.parseGrid('', 'a\tb\nc\td');
  assert.equal(r2.kind, 'grid');
  assert.equal(r2.fromInkmark, false);
  assert.deepEqual(r2.rows, [
    ['a', 'b'],
    ['c', 'd'],
  ]);

  assert.equal(PasteTable.parseGrid('', 'hello').kind, 'none');
  assert.equal(PasteTable.parseGrid('', 'only\t').kind, 'single');
});
