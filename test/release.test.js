// 发布规则与发布流程的判断（specs/033 FR-3306 至 FR-3310）；每条规则一个违规样例（SC-3304）
const test = require('node:test');
const assert = require('node:assert/strict');

const rules = () => import('../scripts/release-check.mjs');
const flow = () => import('../scripts/release-flow.mjs');
const now = Date.parse('2027-01-20T00:00:00Z');
const spec = { id: '940', dir: '940-x', target: '1.4.0', status: '已实现', p1: ['US1-1'] };
const facts = (version, o = {}) => ({
  packageVersion: version,
  cargoVersion: version,
  changelog: `# 更新日志\n\n## [${version}] - 2027-01-20\n`,
  releases: [
    { tag: 'v1.3.0', date: '2026-12-31T00:00:00Z', prerelease: false },
    { tag: 'v1.3.1', date: '2027-01-02T00:00:00Z', prerelease: false },
  ],
  commits: ['fix(editor): x'],
  specs: [spec],
  marked: new Set(['940 US1-1']),
  manual: [],
  checklists: {},
  now,
  ...o,
});
const run = async (version, o) => (await rules()).checkRelease(version, facts(version, o));
const pass = { block: [], warn: [] };

test('合规的版本没有拦截与提醒', async () => {
  for (const v of ['1.4.0', '1.3.2', '1.4.0-beta.1']) assert.deepEqual(await run(v), pass, v);
});

test('033 US3-3 版本号不一致、更新日志缺少一节、版本号格式不对时拦截', async () => {
  assert.match((await run('1.3.2', { packageVersion: '1.3.1' })).block[0], /package\.json/);
  assert.match((await run('1.3.2', { cargoVersion: '1.3.1' })).block[0], /Cargo\.toml/);
  assert.match((await run('1.3.2', { changelog: '## [1.3.1]' })).block[0], /CHANGELOG/);
  assert.deepEqual(await run('1.4.0-beta.1', { changelog: '' }), pass, '预发行版不要求');
  assert.match((await run('1.3')).block[0], /格式不对/);
});

test('033 US2-5 已公开的版本号拦截', async () => {
  const r = await run('1.3.1');
  assert.equal(r.block.length, 1);
  assert.match(r.block[0], /已经公开/);
});

test('033 US3-2 里程碑的规格未实现、场景未覆盖、checklist 未通过时拦截并列出', async () => {
  assert.match((await run('1.4.0', { specs: [{ ...spec, status: '已批准' }] })).block[0], /940-x.*已批准/);
  assert.match((await run('1.4.0', { marked: new Set() })).block[0], /940 US1-1/);
  for (const mark of ['❌', '⏳'])
    assert.match((await run('1.4.0', { checklists: { '940-x': `| US1-1 | ${mark} |` } })).block[0], /940-x\/checklist\.md.*US1-1/);
  assert.deepEqual(await run('1.4.0', { specs: [{ ...spec, target: '1.5.0', status: '草稿' }] }), pass, '其他版本的规格不影响');
});

test('033 US4-4、US4-5 人工项缺失、失败，或 P1 未验证且未接受风险时拦截', async () => {
  const item = { scene: '940 US1-1', level: 'P1', reason: '输入法', steps: '操作', expected: '预期', result: '通过', note: '' };
  const manual = (o) => run('1.4.0', { manual: [{ ...item, ...o }] });
  assert.match((await run('1.4.0', { manual: undefined })).block[0], /release-1\.4\.0-manual\.md/);
  assert.match((await manual({ result: '失败' })).block[0], /失败/);
  assert.match((await manual({ result: '未验证', note: '没有设备' })).block[0], /接受风险/);
  assert.deepEqual(await manual({ result: '未验证', note: '没有设备，维护者接受风险' }), pass);
  assert.deepEqual(await manual({ result: '未验证', level: 'P2', note: '没有设备' }), pass);
});

test('033 US3-4 修订版不满 7 天、含功能或重构提交时只提醒', async () => {
  const soon = await run('1.3.2', { now: Date.parse('2027-01-05T00:00:00Z') });
  assert.deepEqual(soon.block, []);
  assert.match(soon.warn[0], /v1\.3\.1.*不满 7 天/);
  const mixed = await run('1.3.2', { commits: ['feat(x): a', 'refactor: b', 'fix: c', 'docs: feat'] });
  assert.deepEqual(mixed.block, []);
  assert.equal(mixed.warn.length, 2);
});

test('033 US3-1 读不到发布记录时不当作通过', async () => {
  const { collect } = await rules();
  assert.throws(() =>
    collect(`${__dirname}/..`, '1.3.0', () => {
      throw new Error('没有登录');
    }),
  );
});

test('033 US1-5 只有全部是文档时才跳过真实应用检查', async () => {
  const { docsOnly } = await flow();
  assert.equal(docsOnly(['README.md', 'specs/033-x/spec.md', '.specify/memory/a.json', 'LICENSE']), true);
  for (const f of ['src/app.js', 'package.json', '.github/workflows/ci.yml', 'test/a.test.js'])
    assert.equal(docsOnly(['README.md', f]), false, f);
  assert.equal(docsOnly([]), false, '读取出错时照常执行');
});

test('033 US2-3、US2-4 任一检查缺失或失败都不公开；X.Y.0 须确认', async () => {
  const { mayPublish } = await flow();
  const ok = { rules: 'success', 'check-win': 'success', 'check-mac': 'success', approve: 'skipped' };
  assert.equal(mayPublish('1.3.1', ok).ok, true);
  assert.equal(mayPublish('1.3.0-beta.1', ok).ok, true);
  assert.deepEqual(mayPublish('1.3.0', ok).need, ['approve']);
  assert.equal(mayPublish('1.3.0', { ...ok, approve: 'success' }).ok, true);
  for (const n of ['rules', 'check-win', 'check-mac'])
    for (const bad of ['failure', 'cancelled', 'skipped', undefined]) assert.deepEqual(mayPublish('1.3.1', { ...ok, [n]: bad }).need, [n]);
  assert.equal(mayPublish('1.3.1', { ...ok, approve: 'failure' }).ok, false);
});

test('033 US2-6 草稿附件与检查过的文件逐一相同才公开', async () => {
  const { compareAssets } = await flow();
  const checked = { 'a.exe': '11', 'b.dmg': '22' };
  const asset = (name, sha) => ({ name, digest: `sha256:${sha}` });
  assert.deepEqual(compareAssets(checked, [asset('a.exe', '11'), asset('b.dmg', '22')]), []);
  assert.match(compareAssets(checked, [asset('a.exe', '11')])[0], /缺少 b\.dmg/);
  assert.match(compareAssets(checked, [asset('a.exe', '11'), asset('b.dmg', '33')])[0], /不同/);
  assert.match(compareAssets(checked, [asset('a.exe', '11'), asset('b.dmg', '22'), asset('c', '0')])[0], /多出 c/);
  assert.match(compareAssets(checked, [asset('a.exe', '11'), { name: 'b.dmg', digest: null }])[0], /不同/);
  assert.equal(compareAssets({}, []).length, 1);
});

test('只重跑没有分到机器的任务；真正失败的不重跑', async () => {
  const { shouldRetry } = await flow();
  const lost = { name: 'build-mac', conclusion: 'cancelled', runner_name: '', steps: [] };
  const ok = { name: 'build-win', conclusion: 'success', runner_name: 'x', steps: [{}] };
  const skipped = { name: 'draft', conclusion: 'skipped', steps: [] };
  assert.equal(shouldRetry([ok, lost, skipped]), true);
  assert.equal(shouldRetry([ok, lost, { ...ok, conclusion: 'failure' }]), false);
  assert.equal(shouldRetry([ok, { ...lost, runner_name: 'x', steps: [{}] }]), false, '维护者中途取消的不重跑');
  assert.equal(shouldRetry([ok, skipped]), false);
});

test('紧急放行：没有执行的可以放行，已执行且失败的不得放行', async () => {
  const { override } = await flow();
  const job = (name, conclusion, steps = [{}]) => ({ name, conclusion, runner_name: steps.length ? 'x' : '', steps });
  const good = [job('rules', 'success'), job('check-win', 'success')];
  assert.deepEqual(override([...good, job('check-mac', 'cancelled', [])]), { ok: true, failed: [], missing: ['check-mac'] });
  assert.equal(override([...good, job('check-mac', 'skipped', [])]).ok, true);
  assert.equal(override([...good, job('check-mac', 'failure')]).ok, false);
  assert.equal(override([...good, job('check-mac', 'cancelled')]).ok, false, '执行到一半被取消');
  assert.equal(override([job('rules', 'skipped', []), job('check-win', 'success'), job('check-mac', 'success')]).ok, false);
  assert.equal(override([...good, job('check-mac', 'success')]).ok, false, '没有缺少的检查时应走正常流程');
});

// 真正修改发布页的两个脚本：用假的 gh 记录调用，确认该拒绝时没有任何写操作
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

function withGh(releases, assets, script, args) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'inkmark-gh-'));
  try {
    for (const d of ['bin', 'out', 'checked']) fs.mkdirSync(path.join(dir, d));
    fs.writeFileSync(path.join(dir, 'out/a.exe'), 'a');
    fs.writeFileSync(path.join(dir, 'checked/win.json'), JSON.stringify({ 'a.exe': '11' }));
    fs.writeFileSync(path.join(dir, 'releases'), releases);
    fs.writeFileSync(path.join(dir, 'assets'), JSON.stringify(assets));
    // --jq 由真实的 gh 处理，这里直接给出筛选后的结果
    fs.writeFileSync(
      path.join(dir, 'bin/gh'),
      `#!/bin/bash\ncase "$*" in *"-X "*|"release "*) echo "$*" >> "${dir}/writes" ;; */assets*) cat "${dir}/assets" ;; *) cat "${dir}/releases" ;; esac\n`,
      { mode: 0o755 },
    );
    const r = spawnSync('bash', [path.join(__dirname, '../scripts', script), ...args.map((a) => a.replace('DIR', dir))], {
      cwd: path.join(__dirname, '..'),
      encoding: 'utf8',
      env: { ...process.env, PATH: `${dir}/bin:${process.env.PATH}`, GITHUB_REPOSITORY: 'o/r', RUNNER_TEMP: dir },
    });
    const log = path.join(dir, 'writes');
    return {
      ok: r.status === 0,
      out: r.stdout + r.stderr,
      writes: fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n') : [],
    };
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
const posix = { skip: process.platform === 'win32' && '脚本只在 Linux 上运行' };

test('033 US2-1、US2-5 建立草稿：已公开的拒绝，旧草稿先删除', posix, () => {
  const draft = (releases, tag = 'v1.3.1') => withGh(releases, [], 'draft-release.sh', [tag, 'DIR/out']);
  const fresh = draft('');
  assert.ok(fresh.ok, fresh.out);
  assert.equal(fresh.writes.length, 1);
  assert.match(fresh.writes[0], /^release create v1\.3\.1 .*a\.exe --draft --verify-tag/);
  assert.doesNotMatch(fresh.writes[0], /--prerelease/);
  assert.match(draft('', 'v1.3.0-beta.1').writes[0], /--prerelease/);
  assert.match(draft('7\ttrue\n').writes[0], /-X DELETE .*releases\/7$/);
  const published = draft('7\tfalse\n');
  assert.equal(published.ok, false);
  assert.deepEqual(published.writes, []);
});

test('033 US2-4、US2-6 公开：文件不一致、没有草稿或已公开时不写入', posix, () => {
  const publish = (releases, sha) =>
    withGh(releases, [{ name: 'a.exe', digest: `sha256:${sha}` }], 'publish-release.sh', ['v1.3.1', 'DIR/checked']);
  const good = publish('7\ttrue\n', '11');
  assert.ok(good.ok, good.out);
  assert.deepEqual(good.writes, ['api -X PATCH repos/o/r/releases/7 -F draft=false --jq .html_url']);
  for (const [releases, sha] of [
    ['7\ttrue\n', '22'],
    ['', '11'],
    ['7\tfalse\n', '11'],
    ['7\ttrue\n8\ttrue\n', '11'],
  ]) {
    const bad = publish(releases, sha);
    assert.equal(bad.ok, false);
    assert.deepEqual(bad.writes, []);
  }
});

test('工作流传入的任务列表（gh 的分页结果）能被读取', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'inkmark-jobs-'));
  try {
    const file = path.join(dir, 'jobs.json');
    const lost = { name: 'check-mac', conclusion: 'cancelled', runner_name: '', steps: [] };
    const ok = (name) => ({ name, conclusion: 'success', runner_name: 'x', steps: [{}] });
    fs.writeFileSync(
      file,
      JSON.stringify([
        { total_count: 3, jobs: [ok('rules'), ok('check-win')] },
        { total_count: 3, jobs: [lost] },
      ]),
    );
    const cli = (cmd) =>
      spawnSync(process.execPath, [path.join(__dirname, '../scripts/release-flow.mjs'), cmd, file], { encoding: 'utf8' }).stdout.trim();
    assert.equal(cli('should-retry'), 'true');
    assert.equal(cli('override'), 'check-mac');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
