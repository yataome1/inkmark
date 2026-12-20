const test = require('node:test');
const assert = require('node:assert/strict');
const { compile, escape, isWholeWord } = require('../src/search-query');

const find = (text, hay, opts = {}) => {
  const { re, error } = compile({ text, ...opts });
  if (error) return error;
  return [...hay.matchAll(re)].map((m) => [m.index, m[0]]);
};

test('compile: 空查找词返回 re 为 null', () => {
  assert.deepEqual(compile({ text: '' }), { re: null });
});

test('compile: 默认不区分大小写，带 g、m、u 标志', () => {
  const { re } = compile({ text: 'Test' });
  assert.equal(re.flags, 'gimu');
  assert.deepEqual(find('Test', 'Test test TEST'), [
    [0, 'Test'],
    [5, 'test'],
    [10, 'TEST'],
  ]);
});

test('compile: 区分大小写只匹配相同大小写（US3-2）', () => {
  assert.equal(compile({ text: 'a', caseSensitive: true }).re.flags, 'gmu');
  assert.deepEqual(find('Test', 'Test test testing', { caseSensitive: true }), [[0, 'Test']]);
});

test('compile: 正则关闭时特殊字符按字面匹配', () => {
  for (const t of ['.', '*', '(', ')', '\\', '[a]', '{2}', 'a|b', '^$', '+?', '/', 'a-b']) {
    const hay = `x${t}y`;
    assert.deepEqual(find(t, hay), [[1, t]], t);
  }
  assert.deepEqual(find('v1.2', 'v1x2 v1.2'), [[5, 'v1.2']]);
  assert.equal(escape('a.b'), 'a\\.b');
});

test('compile: 正则表达式（US3-4）', () => {
  assert.deepEqual(find('v1\\.\\d', 'v1.2 v1x2', { regex: true }), [[0, 'v1.2']]);
  assert.deepEqual(find('^#', '# a\ntext\n# b', { regex: true }), [
    [0, '#'],
    [9, '#'],
  ]);
});

test('compile: 正则语法错误返回提示（US3-5）', () => {
  assert.deepEqual(compile({ text: '(a', regex: true }), { error: '正则表达式有误' });
  assert.deepEqual(compile({ text: 'a\\-', regex: true }), { error: '正则表达式有误' }); // u 标志下的非法转义
  assert.ok(compile({ text: '(a', regex: false }).re);
});

test('compile: u 标志下 \\p{Script=Han} 可用', () => {
  assert.deepEqual(find('\\p{Script=Han}+', 'ab中文cd', { regex: true }), [[2, '中文']]);
});

test('全词匹配：英文不匹配单词的一部分（US3-3）', () => {
  assert.deepEqual(find('test', 'test testing Test retest test_x test1 test.', { wholeWord: true }), [
    [0, 'test'],
    [13, 'Test'],
    [38, 'test'],
  ]);
});

test('全词匹配：数字与下划线是单词字符', () => {
  assert.deepEqual(find('42', '42 142 42_ 42a (42)', { wholeWord: true }), [
    [0, '42'],
    [16, '42'],
  ]);
});

test('全词匹配：字符串开头与结尾、换行', () => {
  assert.deepEqual(find('ab', 'ab', { wholeWord: true }), [[0, 'ab']]);
  assert.deepEqual(find('ab', 'x\nab\nabc', { wholeWord: true }), [[2, 'ab']]);
});

test('全词匹配：CJK 两侧视为边界，中英混排', () => {
  assert.deepEqual(find('test', '中test文', { wholeWord: true }), [[1, 'test']]);
  assert.deepEqual(find('test', '中testing文', { wholeWord: true }), []);
  assert.deepEqual(find('API', '调用API接口和APIs', { wholeWord: true }), [[2, 'API']]);
});

test('全词匹配：纯中文查找词不受限制', () => {
  assert.deepEqual(find('中文', '这是中文文档', { wholeWord: true }), [[2, '中文']]);
  assert.deepEqual(find('の', 'これの', { wholeWord: true }), [[2, 'の']]);
  assert.deepEqual(find('한', '한국어', { wholeWord: true }), [[0, '한']]);
});

test('全词匹配：一端为 CJK 时只检查另一端', () => {
  assert.deepEqual(find('中a', 'x中a 中ab', { wholeWord: true }), [[1, '中a']]);
  assert.deepEqual(find('a中', 'a中x ba中', { wholeWord: true }), [[0, 'a中']]);
});

test('全词匹配：非 ASCII 字母与代理对', () => {
  assert.deepEqual(find('café', 'café cafés', { wholeWord: true }), [[0, 'café']]);
  assert.deepEqual(find('x', '😀x 𝐀x', { wholeWord: true }), [[2, 'x']]);
});

test('全词匹配与正则同时开启', () => {
  assert.deepEqual(find('t\\w+', 'tea teapot', { wholeWord: true, regex: true }), [
    [0, 'tea'],
    [4, 'teapot'],
  ]);
  assert.deepEqual(find('v\\d', 'v1 v12 xv1', { wholeWord: true, regex: true }), [[0, 'v1']]);
});

test('全词匹配：exec 与 replace 用法与普通 RegExp 相同', () => {
  const { re } = compile({ text: 'cat', wholeWord: true });
  assert.equal('cat concat cat'.replace(re, 'dog'), 'dog concat dog');
  re.lastIndex = 0;
  const m = re.exec('concat cat');
  assert.equal(m.index, 7);
  assert.equal(re.lastIndex, 10);
  assert.equal(re.exec('concat cat'), null);
  const { re: g } = compile({ text: '(\\d{4})-(\\d{2})', wholeWord: true, regex: true });
  assert.equal('2024-05 12024-05'.replace(g, '$2/$1'), '05/2024 12024-05');
});

test('全词匹配：空匹配不死循环', () => {
  const { re } = compile({ text: 'a*', wholeWord: true, regex: true });
  const all = [...'b a ab'.matchAll(re)].map((m) => [m.index, m[0]]);
  assert.ok(all.some(([i, t]) => i === 2 && t === 'a'));
  assert.ok(all.length < 10);
});

test('isWholeWord', () => {
  assert.equal(isWholeWord('a test b', 2, 6), true);
  assert.equal(isWholeWord('atest b', 1, 5), false);
  assert.equal(isWholeWord('中test', 1, 5), true);
});
