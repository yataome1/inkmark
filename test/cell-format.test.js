// 表格单元格文本格式切换、清除格式与 <u> 安全白名单渲染测试（specs/021 FR-2102、FR-2105）
const test = require('node:test');
const assert = require('node:assert/strict');
const MarkdownIt = require('markdown-it');
const CellFormat = require('../src/cell-format');
const MarkdownHtml = require('../src/markdown-html');

test('toggleWrap: 选区包裹与再次切换取消（外层/内层选区均支持）', () => {
  const wrapped = CellFormat.applyFormat('hello world', 6, 11, 'bold');
  assert.deepEqual(wrapped, { text: 'hello **world**', from: 8, to: 13 });
  assert.equal(CellFormat.isActive(wrapped.text, wrapped.from, wrapped.to, 'bold'), true);

  // 光标在内部选区（world）取消加粗
  const unwrapped = CellFormat.applyFormat(wrapped.text, wrapped.from, wrapped.to, 'bold');
  assert.deepEqual(unwrapped, { text: 'hello world', from: 6, to: 11 });

  // 选中包含标记本身（**world**）同样支持取消
  assert.equal(CellFormat.isActive('hello **world**', 6, 15, 'bold'), true);
  assert.deepEqual(CellFormat.applyFormat('hello **world**', 6, 15, 'bold'), { text: 'hello world', from: 6, to: 11 });
});

test('italic 与 bold 互不误判，支持下划线、删除线、高亮、代码、公式与超链接', () => {
  assert.equal(CellFormat.isActive('**abc**', 2, 5, 'italic'), false);
  assert.deepEqual(CellFormat.applyFormat('**abc**', 2, 5, 'italic'), { text: '***abc***', from: 3, to: 6 });

  assert.deepEqual(CellFormat.applyFormat('abc', 0, 3, 'underline'), { text: '<u>abc</u>', from: 3, to: 6 });
  assert.deepEqual(CellFormat.applyFormat('abc', 0, 3, 'strike'), { text: '~~abc~~', from: 2, to: 5 });
  assert.deepEqual(CellFormat.applyFormat('abc', 0, 3, 'highlight'), { text: '==abc==', from: 2, to: 5 });
  assert.deepEqual(CellFormat.applyFormat('abc', 0, 3, 'inline-code'), { text: '`abc`', from: 1, to: 4 });
  assert.deepEqual(CellFormat.applyFormat('x+1', 0, 3, 'math'), { text: '$x+1$', from: 1, to: 4 });

  // 超链接：有选区时放入方括号、光标移到圆括号内；无选区时插入 []() 光标在方括号内
  assert.deepEqual(CellFormat.applyFormat('官网', 0, 2, 'link'), { text: '[官网]()', from: 5, to: 5 });
  assert.deepEqual(CellFormat.applyFormat('abc', 1, 1, 'link'), { text: 'a[]()bc', from: 2, to: 2 });
});

test('无选区时插入成对空标记并将光标置于中间', () => {
  assert.deepEqual(CellFormat.applyFormat('ab', 1, 1, 'bold'), { text: 'a****b', from: 3, to: 3 });
  assert.deepEqual(CellFormat.applyFormat('ab', 1, 1, 'underline'), { text: 'a<u></u>b', from: 4, to: 4 });
});

test('clearFormat: 清除行内格式同时保留 <br> 与转义竖线 \\|', () => {
  const src = '**加粗**与==高亮==<br><u>下划线</u>和[链接](https://a.com) \\| `code`';
  const all = CellFormat.applyFormat(src, 0, 0, 'clear');
  assert.equal(all.text, '加粗与高亮<br>下划线和链接 \\| code');

  // 有选区时只清除选区部分
  const part = CellFormat.applyFormat('**甲** 和 ~~乙~~', 0, 5, 'clear');
  assert.equal(part.text, '甲 和 ~~乙~~');
});

test('uInlineRule 在 html:false 下仅放行无属性 <u>/</u>，不影响行内代码且阻止危险属性（FR-2105）', () => {
  const md = new MarkdownIt({ html: false, linkify: false });
  md.inline.ruler.after('backticks', 'table_br', MarkdownHtml.brInlineRule);
  md.inline.ruler.after('table_br', 'table_u', MarkdownHtml.uInlineRule);

  assert.equal(md.renderInline('<u>下划线</u>'), '<u>下划线</u>');
  assert.equal(md.renderInline('<u>**加粗下划线**</u>'), '<u><strong>加粗下划线</strong></u>');
  assert.equal(md.renderInline('`<u>code</u>`'), '<code>&lt;u&gt;code&lt;/u&gt;</code>');
  assert.equal(md.renderInline('<u onclick="alert(1)">x</u>'), '&lt;u onclick=&quot;alert(1)&quot;&gt;x&lt;/u&gt;');
  assert.equal(md.renderInline('<script>x</script>'), '&lt;script&gt;x&lt;/script&gt;');
});
