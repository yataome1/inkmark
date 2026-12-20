// 标题锚点与 GitHub 一致（specs/023 FR-2305、SC-003）。
// 每项为 [标题 Markdown 源码, 标题纯文本（GitHub 网页上的 textContent）, 期望锚点]，按文档顺序排列（含重复标题）。
// 期望值已在 GitHub 网页（gist 渲染）实测，2026-12-20（见 specs/023-markdown-compat/checklist.md SC-003）。
const test = require('node:test');
const assert = require('node:assert/strict');
const { slugify, createSlugger } = require('../src/markdown-html');

const SAMPLES = [
  ['Hello, World!', 'Hello, World!', 'hello-world'],
  ['快速 上手', '快速 上手', '快速-上手'],
  ['FAQ', 'FAQ', 'faq'],
  ['FAQ', 'FAQ', 'faq-1'],
  ['FAQ', 'FAQ', 'faq-2'],
  ['安装与配置（Windows）', '安装与配置（Windows）', '安装与配置windows'],
  ['什么是 Inkmark？', '什么是 Inkmark？', '什么是-inkmark'],
  ['C++ & C#', 'C++ & C#', 'c--c'],
  ['`npm run lint` 命令', 'npm run lint 命令', 'npm-run-lint-命令'],
  ['[链接文字](https://example.com) 说明', '链接文字 说明', '链接文字-说明'],
  ['snake_case 与 kebab-case', 'snake_case 与 kebab-case', 'snake_case-与-kebab-case'],
  ['多个   空格', '多个   空格', '多个---空格'],
  ['🎉 发布说明', '🎉 发布说明', '-发布说明'],
  ['１２３ 全角数字', '１２３ 全角数字', '１２３-全角数字'],
  ['**加粗** 与 *斜体*', '加粗 与 斜体', '加粗-与-斜体'],
  ['版本 1.0.0 发布', '版本 1.0.0 发布', '版本-100-发布'],
  ['Ünïcödé Ä', 'Ünïcödé Ä', 'ünïcödé-ä'],
  ['「引号」与“双引号”', '「引号」与“双引号”', '引号与双引号'],
  ['A - B', 'A - B', 'a---b'],
  ['$E=mc^2$ 公式', 'E=mc^2 公式', 'emc2-公式'],
  ['面积 m² 与 ① 号', '面积 m² 与 ① 号', '面积-m-与--号'], // ²、① 为 \p{No}，GitHub 删去
];

test('slug: 21 个样例与 GitHub 规则一致（SC-003）', () => {
  assert.equal(SAMPLES.length, 21);
  const slug = createSlugger();
  for (const [, text, expected] of SAMPLES) assert.equal(slug(text), expected, text);
});

test('slugify: 不合并连续空格，不去掉首尾的 -', () => {
  assert.equal(slugify(' a  b '), '-a--b-');
  assert.equal(slugify('全角　空格'), '全角空格'); // U+3000 不是普通空格，删除
});

test('slugify: 保留 Nd、Nl，删去 No（GitHub 实测）', () => {
  assert.equal(slugify('罗马 Ⅻ 数字'), '罗马-ⅻ-数字');
  assert.equal(slugify('上标 x¹ 与 ½'), '上标-x-与-');
  assert.equal(slugify('圈 ⑩ 与 ㈠'), '圈--与-');
  assert.equal(slugify('阿拉伯 ٣ 与 ௫'), '阿拉伯-٣-与-௫');
});

test('createSlugger: 已有 a-1 时重复的 a 继续递增', () => {
  const slug = createSlugger();
  assert.deepEqual(['a', 'a-1', 'a', 'a'].map(slug), ['a', 'a-1', 'a-2', 'a-3']);
});

module.exports = { SAMPLES };
