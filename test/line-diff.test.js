const test = require('node:test');
const assert = require('node:assert/strict');
const { diff, fold } = require('../src/line-diff');

/** 由差异还原两侧，并检查编辑次数为最少 */
function check(a, b, expectedEdits) {
  const ops = diff(a, b);
  assert.deepEqual(
    ops.filter((o) => o.op !== '+').map((o) => o.text),
    a,
  );
  assert.deepEqual(
    ops.filter((o) => o.op !== '-').map((o) => o.text),
    b,
  );
  if (expectedEdits !== undefined) assert.equal(ops.filter((o) => o.op !== '=').length, expectedEdits);
  return ops;
}

test('空文档与相同文档', () => {
  assert.deepEqual(diff([], []), []);
  assert.deepEqual(diff(['a', 'b'], ['a', 'b']), [
    { op: '=', text: 'a' },
    { op: '=', text: 'b' },
  ]);
});

test('全增与全删', () => {
  assert.deepEqual(diff([], ['x', 'y']), [
    { op: '+', text: 'x' },
    { op: '+', text: 'y' },
  ]);
  assert.deepEqual(diff(['x'], []), [{ op: '-', text: 'x' }]);
});

test('交错修改得到最短编辑', () => {
  check(['a', 'b', 'c', 'a', 'b', 'b', 'a'], ['c', 'b', 'a', 'b', 'a', 'c'], 5);
  check(['x'], ['y'], 2);
  const ops = check(['标题', '旧的一行', '结尾'], ['标题', '新的一行', '结尾'], 2);
  assert.deepEqual(
    ops.map((o) => o.op),
    ['=', '-', '+', '='],
  );
});

const lcs = (a, b) => {
  const dp = Array.from({ length: a.length + 1 }, () => new Array(b.length + 1).fill(0));
  for (let i = 1; i <= a.length; i++)
    for (let j = 1; j <= b.length; j++) dp[i][j] = a[i - 1] === b[j - 1] ? dp[i - 1][j - 1] + 1 : Math.max(dp[i - 1][j], dp[i][j - 1]);
  return dp[a.length][b.length];
};

test('随机文档往返正确且编辑最少', () => {
  let seed = 7;
  const rnd = (n) => ((seed = (seed * 1103515245 + 12345) % 2147483648), seed % n);
  for (let round = 0; round < 200; round++) {
    const a = Array.from({ length: rnd(40) }, () => String(rnd(5)));
    const b = Array.from({ length: rnd(40) }, () => String(rnd(5)));
    check(a, b, a.length + b.length - 2 * lcs(a, b));
  }
});

test('编辑距离超过上限时返回 tooLarge', () => {
  const a = Array.from({ length: 30 }, (_, i) => `a${i}`);
  const b = Array.from({ length: 30 }, (_, i) => `b${i}`);
  assert.deepEqual(diff(a, b, 10), { tooLarge: true });
  assert.equal(diff(a, b, 60).length, 60);
});

test('连续修改中删除行在前', () => {
  assert.deepEqual(
    diff(['a', 'old', 'z'], ['a', 'new1', 'new2', 'z']).map((o) => o.op + o.text),
    ['=a', '-old', '+new1', '+new2', '=z'],
  );
});

test('长相同片段折叠', () => {
  const same = (n, p) => Array.from({ length: n }, (_, i) => ({ op: '=', text: `${p}${i}` }));
  const ops = [...same(10, 'h'), { op: '-', text: 'x' }, ...same(10, 'm'), { op: '+', text: 'y' }, ...same(10, 't')];
  const out = fold(ops, 2);
  assert.deepEqual(
    out.map((o) => (o.op === '…' ? `…${o.count}` : o.op)),
    ['…8', '=', '=', '-', '=', '=', '…6', '=', '=', '+', '=', '=', '…8'],
  );
  assert.deepEqual(fold(same(5, 's'), 2).length, 1, '全部相同时只剩一个折叠');
  assert.deepEqual(fold([...same(3, 'a'), { op: '+', text: 'z' }], 3).length, 4, '短片段不折叠');
});
