const test = require('node:test');
const assert = require('node:assert');

const load = () => import('../scripts/check-fixes.mjs');
const app = ['src/app.js'];

test('修复提交改动应用代码却没有测试时报告', async () => {
  const { missingTest } = await load();
  assert.equal(missingTest({ message: 'fix(tabs): 切换标签', files: app }), true);
  assert.equal(missingTest({ message: 'fix: 保存', files: ['src-tauri/src/lib.rs'], rustDiff: '+let a = 1;' }), true);
  assert.equal(missingTest({ message: 'fix: 保存\n\n未加测试：', files: app }), true);
});

test('附有测试或写明原因的修复提交通过', async () => {
  const { missingTest } = await load();
  assert.equal(missingTest({ message: 'fix: a', files: [...app, 'test/tabs.test.js'] }), false);
  assert.equal(missingTest({ message: 'fix: a', files: ['src-tauri/src/a.rs'], rustDiff: '+    assert_eq!(a, 1);' }), false);
  assert.equal(missingTest({ message: 'fix: a\n\n未加测试：只影响系统绘制的图标', files: app }), false);
});

test('不是修复或没有改动应用代码的提交不检查', async () => {
  const { missingTest } = await load();
  assert.equal(missingTest({ message: 'feat: a', files: app }), false);
  assert.equal(missingTest({ message: 'fix(ci): a', files: ['.github/workflows/ci.yml'] }), false);
});
