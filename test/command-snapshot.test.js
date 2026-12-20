// 重构前后命令与快捷键逐项相同（specs/027 NFR-2701、SC-002）：与重构前生成的固件比较。
const test = require('node:test');
const assert = require('node:assert/strict');
const { snapshot } = require('./helpers/command-snapshot');
const fixture = require('./fixtures/command-snapshot.json');

test('前端快照与重构前的固件相同（两个平台）', () => {
  const now = snapshot();
  assert.deepEqual(now.mac, fixture.mac, 'macOS 例外表');
  for (const os of ['windows', 'macos']) {
    for (const part of Object.keys(fixture[os])) assert.deepEqual(now[os][part], fixture[os][part], `${os} ${part}`);
    assert.deepEqual(Object.keys(now[os]), Object.keys(fixture[os]), os);
  }
});
