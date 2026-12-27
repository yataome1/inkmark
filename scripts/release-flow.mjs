// 发布流程中的判断（specs/033 plan 第 4 至 7 节），供各工作流调用。只做判断，不修改发布页。
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

/** 只改文档时跳过真实应用检查；列表为空（读取出错）时照常执行 */
export const docsOnly = (files) =>
  files.length > 0 && files.every((f) => f.endsWith('.md') || f.startsWith('specs/') || f.startsWith('.specify/') || f === 'LICENSE');

export const isMilestone = (version) => /^\d+\.\d+\.0$/.test(version);

/** 能否公开：任一检查缺失、跳过或失败都不公开（033 US2-3、US2-4） */
export function mayPublish(version, results) {
  const need = ['rules', 'check-win', 'check-mac'].filter((n) => results[n] !== 'success');
  const approved = isMilestone(version) ? results.approve === 'success' : ['success', 'skipped'].includes(results.approve);
  if (!approved) need.push('approve');
  return { ok: need.length === 0, need };
}

/** 草稿附件须与检查过的文件一一对应且摘要相同（033 US2-6）。checked：{ 文件名: sha256 }；assets：GitHub 的附件 */
export function compareAssets(checked, assets) {
  const problems = [];
  if (!Object.keys(checked).length) problems.push('没有检查过的文件');
  const seen = Object.fromEntries(assets.map((a) => [a.name, a.digest]));
  for (const [name, sha] of Object.entries(checked)) {
    if (!(name in seen)) problems.push(`草稿中缺少 ${name}`);
    else if (seen[name] !== `sha256:${sha}`) problems.push(`${name} 与检查过的文件不同`);
  }
  for (const name of Object.keys(seen)) if (!(name in checked)) problems.push(`草稿中多出 ${name}，没有检查过`);
  return problems;
}

/** 任务没有分到机器就被取消（1.2.4 的 macOS 任务） */
const noRunner = (j) => j.conclusion === 'cancelled' && !j.runner_name && !(j.steps ?? []).length;

/** 只有未成功的任务都是没有分到机器，或因此被跳过时才重跑 */
export function shouldRetry(jobs) {
  const bad = jobs.filter((j) => !['success', 'skipped'].includes(j.conclusion));
  return bad.length > 0 && bad.every(noRunner);
}

/** 紧急放行：已执行且失败的不得放行；返回没有执行的检查 */
export function override(jobs, names = ['rules', 'check-win', 'check-mac']) {
  const failed = [];
  const missing = [];
  for (const n of names) {
    const j = jobs.find((x) => x.name === n);
    if (j?.conclusion === 'success') continue;
    if (!j || j.conclusion === 'skipped' || noRunner(j)) missing.push(n);
    else failed.push(n); // 失败、超时、执行到一半被取消
  }
  return { ok: failed.length === 0 && missing.length > 0 && !missing.includes('rules'), failed, missing };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [cmd, ...args] = process.argv.slice(2);
  const json = (f) => JSON.parse(readFileSync(f, 'utf8'));
  const jobs = (f) => json(f).flatMap((page) => page.jobs); // gh api --paginate --slurp 的结果
  const fail = (lines) => {
    for (const l of lines) console.log(l);
    process.exitCode = lines.length ? 1 : 0;
  };
  if (cmd === 'docs-only') console.log(docsOnly(readFileSync(0, 'utf8').split('\n').filter(Boolean)));
  else if (cmd === 'may-publish') fail(mayPublish(args[0].replace(/^v/, ''), JSON.parse(args[1])).need.map((n) => `未通过：${n}`));
  else if (cmd === 'is-milestone') console.log(isMilestone(args[0].replace(/^v/, '')));
  else if (cmd === 'hash') {
    const sums = Object.fromEntries(
      readdirSync(args[0]).map((f) => [
        f,
        createHash('sha256')
          .update(readFileSync(join(args[0], f)))
          .digest('hex'),
      ]),
    );
    writeFileSync(args[1], JSON.stringify(sums, null, 2));
    console.log(sums);
  } else if (cmd === 'compare')
    fail(compareAssets(Object.assign({}, ...readdirSync(args[0]).map((f) => json(join(args[0], f)))), json(args[1])));
  else if (cmd === 'should-retry') console.log(shouldRetry(jobs(args[0])));
  else if (cmd === 'override') {
    const r = override(jobs(args[0]));
    if (r.ok) console.log(r.missing.join('、'));
    else fail([r.failed.length ? `已执行且失败，不得放行：${r.failed.join('、')}` : `不能放行：没有缺少的检查，或发布规则未执行`]);
  } else fail([`未知命令 ${cmd}`]);
}
