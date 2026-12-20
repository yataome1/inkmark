// 命令目录与菜单一致（specs/024 FR-2403、FR-2407）：每个菜单项都在目录中且名称、快捷键相同，目录中没有菜单外的命令，
// 命令名中的每个汉字都有拼音首字母。
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Commands = require('../src/commands');
const initials = require('../src/pinyin-initials');

const read = (p) => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');

/** menu.rs 中的菜单项：id → 名称 → 快捷键；快捷键为 undefined 表示该项不经 i() 建立（无可比较的快捷键） */
function menuItems() {
  const src = read('src-tauri/src/menu.rs');
  const body = src.slice(0, src.indexOf('#[cfg(test)]'));
  const out = new Map();
  const add = (id, label, keys) => out.set(id, (out.get(id) || new Map()).set(label, keys));
  for (const m of body.matchAll(/\bi\(\s*"([^"]+)",\s*"([^"]+)",\s*"([^"]*)"\s*\)/g)) add(m[1], m[2], m[3]);
  for (const m of body.matchAll(/item\(app, "([^"]+)", "([^"]+)", "([^"]*)"\)/g)) add(m[1], m[2], m[3]);
  for (const m of body.matchAll(/(?:Check)?MenuItemBuilder::with_id\("([^"]+)",\s*"([^"]+)"\)/g)) add(m[1], m[2], undefined);
  for (const m of body.matchAll(/\bcheck\("([^"]+)", "([^"]+)"\)/g)) add(m[1], m[2], undefined);
  for (const m of body.matchAll(
    /\((\d)\.\.=(\d)\)\s*\.map\(\|n\| i\(&format!\("([^"]+)"\), &format!\("([^"]+)"\), &format!\("([^"]+)"\)\)\)/g,
  )) {
    for (let n = Number(m[1]); n <= Number(m[2]); n++) add(...[m[3], m[4], m[5]].map((t) => t.replace('{n}', n)));
  }
  const themes = /let themes = \[([^\]]+)\]/.exec(body)[1];
  for (const m of themes.matchAll(/\("([^"]+)", "([^"]+)"\)/g)) add(`theme:${m[1]}`, m[2], undefined);
  return out;
}

test('每个菜单项都在命令目录中，名称与快捷键一致', () => {
  const menu = menuItems();
  assert.ok(menu.size > 70, `解析到 ${menu.size} 项`);
  const ids = new Set(Commands.list.map((c) => c.id));
  assert.deepEqual(
    [...menu.keys()].filter((id) => !ids.has(id)),
    [],
  );
  for (const c of Commands.list) {
    const item = menu.get(c.id);
    assert.ok(item, `菜单中没有 ${c.id}`);
    assert.ok(item.has(c.label), `${c.id} 的名称 ${c.label} 与菜单 ${[...item.keys()]} 不一致`);
    if (item.get(c.label) !== undefined) assert.equal(c.keys || '', item.get(c.label), `${c.id} 的快捷键`);
  }
});

test('每个平台的命令 id 不重复', () => {
  for (const os of ['windows', 'macos']) {
    const ids = Commands.forOs(os).map((c) => c.id);
    assert.equal(new Set(ids).size, ids.length, os);
  }
  assert.ok(Commands.forOs('macos').some((c) => c.id === 'undo'));
  assert.ok(!Commands.forOs('windows').some((c) => c.id === 'undo'));
});

test('命令名中的每个汉字都有拼音首字母', () => {
  const missing = new Set();
  for (const c of Commands.list) for (const ch of c.label) if (/[\u4e00-\u9fff]/.test(ch) && !initials[ch]) missing.add(ch);
  assert.deepEqual([...missing], []);
  assert.ok(Object.values(initials).every((v) => /^[a-z]$/.test(v)));
});

test('目录中的命令都由前端处理（app.js 的命令表、排版命令或 link:）', () => {
  const app = read('src/app.js');
  const table = /const COMMANDS = \{([\s\S]*?)\n\};/.exec(app)[1];
  const handled = new Set([...table.matchAll(/^ {2}'?([a-z-]+)'?:/gm)].map((m) => m[1]));
  const format = /const FORMAT = Object\.fromEntries\(([\s\S]*?)\.map/.exec(app)[1];
  for (const m of format.matchAll(/'([a-z-]+)'/g)) handled.add(m[1]);
  assert.ok(handled.size > 50);
  const missing = Commands.list.map((c) => c.id.split(':')[0]).filter((cmd) => cmd !== 'link' && !handled.has(cmd));
  assert.deepEqual([...new Set(missing)], []);
});
