// 检查将要公开的安装包（specs/033 FR-3307）。只在 CI 的一次性机器上执行：会安装、卸载并清空 Inkmark 的数据。
// 用法：node test/e2e/package.mjs portable <免安装版.exe>
//       node test/e2e/package.mjs setup <上一版安装程序.exe> <新安装程序.exe>
//       node test/e2e/package.mjs dmg <安装包.dmg>
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { isTestBuild, launch, sandbox, until } from './app.mjs';

const TEXT = '# 安装包检查\r\n\r\n正文\r\n';

/** 公开的程序中不得有测试用的控制接口（NFR-3301） */
function assertPublic(binary) {
  assert.ok(!isTestBuild(binary) && !readFileSync(binary).includes('INKMARK_E2E'), `${binary} 含有测试接口`);
}

/** 启动程序并打开文件，核对标题与内容，正常退出后文件不变 */
async function opens(binary, box) {
  assertPublic(binary);
  const file = join(box.docs, '安装包检查.md');
  writeFileSync(file, TEXT);
  const app = await launch(binary, box, [file]);
  try {
    assert.match((await app.state()).title, /安装包检查\.md/);
    assert.equal(await app.run(() => editor.getValue()), TEXT.replaceAll('\r\n', '\n'));
    await app.quit();
  } finally {
    await app.kill();
  }
  assert.equal(readFileSync(file, 'utf8'), TEXT, '文件不变');
  return file;
}

async function portable(binary) {
  await opens(binary, sandbox(binary));
}

async function setup(previous, next) {
  const dir = join(process.env.LOCALAPPDATA, 'Inkmark');
  const binary = join(dir, 'inkmark.exe');
  const silent = (exe) => execFileSync(exe, ['/S'], { timeout: 180000 });
  const version = () =>
    execFileSync('powershell', ['-NoProfile', '-Command', `(Get-Item '${binary}').VersionInfo.ProductVersion`], {
      encoding: 'utf8',
    }).trim();
  silent(previous);
  const old = version();
  const box = sandbox(binary);
  const settings = join(box.dirs.settings, 'settings.json');
  mkdirSync(box.dirs.settings, { recursive: true });
  writeFileSync(settings, JSON.stringify({ zoom: 1.2 }));
  const kept = () => assert.equal(JSON.parse(readFileSync(settings, 'utf8')).zoom, 1.2, '设置保留');
  silent(next);
  console.log(`覆盖安装：${old} → ${version()}`);
  kept();
  const file = await opens(binary, box);
  kept();
  silent(join(dir, 'uninstall.exe')); // 卸载程序会复制自身后退出，稍后才删除文件
  await until('程序已删除', () => !existsSync(binary), 60000);
  assert.equal(readFileSync(file, 'utf8'), TEXT, '用户文档仍在');
  kept();
}

async function dmg(image) {
  const volume = mkdtempSync(join(tmpdir(), 'inkmark-dmg-'));
  const app = '/Applications/Inkmark.app';
  execFileSync('hdiutil', ['attach', '-nobrowse', '-readonly', '-mountpoint', volume, image]);
  try {
    assert.ok(readdirSync(volume).includes('Inkmark.app'), '安装包中有 Inkmark.app');
    rmSync(app, { recursive: true, force: true });
    execFileSync('ditto', [join(volume, 'Inkmark.app'), app]);
  } finally {
    execFileSync('hdiutil', ['detach', '-force', volume]);
  }
  assertPublic(join(app, 'Contents/MacOS/inkmark'));
  const dir = mkdtempSync(join(homedir(), 'inkmark-check-'));
  const file = join(dir, '安装包检查.md');
  writeFileSync(file, TEXT);
  const ask = (script) => execFileSync('osascript', ['-e', script], { encoding: 'utf8', timeout: 30000 }).trim();
  const running = () => ask('application "/Applications/Inkmark.app" is running') === 'true';
  execFileSync('open', ['-a', app, file]);
  await until(
    '窗口标题',
    () => ask('tell application "System Events" to get name of windows of process "inkmark"').includes('安装包检查.md'),
    40000,
  );
  ask('tell application "System Events" to tell process "inkmark"\nset frontmost to true\nkeystroke "q" using command down\nend tell');
  await until('正常退出', () => !running(), 20000);
  assert.equal(readFileSync(file, 'utf8'), TEXT, '文件不变');
}

assert.ok(process.env.CI, '只能在 CI 上执行：会安装、卸载并清空 Inkmark 的数据');
const [kind, ...files] = process.argv.slice(2);
await { portable, setup, dmg }[kind](...files.map((f) => resolve(f)));
console.log(`通过 安装包检查 ${kind}`);
