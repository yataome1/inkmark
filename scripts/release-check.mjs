// 发布规则（specs/033 FR-3310）。推送标签前在本机执行，推送后由 release.yml 再执行一次。
// 用法：npm run release:check -- 1.3.0
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { load, manualProblems, uncovered } from './acceptance.mjs';

const REPO = 'yataome1/inkmark';
const DAY = 86400000;

/** checklist.md 中表示未通过或未验证的写法：符号、未勾选的方框，或表格中以这些字开头的一格 */
const UNFINISHED = /❌|⏳|⚠|☐|\[ \]|\|\s*\**(未通过|未验证|失败|部分)/;

/**
 * 返回 { block, warn }，每项为一句说明与处理办法。
 * facts：packageVersion、cargoVersion、changelog、releases（已公开的 [{ tag, date, prerelease }]）、
 *   commits（自上一个正式版以来的提交标题）、specs、marked、manual（undefined 为没有短列表）、checklists（{ 规格目录: 文本 }）、now
 */
export function checkRelease(version, facts) {
  const block = [];
  const warn = [];
  const m = version.match(/^(\d+)\.(\d+)\.(\d+)(-[0-9A-Za-z.-]+)?$/);
  if (!m) return { block: [`版本号“${version}”格式不对，应形如 1.3.0 或 1.3.0-beta.1`], warn };
  const [, major, minor, patch, pre] = m;

  for (const [file, v] of [
    ['package.json', facts.packageVersion],
    ['src-tauri/Cargo.toml', facts.cargoVersion],
  ])
    if (v !== version) block.push(`${file} 的版本是 ${v}，与 ${version} 不一致：先修改版本号`);
  if (facts.releases.some((r) => r.tag === `v${version}`)) block.push(`${version} 已经公开，不能再次发布：请使用新的版本号`);
  if (pre) return { block, warn };

  if (!facts.changelog.split(/\r?\n/).some((l) => l.startsWith(`## [${version}]`)))
    block.push(`CHANGELOG.md 中没有 ${version} 的一节：按版本规则第 6 节补写`);

  if (patch === '0') {
    const unfinished = facts.specs.filter((s) => s.target === version);
    for (const s of unfinished) {
      if (s.status !== '已实现') block.push(`${s.dir}：状态为“${s.status}”，不是“已实现”`);
      for (const x of uncovered(s, facts.marked, facts.manual ?? [])) block.push(`${x}：没有自动测试，也没有登记为人工项`);
      const open = (facts.checklists[s.dir] ?? '').split(/\r?\n/).filter((l) => UNFINISHED.test(l));
      for (const l of open) block.push(`${s.dir}/checklist.md 有未通过或未验证的项目：${l.trim().slice(0, 80)}`);
    }
    if (!facts.manual) block.push(`缺少人工项短列表 specs/release-${version}-manual.md（没有人工项时只保留表头）`);
    else {
      block.push(...manualProblems(facts.manual, facts.specs));
      for (const r of facts.manual) {
        if (r.result === '失败') block.push(`人工项 ${r.scene} 失败`);
        if (r.result === '未验证' && r.level === 'P1' && !/^接受风险[：:]\s*\S/.test(r.note))
          block.push(`人工项 ${r.scene}（P1）未验证：完成验证，或由维护者把备注写成“接受风险：原因”`);
      }
    }
  } else {
    const last = facts.releases
      .filter((r) => !r.prerelease && r.tag !== `v${version}` && r.tag.startsWith(`v${major}.${minor}.`) && !r.tag.endsWith('.0'))
      .sort((a, b) => new Date(b.date) - new Date(a.date))[0];
    if (last && facts.now - new Date(last.date) < 7 * DAY)
      warn.push(`上一个修订版 ${last.tag} 于 ${last.date.slice(0, 10)} 公开，不满 7 天：一般修复可以合并到下次发布`);
    for (const c of facts.commits.filter((x) => /^(feat|refactor)(\(.*\))?!?:/.test(x))) warn.push(`修订版包含非修复的提交：${c}`);
  }
  return { block, warn };
}

/** 收集事实；读不到发布记录时抛出，不当作通过 */
export function collect(root, version, run = (cmd, args) => execFileSync(cmd, args, { cwd: root, encoding: 'utf8' })) {
  const read = (f) => readFileSync(join(root, f), 'utf8');
  const releases = JSON.parse(run('gh', ['api', '--paginate', '--slurp', `repos/${REPO}/releases?per_page=100`]))
    .flat()
    .filter((r) => !r.draft)
    .map((r) => ({ tag: r.tag_name, date: r.published_at, prerelease: r.prerelease }));
  const stable = releases.filter((r) => !r.prerelease && r.tag !== `v${version}`).sort((a, b) => new Date(b.date) - new Date(a.date))[0];
  const { specs, marked, manual } = load(root);
  const checklists = {};
  for (const s of specs) {
    const f = join('specs', s.dir, 'checklist.md');
    if (existsSync(join(root, f))) checklists[s.dir] = read(f);
  }
  return {
    packageVersion: JSON.parse(read('package.json')).version,
    cargoVersion: read('src-tauri/Cargo.toml').match(/^version\s*=\s*"([^"]+)"/m)?.[1],
    changelog: read('CHANGELOG.md'),
    releases,
    commits: stable
      ? run('git', ['log', '--format=%s', `${stable.tag}..HEAD`])
          .split('\n')
          .filter(Boolean)
      : [],
    specs,
    marked,
    manual: manual[version],
    checklists,
    now: Date.now(),
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const version = (process.argv[2] ?? '').replace(/^v/, '');
  let r;
  try {
    r = checkRelease(version, collect(fileURLToPath(new URL('..', import.meta.url)), version));
  } catch (e) {
    r = { block: [`未能检查：${e.message.split('\n')[0]}`], warn: [] };
  }
  for (const x of r.block) console.log(`拦截  ${x}`);
  for (const x of r.warn) console.log(`提醒  ${x}`);
  console.log(
    r.block.length
      ? `${version} 不能发布：${r.block.length} 项须处理`
      : `${version} 可以发布${r.warn.length ? `，${r.warn.length} 项提醒` : ''}`,
  );
  process.exitCode = r.block.length ? 1 : 0;
}
