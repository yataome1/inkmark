const test = require('node:test');
const assert = require('node:assert/strict');
const DefaultEditor = require('../src/default-editor.js');

test('guideSteps: Windows 提供打开系统默认应用设置按钮与 2 步说明 (FR-1903)', () => {
  const g = DefaultEditor.guideSteps('windows');
  assert.equal(g.hasSettingsButton, true);
  assert.equal(g.steps.length, 2);
  assert.match(g.summary, /专属 Markdown 文档图标/);
});

test('guideSteps: macOS 提供访达“显示简介”引导且不显示 Windows 设置按钮 (FR-1903)', () => {
  const g = DefaultEditor.guideSteps('macos');
  assert.equal(g.hasSettingsButton, false);
  assert.equal(g.steps.length, 3);
  assert.match(g.steps.join(' '), /显示简介/);
  assert.match(g.steps.join(' '), /全部更改/);
});
