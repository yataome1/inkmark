// macOS 控制端：经 src-tauri/src/e2e.rs（测试构建）投递原生按键与鼠标、操作系统对话框（specs/033）。
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { basename, dirname } from 'node:path';

// 美式键盘的键位码（kVK_*）
const CODES = {
  ...Object.fromEntries([...'asdfhgzxcv'].map((c, i) => [c, i])),
  ...{ b: 11, q: 12, w: 13, e: 14, r: 15, y: 16, t: 17, o: 31, u: 32, i: 34, p: 35, l: 37, j: 38, k: 40, n: 45, m: 46 },
  ...{ 1: 18, 2: 19, 3: 20, 4: 21, 6: 22, 5: 23, '=': 24, 9: 25, 7: 26, '-': 27, 8: 28, 0: 29, '/': 44, ' ': 49 },
  ...{ Enter: 36, Tab: 48, Escape: 53, Home: 115, End: 119, ArrowRight: 124, ArrowDown: 125, ArrowUp: 126 },
};
const SPECIAL = {
  ...{ Enter: '\r', Tab: '\t', Escape: '\u001b', Home: '\uf729', End: '\uf72b' },
  ...{ ArrowUp: '\uf700', ArrowDown: '\uf701', ArrowRight: '\uf703' },
};
const FLAGS = { Shift: 1 << 17, Ctrl: 1 << 18, Alt: 1 << 19, Mod: 1 << 20 };

export function connect(port, pid) {
  async function call(op, args = {}) {
    const r = await fetch(`http://127.0.0.1:${port}/`, { method: 'POST', body: JSON.stringify({ op, ...args }) });
    const { ok, error } = await r.json();
    if (error !== undefined) throw new Error(`${op}: ${error}`);
    return ok;
  }
  // 网页视图延伸到标题栏下方，网页坐标的原点在标题栏之下
  const at = async (x, y) => ({ x, y: y + (await call('state')).height - (await call('eval', { js: 'innerHeight' })) });
  const mouse = async (kind, x, y) => call('mouse', { kind, ...(await at(x, y)) });
  return {
    evalRaw: (js) => call('eval', { js }),
    activate: () => call('activate'),
    state: () => call('state'),
    key(combo) {
      const parts = combo.split('+');
      const name = parts.pop();
      const flags = parts.reduce((f, p) => f | FLAGS[p], 0);
      const chars = SPECIAL[name] ?? (flags & FLAGS.Shift ? name.toUpperCase() : name);
      return call('key', { chars, plain: chars, flags, code: CODES[name] ?? CODES[name.toLowerCase()] ?? 0 });
    },
    move: (x, y) => mouse(5, x, y),
    async click(x, y) {
      await mouse(5, x, y);
      await mouse(1, x, y);
      await mouse(2, x, y);
    },
    async wheel(x, y, dy) {
      await mouse(5, x, y);
      await call('wheel', { ...(await at(x, y)), dy });
    },
    screenshot: (path) => call('screenshot', { path }),
    closeWindow: () => call('close'),
    dialog: () => call('dialog'),
    press: (label) => call('press', { label }),
    /** 打开着的文件选择对话框；没有时为 null */
    panel: () => call('panel-state'),
    /** 在文件选择对话框中选定路径并确认；folder 表示选择文件夹 */
    async choosePath(path, folder) {
      const dir = folder ? path : dirname(path);
      await call('panel', { dir, name: folder ? '' : basename(path) });
      for (let i = 0; (await call('panel-state'))?.dir !== dir; i++) {
        if (i === 50) throw new Error(`对话框没有转到 ${dir}：${JSON.stringify(await call('panel-state'))}`);
        await new Promise((r) => setTimeout(r, 100));
      }
      const state = await call('panel', { confirm: true });
      for (let i = 0; i < 20; i++) {
        if (!(await call('panel-state'))) return;
        await new Promise((r) => setTimeout(r, 100));
      }
      console.log('面板状态', state);
      const ui = `tell application "System Events" to tell (first process whose unix id is ${pid})`;
      const as = (x) => {
        try {
          return execFileSync('osascript', ['-e', x], { encoding: 'utf8', timeout: 20000, stdio: ['ignore', 'pipe', 'pipe'] });
        } catch (e) {
          return String(e.stderr || e);
        }
      };
      console.log(as(`${ui}\nset frontmost to true\nreturn entire contents of sheet 1 of window 1\nend tell`));
      console.log(as(`${ui}\nkeystroke return\nend tell`));
    },
    clipboardWrite: ({ html, text }) =>
      call('pasteboard-write', { items: { ...(html && { 'public.html': html }), 'public.utf8-plain-text': text } }),
    clipboardSave: () => call('pasteboard-save'),
    clipboardRestore: () => call('pasteboard-restore'),
    async clipboardPng(file) {
      const { png } = await call('pasteboard', { png: file });
      return png ? readFileSync(file) : null;
    },
  };
}
