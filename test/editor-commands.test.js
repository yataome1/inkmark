// 编辑器排版命令单元测试（specs/006 FR-012、Batch 3B）
const test = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./cm-harness');
const TableUtils = require('../src/table-utils');
const CellFormat = require('../src/cell-format');
const EditorCommands = require('../src/editor-commands');

function makeView(doc, from, to = from) {
  const g = load();
  globalThis.CM = g.CM;
  globalThis.TableUtils = TableUtils;
  globalThis.CellFormat = CellFormat;
  const { EditorState, EditorSelection } = g.CM;
  const view = {
    state: EditorState.create({ doc, selection: EditorSelection.range(from, to) }),
    dispatch(...specs) {
      this.state = this.state.update(...specs).state;
    },
  };
  return view;
}

test('toggleWrap: 粗体/斜体往返切换且 ** 内嵌 * 不误判', () => {
  const view = makeView('hello world', 0, 5);
  const cmd = EditorCommands.formatCommands(view);

  cmd.bold();
  assert.equal(view.state.doc.toString(), '**hello** world');
  assert.deepEqual([view.state.selection.main.from, view.state.selection.main.to], [2, 7]);

  // 在 **hello** 内部再套斜体，不能把外层 ** 误当作斜体拆掉
  cmd.italic();
  assert.equal(view.state.doc.toString(), '***hello*** world');

  // 单独斜体往返
  const view2 = makeView('hello', 0, 5);
  const cmd2 = EditorCommands.formatCommands(view2);
  cmd2.italic();
  assert.equal(view2.state.doc.toString(), '*hello*');
  cmd2.italic();
  assert.equal(view2.state.doc.toString(), 'hello');
});

test('setLinePrefix & toggleQuote: 标题、列表、任务与引用切换', () => {
  const view = makeView('第一行\n第二行', 0, 7);
  const cmd = EditorCommands.formatCommands(view);

  cmd.heading(2);
  assert.equal(view.state.doc.toString(), '## 第一行\n## 第二行');
  cmd.heading(2);
  assert.equal(view.state.doc.toString(), '第一行\n第二行');

  cmd['ordered-list']();
  assert.equal(view.state.doc.toString(), '1. 第一行\n2. 第二行');

  cmd.quote();
  assert.equal(view.state.doc.toString(), '> 1. 第一行\n> 2. 第二行');
  cmd.quote();
  assert.equal(view.state.doc.toString(), '1. 第一行\n2. 第二行');
});

test('insertLink & clear-format: 链接光标定位与行内格式清除', () => {
  const view = makeView('Inkmark', 0, 7);
  const cmd = EditorCommands.formatCommands(view);

  cmd.link();
  assert.equal(view.state.doc.toString(), '[Inkmark]()');
  assert.equal(view.state.selection.main.head, 10);

  const view2 = makeView('**粗体** 和 `代码`', 0, 13);
  EditorCommands.formatCommands(view2)['clear-format']();
  assert.equal(view2.state.doc.toString(), '粗体 和 代码');
});
