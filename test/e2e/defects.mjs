// 逐个放回历史缺陷并破坏高风险功能，确认对应场景会失败（specs/033 SC-3302）。会临时改写源码并在结束时恢复，工作区须先提交。
// 用法：node test/e2e/defects.mjs [--only 10,16]
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildTest, run } from './run.mjs';

const root = fileURLToPath(new URL('../..', import.meta.url));
/** find 须在文件中恰好出现一次；os 为缺陷只在该平台出现 */
const DEFECTS = [
  // 历史缺陷（033 US5-1）
  {
    name: '保存失败时没有任何提示',
    scenario: '10',
    file: 'src/app.js',
    find: "await api.showError('无法保存文件', `${path}\\n${e}`);",
    put: '',
  },
  {
    name: '识别不出锁定的文件',
    os: 'darwin',
    scenario: '9',
    file: 'src-tauri/src/fileops.rs',
    find: 'if is_locked(&meta) || write_denied(p) {',
    put: 'if write_denied(p) && !is_locked(&meta) {',
  },
  {
    name: '复制为图片只得到图标',
    scenario: '16',
    file: 'src/edit-menu.js',
    find: "el.querySelector('.im-block-body svg')",
    put: "el.querySelector('svg')",
  },
  {
    name: '查找框、单元格中的快捷键误改正文',
    os: 'darwin',
    scenario: '17',
    file: 'src/app.js',
    find: "if (OS === 'macos') e.preventDefault(); // 否则菜单快捷键接着触发，改到正文（FR-1504）",
    put: '',
  },
  {
    name: '滚动区滚轮不能滚动',
    scenario: '20',
    file: 'src/styles.css',
    find: '* {\n  box-sizing: border-box;\n}',
    put: '* {\n  box-sizing: border-box;\n  overscroll-behavior: none;\n}',
  },
  {
    name: '有草稿时关闭窗口不提示',
    scenario: '15',
    file: 'src/app.js',
    find: 'if (busy || !dismissDialog()) return e.preventDefault();',
    put: 'if (busy) return e.preventDefault();',
  },
  // 高风险场景：人为破坏对应功能（033 US5-2）
  {
    name: '保存不写盘',
    scenario: '2',
    file: 'src/app.js',
    find: 'await api.saveFile(path, DocFormat.join(savedRev.toString(), tab.format));',
    put: '',
  },
  {
    name: '保存丢失换行符与 BOM',
    scenario: '3',
    file: 'src/app.js',
    find: 'DocFormat.join(savedRev.toString(), tab.format)',
    put: 'savedRev.toString()',
  },
  {
    name: '关闭窗口不询问',
    scenario: '4',
    file: 'src/app.js',
    find: 'const choice = await api.confirmDiscard(docName());',
    put: "const choice = 'discard';",
  },
  {
    name: '标签共用撤销历史',
    scenario: '5',
    file: 'src/editor.js',
    find: 'view.setState(doc.state);',
    put: 'view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: doc.state.doc } });',
  },
  {
    name: '不恢复已写完的临时快照',
    scenario: '6',
    file: 'src-tauri/src/commands/doc.rs',
    find: 'SETTLE.call_once(|| recovery::settle_temps(&dir));',
    put: 'SETTLE.call_once(|| ());',
  },
  { name: '不写恢复快照', scenario: '6', file: 'src/app.js', find: "if (action !== 'write') return;", put: 'return;' },
  {
    name: '恢复历史版本时直接写盘',
    scenario: '7',
    file: 'src/app.js',
    find: 'editor.replaceDoc(DocFormat.split(raw).body);',
    put: 'editor.replaceDoc(DocFormat.split(raw).body);\n  void saveTab(tab);',
  },
  {
    name: '外部修改覆盖未保存的内容',
    scenario: '8',
    file: 'src/external-change.js',
    find: 'if (!dirty) {',
    put: 'if (active || !dirty) {',
  },
  {
    name: '识别不出只读属性',
    os: 'win32',
    scenario: '9',
    file: 'src-tauri/src/fileops.rs',
    find: '    meta.permissions().readonly()\n}',
    put: '    let _ = meta;\n    false\n}',
  },
  {
    name: '切换模式时补上末尾换行',
    scenario: '11',
    file: 'src/editor.js',
    find: 'current.source = !current.source;',
    put: "current.source = !current.source;\n        if (!view.state.sliceDoc().endsWith('\\n')) view.dispatch({ changes: { from: view.state.doc.length, insert: '\\n' } });",
  },
  {
    name: '排版快捷键不看焦点',
    os: 'win32',
    scenario: '17',
    file: 'src/app.js',
    find: 'if (FORMAT[cmd] && (!modeElement()',
    put: 'if (false && (!modeElement()',
  },
];

if (execFileSync('git', ['status', '--porcelain', '--', 'src', 'src-tauri'], { cwd: root, encoding: 'utf8' }).trim())
  throw new Error('src 或 src-tauri 有未提交的修改：先提交，避免恢复时丢失');

const args = process.argv.slice(2);
const only = args.includes('--only') ? args[args.indexOf('--only') + 1].split(',') : null;
const list = DEFECTS.filter((d) => (!d.os || d.os === process.platform) && (!only || only.includes(d.scenario)));
// 先确认没有缺陷时全部通过：场景本身不正常时，放回缺陷后的失败不能说明问题
const baseline = await run({
  binary: buildTest(),
  ids: [...new Set(list.map((d) => d.scenario))],
  out: join(root, 'e2e-out', 'defect-none'),
});
if (!baseline.ok) throw new Error('没有放回缺陷时已有场景失败，先修复');
const missed = [];
for (const d of list) {
  const file = join(root, d.file);
  const original = readFileSync(file, 'utf8');
  const eol = original.includes('\r\n') ? '\r\n' : '\n';
  const find = d.find.replaceAll('\n', eol);
  if (original.split(find).length !== 2) throw new Error(`${d.name}：在 ${d.file} 中找不到唯一的原文，请更新 defects.mjs`);
  try {
    writeFileSync(
      file,
      original.replace(find, () => d.put.replaceAll('\n', eol)),
    );
    const r = await run({ binary: buildTest(), ids: [d.scenario], out: join(root, 'e2e-out', `defect-${d.scenario}`) });
    // 须因断言或等待失败而检出；没能启动应用不算
    const caught = r.failed === 1 && r.results[0].step !== '启动应用';
    if (!caught) missed.push(d);
    console.log(`${caught ? '已检出' : '未检出'}：${d.name}（场景 ${d.scenario}）`);
  } finally {
    writeFileSync(file, original);
  }
}
console.log(`共 ${list.length} 个缺陷，未检出 ${missed.length} 个`);
process.exitCode = list.length && !missed.length ? 0 : 1;
