const test = require('node:test');
const assert = require('node:assert/strict');
const T = require('../src/table-utils');

const SAMPLE = '| 名称 | 代码 |\n| :--- | ---: |\n| 甲 | `a \\| b` |\n| 乙 | z \\| w |';

test('displayWidth: 中日韩计 2', () => {
  assert.equal(T.displayWidth('a中'), 3);
});

test('parseTable: 对齐、转义竖线（含行内代码）保持在单元格内', () => {
  const m = T.parseTable(SAMPLE);
  assert.deepEqual(m.align, ['left', 'right']);
  assert.deepEqual(m.rows, [
    ['名称', '代码'],
    ['甲', '`a \\| b`'],
    ['乙', 'z \\| w'],
  ]);
});

test('parseTable: 空单元格、缺少首尾竖线、行内单元格不足时补齐', () => {
  assert.deepEqual(T.parseTable('| a |  | c |\n|-|-|-|\n|  | 2 |').rows, [
    ['a', '', 'c'],
    ['', '2', ''],
  ]);
  assert.deepEqual(T.parseTable('a | b\n--|--\n1 | 2').rows, [
    ['a', 'b'],
    ['1', '2'],
  ]);
});

test('parseTable + formatTable: 引用块、列表前缀保留', () => {
  const quoted = T.parseTable('> | a |\n> | --- |\n> | 1 |');
  assert.equal(T.formatTable(quoted), '> | a   |\n> | --- |\n> | 1   |');
  const listed = T.parseTable('- | a |\n  | --- |\n  | 1 |');
  assert.equal(T.formatTable(listed), '- | a   |\n  | --- |\n  | 1   |');
});

test('formatTable: 按显示宽度与对齐方式排版', () => {
  assert.equal(
    T.formatTable(T.parseTable('| 名称 | b | c |\n| :-: | --: | --- |\n| x | yy | 中文字 |')),
    '| 名称  |    b | c      |\n| :---: | ---: | ------ |\n|   x   |   yy | 中文字 |'.replace('| 名称  |', '| 名称  |'),
  );
});

test('排版后再解析内容不变', () => {
  const m = T.parseTable(SAMPLE);
  const again = T.parseTable(T.formatTable(m));
  assert.deepEqual(again.rows, m.rows);
  assert.deepEqual(again.align, m.align);
});

const base = () => T.parseTable('| h1 | h2 |\n| --- | --- |\n| a | b |\n| c | d |');

test('insertRow: 在指定位置插入空行；支持在表头上方插入新表头（FR-2106）', () => {
  assert.deepEqual(T.insertRow(base(), 2).rows[2], ['', '']);
  assert.equal(T.insertRow(base(), 2).rows.length, 4);
  const withNewHeader = T.insertRow(base(), 0);
  assert.equal(withNewHeader.rows.length, 4);
  assert.deepEqual(withNewHeader.rows[0], ['', '']);
  assert.deepEqual(withNewHeader.rows[1], ['h1', 'h2']);
  assert.equal(T.insertRow(base(), -1).rows.length, 3);
});

test('deleteRow: 不能删除表头，至少保留 1 行数据（FR-207）', () => {
  assert.deepEqual(T.deleteRow(base(), 1).rows, [
    ['h1', 'h2'],
    ['c', 'd'],
  ]);
  assert.equal(T.deleteRow(base(), 0).rows.length, 3);
  const two = T.deleteRow(base(), 1);
  assert.equal(T.deleteRow(two, 1).rows.length, 2);
  assert.equal(T.canDeleteRow(two, 1), false);
});

test('moveRow: 表头不参与移动', () => {
  assert.deepEqual(T.moveRow(base(), 1, 2).rows.slice(1), [
    ['c', 'd'],
    ['a', 'b'],
  ]);
  assert.equal(T.moveRow(base(), 0, 1).rows[0][0], 'h1');
  assert.equal(T.moveRow(base(), 1, 0).rows[0][0], 'h1');
});

test('insertCol / deleteCol / moveCol 同步对齐与所有行', () => {
  const aligned = T.setAlign(base(), 1, 'right');
  const ins = T.insertCol(aligned, 1);
  assert.deepEqual(ins.align, [null, null, 'right']);
  assert.deepEqual(ins.rows[1], ['a', '', 'b']);
  const moved = T.moveCol(aligned, 1, 0);
  assert.deepEqual(moved.align, ['right', null]);
  assert.deepEqual(moved.rows[1], ['b', 'a']);
  assert.deepEqual(T.deleteCol(aligned, 0).rows[1], ['b']);
  const one = T.deleteCol(aligned, 0);
  assert.equal(T.canDeleteCol(one), false);
  assert.equal(T.deleteCol(one, 0).align.length, 1);
});

test('resize: 右侧/下方增删，内容保留，不小于表头 + 1 行、1 列', () => {
  const big = T.resize(base(), 4, 3);
  assert.deepEqual(big.rows[3], ['', '', '']);
  assert.deepEqual(big.rows[1], ['a', 'b', '']);
  assert.equal(big.align.length, 3);
  const small = T.resize(base(), 1, 0);
  assert.equal(small.rows.length, 2);
  assert.deepEqual(small.rows[1], ['a']);
});

test('createTable: 空表格是合法 GFM', () => {
  const text = T.formatTable(T.createTable(3, 2));
  assert.equal(text, '|     |     |\n| --- | --- |\n|     |     |\n|     |     |');
  assert.equal(T.parseTable(text).rows.length, 3);
});

test('sameCellText: 只差首尾空白视为相同（编辑单元格时光标不跳到开头）', () => {
  const { sameCellText, cellSource } = require('../src/table-utils');
  assert.equal(sameCellText('✅ / ', '✅ /'), true); // 删掉末尾的 ⏳ 后留下空格
  assert.equal(sameCellText('abc ', 'abc'), true); // 末尾输入空格
  assert.equal(sameCellText(' abc', 'abc'), true);
  assert.equal(sameCellText('a|b', 'a\\|b'), true); // 写回时 | 会转义
  assert.equal(sameCellText('a\nb', 'a b'), true);
  assert.equal(sameCellText('abc d', 'abc'), false);
  assert.equal(sameCellText('', 'abc'), false);
  assert.equal(cellSource('a|b\\|c\r\nd'), 'a\\|b\\|c d');
});

test('sliceSelection: 整表、连续行、连续列切片（specs/028 FR-2801/2802）', () => {
  const m = T.parseTable('| A | B | C |\n| :--- | :---: | ---: |\n| 1 | 2 | 3 |\n| 4 | 5 | 6 |\n| 7 | 8 | 9 |');
  const all = T.sliceSelection(m, { axis: 'all' });
  assert.equal(all.hasHeader, true);
  assert.equal(all.rows.length, 4);

  const rows = T.sliceSelection(m, { axis: 'row', from: 3, to: 1 });
  assert.equal(rows.hasHeader, false);
  assert.deepEqual(rows.rows, [
    ['1', '2', '3'],
    ['4', '5', '6'],
    ['7', '8', '9'],
  ]);
  assert.deepEqual(rows.align, ['left', 'center', 'right']);

  const cols = T.sliceSelection(m, { axis: 'col', from: 1, to: 2 });
  assert.equal(cols.hasHeader, true);
  assert.deepEqual(cols.align, ['center', 'right']);
  assert.deepEqual(cols.rows, [
    ['B', 'C'],
    ['2', '3'],
    ['5', '6'],
    ['8', '9'],
  ]);

  const rect = T.sliceSelection(m, { axis: 'rect', r0: 2, c0: 2, r1: 1, c1: 1 });
  assert.equal(rect.hasHeader, false);
  assert.deepEqual(rect.align, ['center', 'right']);
  assert.deepEqual(rect.rows, [
    ['2', '3'],
    ['5', '6'],
  ]);

  const rectHead = T.sliceSelection(m, { axis: 'rect', r0: 0, c0: 0, r1: 1, c1: 1 });
  assert.equal(rectHead.hasHeader, true);
  assert.deepEqual(rectHead.rows, [
    ['A', 'B'],
    ['1', '2'],
  ]);
});

test('pasteGrid: 单元格内多格网格粘贴并自动扩充行列（specs/028 FR-2804）', () => {
  const m = T.parseTable('| H1 | H2 | H3 |\n| --- | --- | --- |\n| a | b | c |\n| d | e | f |');
  const next = T.pasteGrid(m, 1, 1, [
    ['x1', 'x2', 'x3'],
    ['y1', 'y2', 'y3'],
    ['z1', 'z2', 'z3'],
  ]);
  assert.equal(next.rows.length, 4);
  assert.equal(next.align.length, 4);
  assert.deepEqual(next.rows[0], ['H1', 'H2', 'H3', '']);
  assert.deepEqual(next.rows[1], ['a', 'x1', 'x2', 'x3']);
  assert.deepEqual(next.rows[2], ['d', 'y1', 'y2', 'y3']);
  assert.deepEqual(next.rows[3], ['', 'z1', 'z2', 'z3']);
});

test('buildTableHtml: 输出浅色内联样式 HTML 与 data-inkmark 标记（specs/028 FR-2803）', () => {
  const m = T.parseTable('| H1 | H2 |\n| :--- | ---: |\n| a | b |');
  const html = T.buildTableHtml(T.sliceSelection(m, { axis: 'all' }));
  assert.match(html, /data-inkmark="table"/);
  assert.match(html, /data-inkmark-header="1"/);
  assert.match(html, /<thead>/);
  assert.match(html, /text-align:right/);
  assert.doesNotMatch(html, /font-size/i);
  const noHead = T.buildTableHtml(T.sliceSelection(m, { axis: 'row', from: 1, to: 1 }));
  assert.match(noHead, /data-inkmark-header="0"/);
  assert.doesNotMatch(noHead, /<thead>/);
});

test('cellSource: 连续竖线与偶数前导反斜杠均正确转义，避免列劈裂', () => {
  assert.equal(T.cellSource('a|b'), 'a\\|b');
  assert.equal(T.cellSource('a\\|b'), 'a\\|b');
  assert.equal(T.cellSource('a||b'), 'a\\|\\|b');
  assert.equal(T.cellSource('a\\\\|b'), 'a\\\\\\|b');
  assert.equal(T.cellSource('|'), '\\|');
});

test('parseTable: 缺少分隔行的单行输入不抛异常', () => {
  const m = T.parseTable('| A | B |');
  assert.deepEqual(m.rows, [['A', 'B']]);
  assert.deepEqual(m.align, [null, null]);
});
