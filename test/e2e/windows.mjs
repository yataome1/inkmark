// Windows 控制端（specs/033）：网页部分用 WebView2 自带的调试协议（由系统策略打开，不需要测试构建），
// 窗口标题、系统对话框与剪贴板由 windows.ps1 经系统的界面自动化接口操作。
import { spawn } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { disposable } from './env.mjs';

const KEYS = {
  ...{ Enter: [13, '\r'], Tab: [9], Escape: [27], End: [35], Home: [36], ArrowUp: [38], ArrowRight: [39], ArrowDown: [40] },
  ...{ '/': [191, '/'], '=': [187, '='], '-': [189, '-'] },
};
const PUNCTUATION = { ' ': 'Space', '/': 'Slash', '=': 'Equal', '-': 'Minus' };
/** 需要按住 Shift 的字符 → 所在的键（美式键盘）。键码若直接取字符编码，“%”会成为左方向键 */
const SHIFTED = { ...Object.fromEntries([...')!@#$%^&*('].map((c, i) => [c, String(i)])), '?': '/', '+': '=', _: '-' };
const MODIFIERS = { Alt: 1, Ctrl: 2, Mod: 2, Shift: 8 };

/** 应用按物理键位识别快捷键（platform-keys.js），须给出 code */
const codeOf = (name) =>
  /^[a-z]$/i.test(name) ? `Key${name.toUpperCase()}` : /^\d$/.test(name) ? `Digit${name}` : PUNCTUATION[name] || name;

export async function connect(port, pid) {
  const targets = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
  const target = targets.find((t) => t.type === 'page');
  if (!target) throw new Error('没有页面');
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    ws.onopen = resolve;
    ws.onerror = () => reject(new Error('无法连接调试协议'));
  });
  let seq = 0;
  const waiting = new Map();
  ws.onmessage = ({ data }) => {
    const m = JSON.parse(data);
    waiting.get(m.id)?.(m);
    waiting.delete(m.id);
  };
  // 窗口关闭后不会再有回复：立即报错，否则场景一直等下去
  ws.onclose = () => {
    for (const reply of waiting.values()) reply({ error: { message: '应用已关闭' } });
    waiting.clear();
  };
  const cdp = (method, params = {}) =>
    new Promise((resolve, reject) => {
      if (ws.readyState !== WebSocket.OPEN) return reject(new Error(`${method}: 应用已关闭`));
      const id = ++seq;
      waiting.set(id, (m) => (m.error ? reject(new Error(`${method}: ${m.error.message}`)) : resolve(m.result)));
      ws.send(JSON.stringify({ id, method, params }));
    });

  const script = fileURLToPath(new URL('windows.ps1', import.meta.url));
  const ps = spawn('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', script, '-ProcessId', String(pid)], {
    stdio: ['pipe', 'pipe', 'inherit'],
  });
  const replies = [];
  createInterface({ input: ps.stdout }).on('line', (l) => replies.shift()?.(JSON.parse(l)));
  async function native(op, args = {}) {
    const r = await new Promise((resolve, reject) => {
      replies.push(resolve);
      setTimeout(() => reject(new Error(`${op}: 没有回应`)), 30000).unref();
      ps.stdin.write(`${JSON.stringify({ op, ...args })}\n`);
    });
    if (r.error) throw new Error(`${op}: ${r.error}`);
    return r.ok;
  }

  const mouse = (type, x, y, extra = {}) => cdp('Input.dispatchMouseEvent', { type, x, y, ...extra });
  return {
    async evalRaw(js) {
      const { result, exceptionDetails } = await cdp('Runtime.evaluate', { expression: js, returnByValue: true });
      if (exceptionDetails) throw new Error(exceptionDetails.text);
      return result.value;
    },
    activate: () => cdp('Page.bringToFront'),
    state: () => native('state'),
    async key(combo) {
      const parts = combo.split('+');
      const name = parts.pop();
      const modifiers = parts.reduce((m, p) => m | MODIFIERS[p], 0);
      const plain = SHIFTED[name] ?? name;
      const code = KEYS[plain]?.[0] ?? plain.toUpperCase().charCodeAt(0);
      const special = plain === name && KEYS[name] ? KEYS[name][1] : name;
      const text = modifiers & ~MODIFIERS.Shift ? undefined : special;
      const base = { key: name, code: codeOf(plain), modifiers, windowsVirtualKeyCode: code };
      await cdp('Input.dispatchKeyEvent', { ...base, type: text ? 'keyDown' : 'rawKeyDown', text });
      await cdp('Input.dispatchKeyEvent', { ...base, type: 'keyUp' });
    },
    move: (x, y) => mouse('mouseMoved', x, y),
    async click(x, y) {
      await mouse('mouseMoved', x, y);
      await mouse('mousePressed', x, y, { button: 'left', clickCount: 1 });
      await mouse('mouseReleased', x, y, { button: 'left', clickCount: 1 });
    },
    async wheel(x, y, dy) {
      await mouse('mouseMoved', x, y);
      await mouse('mouseWheel', x, y, { deltaX: 0, deltaY: dy });
    },
    /** 页面截图；CI 上另截全屏以包含系统对话框，本机不截，以免留下个人内容（FR-3304） */
    async screenshot(path) {
      if (disposable) await native('screen', { path: path.replace(/\.png$/, '-screen.png') });
      const { data } = await cdp('Page.captureScreenshot');
      writeFileSync(path, Buffer.from(data, 'base64'));
    },
    closeWindow: () => native('close'),
    dialog: () => native('dialog'),
    press: (label) => native('press', { label }),
    panel: () => native('panel'),
    controls: () => native('controls'),
    choosePath: (path) => native('choose', { path }),
    clipboardWrite: ({ html, text }) => native('clip', { html, text }),
    clipboardSave: () => native('clear'), // 不保存原内容，本机执行前已提示
    clipboardRestore: () => native('clear'),
    clipboardPng: async (file) => ((await native('png', { path: file })) ? readFileSync(file) : null),
    dispose() {
      ws.close();
      ps.kill();
    },
  };
}
