// Mermaid 图表与块级公式分栏弹窗编辑单元测试（specs/031）
const test = require('node:test');
const assert = require('node:assert/strict');
const Icons = require('../src/icons');
const BlockEditor = require('../src/block-editor');
const { load, createState } = require('./cm-harness');

test('设计系统新增图标齐全且遵循极简细线 SVG 规范（NFR-3104）', () => {
  for (const name of ['edit', 'maximize', 'restore', 'minus', 'plus', 'copy', 'close', 'wordWrap', 'image', 'lock']) {
    const svg = Icons.svg(name);
    assert.ok(svg.startsWith('<svg '), `缺少图标 ${name}`);
    assert.ok(svg.includes('viewBox="0 0 16 16"'), `图标 ${name} viewBox 不符`);
    assert.ok(svg.includes('stroke="currentColor"'), `图标 ${name} 必须继承 currentColor`);
  }
});

test('buildBlockReplacement：编辑 Mermaid 与块级公式时正确包裹围栏并去除多余首尾空行', () => {
  const doc = '前文\n\n```mermaid\nA --> B\n```\n\n后文';
  const from = doc.indexOf('```mermaid');
  const to = doc.indexOf('```\n\n后文') + 3;
  const res = BlockEditor.buildBlockReplacement({
    kind: 'mermaid',
    source: '\nflowchart TD\n  A --> C\n\n',
    isNew: false,
    docText: doc,
    from,
    to,
  });
  assert.deepEqual(res, { from, to, insert: '```mermaid\nflowchart TD\n  A --> C\n```' });

  const mathRes = BlockEditor.buildBlockReplacement({
    kind: 'math',
    source: 'x^2 + y^2 = z^2',
    isNew: true,
    docText: '',
    from: 0,
    to: 0,
  });
  assert.equal(mathRes.insert, '$$\nx^2 + y^2 = z^2\n$$');
});

test('buildBlockReplacement：编辑已有块清空源码直接删除该块；新建插入清空返回 null（FR-3105）', () => {
  const doc = '前文\n\n$$\nE=mc^2\n$$\n\n后文';
  const from = doc.indexOf('$$');
  const to = doc.lastIndexOf('$$') + 2;
  const del = BlockEditor.buildBlockReplacement({
    kind: 'math',
    source: '   \n\t  ',
    isNew: false,
    docText: doc,
    from,
    to,
  });
  assert.equal(del.insert, '');
  assert.equal(doc.slice(0, del.from) + doc.slice(del.to), '前文\n\n\n后文');

  const cancelNew = BlockEditor.buildBlockReplacement({
    kind: 'mermaid',
    source: '   ',
    isNew: true,
    docText: doc,
    from: 0,
    to: 0,
  });
  assert.equal(cancelNew, null);
});

test('clampSplitRatio：同时满足像素下限（左240px/右280px）与百分比下限（20%/25%）（FR-3110）', () => {
  // 宽屏 1600px：由百分比主导（20% = 320px > 240px，75% => 右 400px > 280px）
  assert.equal(BlockEditor.clampSplitRatio(0.05, 1600), 0.2);
  assert.equal(BlockEditor.clampSplitRatio(0.95, 1600), 0.75);
  assert.equal(BlockEditor.clampSplitRatio(0.5, 1600), 0.5);

  // 中等 800px：由像素主导（240/800 = 0.3，1 - 280/800 = 0.65）
  assert.equal(BlockEditor.clampSplitRatio(0.1, 800), 0.3);
  assert.equal(BlockEditor.clampSplitRatio(0.9, 800), 0.65);

  // 极窄空间容错回退默认 0.44
  assert.equal(BlockEditor.clampSplitRatio(0.5, 400), 0.44);
});

test('即时渲染下光标落在 Mermaid 或块级公式内部时仍保持整块替换，不原地展开源码（FR-3101）', () => {
  const g = load();
  const { EditorSelection } = g.CM;
  const md = '# 标题\n\n```mermaid\ngraph TD\n  A --> B\n```\n\n$$\na^2 + b^2 = c^2\n$$\n';
  const mermaidPos = md.indexOf('A --> B');
  const mathPos = md.indexOf('a^2');

  const st1 = createState(g, md, EditorSelection.cursor(mermaidPos));
  assert.equal(g.LivePreview.isHidden(st1, mermaidPos), true);

  const st2 = createState(g, md, EditorSelection.cursor(mathPos));
  assert.equal(g.LivePreview.isHidden(st2, mathPos), true);
});

test('未闭合的 $$ 或 ```mermaid 不被替换为 BlockWidget，不吞并后续文档内容', () => {
  const g = load();
  const { EditorSelection } = g.CM;

  const unclosedMath = '# 标题\n\n$$\n\n## 后续正文\n正常段落内容\n';
  const afterMath = unclosedMath.indexOf('正常段落内容');
  const stMath = createState(g, unclosedMath, EditorSelection.cursor(unclosedMath.indexOf('$$') + 2));
  assert.equal(g.LivePreview.isHidden(stMath, afterMath), false);

  const unclosedMermaid = '# 标题\n\n```mermaid\ngraph TD\n  A --> B\n\n## 后续正文\n正常段落内容\n';
  const afterMermaid = unclosedMermaid.indexOf('正常段落内容');
  const stMermaid = createState(g, unclosedMermaid, EditorSelection.cursor(unclosedMermaid.indexOf('A --> B')));
  assert.equal(g.LivePreview.isHidden(stMermaid, afterMermaid), false);
});

test('手打闭合 $$ 后光标仍在块内时保持原文，光标移出块外后再渲染为 BlockWidget', () => {
  const g = load();
  const { EditorSelection } = g.CM;
  const doc = '# 标题\n\n$$\nE=\n$\n\n下文';
  const insertAt = doc.indexOf('\n$\n') + 2;
  let state = createState(g, doc, EditorSelection.cursor(insertAt));

  // 输入第二个 $ 闭合公式块，光标仍在块内：不立即替换，继续保持原文
  state = state.update({
    changes: { from: insertAt, insert: '$' },
    selection: EditorSelection.cursor(insertAt + 1),
    userEvent: 'input.type',
  }).state;
  const eqPos = state.doc.toString().indexOf('E=');
  assert.equal(g.LivePreview.isHidden(state, eqPos), false);

  // 光标移回 E= 后继续补充内容，仍保持原文
  state = state.update({
    changes: { from: eqPos + 2, insert: 'mc^2' },
    selection: EditorSelection.cursor(eqPos + 6),
    userEvent: 'input.type',
  }).state;
  assert.equal(g.LivePreview.isHidden(state, eqPos), false);

  // 模拟鼠标点击块外：mousedown 置 dragging=true 移动选区，mouseup 置 dragging=false 并派发 thaw（增量补算）
  const outside = state.doc.toString().indexOf('下文');
  g.LivePreview.setDragging(true);
  state = state.update({ selection: EditorSelection.cursor(outside) }).state;
  g.LivePreview.setDragging(false);
  state = state.update({ effects: g.LivePreview.thaw.of(null) }).state;
  assert.equal(g.LivePreview.isHidden(state, eqPos), true);
});

test('buildBlockReplacement: Mermaid 源码含反引号围栏时自动提升外层围栏长度', () => {
  const res = BlockEditor.buildBlockReplacement({
    kind: 'mermaid',
    source: 'graph TD\n  A["```code```"] --> B',
    isNew: false,
    docText: '```mermaid\nA-->B\n```',
    from: 0,
    to: 19,
  });
  assert.equal(res.insert, '````mermaid\ngraph TD\n  A["```code```"] --> B\n````');
});

test('wheelZoomFactor：普通滚轮每格 12%，触控板按滚动量连续缩放，横向滚动不缩放（FR-3104）', () => {
  const zoom = (deltaY, deltaMode = 0) => BlockEditor.wheelZoomFactor({ deltaY, deltaMode });
  const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} ≠ ${b}`);
  near(zoom(-100), 1.12); // Windows 一格
  near(zoom(-40), 1.12); // macOS 普通滚轮一格
  near(zoom(100), 1 / 1.12);
  near(zoom(-3, 1), 1.12); // 按行报告的滚轮
  near(zoom(0), 1);
  near(zoom(-2) ** 20, 1.12); // 触控板 20 次 2px 等于一格
  // 双指捏合（带 ctrlKey，每放大 1% 为 -1px）：缩放比例与手势一致
  const pinch = (deltaY) => BlockEditor.wheelZoomFactor({ deltaY, deltaMode: 0, ctrlKey: true });
  assert.ok(Math.abs(pinch(-5) ** 10 - 1.05 ** 10) < 0.03);
  near(pinch(5) * pinch(-5), 1);
});

test('resolveDialogAction：覆盖未修改、确认态与连续 Esc 的全部弹窗关闭/确认路径（specs/031 US2-6、US3-2、FR-3106）', () => {
  const act = BlockEditor.resolveDialogAction;

  // 未修改状态：Esc / 点× / 取消 / 遮罩均直接关闭；完成正常提交
  assert.equal(act({ dirty: false, confirming: false }, 'escape'), 'close');
  assert.equal(act({ dirty: false, confirming: false }, 'close-request'), 'close');
  assert.equal(act({ dirty: false, confirming: false }, 'commit'), 'commit');
  assert.equal(act({ dirty: false, confirming: false }, 'input'), 'noop');

  // 已修改、编辑中：Esc / 点× / 取消 / 遮罩 / 关窗进入确认态；完成直接提交
  assert.equal(act({ dirty: true, confirming: false }, 'escape'), 'confirm');
  assert.equal(act({ dirty: true, confirming: false }, 'close-request'), 'confirm');
  assert.equal(act({ dirty: true, confirming: false }, 'commit'), 'commit');
  assert.equal(act({ dirty: true, confirming: false }, 'input'), 'noop');

  // 已修改、确认态：再按 Esc、点继续编辑、直接输入均回到编辑；点×/遮罩维持确认态；放弃修改关闭；完成提交
  assert.equal(act({ dirty: true, confirming: true }, 'escape'), 'stay');
  assert.equal(act({ dirty: true, confirming: true }, 'stay'), 'stay');
  assert.equal(act({ dirty: true, confirming: true }, 'input'), 'stay');
  assert.equal(act({ dirty: true, confirming: true }, 'close-request'), 'confirm');
  assert.equal(act({ dirty: true, confirming: true }, 'discard'), 'close');
  assert.equal(act({ dirty: true, confirming: true }, 'commit'), 'commit');
});
