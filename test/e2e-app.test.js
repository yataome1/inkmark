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

test('033 US1-4 只有 GitHub 的一次性机器才算 CI，本机设有 CI 变量不算', async () => {
  const { isDisposable } = await import('./e2e/env.mjs');
  assert.equal(isDisposable({ GITHUB_ACTIONS: 'true', RUNNER_ENVIRONMENT: 'github-hosted' }), true);
  for (const env of [
    {},
    { CI: 'true' },
    { CI: '1', GITHUB_ACTIONS: 'true' },
    { GITHUB_ACTIONS: 'true', RUNNER_ENVIRONMENT: 'self-hosted' },
  ])
    assert.equal(isDisposable(env), false, JSON.stringify(env));
});

test('剪贴板：没有执行完时也放回全部内容', { skip: process.platform !== 'darwin' && '只用于 macOS' }, async () => {
  const { execFileSync, spawnSync } = require('node:child_process');
  const name = `inkmark-test-${process.pid}`; // 另外的剪贴板，不碰本人的
  const js = (body) =>
    execFileSync(
      'osascript',
      ['-l', 'JavaScript', '-e', `ObjC.import('AppKit'); const pb = $.NSPasteboard.pasteboardWithName('${name}'); ${body}`],
      {
        encoding: 'utf8',
      },
    ).trim();
  const read = () => js("[pb.stringForType('public.html').js, pb.stringForType('public.utf8-plain-text').js].join('|')");
  js("pb.clearContents; pb.setStringForType('<b>原</b>', 'public.html'); pb.setStringForType('原', 'public.utf8-plain-text'); 1");
  try {
    const { keeper } = await import('./e2e/clipboard.mjs');
    const k = keeper(name);
    k.save();
    js("pb.setStringForType('测试', 'public.utf8-plain-text'); 1");
    k.save(); // 嵌套：操作文件选择对话框时再保存一次
    k.restoreAll();
    assert.equal(read(), '<b>原</b>|原');
    // 执行器中途退出
    const url = require('node:url').pathToFileURL(require('node:path').join(__dirname, 'e2e/clipboard.mjs')).href;
    const r = spawnSync(process.execPath, [
      '--input-type=module',
      '-e',
      `import { keeper } from '${url}'; keeper('${name}').save(); process.exit(130)`,
    ]);
    assert.equal(r.status, 130);
    assert.equal(read(), '<b>原</b>|原');
  } finally {
    js('pb.releaseGlobally; 1');
  }
});
