const test = require('node:test');
const assert = require('node:assert/strict');
const MarkdownIt = require('markdown-it');
const footnote = require('markdown-it-footnote');
const mark = require('markdown-it-mark');
const taskLists = require('markdown-it-task-lists');
const { create, validateLink } = require('../src/markdown-html');
const { frontMatter } = require('../src/text-utils');
const { SAMPLES } = require('./slug.test');

const render = create({
  MarkdownIt: MarkdownIt.default || MarkdownIt,
  footnote: footnote.default || footnote,
  mark: mark.default || mark,
  taskLists: taskLists.default || taskLists,
  renderMath: (s, display) => `<math data-display="${display}">${s}</math>`,
  highlight: (code, lang) => (lang === 'js' ? `<b>${code}</b>` : null),
  frontMatter,
});

test('脚注、高亮、任务列表', () => {
  const html = render('==亮== 文[^1]\n\n- [x] 项\n\n[^1]: 注');
  assert.match(html, /<mark>亮<\/mark>/);
  assert.match(html, /footnote-ref/);
  assert.match(html, /task-list-item/);
  assert.match(html, /checked/);
});

test('行内公式：价格不是公式', () => {
  assert.match(render('$a^2$'), /<math data-display="false">a\^2<\/math>/);
  assert.doesNotMatch(render('花了 $5 和 $6'), /<math/);
});

test('块公式：多行与单行', () => {
  assert.match(render('$$\nx\ny\n$$\n\n后'), /<math data-display="true">x\ny<\/math>/);
  assert.match(render('$$x$$'), /<math data-display="true">x<\/math>/);
});

test('代码高亮；未知语言转义', () => {
  assert.match(render('```js\na\n```'), /<pre class="hljs"><code><b>a\n<\/b>/);
  assert.match(render('```zz\n<a>\n```'), /&lt;a&gt;/);
});

test('Mermaid 输出待渲染占位', () => {
  assert.match(render('```mermaid\ngraph LR\nA-->B\n```'), /<div class="language-mermaid">graph LR\nA--&gt;B\n<\/div>/);
});

test('[TOC] 由标题生成并可跳转', () => {
  const html = render('# 一\n\n[TOC]\n\n## 二');
  assert.match(html, /<h1 id="一">/);
  assert.match(html, /<ul class="toc">.*href="#二">二<\/a>/);
  assert.doesNotMatch(html, /\[TOC\]/);
});

test('源码换行显示为换行', () => {
  assert.match(render('a\nb'), /a<br>\s*b/);
});

test('validateLink: 允许本地 file: 图片，拒绝脚本协议（specs/011）', () => {
  assert.equal(validateLink('file:///C:/Users/a/AppData/Local/inkmark-images/x.png'), true);
  assert.equal(validateLink('assets/x.png'), true);
  assert.equal(validateLink('javascript:alert(1)'), false);
  assert.equal(validateLink(' VBScript:x'), false);
  assert.equal(validateLink('data:text/html;base64,xx'), false);
  assert.equal(validateLink('data:image/png;base64,xx'), true);
});

// ---------------------------------------------------------------- specs/023

test('Front Matter 不出现在导出中；文档中间的 --- 仍为分隔线（FR-2301）', () => {
  const html = render('---\ntitle: 秘密\ntags: [a]\n---\n\n# 正文\n\n---\n\n尾');
  assert.doesNotMatch(html, /秘密|tags/);
  assert.match(html, /^<h1 id="正文">正文<\/h1>/);
  assert.match(html, /<hr>/);
  assert.match(render('+++\ntitle = "x"\n+++\n正文'), /^<p>正文<\/p>/);
  assert.match(render('---\na: 1\n\n正文'), /^<hr>/); // 无结束行：与现状一致
  assert.match(render('> ---\n> a\n> ---'), /<blockquote>/);
});

test('提示块：5 种类型的 class 与中文标题（FR-2303）', () => {
  const titles = { note: '注意', tip: '提示', important: '重要', warning: '警告', caution: '当心' };
  for (const [type, title] of Object.entries(titles)) {
    const html = render(`> [!${type.toUpperCase()}]\n> 内容`);
    assert.match(html, new RegExp(`<blockquote class="markdown-alert markdown-alert-${type}">`));
    assert.match(html, new RegExp(`<p class="markdown-alert-title"><svg[^]*</svg>${title}</p>`));
    assert.match(html, /<p>内容<\/p>/);
    assert.doesNotMatch(html, /\[!/);
  }
  assert.match(render('> [!note]\n> 小写'), /markdown-alert-note/);
});

test('提示块：未知类型、标记后有文字时按普通引用；嵌套在列表中也识别', () => {
  assert.match(render('> [!FOO]\n> x'), /<blockquote>\n<p>\[!FOO\]/);
  assert.match(render('> [!NOTE] 有文字\n> x'), /<blockquote>\n<p>\[!NOTE\] 有文字/);
  assert.match(render('- 项\n\n  > [!TIP]\n  > 列表中'), /<li>[^]*markdown-alert-tip[^]*列表中/);
  const html = render('> [!WARNING]\n> 第一段\n>\n> 第二段');
  assert.match(html, /<p>第一段<\/p>\n<p>第二段<\/p>/);
  assert.match(render('> [!CAUTION]'), /markdown-alert-caution">\n<p class="markdown-alert-title">[^]*当心<\/p>\n<\/blockquote>/);
});

test('[TOC] 目录文字转义（NFR-2302）', () => {
  assert.match(render('# a & "q"\n\n[TOC]'), /<a href="#a--q">a &amp; &quot;q&quot;<\/a>/);
});

test('标题锚点：重复标题加 -1、-2，[TOC] 与 id 一致（FR-2305）', () => {
  const html = render('# FAQ\n## FAQ\n### FAQ\n\n[TOC]');
  assert.match(html, /<h1 id="faq">[^]*<h2 id="faq-1">[^]*<h3 id="faq-2">/);
  assert.match(html, /href="#faq">[^]*href="#faq-1">[^]*href="#faq-2">/);
});

test('headings(): 与导出同一规则，行号为全文行号（含 Front Matter）', () => {
  assert.deepEqual(render.headings('---\na: 1\n---\n# `代码` **粗**\n\n标题\n---\n## [链](x) ![图](y.png)'), [
    { level: 1, text: '代码 粗', slug: '代码-粗', line: 3 },
    { level: 2, text: '标题', slug: '标题', line: 5 },
    { level: 2, text: '链 ', slug: '链-', line: 7 },
  ]);
});

test('headings(): slug 样例的 Markdown 源码与纯文本、锚点一致（SC-003）', () => {
  const list = render.headings(SAMPLES.map(([md]) => `## ${md}`).join('\n\n'));
  assert.deepEqual(
    list.map((h) => [h.text, h.slug]),
    SAMPLES.map(([, text, slug]) => [text, slug]),
  );
});

test('导出不改动原文（NFR-2301）', () => {
  const md = '---\ntitle: a\n---\n> [!NOTE]\n> x\n# H';
  const copy = md.slice();
  render(md);
  render.headings(md);
  assert.equal(md, copy);
});
