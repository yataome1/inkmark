// 复制为富文本：内联样式与图片上限（specs/026 FR-2607、边界情况）
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { styleFor, planImages, IMAGE_MAX, IMAGES_TOTAL } = require('../src/rich-copy');

test('常用元素都有内联样式，取设计系统浅色值（US2-7）', () => {
  for (const tag of [
    'h1',
    'h2',
    'h3',
    'h4',
    'h5',
    'h6',
    'p',
    'ul',
    'ol',
    'li',
    'blockquote',
    'pre',
    'code',
    'table',
    'th',
    'td',
    'a',
    'hr',
    'img',
    'mark',
  ]) {
    assert.ok(styleFor({ tag }), tag);
  }
  assert.match(styleFor({ tag: 'a' }), /#4a7dff/);
  assert.match(styleFor({ tag: 'pre' }), /background:#f3f4f6/);
  assert.match(styleFor({ tag: 'mark' }), /#fff3a3/);
  // 深色主题的值不出现
  const all = ['h1', 'p', 'pre', 'code', 'th', 'td', 'blockquote'].map((tag) => styleFor({ tag })).join(';');
  assert.doesNotMatch(all, /#1e1f22|#d4d6da|#2a2c30/);
});

test('代码块内的 code 不再加底色；行内 code 有底色与等宽字体（US2-5）', () => {
  assert.doesNotMatch(styleFor({ tag: 'code', inPre: true }), /background/);
  assert.match(styleFor({ tag: 'code', inPre: true }), /monospace/);
  assert.match(styleFor({ tag: 'code' }), /background:#f3f4f6.*monospace/);
});

test('highlight.js 的 class 换成 GitHub 浅色主题颜色', () => {
  assert.equal(styleFor({ tag: 'span', classes: ['hljs-keyword'] }), 'color:#d73a49');
  assert.equal(styleFor({ tag: 'span', classes: ['hljs-title', 'function_'] }), 'color:#6f42c1');
  assert.equal(styleFor({ tag: 'span', classes: ['hljs-string'] }), 'color:#032f62');
  assert.equal(styleFor({ tag: 'span', classes: ['hljs-comment'] }), 'color:#6a737d');
  assert.equal(styleFor({ tag: 'span', classes: ['hljs-variable', 'language_'] }), 'color:#d73a49');
  assert.equal(styleFor({ tag: 'span', classes: ['hljs-unknown'] }), '');
});

test('颜色与 vendor 中的 github.min.css 一致', () => {
  const css = path.join(__dirname, '../node_modules/@highlightjs/cdn-assets/styles/github.min.css');
  const text = fs.readFileSync(css, 'utf8');
  for (const [cls, color] of [
    ['keyword', '#d73a49'],
    ['title', '#6f42c1'],
    ['number', '#005cc5'],
    ['string', '#032f62'],
    ['built_in', '#e36209'],
    ['comment', '#6a737d'],
    ['name', '#22863a'],
  ]) {
    assert.match(text, new RegExp(`\\.hljs-${cls}[^{]*\\{color:${color}`), cls);
    assert.equal(styleFor({ tag: 'span', classes: [`hljs-${cls}`] }), `color:${color}`);
  }
});

test('提示块按类型着色；任务列表项不显示圆点；公式块与图表居中', () => {
  assert.match(
    styleFor({ tag: 'div', classes: ['markdown-alert', 'markdown-alert-warning'], alert: 'warning' }),
    /border-left:3px solid #9a6516/,
  );
  assert.match(styleFor({ tag: 'p', classes: ['markdown-alert-title'], alert: 'tip' }), /color:#18834a/);
  assert.match(styleFor({ tag: 'li', classes: ['task-list-item'] }), /list-style:none/);
  assert.match(styleFor({ tag: 'div', classes: ['math-block'] }), /text-align:center/);
  assert.match(styleFor({ tag: 'div', classes: ['language-mermaid'] }), /text-align:center/);
});

test('图片上限：单张超过 10MB 或累计超过 30MB 的不内嵌', () => {
  const MB = 1024 * 1024;
  assert.equal(IMAGE_MAX, 10 * MB);
  assert.equal(IMAGES_TOTAL, 30 * MB);
  assert.deepEqual(planImages([MB, 11 * MB, 9 * MB]), [true, false, true]);
  assert.deepEqual(planImages([9 * MB, 9 * MB, 9 * MB, 9 * MB, 2 * MB]), [true, true, true, false, true]);
  assert.deepEqual(planImages([10 * MB, 10 * MB, 10 * MB, 1]), [true, true, true, false]);
  assert.deepEqual(planImages([]), []);
});
