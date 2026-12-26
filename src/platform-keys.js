// 逻辑快捷键 → 当前平台的按键与显示文字（specs/015 FR-1504，plan 设计要点 1）。
// 逻辑写法：`Mod` 为 Windows 的 Ctrl / macOS 的 ⌘，`Ctrl` 为两个平台上真实的 Control 键，
// 另有 `Alt`、`Shift` 与键名（`A`、`1`、`/`、`Tab`、`F1`……）。
'use strict';

(function (root) {
  const ORDER = ['Ctrl', 'Alt', 'Shift', 'Mod'];

  /**
   * macOS 上与系统快捷键冲突或不合习惯的项（键为规范写法），取自命令登记表各记录的 `mac` 字段（specs/027），
   * 启动时由 Registry.load 经 setMac 填入。填入之前 forOs、label 拿不到例外，
   * 因此按键与快捷键文字都要在使用时再展开，不得在模块加载或顶层创建时计算。
   */
  let MAC = {};

  const SYMBOL = { Equal: '=', Minus: '-', Slash: '/', BracketLeft: '[', BracketRight: ']', Backquote: '`' };
  const MAC_MOD = { Ctrl: '⌃', Alt: '⌥', Shift: '⇧', Mod: '⌘' };
  const MAC_KEY = { Tab: '⇥', Enter: '↩', Backspace: '⌫', PageUp: '⇞', PageDown: '⇟' };

  function parse(combo) {
    const parts = combo.split('+');
    const key = parts.pop();
    return { mods: new Set(parts), key: key.length === 1 ? key.toUpperCase() : key };
  }

  /** 修饰键按 Ctrl、Alt、Shift、Mod 排序：'Mod+Shift+K' → 'Shift+Mod+K' */
  function canonical(combo) {
    const { mods, key } = parse(combo);
    return [...ORDER.filter((m) => mods.has(m)), key].join('+');
  }

  /** 逻辑快捷键在指定平台上实际对应的组合（规范写法）；Windows 上 Ctrl 与 Mod 是同一个键 */
  function forOs(combo, os) {
    const c = canonical(combo);
    if (os === 'macos') return MAC[c] || c;
    const { mods, key } = parse(c);
    if (mods.delete('Ctrl')) mods.add('Mod');
    return [...ORDER.filter((m) => mods.has(m)), key].join('+');
  }

  /** 按键事件 → 规范写法，用于查 KEYMAP */
  function eventCombo(e, os) {
    const mods = [];
    if (os === 'macos') {
      if (e.ctrlKey) mods.push('Ctrl');
    }
    if (e.altKey) mods.push('Alt');
    if (e.shiftKey) mods.push('Shift');
    if (os === 'macos' ? e.metaKey : e.ctrlKey) mods.push('Mod');
    const code = e.code;
    const key = /^Key[A-Z]$/.test(code) ? code.slice(3) : /^Digit\d$/.test(code) ? code.slice(5) : SYMBOL[code] || code;
    return [...mods, key].join('+');
  }

  /** 显示文字：Windows 保持原写法（Mod 显示为 Ctrl）；macOS 用 ⌃⌥⇧⌘ 符号。支持 'Mod+1…6' 这类范围 */
  function label(combo, os) {
    if (os !== 'macos') return combo.replace(/\bMod\b/g, 'Ctrl');
    const range = /^(.*?)(\d)…(\d)$/.exec(combo);
    if (range) return `${label(range[1] + range[2], os)}…${range[3]}`;
    const { mods, key } = parse(forOs(combo, os));
    const prefix = ORDER.filter((m) => mods.has(m))
      .map((m) => MAC_MOD[m])
      .join('');
    return key.length > 1 && !MAC_KEY[key] && !/^F\d+$/.test(key) ? `${prefix} ${key}` : prefix + (MAC_KEY[key] || key);
  }

  const currentOs = () => (typeof navigator !== 'undefined' && /Mac/.test(navigator.platform) ? 'macos' : 'windows');

  /** 打开右键菜单的鼠标按键：右键，或 macOS 的 Ctrl+单击（WebKit 报告为左键） */
  const isContextClick = (e, os = currentOs()) => e.button === 2 || (os === 'macos' && e.button === 0 && !!e.ctrlKey);

  const api = {
    isContextClick,
    get MAC() {
      return MAC;
    },
    setMac(table) {
      MAC = { ...table };
    },
    canonical,
    forOs,
    eventCombo,
    label,
    currentOs,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.PlatformKeys = api;
})(this);
