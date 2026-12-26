// 右键菜单项（specs/014 FR-1402..FR-1404、specs/021 FR-2109）
const test = require('node:test');
const assert = require('node:assert/strict');
require('./helpers/registry');
const { blockItems, editorItems, inputItems } = require('../src/edit-menu');

const labels = (items) => items.map((i) => (i === '-' ? '-' : `${i.label}${i.disabled ? '(x)' : ''}`)).join(',');
const base = { hasSelection: false, canUndo: false, canRedo: false, readOnly: false };

test('正文：无选区、无历史', () => {
  assert.equal(labels(editorItems(base)), '文本格式,段落,插入,-,撤销(x),重做(x),-,剪切(x),复制(x),复制为富文本,粘贴,粘贴为纯文本,全选');
});

test('正文：有选区、可撤销重做，且文本格式支持激活态勾选', () => {
  const items = editorItems({ ...base, hasSelection: true, canUndo: true, canRedo: true, activeFormats: { bold: true, highlight: true } });
  assert.equal(labels(items), '文本格式,段落,插入,-,撤销,重做,-,剪切,复制,复制为富文本,粘贴,粘贴为纯文本,全选');
  const fmt = items.find((i) => i.label === '文本格式');
  assert.equal(fmt.children.find((i) => i.label === '加粗').checked, true);
  assert.equal(fmt.children.find((i) => i.label === '高亮').checked, true);
  assert.equal(fmt.children.find((i) => i.label === '斜体').checked, false);
});

test('只读：只有复制、复制为富文本、全选可用（specs/026 边界情况）', () => {
  const items = editorItems({ hasSelection: true, canUndo: true, canRedo: true, readOnly: true });
  assert.deepEqual(
    items.filter((i) => i !== '-' && !i.disabled).map((i) => i.label),
    ['复制', '复制为富文本', '全选'],
  );
});

test('Mermaid 与块级公式右键菜单为纯净对象专属菜单，不混入文本命令（specs/031 FR-3111）', () => {
  assert.equal(labels(blockItems({ kind: 'mermaid', readOnly: false })), '编辑图表,-,复制图表源码,复制为图片,-,删除图表');
  assert.equal(labels(blockItems({ kind: 'mermaid', readOnly: true })), '编辑图表(x),-,复制图表源码,复制为图片,-,删除图表(x)');
  assert.equal(labels(blockItems({ kind: 'math', readOnly: false })), '编辑公式,-,复制公式源码,复制为图片,-,删除公式');
  assert.equal(labels(blockItems({ kind: 'math', readOnly: true })), '编辑公式(x),-,复制公式源码,复制为图片,-,删除公式(x)');
});

test('链接、公式、图表的命令在顶部', () => {
  assert.equal(labels(editorItems({ ...base, link: 'a.md' })).split(',-,')[0], '打开链接,复制链接地址');
  assert.equal(labels(editorItems({ ...base, math: 'E=mc^2' })).split(',-,')[0], '复制公式');
  assert.equal(labels(editorItems({ ...base, mermaid: 'graph TD' })).split(',-,')[0], '复制图表源码,复制为图片');
});

// 逻辑快捷键，显示时由 contextmenu.js 按平台转换（specs/015）
test('菜单项的快捷键与键盘快捷键一致', () => {
  const flat = (list) => list.flatMap((i) => (i === '-' ? [] : i.children ? flat(i.children) : [i]));
  const shortcuts = Object.fromEntries(flat(editorItems(base)).map((i) => [i.label, i.shortcut]));
  assert.equal(shortcuts['撤销'], 'Mod+Z');
  assert.equal(shortcuts['重做'], 'Mod+Y');
  assert.equal(shortcuts['剪切'], 'Mod+X');
  assert.equal(shortcuts['复制'], 'Mod+C');
  assert.equal(shortcuts['粘贴'], 'Mod+V');
  assert.equal(shortcuts['粘贴为纯文本'], 'Mod+Shift+V');
  assert.equal(shortcuts['复制为富文本'], 'Mod+Shift+C');
  assert.equal(shortcuts['全选'], 'Mod+A');
  assert.equal(shortcuts['加粗'], 'Mod+B');
  assert.equal(shortcuts['斜体'], 'Mod+I');
  assert.equal(shortcuts['下划线'], 'Mod+U');
  assert.equal(shortcuts['表格'], 'Mod+T');
});

test('插入 ▸ 末尾列出 5 种提示块（specs/023 FR-2304）', () => {
  const insert = editorItems(base).find((i) => i.label === '插入');
  assert.equal(labels(insert.children), '表格,代码块,公式块,水平分割线,-,提示块：注意,提示块：提示,提示块：重要,提示块：警告,提示块：当心');
  assert.deepEqual(
    insert.children.slice(-5).map((i) => i.command),
    ['alert:note', 'alert:tip', 'alert:important', 'alert:warning', 'alert:caution'],
  );
});

test('输入框', () => {
  assert.equal(labels(inputItems({ hasSelection: false, readOnly: false })), '撤销,-,剪切(x),复制(x),粘贴,-,全选');
  assert.equal(labels(inputItems({ hasSelection: true, readOnly: true })), '撤销(x),-,剪切(x),复制,粘贴(x),-,全选');
});

test('图表复制为图片按图表尺寸输出，不取操作栏图标的尺寸（specs/031 FR-3102）', async (t) => {
  const { copyBlockImage } = require('../src/edit-menu');
  const rect = (width, height) => ({ getBoundingClientRect: () => ({ width, height }) });
  let size;
  const saved = {};
  const stub = (name, value) => {
    saved[name] = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { configurable: true, value });
  };
  stub('matchMedia', () => ({ matches: false }));
  stub('getComputedStyle', () => ({ backgroundColor: '#fff' }));
  stub('Render', { renderMermaid: async () => '<svg/>' });
  stub('ImageMenu', { toPng: async (_bytes, _ext, s) => ((size = s), 'png') });
  stub(
    'ClipboardItem',
    class {
      constructor(items) {
        this.items = items;
      }
    },
  );
  stub('navigator', { clipboard: { write: ([item]) => item.items['image/png'] } });
  t.after(() => {
    for (const [name, d] of Object.entries(saved)) d ? Object.defineProperty(globalThis, name, d) : delete globalThis[name];
  });
  const el = {
    classList: { contains: (c) => c === 'im-mermaid' },
    dataset: { source: 'flowchart TD' },
    // 与真实 DOM 一致：不加限定时先命中操作栏图标
    querySelector: (s) => (s === '.im-block-body svg' ? rect(192, 456) : rect(14, 14)),
  };
  await copyBlockImage(el, {});
  assert.deepEqual(size, { clientWidth: 384, clientHeight: 912 });
});
