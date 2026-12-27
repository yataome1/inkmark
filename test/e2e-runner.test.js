// 自动验收的执行与判定（specs/033 FR-3305、FR-3311）
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const load = () => import('./e2e/runner.mjs');
const scenarios = { 1: { name: '甲' }, 2: { name: '乙' } };
/** 依次返回 outcomes 中的结果，记录调用 */
function fake(outcomes) {
  const calls = [];
  return { calls, attempt: async (id, round, n) => (calls.push([id, round, n]), outcomes[id].shift()) };
}

test('首次通过不重试', async () => {
  const { runAll, verdict } = await load();
  const f = fake({ 1: [{}], 2: [{}] });
  const results = await runAll({ scenarios, ids: ['1', '2'], attempt: f.attempt });
  assert.deepEqual(f.calls, [
    ['1', 1, 1],
    ['2', 1, 1],
  ]);
  assert.deepEqual(verdict(results, ['1', '2']), { ok: true, passed: 2, unstable: 0, failed: 0, missing: [] });
});

test('033 US5-3 重试后通过为“不稳定”，算通过并保留第一次的原因', async () => {
  const { runAll, verdict } = await load();
  const f = fake({ 1: [{ error: '超时', step: '保存' }, {}] });
  const results = await runAll({ scenarios, ids: ['1'], attempt: f.attempt });
  assert.equal(results[0].result, '不稳定');
  assert.equal(results[0].firstError, '超时');
  assert.equal(verdict(results, ['1']).ok, true);
});

test('两次失败为“失败”，最多重试一次', async () => {
  const { runAll, verdict } = await load();
  const f = fake({ 1: [{ error: 'a' }, { error: 'b' }, {}] });
  const results = await runAll({ scenarios, ids: ['1'], attempt: f.attempt });
  assert.equal(results[0].result, '失败');
  assert.equal(results[0].error, 'b');
  assert.equal(f.calls.length, 2);
  assert.equal(verdict(results, ['1']).ok, false);
});

test('场景之外抛出的错误算失败，不中断其余场景', async () => {
  const { runAll } = await load();
  const attempt = async (id) => {
    if (id === '1') throw new Error('应用没有启动');
    return {};
  };
  const results = await runAll({ scenarios, ids: ['1', '2'], attempt });
  assert.deepEqual(
    results.map((r) => r.result),
    ['失败', '通过'],
  );
});

test('033 US5-4 没有执行任何场景、缺少场景或编号不存在时判为失败', async () => {
  const { runAll, verdict } = await load();
  assert.equal(verdict([], []).ok, false);
  const one = await runAll({ scenarios, ids: ['1'], attempt: async () => ({}) });
  assert.deepEqual(verdict(one, ['1', '2']).missing, ['2']);
  assert.equal(verdict(one, ['1', '2']).ok, false);
  assert.equal(verdict(one, ['1'], 2).ok, false, '重复次数不足');
  const unknown = await runAll({ scenarios, ids: ['99'], attempt: async () => ({}) });
  assert.equal(verdict(unknown, ['99']).ok, false);
});

test('033 US4-1 摘要按场景合并多次执行，并转义表格字符', async () => {
  const { runAll, verdict, summary } = await load();
  const f = fake({ 1: [{}, { error: 'a|b\nc', step: '保存' }, { error: 'a|b\nc', step: '保存' }] });
  const results = await runAll({ scenarios, ids: ['1'], repeat: 2, attempt: f.attempt });
  const text = summary({ commit: 'abcdef123456', os: 'X', build: '测试构建', results }, verdict(results, ['1'], 2));
  assert.match(text, /❌ 未通过/);
  assert.match(text, /\| 1 \| 甲 \| 通过 1，失败 1 \| \d{4}-\d\d-\d\d \d\d:\d\d:\d\d \|.*保存：a\\\|b<br>c \|/);
});

test('033 US1-3 失败时写明场景、步骤、期望与实际，并保存现场', async () => {
  const { attempt } = await import('./e2e/run.mjs');
  const { TEST_ID } = await import('./e2e/app.mjs');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'inkmark-runner-'));
  try {
    const binary = path.join(dir, 'fake');
    fs.writeFileSync(binary, TEST_ID); // 只用于通过“测试构建”检查，不会启动
    const failing = {
      name: '假场景',
      async run(t) {
        t.step('保存');
        assert.equal('实际内容', '期望内容', '磁盘内容');
      },
    };
    const r = await attempt({ 1: failing }, binary, dir, '1', 1, 1);
    assert.equal(r.step, '保存');
    assert.match(r.error, /磁盘内容/);
    const saved = JSON.parse(fs.readFileSync(path.join(dir, '1', '1-1.json'), 'utf8'));
    assert.deepEqual([saved.step, saved.expected, saved.actual], ['保存', '期望内容', '实际内容']);
    assert.ok(fs.existsSync(path.join(dir, '1', '1-1.log')));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'inkmark-runner-'));

test('033 US5-4 重复次数不是正整数时判为失败', async () => {
  const { verdict } = await load();
  const { run } = await import('./e2e/run.mjs');
  for (const n of [0, -1, 1.5, NaN]) {
    assert.equal(verdict([], ['1'], n).ok, false, String(n));
    await assert.rejects(run({ binary: 'x', repeat: n, out: path.join(os.tmpdir(), 'inkmark-不会建立') }), /--repeat/);
  }
});

test('033 US5-4 场景与规格的“首批场景”表一一对应，少载入一个文件即失败', async () => {
  const { scenarios: real } = await import('./e2e/scenarios/index.mjs');
  const text = fs.readFileSync(path.join(__dirname, '../specs/033-automated-acceptance/spec.md'), 'utf8');
  const table = text.slice(text.indexOf('### 首批场景'), text.indexOf('### 历史缺陷'));
  const ids = [...table.matchAll(/^\| (\d+) \|/gm)].map((m) => m[1]);
  assert.equal(ids.length, 20);
  assert.deepEqual(Object.keys(real), ids);
});

test('没有文字的错误仍算失败', async () => {
  const { runAll, reason } = await load();
  for (const e of [new Error(''), undefined, null, '']) {
    const attempt = async () => {
      throw e;
    };
    const [r] = await runAll({ scenarios, ids: ['1'], attempt });
    assert.equal(r.result, '失败');
    assert.ok(reason(e));
  }
  assert.equal((await runAll({ scenarios, ids: ['1'], attempt: async () => ({ error: '' }) }))[0].result, '失败');
  const { attempt } = await import('./e2e/run.mjs');
  const { TEST_ID } = await import('./e2e/app.mjs');
  const dir = tmp();
  try {
    fs.writeFileSync(path.join(dir, 'fake'), TEST_ID);
    const silent = {
      async run() {
        throw undefined;
      },
    };
    assert.ok((await attempt({ 1: silent }, path.join(dir, 'fake'), dir, '1', 1, 1)).error);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('033 US1-4 --out 指向有其他文件的文件夹时拒绝，不清空', async () => {
  const { prepareOut } = await import('./e2e/run.mjs');
  const dir = tmp();
  try {
    const note = path.join(dir, '笔记.md');
    fs.writeFileSync(note, 'x');
    assert.throws(() => prepareOut(dir), /其他文件/);
    assert.ok(fs.existsSync(note));
    const out = path.join(dir, 'out');
    prepareOut(out);
    fs.writeFileSync(path.join(out, 'old'), '');
    prepareOut(out); // 上一次的结果可以清空
    assert.ok(!fs.existsSync(path.join(out, 'old')));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('033 US4-1 记录的每行有场景编号、结果、提交、系统、时间与构建类型', async () => {
  const { runAll, verdict } = await load();
  const { writeRecord } = await import('./e2e/run.mjs');
  const dir = tmp();
  const kept = process.env.GITHUB_STEP_SUMMARY;
  delete process.env.GITHUB_STEP_SUMMARY;
  try {
    const results = await runAll({ scenarios, ids: ['1'], attempt: async () => ({}) });
    writeRecord(dir, 'dmg', { build: '安装包', results }, verdict(results, ['1']));
    const [row] = JSON.parse(fs.readFileSync(path.join(dir, 'dmg.json'), 'utf8')).results;
    for (const k of ['id', 'result', 'commit', 'os', 'time']) assert.ok(row[k], k);
    assert.equal(row.build, '安装包');
  } finally {
    if (kept !== undefined) process.env.GITHUB_STEP_SUMMARY = kept;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('033 US2-2 覆盖安装后版本不对或文件没有替换时失败', async () => {
  const { assertUpgraded } = await import('./e2e/package.mjs');
  const old = { version: '1.3.0', sha: 'a' };
  assert.doesNotThrow(() => assertUpgraded(old, { version: '1.3.1', sha: 'b' }, '1.3.1'));
  assert.throws(() => assertUpgraded(old, old, '1.3.1'), /版本/);
  assert.throws(() => assertUpgraded(old, { version: '1.3.1', sha: 'a' }, '1.3.1'), /已替换/);
});
