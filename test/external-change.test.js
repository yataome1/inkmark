const test = require('node:test');
const assert = require('node:assert/strict');
const ExternalChange = require('../src/external-change.js');

test('decide: 干净的活动标签被外部修改 → 自动重载并显示状态栏提示 (FR-1802/1803)', () => {
  assert.deepEqual(ExternalChange.decide({ kind: 'modified', dirty: false, active: true }), {
    action: 'reload',
    externalState: null,
    status: '文件已在外部更新，已重新加载',
  });
});

test('decide: 干净的后台标签被外部修改 → 静默重载且不打扰当前状态栏 (FR-1807)', () => {
  assert.deepEqual(ExternalChange.decide({ kind: 'modified', dirty: false, active: false }), {
    action: 'reload',
    externalState: null,
    status: null,
  });
});

test('decide: 有未保存修改的标签被外部修改 → 显示冲突提示条，不覆盖 (FR-1806)', () => {
  assert.deepEqual(ExternalChange.decide({ kind: 'modified', dirty: true, active: true }), {
    action: 'prompt',
    externalState: 'modified',
    status: null,
  });
  assert.deepEqual(ExternalChange.decide({ kind: 'modified', dirty: true, active: false }), {
    action: 'prompt',
    externalState: 'modified',
    status: null,
  });
});

test('decide: 文件被外部删除 → 标记未保存并显示删除提示条 (FR-1808)', () => {
  assert.deepEqual(ExternalChange.decide({ kind: 'deleted', dirty: false, active: true }), {
    action: 'deleted',
    externalState: 'deleted',
    status: null,
  });
  assert.deepEqual(ExternalChange.decide({ kind: 'deleted', dirty: true, active: false }), {
    action: 'deleted',
    externalState: 'deleted',
    status: null,
  });
});

test('decide: 未知事件类型忽略', () => {
  assert.deepEqual(ExternalChange.decide({ kind: 'unknown', dirty: false, active: true }), {
    action: 'ignore',
    externalState: null,
    status: null,
  });
});
