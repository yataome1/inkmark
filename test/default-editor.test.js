const test = require('node:test');
const assert = require('node:assert/strict');
const DefaultEditor = require('../src/default-editor.js');

test('guideSteps: Windows 提供打开系统设置按钮与 2 步说明 (FR-1903)', () => {
  const g = DefaultEditor.guideSteps('windows');
  assert.equal(g.hasSettingsButton, true);
  assert.equal(g.steps.length, 2);
  assert.match(g.steps.join(' '), /\.md.*Inkmark/);
});

test('guideSteps: Windows 10 只能打开默认应用总页，步骤不同 (FR-1903)', () => {
  const g = DefaultEditor.guideSteps('windows', { legacySettings: true });
  assert.equal(g.hasSettingsButton, true);
  assert.equal(g.steps.length, 2);
  assert.match(g.steps[0], /按文件类型/);
});

test('guideSteps: macOS 提供访达“显示简介”引导且不显示 Windows 设置按钮 (FR-1903)', () => {
  const g = DefaultEditor.guideSteps('macos');
  assert.equal(g.hasSettingsButton, false);
  assert.equal(g.steps.length, 3);
  assert.match(g.steps.join(' '), /显示简介/);
  assert.match(g.steps.join(' '), /全部更改/);
});
