// 命令与快捷键的前端快照（specs/027 NFR-2701）：两平台的按键处理表、macOS 例外、键盘快捷键列表、命令面板、
// 编辑区右键菜单、文件树按键与查找选项提示。test/command-snapshot.test.js 与 test/fixtures/command-snapshot.json 比较，
// scripts/command-snapshot.mjs 写出该固件。
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const K = require('../../src/platform-keys');
const SHORTCUTS = require('../../src/shortcuts');
const Commands = require('../../src/commands');
const { editorItems, inputItems } = require('../../src/edit-menu');

const read = (p) => fs.readFileSync(path.join(__dirname, '..', '..', p), 'utf8');
/** vm 中求值的对象换成本上下文的普通对象（deepStrictEqual 比较原型） */
const plain = (v) => JSON.parse(JSON.stringify(v));
const sorted = (obj) => Object.fromEntries(Object.entries(obj).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));

/** app.js 的 KEYMAP：取出对象字面量，用真实的 PlatformKeys 按平台展开 */
function keymap(os) {
  const block = /const KEYMAP = PlatformKeys\.keymap\(\{([\s\S]*?)\n\}\);/.exec(read('src/app.js'))[1];
  return plain(vm.runInNewContext(`PlatformKeys.keymap({${block}}, os)`, { PlatformKeys: K, os }));
}

/** app.js 的查找选项提示文字 */
function findOptions(os) {
  const block = /const FIND_TOGGLES = \{([\s\S]*?)\n\};/.exec(read('src/app.js'))[1];
  const table = plain(vm.runInNewContext(`({${block}})`));
  return Object.entries(table).map(([id, { name, keys }]) => ({ id, title: `${name} (${K.label(keys, os)})` }));
}

/** 文件树：按键处理用的组合与右键菜单显示的快捷键 */
function tree(os) {
  const src = read('src/file-tree-ops.js');
  const rename = /RENAME = P\.forOs\('([^']+)'/.exec(src)[1];
  const del = /DELETE = P\.forOs\('([^']+)'/.exec(src)[1];
  const menu = [...src.matchAll(/\{ label: '([^']+)', shortcut: '([^']+)'/g)].map((m) => ({
    label: m[1],
    display: K.label(m[2], os),
  }));
  return { rename: K.forOs(rename, os), delete: K.forOs(del, os), menu };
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
    shortcuts: SHORTCUTS.map(({ group, items }) => ({
      group,
      items: items.map(({ label, keys, where }) => ({ label, keys: K.label(keys, os), ...(where ? { where } : {}) })),
    })),
    palette: Commands.forOs(os).map((c) => ({ id: c.id, label: c.label, menu: c.menu, keys: c.keys ? K.label(c.keys, os) : '' })),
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
