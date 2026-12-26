// 启动真实的 Inkmark 并提供与平台无关的操作（specs/033）。每次启动使用全新的临时目录，不读写本人的数据（FR-3303）。
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const mac = process.platform === 'darwin';
const { connect } = await import(mac ? './mac.mjs' : './windows.mjs');
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** 反复执行 fn 直到返回真值；超时时报告最后一次的值或错误 */
export async function until(what, fn, ms = 8000) {
  const end = Date.now() + ms;
  let last;
  for (;;) {
    try {
      last = await fn();
      if (last) return last;
    } catch (e) {
      last = e;
    }
    if (Date.now() > end) throw new Error(`等待超时：${what}（最后结果：${last instanceof Error ? last.message : JSON.stringify(last)}）`);
    await sleep(50);
  }
}

const freePort = () =>
  new Promise((resolve) => {
    const s = createServer().listen(0, '127.0.0.1', () => {
      const { port } = s.address();
      s.close(() => resolve(port));
    });
  });

/** Windows 的数据目录由系统接口给出，环境变量改不了：只允许在 CI 的一次性机器上运行，每个场景前清空 */
function resetWindowsData() {
  if (!process.env.CI) throw new Error('Windows 上会清空 Inkmark 的设置与历史，只能在 CI 中运行');
  for (const d of [join(process.env.APPDATA, 'Inkmark'), join(process.env.LOCALAPPDATA, 'io.github.yataome1.inkmark')])
    rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}

/** 用系统策略打开 WebView2 的调试端口：CI 以管理员身份运行程序，此时 WebView2 不采用同名的环境变量 */
function openDebugPort(port) {
  const key = 'HKLM\\SOFTWARE\\Policies\\Microsoft\\Edge\\WebView2\\AdditionalBrowserArguments';
  execFileSync('reg', ['add', key, '/v', 'inkmark.exe', '/t', 'REG_SZ', '/d', `--remote-debugging-port=${port}`, '/f']);
}

/** 使文件夹不可写入新文件，返回恢复函数 */
export function lockDir(dir) {
  if (mac) {
    chmodSync(dir, 0o555);
    return () => chmodSync(dir, 0o755);
  }
  execFileSync('icacls', [dir, '/deny', '*S-1-1-0:(WD)']);
  return () => execFileSync('icacls', [dir, '/remove:d', '*S-1-1-0']);
}

export function sandbox() {
  if (!mac) resetWindowsData();
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'inkmark-e2e-')));
  for (const d of ['home', 'docs']) mkdirSync(join(dir, d));
  return { dir, docs: join(dir, 'docs'), home: join(dir, 'home'), remove: () => rmSync(dir, { recursive: true, force: true }) };
}

export async function launch(binary, box, files) {
  const port = await freePort();
  const env = mac ? { HOME: box.home, CFFIXED_USER_HOME: box.home, INKMARK_E2E_PORT: String(port) } : {};
  if (!mac) openDebugPort(port);
  const child = spawn(binary, files, { env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
  let log = '';
  for (const s of [child.stdout, child.stderr]) s.on('data', (d) => (log += d));
  const exited = new Promise((r) => child.once('exit', (code, signal) => r({ code, signal })));
  let ui;
  // 不留下进程：单实例机制会让之后启动的程序把文件转交给它；Windows 上网页进程还会占住数据目录，须连同子进程一起结束
  async function kill() {
    if (child.exitCode === null && child.signalCode === null) {
      if (mac) child.kill('SIGKILL');
      else spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F']);
    }
    await exited;
    ui?.dispose?.();
  }
  try {
    ui = await until(
      '应用启动',
      () => (child.exitCode === null ? connect(port, child.pid) : Promise.reject(new Error(`已退出：${log}`))),
      20000,
    );
  } catch (e) {
    await kill();
    throw e;
  }

  /** 在页面中执行表达式（可返回 Promise），返回 JSON 值 */
  async function page(expr) {
    const id = `r${Math.random().toString(36).slice(2)}`;
    await ui.evalRaw(
      `(() => { const all = (window.__e2e ??= {}); Promise.resolve().then(async () => (${expr})).then((v) => { all.${id} = { v: JSON.stringify(v ?? null) }; }, (e) => { all.${id} = { e: String(e) }; }); return 1; })()`,
    );
    const r = await until('页面脚本', () => ui.evalRaw(`window.__e2e.${id} ?? null`));
    if (r.e) throw new Error(`页面脚本出错：${r.e}`);
    return JSON.parse(r.v); // NaN 等值不能直接返回：macOS 的序列化接口会抛出异常使应用崩溃
  }
  // 输入由网页进程异步处理：每次操作后等两帧（窗口被遮住时没有帧，最多等 100ms），避免测试比真人快得多而打乱顺序
  const settle = () =>
    page('new Promise((r) => { requestAnimationFrame(() => requestAnimationFrame(() => r(1))); setTimeout(() => r(1), 100); })');
  const settled =
    (fn) =>
    async (...a) => {
      await fn(...a);
      await settle();
    };
  const [key, move, click] = [ui.key, ui.move, ui.click].map(settled);
  const app = {
    ...ui,
    key,
    move,
    click,
    page,
    exited,
    log: () => log,
    async type(text) {
      for (const c of text) await key(c);
    },
    async clickOn(selector) {
      const p = await until(`元素 ${selector}`, () =>
        page(
          `(() => { const r = document.querySelector(${JSON.stringify(selector)})?.getBoundingClientRect(); return r && r.width ? { x: r.x + r.width / 2, y: r.y + r.height / 2 } : null; })()`,
        ),
      );
      await click(p.x, p.y);
    },
    waitDialog: (what) =>
      until(`对话框“${what}”`, async () => {
        const d = await ui.dialog();
        return d && d.texts.join('\n').includes(what) && d;
      }),
    /** 窗口已关闭：macOS 隐藏窗口、程序留在程序坞，Windows 退出程序 */
    closed: () => until('窗口关闭', async () => (mac ? !(await ui.state()).visible : child.exitCode !== null)),
    kill,
  };
  try {
    await until('文档打开', async () => (await ui.state()).title.includes('.md'), 20000);
    await ui.activate();
    await until('编辑区就绪', () => page(`!!document.querySelector('.cm-content')`));
  } catch (e) {
    await kill();
    throw new Error(`${e.message}\n${log}`, { cause: e });
  }
  return app;
}
