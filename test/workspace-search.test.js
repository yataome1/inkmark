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

// ---------------------------------------------------------------- 搜索页的取消状态（审查意见 4）：最小 DOM 桩

class El {
  constructor(cls = '') {
    this.className = cls;
    this.children = [];
    this.listeners = {};
    this.hidden = false;
    this.value = '';
    this.dataset = {};
  }
  get textContent() {
    return this.children.map((c) => (typeof c === 'string' ? c : c.textContent)).join('');
  }
  set textContent(t) {
    this.children = [t];
  }
  append(...n) {
    this.children.push(...n);
  }
  replaceChildren(...n) {
    this.children = n;
  }
  addEventListener(type, fn) {
    this.listeners[type] = fn;
  }
  setAttribute() {}
  focus() {}
  select() {}
}

function searchPane(api) {
  const parts = Object.fromEntries(
    ['search-input', 'search-error', 'search-status', 'search-results', 'search-no-folder', 'search-body', 'search-open-folder'].map(
      (c) => [c, new El(c)],
    ),
  );
  globalThis.document = { createElement: () => new El() };
  globalThis.SearchQuery = SearchQuery;
  const pane = { querySelector: (sel) => parts[sel.slice(1)], querySelectorAll: () => [] };
  const ui = WS.create({
    pane,
    api,
    root: () => '/w',
    unsaved: () => [],
    key: (p) => p,
    basename: (p) => p.split('/').pop(),
    relative: (p) => p.slice(3),
    reveal() {},
    openFolder() {},
    copy() {},
  });
  const key = (k) => parts['search-input'].listeners.keydown({ key: k, preventDefault() {} });
  return { ui, parts, key, status: () => parts['search-status'].textContent };
}

const settle = () => new Promise((r) => setTimeout(r, 20));

test('搜索页：done 先于搜索 id 到达时，不会把结果摘要改成“已取消”，非搜索中按 Esc 清空输入与结果', async () => {
  const cancelled = [];
  const api = {
    async workspaceSearch(_q, _skip, onEvent) {
      onEvent({ kind: 'file', path: '/w/a.md', content: 'foo' });
      onEvent({ kind: 'done', scanned: 1, truncated: false });
      await settle();
      return 7;
    },
    workspaceSearchCancel: async (id) => cancelled.push(id),
  };
  const { ui, parts, key, status } = searchPane(api);
  parts['search-input'].value = 'foo';
  key('Enter');
  await settle();
  await settle();
  assert.equal(status(), '1 个文件中有 1 处结果');
  assert.equal(ui.cancel(), false);
  assert.equal(status(), '1 个文件中有 1 处结果');
  key('Escape');
  assert.equal(parts['search-input'].value, '');
  assert.equal(status(), '');
});

test('搜索页：删空输入框时同步清空旧结果与状态', async () => {
  const api = {
    async workspaceSearch(_q, _skip, onEvent) {
      onEvent({ kind: 'file', path: '/w/a.md', content: 'foo' });
      onEvent({ kind: 'done', scanned: 1, truncated: false });
      return 1;
    },
    workspaceSearchCancel: async () => {},
  };
  const { parts, key, status } = searchPane(api);
  parts['search-input'].value = 'foo';
  key('Enter');
  await settle();
  assert.equal(status(), '1 个文件中有 1 处结果');
  parts['search-input'].value = '';
  parts['search-input'].listeners.input();
  assert.equal(status(), '');
  assert.equal(parts['search-results'].children.length, 0);
});

test('搜索页：id 返回前按 Esc 也能取消，迟到的 id 随即通知 Rust 停止', async () => {
  const cancelled = [];
  let release;
  const api = {
    workspaceSearch: () => new Promise((r) => (release = () => r(9))),
    workspaceSearchCancel: async (id) => cancelled.push(id),
  };
  const { key, parts, status } = searchPane(api);
  parts['search-input'].value = 'foo';
  key('Enter');
  await settle();
  key('Escape');
  assert.equal(status(), '已取消');
  release();
  await settle();
  assert.deepEqual(cancelled, [9]);
  assert.equal(status(), '已取消');
});
