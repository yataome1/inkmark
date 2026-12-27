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

/**
 * 经“System Events”操作应用：文件选择对话框由系统的另一个进程绘制，经面板自身的接口设置位置、文件名或确认都不起作用。
 * CI 的镜像已授权，本机须授权给终端。
 */
function systemEvents(pid, body) {
  const script = `tell application "System Events" to tell (first process whose unix id is ${pid})\nset frontmost to true\n${body}\nend tell`;
  try {
    return execFileSync('osascript', ['-e', script], { encoding: 'utf8', timeout: 60000, stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  } catch (e) {
    throw new Error(
      `无法操作文件选择对话框（在本机执行时，须在“系统设置 → 隐私与安全性 → 辅助功能”中允许当前终端）：${String(e.stderr || e.message).trim()}`,
      { cause: e },
    );
  }
}
const clickButton = (label) => `
  set found to entire contents of sheet 1 of window 1
  repeat with r in found
    set e to contents of r
    if class of e is button and name of e is "${label}" then
      click e
      return "ok"
    end if
  end repeat
  return "对话框中没有按钮“${label}”"`;
const pause = (ms) => new Promise((r) => setTimeout(r, ms));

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
    /** 网页视图的截图；CI 上另截全屏以包含系统对话框，本机不截，以免留下个人内容（FR-3304） */
    async screenshot(path) {
      if (process.env.CI) execFileSync('screencapture', ['-x', path.replace(/\.png$/, '-screen.png')]);
      await call('screenshot', { path });
    },
    closeWindow: () => call('close'),
    dialog: () => call('dialog'),
    press: (label) => call('press', { label }),
    /** 打开着的文件选择对话框；没有时为 null */
    panel: () => call('panel-state'),
    /** 在文件选择对话框中选定路径并确认，与用户的做法相同：⇧⌘G 前往文件夹，再输入文件名；folder 表示选择文件夹 */
    async choosePath(path, folder) {
      const paste = async (text) => {
        await call('pasteboard-write', { items: { 'public.utf8-plain-text': text } }); // 不逐字输入：避免经过输入法
        systemEvents(pid, 'keystroke "a" using command down\ndelay 0.2\nkeystroke "v" using command down\ndelay 0.5');
      };
      await call('pasteboard-save');
      try {
        await pause(500); // 等对话框的展开动画结束
        systemEvents(pid, 'keystroke "g" using {command down, shift down}\ndelay 1');
        await paste(folder ? path : dirname(path));
        systemEvents(pid, 'key code 36\ndelay 1');
        if (!folder) await paste(basename(path));
      } finally {
        await call('pasteboard-restore');
      }
      const { prompt, url } = await call('panel-state');
      const out = systemEvents(pid, clickButton(prompt));
      if (out !== 'ok') throw new Error(`${out}（对话框指向 ${url}）`);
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
