// 启动真实的 Inkmark 并提供与平台无关的操作（specs/033）。每次启动使用全新的临时目录，不读写本人的数据（FR-3303）。
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { disposable } from './env.mjs';

export const mac = process.platform === 'darwin';
const PUBLIC_ID = 'io.github.yataome1.inkmark';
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

/** 测试构建的应用标识（tauri.e2e.json）；公开的程序中不得出现（NFR-3301） */
export const TEST_ID = 'io.github.yataome1.inkmark.e2e';
export const isTestBuild = (binary) => readFileSync(binary).includes(TEST_ID);

/** 只有 CI 的一次性机器可以运行公开版：它与本人的 Inkmark 共用设置与历史，执行前会被清空（033 US1-4） */
export function assertSafe({ ci, testBuild, admin }) {
  if (ci) return;
  if (!testBuild) throw new Error('本机只能执行测试构建：公开版会读写并清空本人的 Inkmark 设置与历史。请用 npm run e2e');
  if (admin) throw new Error('请以普通用户身份运行：以管理员身份运行时 WebView2 不采用调试端口的环境变量');
}

const isAdmin = () => !mac && spawnSync('net', ['session'], { stdio: 'ignore' }).status === 0;

/** 应用的设置与程序数据目录（按被测程序是否为测试构建） */
export function dataDirs(testBuild, home) {
  if (mac) {
    const support = join(home, 'Library', 'Application Support');
    return { settings: join(support, testBuild ? TEST_ID : 'Inkmark'), data: join(support, testBuild ? TEST_ID : PUBLIC_ID) };
  }
  return {
    settings: join(process.env.APPDATA, testBuild ? TEST_ID : 'Inkmark'),
    data: join(process.env.LOCALAPPDATA, testBuild ? TEST_ID : PUBLIC_ID),
  };
}

/** 用系统策略打开 WebView2 的调试端口：以管理员身份运行（CI）时，WebView2 不采用同名的环境变量 */
function openDebugPort(binary, port) {
  const key = 'HKLM\\SOFTWARE\\Policies\\Microsoft\\Edge\\WebView2\\AdditionalBrowserArguments';
  execFileSync('reg', ['add', key, '/v', basename(binary), '/t', 'REG_SZ', '/d', `--remote-debugging-port=${port}`, '/f']);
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

/** 把文件设为系统只读（macOS 为访达中的“锁定”），返回恢复函数 */
export function lockFile(file) {
  const run = (on) => (mac ? execFileSync('chflags', [on ? 'uchg' : 'nouchg', file]) : execFileSync('attrib', [on ? '+R' : '-R', file]));
  run(true);
  return () => run(false);
}

/** 全新的数据目录与文件夹，每个场景一份（FR-3303） */
export function sandbox(binary) {
  const testBuild = isTestBuild(binary);
  const admin = isAdmin();
  assertSafe({ ci: disposable, testBuild, admin });
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'inkmark-e2e-')));
  for (const d of ['home', 'docs']) mkdirSync(join(dir, d));
  const home = join(dir, 'home');
  const dirs = dataDirs(testBuild, home);
  // Windows 的数据目录由系统接口给出，环境变量改不了：清空测试标识的目录，或 CI 机器上公开版的目录
  if (!mac) for (const d of Object.values(dirs)) rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  return { dir, docs: join(dir, 'docs'), home, dirs, admin, remove: () => rmSync(dir, { recursive: true, force: true, maxRetries: 5 }) };
}

/** 启动应用。files 为空时不等待文档打开 */
export async function launch(binary, box, files = []) {
  const port = await freePort();
  const env = { ...process.env };
  if (mac) Object.assign(env, { HOME: box.home, CFFIXED_USER_HOME: box.home, INKMARK_E2E_PORT: String(port) });
  else if (box.admin) openDebugPort(binary, port);
  else env.WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS = `--remote-debugging-port=${port}`;
  const child = spawn(binary, files, { env, stdio: ['ignore', 'pipe', 'pipe'] });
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
  const [key, move, click, wheel] = [ui.key, ui.move, ui.click, ui.wheel].map(settled);
  /** 在页面中执行函数，参数与返回值为 JSON */
  const run = (fn, ...a) => page(`(${fn})(...${JSON.stringify(a)})`);
  const center = (selector) =>
    until(`元素 ${selector}`, () =>
      run((sel) => {
        const r = document.querySelector(sel)?.getBoundingClientRect();
        return r && r.width ? { x: r.x + r.width / 2, y: r.y + r.height / 2 } : null;
      }, selector),
    );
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
    run,
    wheel,
    center,
    async clickOn(selector) {
      const p = await center(selector);
      await click(p.x, p.y);
    },
    /** 再次启动程序（如双击另一个文件），返回其退出结果 */
    again: (more) =>
      new Promise((resolve) => {
        const second = spawn(binary, more, { env, stdio: 'ignore' });
        const timer = setTimeout(() => second.kill(), 15000);
        second.once('exit', (code, signal) => {
          clearTimeout(timer);
          resolve({ code, signal });
        });
      }),
    running: () => child.exitCode === null && child.signalCode === null,
    /** 正常退出：macOS 为 ⌘Q，Windows 关闭窗口 */
    async quit() {
      if (mac) await ui.key('Mod+q');
      else await ui.closeWindow();
      await until('程序退出', () => child.exitCode !== null);
      ui.dispose?.();
    },
    async pick(path, folder = false) {
      await until('文件选择对话框', () => ui.panel());
      await ui.choosePath(path, folder);
      await until('对话框关闭', async () => !(await ui.panel()));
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
    // run 之外的脚本在页面加载前不可用；sessionReady 之后标签已恢复
    await until('界面就绪', () => page(`typeof sessionReady !== 'undefined' && sessionReady`), 20000);
    if (files.length) await until('文档打开', async () => (await ui.state()).title.includes('.md'), 20000);
    await ui.activate();
  } catch (e) {
    await kill();
    throw new Error(`${e.message}\n${log}`, { cause: e });
  }
  return app;
}
