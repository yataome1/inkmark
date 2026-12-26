// 版本历史对话框的选择逻辑（specs/022 FR-2206）：用最小的 DOM 桩在 Node 中运行。
const test = require('node:test');
const assert = require('node:assert/strict');

class Node_ {
  constructor(tag) {
    this.tagName = tag;
    this.children = [];
    this.attrs = {};
    this.listeners = {};
    this.textContent = '';
    this.className = '';
    this.disabled = false;
    this.hidden = false;
    const self = this;
    this.classList = {
      toggle(c, on) {
        const set = new Set(self.className.split(' ').filter(Boolean));
        if (on) set.add(c);
        else set.delete(c);
        self.className = [...set].join(' ');
      },
      contains: (c) => self.className.split(' ').includes(c),
    };
  }
  append(...nodes) {
    this.children.push(...nodes.filter((n) => typeof n === 'object'));
  }
  replaceChildren(...nodes) {
    this.children = [];
    this.append(...nodes);
  }
  setAttribute(k, v) {
    this.attrs[k] = v;
  }
  addEventListener(type, fn) {
    this.listeners[type] = fn;
  }
  click() {
    return this.listeners.click?.({ target: this });
  }
  get firstElementChild() {
    return this.children[0];
  }
  all() {
    return [this, ...this.children.flatMap((c) => c.all())];
  }
  querySelectorAll(sel) {
    const cls = sel.slice(1);
    return this.all().filter((n) => n !== this && n.className.split(' ').includes(cls));
  }
}

global.document = { createElement: (tag) => new Node_(tag) };
global.Icons = require('../src/icons');
global.DialogUi = require('../src/dialog-ui');
global.LineDiff = require('../src/line-diff');
global.DocFormat = require('../src/doc-format');
const HistoryDialog = require('../src/history-dialog');

const tick = () => new Promise((r) => setImmediate(r));

function deferred() {
  let resolve, reject;
  const promise = new Promise((a, b) => ((resolve = a), (reject = b)));
  return { promise, resolve, reject };
}

async function setup() {
  const reads = {};
  const api = {
    historyList: async () => ({
      tooLarge: false,
      versions: [
        { id: 'new', time: 2, source: 'save', size: 3 },
        { id: 'old', time: 1, source: 'save', size: 3 },
      ],
    }),
    showError: async () => {},
    historyRead: (_, id) => (reads[id] = deferred()).promise,
  };
  const dialog = new Node_('dialog');
  dialog.showModal = () => (dialog.open = true);
  dialog.close = () => (dialog.open = false);
  const restored = [];
  const d = HistoryDialog.create({
    dialog,
    api,
    onStatus: () => {},
    currentText: () => 'current',
    onRestore: (raw) => restored.push(raw),
    confirmClear: async () => false,
  });
  await d.open({ path: '/x/a.md', name: 'a.md' });
  const find = (text) => dialog.all().find((n) => n.tagName === 'button' && n.textContent === text);
  const items = dialog.all().filter((n) => n.className.split(' ').includes('history-item'));
  return { reads, restored, restore: find('恢复此版本'), copy: find('复制全文'), items };
}

test('读取完成前禁用恢复与复制，完成后作用于新选中的版本', async () => {
  const { reads, restored, restore, copy, items } = await setup();
  assert.equal(restore.disabled, true, '首个版本读取中');
  reads.new.resolve('new text');
  await tick();
  assert.equal(restore.disabled, false);

  items[1].click(); // 选中较早的版本，读取尚未完成
  assert.equal(restore.disabled, true);
  assert.equal(copy.disabled, true);
  assert.ok(items[1].classList.contains('selected'));
  restore.click();
  assert.deepEqual(restored, [], '读取完成前不会恢复之前的版本');

  reads.old.resolve('old text');
  await tick();
  restore.click();
  assert.deepEqual(restored, ['old text']);
});

test('读取失败时回到之前的选择', async () => {
  const { reads, restored, restore, items } = await setup();
  reads.new.resolve('new text');
  await tick();
  items[1].click();
  reads.old.reject(new Error('busy'));
  await tick();
  assert.ok(items[0].classList.contains('selected'));
  assert.ok(!items[1].classList.contains('selected'));
  assert.equal(restore.disabled, false);
  restore.click();
  assert.deepEqual(restored, ['new text']);
});

test('较早发起的读取晚到时被忽略', async () => {
  const { reads, restored, restore, items } = await setup();
  items[1].click(); // 首个版本仍在读取时切换
  reads.old.resolve('old text');
  await tick();
  reads.new.resolve('new text');
  await tick();
  restore.click();
  assert.deepEqual(restored, ['old text']);
});
