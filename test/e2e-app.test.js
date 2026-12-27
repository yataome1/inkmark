// 自动验收不得碰到本人的 Inkmark 数据（specs/033 FR-3303）
const test = require('node:test');
const assert = require('node:assert/strict');

const app = () => import('./e2e/app.mjs');

test('033 US1-4 非 CI 环境拒绝公开版与管理员身份', async () => {
  const { assertSafe } = await app();
  assert.throws(() => assertSafe({ ci: false, testBuild: false, admin: false }), /本机只能执行测试构建/);
  assert.throws(() => assertSafe({ ci: false, testBuild: true, admin: true }), /普通用户身份/);
  assert.doesNotThrow(() => assertSafe({ ci: false, testBuild: true, admin: false }));
  assert.doesNotThrow(() => assertSafe({ ci: true, testBuild: false, admin: true }));
});

test('033 US1-4 测试构建的数据目录与公开版不同', async () => {
  const { dataDirs, TEST_ID } = await app();
  process.env.APPDATA ??= 'appdata';
  process.env.LOCALAPPDATA ??= 'localappdata';
  const [mine, pub] = [dataDirs(true, 'home'), dataDirs(false, 'home')];
  for (const k of ['settings', 'data']) {
    assert.ok(mine[k].endsWith(TEST_ID));
    assert.ok(!pub[k].endsWith(TEST_ID));
  }
});
