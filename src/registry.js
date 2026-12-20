// 命令登记表（specs/027 FR-2701、FR-2703）：src/commands.json 是菜单命令与快捷键的唯一来源，
// 按键处理表、macOS 例外、“键盘快捷键”列表与命令面板目录都由它派生。字段说明见 specs/027 plan 设计要点 1。
// 启动时 app.js 读取 commands.json 后调用 load()；load 之前 PlatformKeys 没有 macOS 例外。
/* global PlatformKeys */
'use strict';

(function (root) {
  let table = { groups: [], commands: [] };
  let records = [];

  /** 展开 `each`：id、label、keys、mac 中的 {n} 依次替换 */
  function expand(commands) {
    return commands.flatMap((c) => {
      if (!c.each) return [c];
      const [from, to] = c.each;
      const sub = (s, n) => (typeof s === 'string' ? s.replaceAll('{n}', n) : s);
      return Array.from({ length: to - from + 1 }, (_, i) => {
        const n = from + i;
        const r = {
          ...c,
          id: sub(c.id, n),
          label: sub(c.label, n),
          keys: (c.keys || []).map((k) => sub(k, n)),
          ...(c.mac ? { mac: c.mac.map((k) => sub(k, n)) } : {}),
        };
        delete r.each;
        return r;
      });
    });
  }

  const forOs = (c, os) => !c.os || c.os === os;
  const scopeOf = (c) => c.scope || 'global';
  /** 进入全局按键处理（KEYMAP）的作用范围 */
  const KEYMAP_SCOPES = new Set(['global', 'cell', 'findbar']);

  /** macOS 例外表：逻辑按键（规范写法）→ macOS 按键 */
  function macExceptions(t = table) {
    const out = {};
    for (const c of expand(t.commands)) {
      (c.mac || []).forEach((m, i) => {
        if (m) out[PlatformKeys.canonical(c.keys[i])] = PlatformKeys.canonical(m);
      });
    }
    return out;
  }

  function load(t) {
    table = t;
    records = expand(t.commands);
    PlatformKeys.setMac(macExceptions(t));
  }

  /** `命令:参数` → [命令, 参数]；纯数字参数转为数字 */
  function command(id) {
    const i = id.indexOf(':');
    if (i === -1) return [id];
    const arg = id.slice(i + 1);
    return [id.slice(0, i), /^-?\d+$/.test(arg) ? Number(arg) : arg];
  }

  /** 平台按键 → { command: [命令, 参数?], scope } */
  function keymap(os) {
    const out = {};
    for (const c of records) {
      if (!forOs(c, os) || !KEYMAP_SCOPES.has(scopeOf(c))) continue;
      for (const k of c.keys || []) out[PlatformKeys.forOs(k, os)] = { command: command(c.id), scope: scopeOf(c) };
    }
    return out;
  }

  /** “键盘快捷键”列表：[{ group, items: [{ label, keys, where? }] }]，keys 为逻辑写法（范围写作 Mod+1…6） */
  function shortcutGroups(os) {
    const rows = table.commands.flatMap((c, index) => {
      if (!c.list || (os && !forOs(c, os))) return [];
      const label = c.list.label || c.label.replace(/…$/, '');
      const keys = c.each ? c.keys.map((k) => k.replaceAll('{n}', `${c.each[0]}…${c.each[1]}`)) : c.keys;
      return keys.map((k) => ({ group: c.list.group, order: c.list.order || 0, index, label, keys: k, where: c.list.where }));
    });
    return table.groups.map((group) => ({
      group,
      items: rows
        .filter((r) => r.group === group)
        .sort((a, b) => a.order - b.order || a.index - b.index)
        .map(({ label, keys, where }) => ({ label, keys, ...(where ? { where } : {}) })),
    }));
  }

  /** 命令面板目录：有 menu 且适用于该平台的命令，keys 只取第一个 */
  function paletteCommands(os) {
    return records
      .filter((c) => c.menu && forOs(c, os))
      .map((c) => ({ id: c.id, label: c.label, menu: c.menu, ...(c.keys?.length ? { keys: c.keys[0] } : {}) }));
  }

  /** 命令的逻辑快捷键（不分平台）；未登记时为空数组 */
  const keysOf = (id) => records.find((c) => c.id === id)?.keys || [];
  /** 命令的记录（展开后），用于取文字 */
  const get = (id, os) => records.find((c) => c.id === id && (!os || forOs(c, os)));

  const api = { load, expand, command, macExceptions, keymap, shortcutGroups, paletteCommands, keysOf, get };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Registry = api;
})(this);
