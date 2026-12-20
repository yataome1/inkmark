// 命令登记表（specs/027）：FR-2705 的检查、派生结果，以及 SC-001、SC-003、SC-004。
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const Registry = require('./helpers/registry');
const { validate, context } = require('./helpers/registry-check');
const K = require('../src/platform-keys');
const initials = require('../src/pinyin-initials');

const SRC = path.join(__dirname, '..', 'src');
const TABLE_TEXT = fs.readFileSync(path.join(SRC, 'commands.json'), 'utf8');
const TABLE = JSON.parse(TABLE_TEXT);
const clone = () => JSON.parse(TABLE_TEXT);
const ctx = context();

test('登记表通过全部检查（FR-2705）', () => {
  assert.deepEqual(validate(TABLE, ctx), []);
  assert.ok(ctx.menuIds.size > 70, `menu.rs 中解析到 ${ctx.menuIds.size} 项`);
});

test('命令名中的每个汉字都有拼音首字母', () => {
  const missing = new Set();
  for (const c of Registry.paletteCommands('windows').concat(Registry.paletteCommands('macos'))) {
    for (const ch of c.label) if (/[\u4e00-\u9fff]/.test(ch) && !initials[ch]) missing.add(ch);
  }
  assert.deepEqual([...missing], []);
});

test('前端读取的登记表随包分发：app.js 读取的路径在 src/ 中，index.html 先加载 registry.js（FR-2704）', () => {
  const app = fs.readFileSync(path.join(SRC, 'app.js'), 'utf8');
  const file = /fetch\('([^']+\.json)'\)/.exec(app)[1];
  assert.ok(fs.existsSync(path.join(SRC, file)), file);
  const html = fs.readFileSync(path.join(SRC, 'index.html'), 'utf8');
  const order = (name) => html.indexOf(`<script src="${name}"></script>`);
  assert.ok(order('platform-keys.js') < order('registry.js') && order('registry.js') < order('app.js'));
  assert.equal(order('shortcuts.js'), -1);
  assert.equal(order('commands.js'), -1);
});

test('派生：KEYMAP 参数为数字、带作用范围；列表合并范围、多个快捷键各占一行、order 排序', () => {
  const win = Registry.keymap('windows');
  assert.deepEqual(win['Alt+3'], { command: ['goto-tab', 3], scope: 'global' });
  assert.deepEqual(win['Shift+Mod+PageUp'], { command: ['move-tab', -1], scope: 'global' });
  assert.deepEqual(win['Mod+Enter'], { command: ['table-insert-row'], scope: 'cell' });
  assert.deepEqual(Registry.keymap('macos')['Alt+Mod+C'], { command: ['find-case'], scope: 'findbar' });
  assert.equal(Registry.keymap('macos')['Mod+Q'], undefined, '⌘Q 只由原生菜单处理');
  assert.equal(win.F2, undefined, '文件树按键不进全局处理');
  const groups = Registry.shortcutGroups('windows');
  const items = (g) => groups.find((x) => x.group === g).items;
  assert.deepEqual(items('段落')[0], { label: '1–6 级标题', keys: 'Mod+1…6' });
  assert.deepEqual(
    items('标签')
      .filter((i) => i.label === '下一个标签')
      .map((i) => i.keys),
    ['Ctrl+Tab', 'Ctrl+PageDown'],
  );
  assert.equal(items('视图')[0].label, '键盘快捷键');
  assert.equal(items('文件')[1].label, '打开');
  assert.deepEqual(Registry.keysOf('tree-rename'), ['F2']);
  assert.equal(K.forOs('F2', 'macos'), 'Enter');
});

test('SC-001：只在登记表加一条命令，按键处理、快捷键列表、命令面板都包含它，macOS 用例外按键', (t) => {
  const table = clone();
  const at = table.commands.findIndex((c) => c.id === 'zoom-reset') + 1;
  table.commands.splice(at, 0, {
    id: 'zoom-fit',
    label: '适应窗口',
    menu: '视图',
    keys: ['Mod+Shift+J'],
    mac: ['Ctrl+Mod+J'],
    list: { group: '视图' },
  });
  t.after(() => Registry.load(TABLE));
  Registry.load(table);
  assert.deepEqual(Registry.keymap('windows')['Shift+Mod+J'].command, ['zoom-fit']);
  assert.deepEqual(Registry.keymap('macos')['Ctrl+Mod+J'].command, ['zoom-fit']);
  assert.equal(Registry.keymap('macos')['Shift+Mod+J'], undefined);
  const view = Registry.shortcutGroups('macos').find((g) => g.group === '视图').items;
  assert.equal(K.label(view.find((i) => i.label === '适应窗口').keys, 'macos'), '⌃⌘J');
  assert.deepEqual(
    Registry.paletteCommands('windows').find((c) => c.id === 'zoom-fit'),
    { id: 'zoom-fit', label: '适应窗口', menu: '视图', keys: 'Mod+Shift+J' },
  );
  // 只有菜单项、没有快捷键的命令：进命令面板，不进列表（US1 场景 3）
  table.commands.splice(at, 0, { id: 'zoom-auto', label: '自动缩放', menu: '视图' });
  Registry.load(table);
  assert.ok(Registry.paletteCommands('macos').some((c) => c.id === 'zoom-auto'));
  assert.ok(!Registry.shortcutGroups('macos').some((g) => g.items.some((i) => i.label === '自动缩放')));
});

test('SC-003：重复按键、冲突的 macOS 例外、未实现的命令都会失败并指出具体条目', () => {
  const dup = clone();
  dup.commands.find((c) => c.id === 'italic').keys = ['Mod+B'];
  assert.deepEqual(
    validate(dup, ctx).filter((e) => e.includes('同时用于')),
    ['windows：按键 Mod+B 同时用于 bold 与 italic', 'macos：按键 Mod+B 同时用于 bold 与 italic'],
  );

  const macClash = clone();
  macClash.commands.find((c) => c.id === 'replace').mac = ['Mod+F'];
  assert.deepEqual(
    validate(macClash, ctx).filter((e) => e.includes('同时用于')),
    ['macos：按键 Mod+F 同时用于 find 与 replace'],
  );

  const macMismatch = clone();
  macMismatch.commands.find((c) => c.id === 'list-redo').mac = ['Ctrl+Mod+Y'];
  assert.ok(
    validate(macMismatch, ctx).some((e) => e.startsWith('macOS 例外不一致：Mod+Y') && e.includes('redo') && e.includes('list-redo')),
  );

  const missing = clone();
  missing.commands.push({ id: 'no-such-command', label: '不存在', keys: ['Mod+Shift+J'], list: { group: '视图' } });
  assert.deepEqual(validate(missing, ctx), ['no-such-command：前端没有实现该命令']);

  const notInMenu = clone();
  notInMenu.commands.push({ id: 'save-copy', label: '保存副本', menu: '文件' });
  assert.ok(validate(notInMenu, ctx).includes('save-copy：登记了 menu 但 menu.rs 中没有该项'));

  const reserved = clone();
  reserved.commands.find((c) => c.id === 'replace').mac = null;
  assert.ok(validate(reserved, ctx).includes('macos：replace 的按键 Mod+H 是系统快捷键'));
});

test('有快捷键的命令缺少 list、撤销重做没有对应的列表记录时失败（取代旧 shortcuts.test.js 的列表检查）', () => {
  const noList = clone();
  delete noList.commands.find((c) => c.id === 'zoom-reset').list;
  assert.deepEqual(validate(noList, ctx), ['zoom-reset：有快捷键但不在“键盘快捷键”列表中（缺少 list）']);

  const noListUndo = clone();
  noListUndo.commands = noListUndo.commands.filter((c) => c.id !== 'list-undo');
  assert.deepEqual(validate(noListUndo, ctx), ['undo：按键 Mod+Z 没有列在“键盘快捷键”中（macos）']);
});

test('SC-004：两个分支在不同菜单分组各加一条命令，Git 合并无冲突', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'inkmark-registry-'));
  const git = (...args) =>
    execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...args], {
      cwd: dir,
      stdio: 'pipe',
    });
  const file = path.join(dir, 'commands.json');
  const insertAfter = (id, record) => {
    const lines = fs.readFileSync(file, 'utf8').split('\n');
    const i = lines.findIndex((l) => l.includes(`"id": "${id}"`));
    lines.splice(i + 1, 0, `    ${JSON.stringify(record)},`);
    fs.writeFileSync(file, lines.join('\n'));
  };
  try {
    git('init', '-q', '-b', 'main');
    fs.writeFileSync(file, TABLE_TEXT);
    git('add', '.');
    git('commit', '-q', '-m', 'base');
    git('checkout', '-q', '-b', 'a');
    insertAfter('save-all', { id: 'save-copy', label: '保存副本', menu: '文件' });
    git('commit', '-q', '-am', 'a');
    git('checkout', '-q', 'main');
    git('checkout', '-q', '-b', 'b');
    insertAfter('link', { id: 'footnote', label: '脚注', menu: '格式' });
    git('commit', '-q', '-am', 'b');
    git('merge', '-q', '--no-edit', 'a');
    const merged = JSON.parse(fs.readFileSync(file, 'utf8'));
    assert.ok(['save-copy', 'footnote'].every((id) => merged.commands.some((c) => c.id === id)));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
