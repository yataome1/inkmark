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
