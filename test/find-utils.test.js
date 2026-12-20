const test = require('node:test');
const assert = require('node:assert/strict');
const { utf8Length, exceedsBytes, collectMatches, expandReplacement } = require('../src/find-utils');
const { compile } = require('../src/search-query');

const re = (text, opts = {}) => compile({ text, ...opts }).re;
const spans = (r) => r.matches.map((m) => [m.from, m.to]);

test('utf8Length：ASCII、CJK、emoji', () => {
  assert.equal(utf8Length('abc'), 3);
  assert.equal(utf8Length('é'), 2);
  assert.equal(utf8Length('中文'), 6);
  assert.equal(utf8Length('😀'), 4);
  assert.equal(utf8Length('a中😀'), Buffer.byteLength('a中😀'));
  assert.equal(utf8Length('\ud800x'), 4); // 孤立代理按 3 字节（与 TextEncoder 的替换字符一致）
});

test('exceedsBytes：长度足以判定时不逐字计算', () => {
  assert.equal(exceedsBytes('a'.repeat(11), 10), true);
  assert.equal(exceedsBytes('中'.repeat(3), 10), false);
  assert.equal(exceedsBytes('中'.repeat(4), 10), true);
  assert.equal(exceedsBytes('中a', 4), false);
});

test('collectMatches：普通匹配与捕获组', () => {
  const r = collectMatches('2024-05 and 2023-11', re('(\\d{4})-(\\d{2})', { regex: true }));
  assert.deepEqual(spans(r), [
    [0, 7],
    [12, 19],
  ]);
  assert.deepEqual(r.matches[1].groups, ['2023', '11']);
  assert.equal(r.overflow, false);
});

test('collectMatches：空匹配不死循环，计数正常', () => {
  assert.deepEqual(spans(collectMatches('a\nb\n', re('^', { regex: true }))), [
    [0, 0],
    [2, 2],
    [4, 4],
  ]);
  assert.deepEqual(spans(collectMatches('baab', re('a*', { regex: true }))), [
    [0, 0],
    [1, 3],
    [3, 3],
    [4, 4],
  ]);
  assert.deepEqual(spans(collectMatches('😀😀', re('x*', { regex: true }))), [
    [0, 0],
    [2, 2],
    [4, 4],
  ]);
  assert.deepEqual(spans(collectMatches('', re('$', { regex: true }))), [[0, 0]]);
});

test('collectMatches：m 标志下 ^ 匹配每行开头', () => {
  assert.deepEqual(spans(collectMatches('# a\n# b', re('^# ', { regex: true }))), [
    [0, 2],
    [4, 6],
  ]);
});

test('collectMatches：上限与 overflow', () => {
  const r = collectMatches('a'.repeat(20), re('a'), { limit: 10 });
  assert.equal(r.matches.length, 10);
  assert.equal(r.overflow, true);
  assert.equal(collectMatches('a'.repeat(10), re('a'), { limit: 10 }).overflow, false);
});

test('collectMatches：即时渲染下跨 \\0 丢弃、跨行丢弃并提示', () => {
  const r = collectMatches('ab\0cd ab\ncd', re('b.c', { regex: true }), { rendered: true });
  assert.deepEqual(spans(r), []);
  const s = collectMatches('ab\ncd', re('b\\nc', { regex: true }), { rendered: true });
  assert.deepEqual(spans(s), []);
  assert.equal(s.crossLine, true);
  assert.deepEqual(spans(collectMatches('ab\ncd', re('b\\nc', { regex: true }))), [[1, 4]]);
});

test('collectMatches：查找后 lastIndex 复位，可重复使用', () => {
  const r = re('a');
  collectMatches('aaa', r);
  assert.equal(r.lastIndex, 0);
  assert.equal(collectMatches('aaa', r).matches.length, 3);
});

test('expandReplacement：$1…$9、$&、$$', () => {
  assert.equal(expandReplacement('$2/$1', '2024-05', ['2024', '05']), '05/2024');
  assert.equal(expandReplacement('[$&]', 'x', []), '[x]');
  assert.equal(expandReplacement('$$1', 'x', ['a']), '$1');
  assert.equal(expandReplacement('$9', 'x', ['1', '2', '3', '4', '5', '6', '7', '8', '9']), '9');
});

test('expandReplacement：$10、不存在的组、未参与的组、末尾的 $', () => {
  assert.equal(expandReplacement('$10', 'x', ['a']), 'a0');
  assert.equal(expandReplacement('$3', 'x', ['a']), '$3');
  assert.equal(expandReplacement('<$1>', 'x', [undefined]), '<>');
  assert.equal(expandReplacement('cost $', 'x', []), 'cost $');
  assert.equal(expandReplacement('$x $', 'x', []), '$x $');
});
