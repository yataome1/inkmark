// 块级装饰的增量更新与整篇重建一致（specs/025 FR-2501、T2507）：用对拍开关（同时比较块条目与装饰）
// 检查固定用例和固定种子的随机编辑（围栏、$$、表格、[toc]、Front Matter、列表、多光标、撤销重做、查找）。
const test = require('node:test');
const assert = require('node:assert/strict');
const { load, createState, fakeView } = require('./cm-harness');

const g = load();
const { EditorSelection } = g.CM;
g.LivePreview.verifyIncremental = true;

/** 每次检查只看本次新增的不一致 */
function verified(fn) {
  const before = g.LivePreview.verifyStats();
  fn();
  const after = g.LivePreview.verifyStats();
  assert.ok(after.checks > before.checks, '没有执行对拍');
  assert.equal(after.mismatches - before.mismatches, 0, after.last);
}

const widgets = (state) => {
  const out = [];
  for (const it = state.field(g.LivePreview.blocks).deco.iter(); it.value; it.next()) {
    const w = it.value.spec.widget;
    if (w) out.push(`${w.constructor.name}@${it.from}`);
  }
  return out;
};

test('输入表格分隔行使上一行成为表头时，其上的 [toc] 成为目录块', () => {
  verified(() => {
    const doc = '# Title\n\n[toc]\n| a | b |\n';
    let state = createState(g, doc, EditorSelection.cursor(doc.length));
    for (const ch of '|---|---|')
      state = state.update({
        changes: { from: state.doc.length, insert: ch },
        selection: { anchor: state.doc.length + 1 },
        userEvent: 'input.type',
      }).state;
    assert.ok(
      widgets(state).some((w) => w.startsWith('TocWidget')),
      widgets(state).join(' '),
    );
  });
});

test('删除表格分隔行后，[toc] 与下一行合成普通段落，目录块消失', () => {
  verified(() => {
    const doc = '# T\n\n[toc]\n| a |\n|---|\n\ntext';
    let state = createState(g, doc, EditorSelection.cursor(doc.length));
    const line = state.doc.line(5);
    state = state.update({ changes: { from: line.from - 1, to: line.to } }).state;
    assert.ok(!widgets(state).some((w) => w.startsWith('TocWidget')));
  });
});

test('setext 下划线的增删改变上方段落', () => {
  verified(() => {
    const doc = '# A\n\n[toc]\n\nx';
    let state = createState(g, doc, EditorSelection.cursor(doc.length));
    const end = state.doc.line(3).to;
    state = state.update({ changes: { from: end, insert: '\n===' }, selection: { anchor: state.doc.length + 4 } }).state;
    assert.ok(!widgets(state).some((w) => w.startsWith('TocWidget')));
    state = state.update({ changes: { from: end, to: end + 4 } }).state;
    assert.ok(widgets(state).some((w) => w.startsWith('TocWidget')));
  });
});

// ---------------------------------------------------------------- 随机编辑

function rng(seed) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// 结构容易互相影响的行（[toc]、表格行与分隔行、setext 下划线）出现得多一些
const LINES = [
  '[toc]',
  '[toc]',
  '[toc]',
  '| a | b |',
  '| a | b |',
  '|---|---|',
  '|---|---|',
  '===',
  '---',
  '[toc]',
  '[TOC]',
  '# H',
  '## Sub',
  'para text',
  'more text',
  '| a | b |',
  '|---|---|',
  '| 1 | 2 |',
  '|-|',
  '```',
  '```js',
  '```mermaid',
  'graph TD',
  '~~~',
  '$$',
  'x^2',
  '$$x$$',
  '---',
  '+++',
  'title: t',
  'a = 1',
  '- item',
  '- [toc]',
  '  - nested',
  '1. one',
  '> quote',
  '> [!NOTE]',
  '> | q |',
  '===',
  'a $y$ b',
  '',
  '',
  '',
];
// 成组插入的多行片段：表头连着上方段落、围栏与公式块、Front Matter
const CHUNKS = [
  '[toc]\n| a | b |',
  '| a | b |\n|---|---|',
  '\n|---|---|',
  '[toc]\n===',
  '[toc]\n---',
  '```\nx\n```',
  '$$\nx\n$$',
  '---\ntitle: t\n---',
];
const CHARS = ['|', '-', '`', '$', '\n', ' ', '[', ']', '#', '>', 'x', '\n\n', '---', '```'];

function randomDoc(r, n) {
  return Array.from({ length: n }, () => LINES[Math.floor(r() * LINES.length)]).join('\n');
}

async function randomRun(seed, steps) {
  const r = rng(seed);
  const pick = (list) => list[Math.floor(r() * list.length)];
  const pos = (state) => Math.floor(r() * (state.doc.length + 1));
  const view = fakeView(createState(g, randomDoc(r, 4 + Math.floor(r() * 12)), EditorSelection.cursor(0)));
  const { undo, redo } = g.CM;
  const query = { text: '', caseSensitive: false, wholeWord: false, regex: false };
  for (let i = 0; i < steps; i++) {
    const { state } = view;
    const op = r();
    if (state.doc.length > 1500) {
      const from = pos(state);
      view.dispatch({ changes: { from, to: Math.min(state.doc.length, from + 400) } });
    } else if (op < 0.25) {
      const at = pos(state);
      const text = pick(CHARS);
      view.dispatch({ changes: { from: at, insert: text }, selection: { anchor: at + text.length }, userEvent: 'input.type' });
    } else if (op < 0.32) {
      const line = state.doc.line(1 + Math.floor(r() * state.doc.lines));
      view.dispatch({ changes: { from: line.from, insert: `${pick(LINES)}\n` } });
    } else if (op < 0.4) {
      const line = state.doc.line(1 + Math.floor(r() * state.doc.lines));
      view.dispatch({ changes: { from: r() < 0.5 ? line.from : line.to, insert: r() < 0.5 ? `${pick(CHUNKS)}\n` : `\n${pick(CHUNKS)}` } });
    } else if (op < 0.5) {
      const line = state.doc.line(1 + Math.floor(r() * state.doc.lines));
      view.dispatch({ changes: { from: line.from, to: Math.min(state.doc.length, line.to + 1) }, userEvent: 'delete' });
    } else if (op < 0.58) {
      const line = state.doc.line(1 + Math.floor(r() * state.doc.lines));
      view.dispatch({ changes: { from: line.from, to: line.to, insert: pick(LINES) } });
    } else if (op < 0.64) {
      const a = pos(state);
      view.dispatch({ changes: { from: Math.max(0, a - 3), to: a }, userEvent: 'delete.backward' });
    } else if (op < 0.72) {
      // 多光标同时输入
      const ranges = [pos(state), pos(state), pos(state)].sort((x, y) => x - y).map((p) => EditorSelection.cursor(p));
      view.dispatch({ selection: EditorSelection.create(ranges) });
      const text = pick(CHARS);
      view.dispatch(
        view.state.changeByRange((range) => ({
          changes: { from: range.from, insert: text },
          range: EditorSelection.cursor(range.from + text.length),
        })),
      );
    } else if (op < 0.8) {
      undo(view);
    } else if (op < 0.84) {
      redo(view);
    } else if (op < 0.92) {
      const a = pos(state);
      const b = r() < 0.5 ? a : pos(state);
      view.dispatch({ selection: EditorSelection.single(a, b) });
    } else if (op < 0.97) {
      query.text = pick(['a', 'toc', '|', '$', 'x', 'item']);
      await g.Finder.search(view, query, true);
    } else {
      g.Finder.clear(view);
    }
  }
}

test('固定种子的随机编辑：增量结果与整篇重建一致', async () => {
  const before = g.LivePreview.verifyStats();
  for (let seed = 1; seed <= 24; seed++) await randomRun(seed, 800);
  const after = g.LivePreview.verifyStats();
  assert.ok(after.checks - before.checks > 15000, `只检查了 ${after.checks - before.checks} 次`);
  assert.equal(after.mismatches - before.mismatches, 0, after.last);
});
