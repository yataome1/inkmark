// 全文搜索结果（specs/024 FR-2402）：按行合并、2000 截断、未保存标签优先
const test = require('node:test');
const assert = require('node:assert/strict');
const SearchQuery = require('../src/search-query');
const WS = require('../src/workspace-search');

const re = (text, opts = {}) => SearchQuery.compile({ text, ...opts }).re;

test('matchContent: 行号从 0 起，同一行多处合并，\\r\\n 与 BOM 不影响列号', () => {
  const r = WS.matchContent('\ufeffa foo foo\r\nbar\r\nfoo', re('foo'));
  assert.equal(r.count, 3);
  assert.deepEqual(r.lines, [
    {
      line: 0,
      text: 'a foo foo',
      ranges: [
        [2, 5],
        [6, 9],
      ],
    },
    { line: 2, text: 'foo', ranges: [[0, 3]] },
  ]);
});

test('matchContent: 区分大小写、全词、正则与 search-query 一致', () => {
  const text = 'Test testing test 中test文';
  assert.equal(WS.matchContent(text, re('test')).count, 4);
  assert.equal(WS.matchContent(text, re('test', { caseSensitive: true })).count, 3);
  assert.equal(WS.matchContent(text, re('test', { wholeWord: true })).count, 3, 'testing 不算，中test文算');
  assert.equal(WS.matchContent(text, re('t.st', { regex: true, caseSensitive: true })).count, 3);
  assert.equal(WS.matchContent('aaa', re('x*', { regex: true })).count, 0, '空匹配不计');
});

test('matchContent: 跨行匹配截到行尾，超过 limit 停止', () => {
  const r = WS.matchContent('ab\ncd', re('b\\nc', { regex: true }));
  assert.deepEqual(r.lines, [{ line: 0, text: 'ab', ranges: [[1, 2]] }]);
  assert.equal(WS.matchContent('x x x x', re('x'), 2).count, 2);
});

test('preview: 长行只显示匹配附近，区间随之平移', () => {
  const line = `${'a'.repeat(300)}KEY${'b'.repeat(300)}`;
  const p = WS.preview(line, [[300, 303]]);
  assert.ok(p.text.length < 200);
  assert.equal(p.text.slice(p.ranges[0][0], p.ranges[0][1]), 'KEY');
  assert.ok(p.text.startsWith('…') && p.text.endsWith('…'));
  assert.deepEqual(WS.preview('short  ', [[0, 1]]), { text: 'short', ranges: [[0, 1]] });
});

test('createCollector: 同一文件只收一次（未保存标签先到），总数达到上限截断', () => {
  const c = WS.createCollector(re('x'), (p) => p.toLowerCase(), 5);
  assert.ok(c.add('/w/A.md', 'x x'), '编辑区内容');
  assert.equal(c.add('/w/a.md', 'x x x x'), null, '磁盘上的同一文件不再收');
  assert.equal(c.add('/w/none.md', 'y'), null);
  const g = c.add('/w/b.md', 'x\nx x\nx');
  assert.equal(g.count, 3);
  assert.equal(c.total, 5);
  assert.ok(c.truncated);
  assert.deepEqual(
    g.lines.map((l) => l.ranges.length),
    [1, 2],
  );
  assert.equal(c.add('/w/c.md', 'x'), null, '截断后不再收');
});

test('createCollector: 默认上限 2000', () => {
  const c = WS.createCollector(re('x'), (p) => p);
  c.add('/a.md', 'x\n'.repeat(1500));
  c.add('/b.md', 'x\n'.repeat(1500));
  assert.equal(c.total, WS.MAX_MATCHES);
  assert.ok(c.truncated);
});
