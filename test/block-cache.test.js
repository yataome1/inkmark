const test = require('node:test');
const assert = require('node:assert/strict');
const { mergeRanges, mapEntries, diffEntries, rescan, diffMatches, closeRanges } = require('../src/block-cache');

const r = (from, to) => ({ from, to });
const e = (from, to, name = 'Table') => ({ from, to, name });

test('mergeRanges：相交、相邻、包含合并，按位置排序', () => {
  assert.deepEqual(mergeRanges([r(10, 20), r(0, 5), r(15, 30), r(6, 8), r(40, 50), r(42, 45)]), [r(0, 8), r(10, 30), r(40, 50)]);
  assert.deepEqual(mergeRanges([r(0, 5), r(7, 9)]), [r(0, 5), r(7, 9)]);
  assert.deepEqual(mergeRanges([]), []);
});

test('mapEntries：按修改映射位置', () => {
  const mapPos = (p) => (p >= 10 ? p + 3 : p);
  assert.deepEqual(mapEntries([e(0, 5), e(10, 20, 'MathBlock')], mapPos), [e(0, 5), e(13, 23, 'MathBlock')]);
});

test('diffEntries：只有边界或类型不同的条目算脏', () => {
  const before = [e(0, 5), e(10, 20), e(30, 40, 'FencedCode')];
  assert.deepEqual(diffEntries(before, before), []);
  assert.deepEqual(diffEntries(before, [e(0, 5), e(10, 25), e(30, 40, 'FencedCode')]), [r(10, 20), r(10, 25)]);
  assert.deepEqual(diffEntries(before, [e(0, 5), e(30, 40, 'MathBlock')]), [r(10, 20), r(30, 40), r(30, 40)]);
  assert.deepEqual(diffEntries([], [e(1, 2)]), [r(1, 2)]);
});

test('rescan：修改之后边界重新一致即停止，其后的旧条目原样保留', () => {
  const before = [e(0, 5), e(10, 20), e(30, 40), e(50, 60), e(70, 80)];
  const seen = [];
  const after = [e(10, 22), e(30, 40), e(50, 60), e(70, 80)];
  const out = rescan(before, 8, 21, (cb) => {
    for (const x of after) {
      seen.push(x.from);
      if (cb(x) === false) return;
    }
  });
  assert.deepEqual(seen, [10, 30]); // 30 与旧条目一致且在修改之后，停止
  assert.deepEqual(out.entries, [e(0, 5), e(10, 22), e(30, 40), e(50, 60), e(70, 80)]);
  assert.deepEqual(out.dirty, [e(10, 20), r(10, 22)]);
});

test('rescan：围栏开合导致其后结构整体变化时扫到底，旧条目都算脏', () => {
  const before = [e(10, 20, 'FencedCode'), e(30, 40, 'FencedCode')];
  const after = [e(5, 10, 'FencedCode'), e(20, 30, 'FencedCode'), e(40, 50, 'FencedCode')];
  const out = rescan(before, 0, 5, (cb) => after.forEach(cb));
  assert.deepEqual(out.entries, after);
  assert.equal(out.dirty.length, 5);
});

test('rescan：修改区间内的一致条目不算同步点', () => {
  const before = [e(10, 20), e(30, 40)];
  const after = [e(10, 20), e(30, 41)];
  const out = rescan(before, 0, 25, (cb) => after.forEach(cb));
  assert.deepEqual(out.entries, after);
  assert.deepEqual(out.dirty, [e(30, 40), r(30, 41)]);
});

test('diffMatches：只有位置、当前项或可见偏移变化的匹配算脏', () => {
  const a = [
    { from: 1, to: 3, current: true, vFrom: 1, vTo: 3 },
    { from: 10, to: 12, vFrom: 9, vTo: 11 },
  ];
  assert.deepEqual(diffMatches(a, a), []);
  const b = [
    { from: 1, to: 3, vFrom: 1, vTo: 3 },
    { from: 10, to: 12, current: true, vFrom: 9, vTo: 11 },
  ];
  assert.deepEqual(diffMatches(a, b), [r(1, 3), r(10, 12), r(1, 3), r(10, 12)]);
  assert.deepEqual(diffMatches(a, []), [r(1, 3), r(10, 12)]);
});

test('closeRanges：扩展到与之相交的块的整个范围，直到闭合', () => {
  const blocks = [r(0, 9), r(10, 30), r(28, 50), r(60, 70)];
  const extentsIn = (x) => blocks.filter((b) => b.from <= x.to && b.to >= x.from);
  assert.deepEqual(closeRanges([r(12, 12)], extentsIn), [r(10, 50)]); // 10-30 与 28-50 相交；与 0-9 只相邻，不扩展
  assert.deepEqual(closeRanges([r(55, 56)], extentsIn), [r(55, 56)]);
  assert.deepEqual(closeRanges([r(65, 65), r(54, 54)], extentsIn), [r(54, 54), r(60, 70)]);
});
