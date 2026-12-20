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

test('bannerContent: 外部修改与删除的文案和按钮不变 (specs/018)', () => {
  const modified = ExternalChange.bannerContent('modified', 'Ctrl+S');
  assert.deepEqual(
    modified.buttons.map((b) => b.label),
    ['重新加载', '保留当前内容'],
  );
  assert.match(ExternalChange.bannerContent('deleted', 'Ctrl+S').message, /按 Ctrl\+S 可重新保存/);
  assert.equal(ExternalChange.bannerContent(null, 'Ctrl+S'), null);
  assert.equal(ExternalChange.bannerContent('unknown', 'Ctrl+S'), null);
});

test('bannerContent: 恢复提示条的三种状态 (specs/022 FR-2202)', () => {
  const recovered = ExternalChange.bannerContent('recovered', 'Ctrl+S');
  assert.equal(recovered.message, '已恢复上次未保存的修改。');
  assert.deepEqual(
    recovered.buttons.map((b) => [b.label, b.action, !!b.primary]),
    [
      ['查看差异', 'diff', true],
      ['丢弃恢复内容', 'discard', false],
    ],
  );
  const changed = ExternalChange.bannerContent('recovered-changed', 'Ctrl+S');
  assert.match(changed.message, /磁盘上的文件在此期间已变化/);
  assert.equal(changed.buttons.length, 2);
  const deleted = ExternalChange.bannerContent('recovered-deleted', '⌘S');
  assert.match(deleted.message, /原文件已不存在，按 ⌘S 可保存回原路径/);
  assert.deepEqual(
    deleted.buttons.map((b) => b.label),
    ['知道了'],
    '没有可比较的磁盘版本，不提供查看差异',
  );
  for (const state of ['modified', 'deleted', 'recovered', 'recovered-changed', 'recovered-deleted']) {
    const { buttons } = ExternalChange.bannerContent(state, 'Ctrl+S');
    assert.ok(buttons.length <= 2 && buttons.filter((b) => b.primary).length <= 1, state);
  }
});

test('bannerContent: 大文件提示条，次按钮“仍切换到即时渲染”与链接按钮“知道了”（specs/025 FR-2502）', () => {
  assert.deepEqual(ExternalChange.bannerContent('large-file', 'Ctrl+S'), {
    message: '文件较大，已用源代码模式打开以保证流畅。',
    buttons: [
      { label: '仍切换到即时渲染', action: 'live' },
      { label: '知道了', action: 'dismiss', link: true },
    ],
  });
});
