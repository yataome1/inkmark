// 命令与快捷键的前端快照（specs/027 NFR-2701）：两平台的按键处理表、macOS 例外、键盘快捷键列表、命令面板、
// 编辑区右键菜单、文件树按键与查找选项提示。test/command-snapshot.test.js 与 test/fixtures/command-snapshot.json 比较，
// scripts/command-snapshot.mjs 写出该固件。
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const Registry = require('./registry');
const K = require('../../src/platform-keys');
const { editorItems, inputItems } = require('../../src/edit-menu');

const read = (p) => fs.readFileSync(path.join(__dirname, '..', '..', p), 'utf8');
/** vm 中求值的对象换成本上下文的普通对象（deepStrictEqual 比较原型） */
const plain = (v) => JSON.parse(JSON.stringify(v));
const sorted = (obj) => Object.fromEntries(Object.entries(obj).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));

/** app.js 的 KEYMAP：由登记表按平台生成；快照只比较按键与命令、参数 */
function keymap(os) {
  return Object.fromEntries(Object.entries(Registry.keymap(os)).map(([combo, { command }]) => [combo, command]));
}

/** find-bar.js 的查找选项提示文字：名称与快捷键取自登记表 */
function findOptions(os) {
  const block = /const FIND_TOGGLES = \{([\s\S]*?)\n\s*\};/.exec(read('src/find-bar.js'))[1];
  const table = plain(vm.runInNewContext(`({${block}})`));
  return Object.keys(table).map((id) => ({ id, title: `${Registry.get(id).label} (${K.label(Registry.keysOf(id)[0], os)})` }));
}

/** 文件树：按键处理用的组合与右键菜单显示的快捷键 */
function tree(os) {
  const src = read('src/file-tree-ops.js');
  const key = (id) => Registry.keysOf(id)[0];
  assert(src.includes("treeKey('tree-rename')") && src.includes("treeKey('tree-delete')"), 'file-tree-ops.js 按键取自登记表');
  const menu = [...src.matchAll(/\{ label: '([^']+)', shortcut: root\.Registry\.keysOf\('([^']+)'\)\[0\]/g)].map((m) => ({
    label: m[1],
    display: K.label(key(m[2]), os),
  }));
  return { rename: K.forOs(key('tree-rename'), os), delete: K.forOs(key('tree-delete'), os), menu };
}

function menuShortcuts(items, os) {
  return items.flatMap((i) =>
    i === '-' ? [] : i.children ? menuShortcuts(i.children, os) : i.shortcut ? [{ label: i.label, display: K.label(i.shortcut, os) }] : [],
  );
}

function forOs(os) {
  const flags = { hasSelection: true, canUndo: true, canRedo: true, readOnly: false };
  return {
    keymap: sorted(keymap(os)),
    shortcuts: Registry.shortcutGroups(os).map(({ group, items }) => ({
      group,
      items: items.map(({ label, keys, where }) => ({ label, keys: K.label(keys, os), ...(where ? { where } : {}) })),
    })),
    palette: Registry.paletteCommands(os).map((c) => ({ id: c.id, label: c.label, menu: c.menu, keys: c.keys ? K.label(c.keys, os) : '' })),
    editMenu: menuShortcuts(editorItems(flags), os),
    inputMenu: menuShortcuts(inputItems(flags), os),
    findOptions: findOptions(os),
    tree: tree(os),
  };
}

function snapshot() {
  return { mac: sorted(K.MAC), windows: forOs('windows'), macos: forOs('macos') };
}

module.exports = { snapshot };
