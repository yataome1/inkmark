// 执行真实应用场景（specs/033）。
// 用法：npm run e2e -- [--binary <程序>] [--only 2,4] [--repeat N] [--out <新的或空的文件夹>]；不给 --binary 时先构建测试版。
import { execFileSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, release, version } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { dataDirs, isTestBuild, launch, mac, sandbox } from './app.mjs';
import { disposable } from './env.mjs';
import { reason, runAll, summary, verdict } from './runner.mjs';
import { scenarios } from './scenarios/index.mjs';

const root = fileURLToPath(new URL('../..', import.meta.url));

/** 构建测试版：独立的应用标识，不影响本机的 Inkmark */
export function buildTest() {
  const npm = (...args) => execFileSync('npm', args, { cwd: root, stdio: 'inherit', shell: !mac });
  if (!existsSync(join(root, 'src/vendor/cm.js'))) npm('run', 'vendor');
  npm('exec', '--', 'tauri', 'build', '--debug', '--no-bundle', '--features', 'e2e', '--config', 'test/e2e/tauri.e2e.json');
  return join(root, 'src-tauri/target/debug', mac ? 'inkmark' : 'inkmark.exe');
}

export const osName = () =>
  mac ? `macOS ${execFileSync('sw_vers', ['-productVersion'], { encoding: 'utf8' }).trim()}` : `${version()} ${release()}`;

/** 执行一次场景；失败时把截图、日志与页面状态存到 out/<编号>/（FR-3304） */
export async function attempt(scenarios, binary, out, id, round, n) {
  const box = sandbox(binary);
  const apps = [];
  const notes = [];
  let step = '打开后';
  let failure;
  try {
    const work = scenarios[id].run({
      box,
      note: (s) => notes.push(s),
      step: (s) => (step = s),
      async launch(files) {
        const before = step;
        step = '启动应用';
        const app = await launch(binary, box, files);
        step = before;
        apps.push(app);
        return app;
      },
    });
    // 应用或调试接口不再回应时不能一直等下去
    let timer;
    const limit = new Promise((_, reject) => (timer = setTimeout(() => reject(new Error('场景超过 2 分钟没有结束')), 120000)));
    await Promise.race([work, limit]).finally(() => clearTimeout(timer));
  } catch (e) {
    failure = reason(e);
    const dir = join(out, String(id));
    mkdirSync(dir, { recursive: true });
    const name = `${round}-${n}`;
    const last = apps.at(-1);
    const read = async (fn) =>
      last
        ? await Promise.resolve()
            .then(fn)
            .catch((x) => `读取失败：${x.message}`)
        : '应用没有启动';
    const seen = {
      step,
      error: failure,
      expected: e?.expected,
      actual: e?.actual,
      page: await read(() =>
        last.run(() => ({
          text: editor.getValue().slice(0, 2000),
          status: document.querySelector('#statusbar').innerText,
          tabs: document.querySelector('#tabbar').innerText,
          bar: document.querySelector('#external-bar').innerText,
          dialog: document.querySelector('dialog[open]')?.innerText,
          focus: `${document.activeElement?.tagName}#${document.activeElement?.id}.${document.activeElement?.className}`,
        })),
      ),
      window: await read(() => last.state()),
      dialog: await read(() => last.dialog()),
      controls: await read(() => last.controls?.()),
    };
    writeFileSync(join(dir, `${name}.json`), JSON.stringify(seen, null, 2));
    writeFileSync(join(dir, `${name}.log`), last?.log() ?? '');
    const shot = await read(() => last.screenshot(join(dir, `${name}.png`)));
    if (typeof shot === 'string') notes.push(`截图${shot}`);
  }
  for (const a of apps) await a.kill();
  box.remove();
  return { error: failure, step: failure && step, notes };
}

/** CI 上执行测试构建时，确认公开版的设置没有被动过（033 US1-4）。本机不检查：本人的 Inkmark 可能正在运行 */
function guardPublicSettings(binary) {
  if (!disposable || !isTestBuild(binary)) return () => {};
  const { settings } = dataDirs(false, homedir());
  const file = join(settings, 'settings.json');
  mkdirSync(settings, { recursive: true });
  if (!existsSync(file)) writeFileSync(file, JSON.stringify({ theme: 'dark', zoom: 1.3 }));
  const mark = readFileSync(file, 'utf8');
  return () => {
    if (readFileSync(file, 'utf8') !== mark) throw new Error(`测试改动了公开版的设置 ${file}`);
  };
}

const MARK = '.inkmark-e2e';

/** 清空上一次的结果。只清空由本程序建立的文件夹，以免 --out 误指本人的文件夹 */
export function prepareOut(out) {
  if (existsSync(out) && readdirSync(out).length && !existsSync(join(out, MARK)))
    throw new Error(`${out} 中有其他文件，不能用来存放结果：请换一个新的或空的文件夹`);
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  writeFileSync(join(out, MARK), '');
}

/** 每行写明提交、系统与构建类型（US4-1、FR-3311），并把表格写入运行页摘要 */
export function writeRecord(dir, name, { build, results }, v) {
  const commit = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim();
  const os = osName();
  const record = { commit, os, build, ...v, results: results.map((r) => ({ ...r, commit, os, build })) };
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, `${name}.json`), JSON.stringify(record, null, 2));
  const text = summary(record, v);
  writeFileSync(join(dir, `${name}.md`), text);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${text}\n`);
  return record;
}

export async function run({ binary, ids = Object.keys(scenarios), repeat = 1, out }) {
  if (!Number.isInteger(repeat) || repeat < 1) throw new Error('--repeat 须为不小于 1 的整数');
  prepareOut(out);
  const publicUntouched = guardPublicSettings(binary);
  const results = await runAll({
    scenarios,
    ids,
    repeat,
    attempt: (...a) => attempt(scenarios, binary, out, ...a),
    log: (r) => {
      console.log(
        `${r.result} #${r.id} ${r.name} ${r.ms}ms${r.error || r.firstError ? `\n  ${r.step ?? ''}：${r.error || r.firstError}` : ''}`,
      );
      for (const n of r.notes ?? []) console.log(`  ${n}`);
    },
  });
  publicUntouched();
  const v = verdict(results, ids, repeat);
  const record = writeRecord(out, 'acceptance', { build: isTestBuild(binary) ? '测试构建' : '发布构建', results }, v);
  console.log(`通过 ${v.passed}，不稳定 ${v.unstable}，失败 ${v.failed}，共 ${ids.length * repeat}`);
  return record;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const option = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
  if (!mac && !disposable) console.log('提示：执行期间会改写剪贴板，不会恢复原内容。');
  for (const s of ['SIGINT', 'SIGTERM']) process.once(s, () => process.exit(130)); // 经 exit 事件放回剪贴板
  const { ok } = await run({
    binary: option('--binary') ?? buildTest(),
    ids: option('--only')?.split(','),
    repeat: Number(option('--repeat') ?? 1),
    out: option('--out') ?? join(root, 'e2e-out'),
  });
  process.exitCode = ok ? 0 : 1;
}
