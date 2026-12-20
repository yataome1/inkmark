// 模糊匹配（specs/024 FR-2401、FR-2403）
const test = require('node:test');
const assert = require('node:assert/strict');
const Fuzzy = require('../src/fuzzy');
const initials = require('../src/pinyin-initials');

const score = (q, t) => Fuzzy.match(q, t)?.score ?? null;

test('子序列匹配，不区分大小写，不匹配时为 null', () => {
  assert.ok(Fuzzy.match('rmd', 'README.md'));
  assert.ok(Fuzzy.match('使用指', '使用指南.md'));
  assert.equal(Fuzzy.match('xyz', 'README.md'), null);
  assert.equal(Fuzzy.match('mdr', 'README.md'), null, '须按顺序');
  assert.deepEqual(Fuzzy.match('', 'a'), { score: 0, ranges: [] });
});

test('高亮区间合并连续命中', () => {
  assert.deepEqual(Fuzzy.match('使用', '使用指南.md').ranges, [[0, 2]]);
  assert.deepEqual(Fuzzy.match('rm', 'README.md').ranges, [
    [0, 1],
    [7, 8],
  ]);
});

test('排序：连续命中、单词开头与较短文本优先', () => {
  assert.ok(score('note', 'notes.md') > score('note', 'n-o-t-e.md'), '连续');
  assert.ok(score('ab', 'a_b.md') > score('ab', 'xaxb.md'), '单词开头');
  assert.ok(score('guide', 'guide.md') > score('guide', 'my-long-guide-file.md'), '较短');
  assert.ok(score('api', 'docs/api.md') > score('api', 'docs/rapid.md'), '路径段开头');
});

test('命令名按拼音首字母匹配并映射回原文位置', () => {
  const m = Fuzzy.matchLabel('dzj', '打字机模式', initials);
  assert.ok(m);
  assert.deepEqual(m.ranges, [[0, 3]]);
  assert.ok(Fuzzy.matchLabel('bc', '保存', initials));
  assert.ok(Fuzzy.matchLabel('1jbt', '1 级标题', initials));
  assert.ok(Fuzzy.matchLabel('打字', '打字机模式', initials), '原文也能匹配');
  assert.equal(Fuzzy.matchLabel('zzz', '保存', initials), null);
});
