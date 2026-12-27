// 验收覆盖（specs/033 FR-3312 至 FR-3314）：编号 033 及以后、状态为“已实现”的规格，每个 P1 场景须有自动测试或人工项。
// 用法：node scripts/acceptance.mjs
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const FIRST = 33;
/** 人工项只限于这些原因（FR-3313）；增加类别须先修改规格 */
export const REASONS = ['输入法', '触控板与触摸', '多显示器缩放', '外部应用', '特定系统或硬件', '首次打开安全提示', '整体视觉'];
export const RESULTS = ['通过', '失败', '未验证'];

/** 读取规格头部与 P1 场景编号；故事标题形如“### 用户故事 1 —— … (P1)” */
export function parseSpec(dir, text) {
  const head = (name) => text.match(new RegExp(`\\*\\*${name}\\*\\*:\\s*([^|\\n]+)`))?.[1].trim() ?? '';
  const p1 = [];
  let story = null;
  let listing = false;
  for (const line of text.split(/\r?\n/)) {
    const h = line.match(/^### 用户故事 (\d+)\s.*[（(](P\d)[)）]/);
    if (h) {
      story = { n: h[1], p1: h[2] === 'P1' };
      listing = false;
    } else if (/^#{2,3} /.test(line)) story = null;
    else if (/^\*\*验收场景\*\*/.test(line)) listing = true;
    else if (story?.p1 && listing) {
      const item = line.match(/^(\d+)\. /);
      if (item) p1.push(`US${story.n}-${item[1]}`);
    }
  }
  return { id: dir.slice(0, 3), dir, target: head('目标版本').match(/^\d+\.\d+\.\d+/)?.[0] ?? '', status: head('状态'), p1 };
}

/** 人工项短列表：| 场景 | 级别 | 原因 | 操作步骤 | 预期 | 结果 | 备注 |；表头与分隔行之外的每一行都读入，写错的由 manualProblems 指出 */
export function parseManual(text) {
  const rows = [];
  for (const line of text.split(/\r?\n/)) {
    const c = line.split(/(?<!\\)\|/).map((s) => s.trim());
    if (c.length < 3 || c[0] || c[1] === '场景' || c.slice(1, -1).every((s) => /^:?-+:?$/.test(s))) continue;
    const [, scene, level = '', reason = '', steps = '', expected = '', result = '', note = ''] = c;
    rows.push({ scene, level, reason, steps, expected, result, note });
  }
  return rows;
}

/** 短列表自身的格式问题；specs 用于核对级别 */
export function manualProblems(rows, specs = []) {
  const out = [];
  const p1 = new Set(specs.flatMap((s) => s.p1.map((x) => `${s.id} ${x}`)));
  for (const r of rows) {
    if (!/^\d{3} US\d+-\d+$/.test(r.scene)) out.push(`人工项“${r.scene}”：场景须写成“940 US1-1”的形式，每行一个`);
    if (!/^P[1-3]$/.test(r.level)) out.push(`人工项 ${r.scene}：级别须为 P1、P2 或 P3`);
    else if (p1.has(r.scene) && r.level !== 'P1') out.push(`人工项 ${r.scene}：规格中为 P1，不能写成 ${r.level}`);
    if (!REASONS.includes(r.reason)) out.push(`人工项 ${r.scene}：原因“${r.reason}”不在允许的类别中（${REASONS.join('、')}）`);
    if (!r.steps || !r.expected) out.push(`人工项 ${r.scene}：缺少操作步骤或预期`);
    if (!RESULTS.includes(r.result)) out.push(`人工项 ${r.scene}：结果须为${RESULTS.join('、')}`);
    if (r.result === '未验证' && !r.note) out.push(`人工项 ${r.scene}：未验证须在备注中写明原因`);
  }
  return out;
}

/** 没有自动测试、也没有登记为人工项的 P1 场景 */
export function uncovered(spec, marked, manual) {
  const listed = new Set([...marked, ...manual.map((r) => r.scene)]);
  return spec.p1.map((s) => `${spec.id} ${s}`).filter((s) => !listed.has(s));
}

/** 测试与工作流中出现的标注，形如“033 US1-1”，可连写“033 US1-1、US1-2” */
export function marks(text) {
  const out = new Set();
  for (const [, id, list] of text.matchAll(/(?<!\d)(\d{3}) (US\d+-\d+(?:、US\d+-\d+)*)/g))
    for (const s of list.split('、')) out.add(`${id} ${s}`);
  return out;
}

const files = (dir) =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(join(dir, e.name)) : [join(dir, e.name)]));

/** 读取仓库中的规格、标注与人工项 */
export function load(root) {
  const specs = readdirSync(join(root, 'specs'))
    .filter((d) => /^\d{3}-/.test(d) && existsSync(join(root, 'specs', d, 'spec.md')))
    .map((d) => parseSpec(d, readFileSync(join(root, 'specs', d, 'spec.md'), 'utf8')));
  const marked = new Set();
  for (const dir of ['test', 'src-tauri/src', '.github/workflows'])
    for (const f of files(join(root, dir))) if (/\.(m?js|rs|ya?ml)$/.test(f)) for (const m of marks(readFileSync(f, 'utf8'))) marked.add(m);
  const manual = {};
  for (const f of readdirSync(join(root, 'specs'))) {
    const v = f.match(/^release-(\d+\.\d+\.\d+)-manual\.md$/)?.[1];
    if (v) manual[v] = parseManual(readFileSync(join(root, 'specs', f), 'utf8'));
  }
  return { specs, marked, manual };
}

export function check({ specs, marked, manual }) {
  const problems = Object.values(manual).flatMap((rows) => manualProblems(rows, specs));
  for (const s of specs) {
    if (Number(s.id) < FIRST || s.status !== '已实现') continue;
    if (!s.p1.length) problems.push(`${s.dir}：没有找到 P1 场景`);
    for (const x of uncovered(s, marked, manual[s.target] ?? [])) problems.push(`${x}：没有自动测试，也没有登记为人工项`);
  }
  return problems;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const problems = check(load(fileURLToPath(new URL('..', import.meta.url))));
  for (const p of problems) console.log(p);
  console.log(problems.length ? `${problems.length} 个问题` : '验收覆盖检查通过');
  process.exitCode = problems.length ? 1 : 0;
}
