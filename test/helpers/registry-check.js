// 命令登记表的检查（specs/027 FR-2705）：返回错误文字列表，每条指出具体命令与平台；空列表表示通过。
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const Registry = require('./registry');
const K = require('../../src/platform-keys');

const OSES = ['windows', 'macos'];
const SCOPES = new Set(['global', 'cell', 'findbar', 'tree', 'editor', 'menu', 'display']);
/** 需要前端命令实现的作用范围（tree 由 file-tree-ops.js 处理，display 只显示） */
const COMMAND_SCOPES = new Set(['global', 'cell', 'findbar', 'menu', 'editor']);
/** macOS 系统快捷键，登记表不得占用（scope 为 menu 的 ⌘Q 即系统“退出”本身，除外） */
const MAC_RESERVED = new Set([
  'Mod+H',
  'Alt+Mod+H',
  'Mod+M',
  'Mod+Q',
  'Mod+,',
  'Mod+`',
  'Shift+Mod+`',
  'Shift+Mod+Q',
  'Ctrl+Mod+Q',
  'Alt+Mod+D',
  'Mod+Space',
  'Ctrl+Mod+Space',
  'Shift+Mod+3',
  'Shift+Mod+4',
  'Shift+Mod+5',
]);

const read = (p) => fs.readFileSync(path.join(__dirname, '..', '..', p), 'utf8');
const scopeOf = (c) => c.scope || 'global';
const forOs = (c, os) => !c.os || c.os === os;

/** 记录在某平台上的实际按键（规范写法），只看本记录的 mac 字段 */
const actualKey = (c, i, os) => (os === 'macos' ? K.canonical((c.mac && c.mac[i]) || c.keys[i]) : K.forOs(c.keys[i], 'windows'));

/** 实际代码中的实现：app.js 的命令表与排版命令、file-tree-ops.js 引用的按键、menu.rs 引用的 id */
function context() {
  const app = read('src/app.js');
  const table = /const COMMANDS = \{([\s\S]*?)\n\};/.exec(app)[1];
  const handled = new Set([...table.matchAll(/^ {2}'?([a-z-]+)'?:/gm)].map((m) => m[1]));
  const format = /const FORMAT = Object\.fromEntries\(([\s\S]*?)\.map/.exec(app)[1];
  for (const m of format.matchAll(/'([a-z-]+)'/g)) handled.add(m[1]);
  const tree = new Set([...read('src/file-tree-ops.js').matchAll(/treeKey\('([^']+)'\)/g)].map((m) => m[1]));
  return { handled, tree, menuIds: menuIds() };
}

/** menu.rs（测试模块之前）中按 id 引用的命令 */
function menuIds() {
  const src = read('src-tauri/src/menu.rs');
  const body = src.slice(0, src.indexOf('#[cfg(test)]'));
  const ids = new Set();
  for (const m of body.matchAll(/\b(?:i|check|label_of)\("([^"]+)"\)/g)) ids.add(m[1]);
  for (const m of body.matchAll(/\((\d+)\.\.=(\d+)\)\s*\.map\(\|n\| i\(&format!\("([^"]+)"\)\)\)/g)) {
    for (let n = Number(m[1]); n <= Number(m[2]); n++) ids.add(m[3].replace('{n}', n));
  }
  const themes = /let themes = \[([^\]]+)\]/.exec(body)[1];
  for (const m of themes.matchAll(/"([^"]+)"/g)) ids.add(`theme:${m[1]}`);
  return ids;
}

function validate(table, ctx) {
  const errors = [];
  const groups = new Set(table.groups);
  for (const c of table.commands) {
    const name = c.id || JSON.stringify(c);
    if (typeof c.id !== 'string' || typeof c.label !== 'string') errors.push(`${name}：缺少 id 或 label`);
    if (c.keys && (!Array.isArray(c.keys) || c.keys.some((k) => typeof k !== 'string'))) errors.push(`${name}：keys 必须是字符串数组`);
    if (c.mac && (!c.keys || c.mac.length !== c.keys.length)) errors.push(`${name}：mac 必须与 keys 一一对应`);
    if (c.each && !(Number.isInteger(c.each[0]) && c.each[0] <= c.each[1] && c.id.includes('{n}'))) errors.push(`${name}：each 不合法`);
    if (!SCOPES.has(scopeOf(c))) errors.push(`${name}：未知的 scope ${c.scope}`);
    if (c.os && !OSES.includes(c.os)) errors.push(`${name}：未知的 os ${c.os}`);
    if (c.list && !groups.has(c.list.group)) errors.push(`${name}：list.group ${c.list.group} 不在 groups 中`);
    if (scopeOf(c) === 'display' && !c.list) errors.push(`${name}：scope 为 display 的记录必须在列表中显示`);
    // 有快捷键的命令都要出现在“键盘快捷键”中；menu（macOS ⌘Q）与 editor（由下方的 list-* 记录列出）除外
    if (c.keys?.length && !['menu', 'editor'].includes(scopeOf(c)) && !c.list)
      errors.push(`${name}：有快捷键但不在“键盘快捷键”列表中（缺少 list）`);
  }
  if (errors.length) return errors;

  const records = Registry.expand(table.commands);
  for (const os of OSES) {
    const ids = new Map();
    const keys = new Map(); // `${范围}|${按键}` → id
    for (const c of records.filter((r) => forOs(r, os))) {
      if (ids.has(c.id)) errors.push(`${os}：命令 ${c.id} 登记了两次`);
      ids.set(c.id, c);
      const scope = scopeOf(c);
      if (scope === 'display') continue;
      (c.keys || []).forEach((_, i) => {
        const combo = actualKey(c, i, os);
        const slot = `${scope === 'tree' ? 'tree' : 'main'}|${combo}`;
        if (keys.has(slot) && keys.get(slot) !== c.id) errors.push(`${os}：按键 ${combo} 同时用于 ${keys.get(slot)} 与 ${c.id}`);
        keys.set(slot, c.id);
        if (os === 'macos' && scope !== 'menu' && scope !== 'tree') {
          if (MAC_RESERVED.has(combo)) errors.push(`macos：${c.id} 的按键 ${combo} 是系统快捷键`);
          if (combo.includes('Alt+') && !/(Ctrl|Mod)\+/.test(combo)) errors.push(`macos：${c.id} 的按键 ${combo} 单独以 ⌥ 作修饰键`);
        }
      });
    }
  }

  // editor 记录（由 CodeMirror 处理的撤销、重做）的按键必须由某条有 list 的记录列出
  for (const os of OSES) {
    const listed = new Set();
    for (const c of records) if (c.list && forOs(c, os)) (c.keys || []).forEach((_, i) => listed.add(actualKey(c, i, os)));
    for (const c of records) {
      if (scopeOf(c) !== 'editor' || !forOs(c, os)) continue;
      (c.keys || []).forEach((_, i) => {
        const combo = actualKey(c, i, os);
        if (!listed.has(combo)) errors.push(`${c.id}：按键 ${combo} 没有列在“键盘快捷键”中（${os}）`);
      });
    }
  }

  // 同一逻辑按键在所有记录中的 macOS 例外必须相同（前端按键显示用的是汇总后的例外表）
  const mac = new Map(); // 逻辑按键 → { 例外: [id] }
  for (const c of records) {
    (c.keys || []).forEach((k, i) => {
      const key = K.canonical(k);
      const to = (c.mac && c.mac[i] && K.canonical(c.mac[i])) || '（无例外）';
      const seen = mac.get(key) || new Map();
      seen.set(to, [...(seen.get(to) || []), c.id]);
      mac.set(key, seen);
    });
  }
  for (const [key, seen] of mac) {
    if (seen.size > 1) errors.push(`macOS 例外不一致：${key} → ${[...seen].map(([to, ids]) => `${to}（${ids.join('、')}）`).join('，')}`);
  }

  for (const c of records) {
    const [cmd] = Registry.command(c.id);
    const scope = scopeOf(c);
    if (COMMAND_SCOPES.has(scope) && cmd !== 'link' && !ctx.handled.has(cmd)) errors.push(`${c.id}：前端没有实现该命令`);
    if (scope === 'tree' && !ctx.tree.has(c.id)) errors.push(`${c.id}：文件树没有处理该按键`);
  }

  const inMenu = new Set(records.filter((c) => c.menu).map((c) => c.id));
  for (const id of ctx.menuIds) if (!inMenu.has(id)) errors.push(`menu.rs 引用了未登记（或没有 menu）的命令 ${id}`);
  for (const id of inMenu) if (!ctx.menuIds.has(id)) errors.push(`${id}：登记了 menu 但 menu.rs 中没有该项`);
  return errors;
}

module.exports = { validate, context };
