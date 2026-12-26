// 执行真实应用场景（specs/033 原型）。用法：node test/e2e/run.mjs <程序路径> [--only 2,4] [--repeat N] [--out 结果.json]
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { release } from 'node:os';
import { launch, sandbox } from './app.mjs';
import { scenarios } from './scenarios.mjs';

const args = process.argv.slice(2);
const option = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
const binary = args[0];
const ids = option('--only')?.split(',') ?? Object.keys(scenarios);
const repeat = Number(option('--repeat') ?? 1);
const results = [];

for (let round = 1; round <= repeat; round++) {
  for (const id of ids) {
    const box = sandbox();
    const apps = [];
    const notes = [];
    const started = Date.now();
    let error;
    try {
      if (!scenarios[id]) throw new Error(`没有场景 ${id}`);
      await scenarios[id].run({
        box,
        note: (s) => notes.push(s),
        async launch(files) {
          const app = await launch(binary, box, files);
          apps.push(app);
          return app;
        },
      });
    } catch (e) {
      error = e.message;
      const last = apps.at(-1);
      const seen = `({ text: document.querySelector('.cm-content')?.innerText.slice(0, 200), status: document.querySelector('.statusbar, #statusbar, footer')?.innerText, focus: document.hasFocus(), active: document.activeElement?.className })`;
      notes.push(`页面 ${JSON.stringify(await last?.page(seen).catch(String))}`);
      notes.push(
        `状态 ${JSON.stringify(await last?.state().catch(String))} 对话框 ${JSON.stringify(await last?.dialog().catch(String))} 日志 ${last?.log()}`,
      );
    }
    for (const a of apps) await a.kill();
    box.remove();
    const r = { id, name: scenarios[id]?.name, round, result: error ? '失败' : '通过', ms: Date.now() - started, error, notes };
    results.push(r);
    console.log(`${r.result} #${id} ${r.name} ${r.ms}ms${error ? `\n  ${error}` : ''}${notes.length ? `\n  ${notes.join('\n  ')}` : ''}`);
  }
}

// 场景没有执行也算失败（FR-3305）
const passed = results.filter((r) => r.result === '通过').length;
const expected = ids.length * repeat;
console.log(`${passed}/${expected} 通过`);
if (option('--out')) {
  const commit = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
  writeFileSync(
    option('--out'),
    JSON.stringify(
      { commit, os: `${process.platform} ${release()}`, build: process.platform === 'darwin' ? '测试构建' : '发布构建', results },
      null,
      2,
    ),
  );
}
process.exitCode = passed === expected && expected > 0 ? 0 : 1;
