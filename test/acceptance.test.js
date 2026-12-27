// 验收覆盖（specs/033 FR-3312 至 FR-3314）
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const mod = () => import('../scripts/acceptance.mjs');
const SPEC = `# x
**特性分支**: \`940-x\` | **目标版本**: 1.4.0 | **状态**: 已实现
### 用户故事 1 —— 甲 (P1)
1. 这不是场景
**验收场景**
1. 一
2. 二
### 用户故事 2 —— 乙 (P2)
**验收场景**
1. 三
### 首批场景
1. 四
`;
const row = (o) => {
  const r = { scene: '940 US1-2', level: 'P1', reason: '输入法', steps: '操作', expected: '预期', result: '通过', note: '', ...o };
  return `| ${r.scene} | ${r.level} | ${r.reason} | ${r.steps} | ${r.expected} | ${r.result} | ${r.note} |`;
};

test('读取规格头部与 P1 场景', async () => {
  const { parseSpec } = await mod();
  assert.deepEqual(parseSpec('940-x', SPEC), { id: '940', dir: '940-x', target: '1.4.0', status: '已实现', p1: ['US1-1', 'US1-2'] });
});

test('标注可以连写', async () => {
  const { marks } = await mod();
  assert.deepEqual([...marks('// 940 US1-1、US1-2\n940 US2-1 1940 US9-9')], ['940 US1-1', '940 US1-2', '940 US2-1']);
});

test('033 US4-2 没有测试也没有人工项的 P1 场景被指出', async () => {
  const { check, parseSpec, parseManual } = await mod();
  const spec = parseSpec('940-x', SPEC);
  const base = { specs: [spec], marked: new Set(['940 US1-1']) };
  assert.deepEqual(check({ ...base, manual: {} }), ['940 US1-2：没有自动测试，也没有登记为人工项']);
  assert.deepEqual(check({ ...base, manual: { '1.4.0': parseManual(row({})) } }), []);
  assert.deepEqual(check({ ...base, specs: [{ ...spec, status: '已批准' }], manual: {} }), [], '未实现的规格不检查');
  assert.deepEqual(check({ ...base, specs: [{ ...spec, id: '032' }], manual: {} }), [], '032 及以前不检查');
});

test('033 US4-3 人工项须写明允许的原因、步骤、结果；未验证须写原因', async () => {
  const { manualProblems, parseManual } = await mod();
  const problems = (o) => manualProblems(parseManual(row(o)));
  assert.deepEqual(problems({}), []);
  assert.match(problems({ reason: '太麻烦' })[0], /不在允许的类别/);
  assert.match(problems({ steps: '' })[0], /缺少操作步骤/);
  assert.match(problems({ result: '✅' })[0], /结果须为/);
  assert.match(problems({ result: '未验证' })[0], /写明原因/);
});

test('033 US4-5 人工项的编号、级别写错时指出，不忽略该行', async () => {
  const { check, manualProblems, parseManual, parseSpec } = await mod();
  const specs = [parseSpec('940-x', SPEC)];
  const head = '| 场景 | 级别 | 原因 | 操作步骤 | 预期 | 结果 | 备注 |\n|---|---|---|---|---|---|---|\n';
  assert.deepEqual(parseManual(head), []);
  const problems = (o) => manualProblems(parseManual(head + row(o)), specs);
  assert.deepEqual(problems({}), []);
  for (const scene of ['940 US1-1、US1-2', '940 FR-9401', 'US1-2', ''])
    assert.match(problems({ scene, result: '失败' })[0], /场景须写成/, scene);
  for (const level of ['P2', 'P3']) assert.match(problems({ level })[0], /规格中为 P1/);
  assert.match(problems({ level: '' })[0], /级别须为/);
  assert.equal(check({ specs, marked: new Set(['940 US1-1']), manual: { '1.4.0': parseManual(head + row({ level: 'P2' })) } }).length, 1);
});

test('本仓库的规格全部覆盖', async () => {
  const { check, load } = await mod();
  assert.deepEqual(check(load(path.join(__dirname, '..'))), []);
});
