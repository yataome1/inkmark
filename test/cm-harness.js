// 在 node 中加载 CodeMirror 与前端脚本（不经浏览器、不需要 src/vendor）：用 esbuild 在内存中打包
// scripts/vendor-entry.mjs（与 vendor/cm.js 同一入口），再在 vm 上下文中按 index.html 的顺序执行 src/ 中的脚本。
// 只用于测试 StateField 等不依赖 DOM 的逻辑（specs/025）。
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const esbuild = require('esbuild');

const root = path.join(__dirname, '..');
let bundle = null;

// 与 index.html 的相对顺序一致；只取块级装饰与查找用到的脚本
const SCRIPTS = ['text-utils.js', 'search-query.js', 'find-utils.js', 'markdown-html.js', 'block-cache.js', 'live-preview.js', 'find.js'];

/** 返回新的全局对象（含 CM、Finder、LivePreview 等）；Worker 为可选的替身构造函数 */
function load({ Worker } = {}) {
  bundle ??= esbuild.buildSync({
    entryPoints: [path.join(root, 'scripts/vendor-entry.mjs')],
    bundle: true,
    format: 'iife',
    globalName: 'CM',
    platform: 'browser',
    write: false,
    logLevel: 'error',
  }).outputFiles[0].text;
  const g = { console, setTimeout, clearTimeout, matchMedia: () => ({ matches: false }) };
  if (Worker) g.Worker = Worker;
  // 解析器每次更新只用 20ms，超时就留下不完整的语法树：固定时钟，结果不随机器快慢变化
  g.Date = class extends Date {
    static now() {
      return 0;
    }
  };
  g.window = g;
  g.self = g;
  vm.createContext(g);
  vm.runInContext(`${bundle}\nthis.CM = CM;`, g, { filename: 'cm.js' });
  for (const f of SCRIPTS) vm.runInContext(fs.readFileSync(path.join(root, 'src', f), 'utf8'), g, { filename: f });
  return g;
}

/** 与 editor.js 相同的 Markdown 语法，加上查找与块级装饰两个 StateField 和撤销历史 */
function createState(g, doc, selection) {
  const { EditorState, markdown, markdownLanguage, history } = g.CM;
  return EditorState.create({
    doc,
    selection,
    extensions: [
      EditorState.allowMultipleSelections.of(true),
      markdown({ base: markdownLanguage, extensions: g.LivePreview.syntax }),
      history(),
      g.Finder.extension,
      g.LivePreview.blocks,
    ],
  });
}

/** 只有 state 与 dispatch 的视图替身：Finder 与撤销命令只用到这两项 */
function fakeView(state) {
  const view = {
    state,
    dispatch(...specs) {
      const tr = specs[0] && specs[0].startState ? specs[0] : view.state.update(...specs);
      view.state = tr.state;
    },
  };
  return view;
}

module.exports = { load, createState, fakeView };
