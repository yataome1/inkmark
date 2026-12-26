// 检查修复提交是否附有测试，或写明无法测试的原因（AGENTS.md 第 1 节）。
// 用法：node scripts/check-fixes.mjs <基准提交>
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

const APP = /^(src|src-tauri\/src)\//;
const JS_TEST = /^test\/.+\.(test\.js|mjs)$/;
const RUST_TEST = /^\+.*(#\[test\]|\bassert(_eq|_ne)?!)/m;
const REASON = /^未加测试[：:][ \t]*\S/m;

/** 提交是否缺少测试；rustDiff 为该提交中 .rs 文件的差异 */
export function missingTest({ message, files, rustDiff = '' }) {
  if (!/^fix(\([^)]*\))?!?:/.test(message)) return false;
  if (!files.some((f) => APP.test(f))) return false;
  return !(files.some((f) => JS_TEST.test(f)) || RUST_TEST.test(rustDiff) || REASON.test(message));
}

function main(base) {
  const git = (...args) => execFileSync('git', ['-c', 'core.quotePath=false', ...args], { encoding: 'utf8', maxBuffer: 1 << 28 });
  const lines = (text) => text.split('\n').filter(Boolean);
  const bad = lines(git('rev-list', '--no-merges', `${base}..HEAD`)).filter((id) =>
    missingTest({
      message: git('log', '-1', '--format=%B', id),
      // 只删除测试不算附有测试
      files: lines(git('show', '--format=', '--name-only', '--diff-filter=d', id)),
      rustDiff: git('show', '--format=', '-U0', id, '--', '*.rs'),
    }),
  );
  for (const id of bad) console.error(`缺少测试：${git('log', '-1', '--format=%h %s', id).trim()}`);
  if (bad.length) {
    console.error('请在该提交中加入能重现缺陷的测试，或在提交说明中单独写一行“未加测试：<原因>”。');
    process.exitCode = 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (!process.argv[2]) throw new Error('用法：node scripts/check-fixes.mjs <基准提交>');
  main(process.argv[2]);
}
