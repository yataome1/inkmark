// 查找与替换在 Worker 执行期间文档被修改时不使用过期位置（specs/025 FR-2505、FR-2506）。
// Worker 用替身：在 setTimeout 后按 worker.js 的协议回复，模拟正则在后台执行。
const test = require('node:test');
const assert = require('node:assert/strict');
const { load, createState, fakeView } = require('./cm-harness');

const harness = {}; // 替身回复时用到加载后的全局对象
class FakeWorker {
  static delay = 20;
  postMessage({ id, query, text, limit, rendered }) {
    setTimeout(() => {
      if (this.dead || !this.onmessage) return;
      const { SearchQuery, FindUtils } = harness.g;
      const { re, error } = SearchQuery.compile(query);
      const found = error || !re ? { matches: [], overflow: false, error } : FindUtils.collectMatches(text, re, { limit, rendered });
      this.onmessage({ data: { id, ...found } });
    }, FakeWorker.delay);
  }
  terminate() {
    this.dead = true;
  }
}
const g = load({ Worker: FakeWorker });
harness.g = g;
const { EditorSelection } = g.CM;
const { Finder } = g;

const regex = (text) => ({ text, caseSensitive: false, wholeWord: false, regex: true });
const plain = (text) => ({ text, caseSensitive: false, wholeWord: false, regex: false });
const viewOf = (doc) => fakeView(createState(g, doc, EditorSelection.cursor(0)));
const tick = (ms) => new Promise((r) => setTimeout(r, ms));
const type = (view, at, text) => view.dispatch({ changes: { from: at, insert: text }, userEvent: 'input.type' });

for (const rendered of [false, true]) {
  const mode = rendered ? '即时渲染' : '源代码';

  test(`${mode}：查找进行中文档变短，结果对应新文档且不越界`, async () => {
    const view = viewOf('foo 1 foo 2 foo 3 foo 4');
    const p = Finder.search(view, regex('foo \\d'), rendered);
    view.dispatch({ changes: { from: 6, to: view.state.doc.length } }); // 只剩 “foo 1 ”
    const r = await p;
    assert.equal(r.total, 1);
    for (const m of Finder.ranges(view.state)) assert.ok(m.to <= view.state.doc.length);
    assert.ok(Finder.isCurrent(view));
  });

  test(`${mode}：查找后修改文档再“替换”，先重新查找，不按旧位置替换`, async () => {
    const view = viewOf('aa foo bb foo');
    await Finder.search(view, regex('fo+'), rendered);
    type(view, 0, 'XYZ'); // 匹配位置后移 3
    assert.equal(Finder.isCurrent(view), false);
    const r = await Finder.replaceOne(view, regex('fo+'), 'bar', rendered);
    assert.equal(r.replaced, 1);
    assert.equal(view.state.doc.toString(), 'XYZaa bar bb foo');
  });

  test(`${mode}：替换后重新查找期间又修改文档，不破坏文本`, async () => {
    const view = viewOf('1 foo 2 foo 3 foo');
    await Finder.search(view, regex('foo'), rendered);
    const p = Finder.replaceOne(view, regex('foo'), 'X', rendered);
    await tick(1);
    type(view, 0, '>>'); // Worker 还没返回
    await p;
    await Finder.replaceOne(view, regex('foo'), 'X', rendered);
    assert.equal(view.state.doc.toString(), '>>1 X 2 X 3 foo');
  });

  test(`${mode}：“全部替换”期间的刷新不会取消它；期间的修改也被正确替换`, async () => {
    const view = viewOf('a1 a2 a3');
    const p = Finder.replaceAll(view, regex('a(\\d)'), 'b$1', rendered);
    const q = Finder.refresh(view, regex('a\\d'), rendered); // 防抖结束触发的刷新
    type(view, view.state.doc.length, ' a4'); // Worker 返回前又输入
    const r = await p;
    assert.equal(r.replaced, 4);
    assert.equal(view.state.doc.toString(), 'b1 b2 b3 b4');
    assert.equal(await q, null); // 排在全部替换之后，因其结束时清除查找而作废
  });

  test(`${mode}：跳转前文档已修改，先重新查找，不派发越界的选区`, async () => {
    const view = viewOf('x foo y foo z foo');
    await Finder.search(view, regex('foo'), rendered);
    view.dispatch({ changes: { from: 0, to: 12 } }); // 只剩 “ z foo”
    const r = await Finder.step(view, true, regex('foo'), rendered);
    assert.equal(r.total, 1);
    const sel = view.state.selection.main;
    assert.ok(sel.to <= view.state.doc.length);
  });
}

test('关闭查找栏（clear）时进行中的“全部替换”放弃，不修改文档', async () => {
  const view = viewOf('a1 a2');
  const p = Finder.replaceAll(view, regex('a'), 'b', false);
  Finder.clear(view);
  assert.equal(await p, null);
  assert.equal(view.state.doc.toString(), 'a1 a2');
});

test('较新的查找取代较旧的，旧请求返回 null', async () => {
  const view = viewOf('abc abd');
  const old = Finder.search(view, regex('ab'), false);
  const latest = Finder.search(view, regex('abd'), false);
  assert.equal(await old, null);
  assert.equal((await latest).total, 1);
});

test('普通查找（不经 Worker）同样在修改后先重新查找再替换', async () => {
  const view = viewOf('one two one');
  await Finder.search(view, plain('one'), false);
  type(view, 4, 'one ');
  const r = await Finder.replaceOne(view, plain('one'), '1', false);
  assert.equal(r.replaced, 1);
  assert.equal(view.state.doc.toString(), '1 one two one');
});
