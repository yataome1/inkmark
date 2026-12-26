// 架构守卫测试：把设计系统与代码审查红线固化为自动化检查，防止同类问题复发。
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const SRC_DIR = path.join(__dirname, '..', 'src');

test('设计系统守卫：界面控件 SVG 图标必须统一来自 src/icons.js，禁止在业务 JS 中手写 <svg>', () => {
  // 允许白名单：icons.js（图标注册表）、markdown-html.js（独立导出 HTML 自包含提示图标）、rich-copy.js（SVG foreignObject 转图）
  const ALLOWED = new Set(['icons.js', 'markdown-html.js', 'rich-copy.js']);
  const hits = [];
  for (const name of fs.readdirSync(SRC_DIR)) {
    if (!name.endsWith('.js') || ALLOWED.has(name)) continue;
    const text = fs.readFileSync(path.join(SRC_DIR, name), 'utf8');
    if (/<svg[\s>]/i.test(text)) hits.push(name);
  }
  assert.deepEqual(hits, [], `以下文件手写了 <svg>，请改用 Icons.svg(...) 或 DialogUi：${hits.join(', ')}`);
});

test('设计系统守卫：styles.css 除 :root Token 定义块外，禁止散落硬编码 #hex 色值', () => {
  const css = fs.readFileSync(path.join(SRC_DIR, 'styles.css'), 'utf8');
  // 去掉注释与 :root { ... } 块后再检查
  const withoutComments = css.replace(/\/\*[\s\S]*?\*\//g, '');
  const withoutRoot = withoutComments.replace(/:root\s*\{[\s\S]*?\}/g, '');
  const hits = [];
  for (const [idx, line] of withoutRoot.split('\n').entries()) {
    if (/#[0-9a-fA-F]{3,8}\b/.test(line) && !/^\s*--/.test(line)) {
      hits.push(`line ${idx + 1}: ${line.trim()}`);
    }
  }
  assert.deepEqual(hits, [], `styles.css 在 :root 外存在硬编码色值，请使用 CSS 变量：\n${hits.join('\n')}`);
});

test('设计系统守卫：styles.css 禁止全局移除所有 button 的键盘焦点环（仅限二级界面）', () => {
  const css = fs.readFileSync(path.join(SRC_DIR, 'styles.css'), 'utf8');
  const bareFocus = /^\s*button:focus(?:-visible)?\b/m.test(css);
  assert.equal(bareFocus, false, '禁止写无作用域限定的全局 button:focus / button:focus-visible 清除焦点环');
});

test('滚动守卫：styles.css 禁止在通配符 * 中设置 overscroll-behavior（会阻断 overflow: hidden 子元素的滚轮滚动链）', () => {
  const css = fs.readFileSync(path.join(SRC_DIR, 'styles.css'), 'utf8');
  const withoutComments = css.replace(/\/\*[\s\S]*?\*\//g, '');
  const universalBlocks = withoutComments.match(/(?:^|\})\s*\*\s*\{[^}]*\}/g) || [];
  const hasOverscroll = universalBlocks.some((block) => /overscroll-behavior\s*:/i.test(block));
  assert.equal(hasOverscroll, false, '禁止在 * 通配符规则中设置 overscroll-behavior，请仅作用在根元素与独立滚动容器上');
});

test('报错守卫：业务 JS 禁止使用 alert()（macOS 的 WKWebView 不显示），统一走 api.showError', () => {
  const hits = [];
  for (const name of fs.readdirSync(SRC_DIR)) {
    if (!name.endsWith('.js')) continue;
    const lines = fs.readFileSync(path.join(SRC_DIR, name), 'utf8').split('\n');
    for (const [i, line] of lines.entries()) {
      if (/^\s*(\/\/|\/?\*)/.test(line)) continue;
      if (/(?<![\w.])(?:window\.)?alert\(/.test(line)) hits.push(`${name}:${i + 1}`);
    }
  }
  assert.deepEqual(hits, [], `请改用 api.showError(标题, 详情)：${hits.join(', ')}`);
});
