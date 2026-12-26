// macOS 控制端：经 src-tauri/src/e2e.rs（测试构建）投递原生按键与鼠标、操作系统对话框（specs/033）。
import { readFileSync } from 'node:fs';

const CODES = { a: 0, s: 1, c: 8, v: 9, w: 13, z: 6, q: 12, Enter: 36, Escape: 53, End: 119, ArrowDown: 125 };
const SPECIAL = { Enter: '\r', Escape: '\u001b', End: '\uf72b', ArrowDown: '\uf701' };
const FLAGS = { Shift: 1 << 17, Ctrl: 1 << 18, Alt: 1 << 19, Mod: 1 << 20 };

export function connect(port) {
  async function call(op, args = {}) {
    const r = await fetch(`http://127.0.0.1:${port}/`, { method: 'POST', body: JSON.stringify({ op, ...args }) });
    const { ok, error } = await r.json();
    if (error !== undefined) throw new Error(`${op}: ${error}`);
    return ok;
  }
  // 网页视图延伸到标题栏下方，网页坐标的原点在标题栏之下
  async function mouse(kind, x, y) {
    const top = (await call('state')).height - (await call('eval', { js: 'innerHeight' }));
    await call('mouse', { kind, x, y: y + top });
  }
  return {
    evalRaw: (js) => call('eval', { js }),
    activate: () => call('activate'),
    state: () => call('state'),
    key(combo) {
      const parts = combo.split('+');
      const name = parts.pop();
      const flags = parts.reduce((f, p) => f | FLAGS[p], 0);
      const chars = SPECIAL[name] ?? name;
      return call('key', { chars, plain: chars, flags, code: CODES[name] ?? 0 });
    },
    move: (x, y) => mouse(5, x, y),
    async click(x, y) {
      await mouse(5, x, y);
      await mouse(1, x, y);
      await mouse(2, x, y);
    },
    closeWindow: () => call('close'),
    dialog: () => call('dialog'),
    press: (label) => call('press', { label }),
    clipboardSave: () => call('pasteboard-save'),
    clipboardRestore: () => call('pasteboard-restore'),
    async clipboardPng(file) {
      const { png } = await call('pasteboard', { png: file });
      return png ? readFileSync(file) : null;
    },
  };
}
