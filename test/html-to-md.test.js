// 富文本粘贴：剪贴板 HTML → Markdown（specs/026 FR-2601..2605、NFR-2604）
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const MarkdownIt = require('markdown-it');
const footnote = require('markdown-it-footnote');
const mark = require('markdown-it-mark');
const taskLists = require('markdown-it-task-lists');
const TableUtils = require('../src/table-utils');
const PasteTable = require('../src/paste-table');
const HtmlToMd = require('../src/html-to-md');
const { create } = require('../src/markdown-html');
const { frontMatter } = require('../src/text-utils');
const { parseHtml } = require('./helpers/dom');

const convert = (html) => HtmlToMd.convert(html, { parseHtml, pasteTable: PasteTable, tableUtils: TableUtils });
const md = (html) => {
  const r = convert(html);
  assert.equal(r.kind, 'markdown', `kind=${r.kind}`);
  return r.markdown;
};

// 与应用相同的渲染（公式按 KaTeX 的结构输出，带 TeX 注释，便于往返）
const katexLike = (s, display) =>
  `<span class="katex${display ? '-display' : ''}"><span class="katex"><span class="katex-mathml"><math><semantics><annotation encoding="application/x-tex">${s}</annotation></semantics></math></span><span class="katex-html">${s}</span></span></span>`;
const render = create({
  MarkdownIt: MarkdownIt.default || MarkdownIt,
  footnote: footnote.default || footnote,
  mark: mark.default || mark,
  taskLists: taskLists.default || taskLists,
  renderMath: katexLike,
  highlight: () => null,
  frontMatter,
});
/** 渲染结果的文字（去掉标签、合并空白） */
const textOf = (html) =>
  html
    .replace(/<[^>]+>/g, '')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim();
/** 渲染结果的结构：标签序列（去掉属性）与文字 */
const shapeOf = (html) =>
  html
    .replace(/<(\/?)([a-z0-9]+)[^>]*>/gi, '<$1$2>')
    .replace(/<\/?(p)>/g, '')
    .replace(/\s+/g, ' ')
    .replace(/> </g, '><')
    .trim();

// ---------------------------------------------------------------- 规则（FR-2601）

test('标题 h1–h6；标题内不再加粗', () => {
  assert.equal(md('<h1>一</h1><h3>三</h3><h6><b>六</b></h6>'), '# 一\n\n### 三\n\n###### 六');
  assert.equal(md('<p role="heading" aria-level="2">二</p>'), '## 二');
});

test('加粗、斜体、删除线、下划线、上下标、高亮、行内代码', () => {
  assert.equal(
    md('<p><strong>粗</strong> <em>斜</em> <del>删</del> <u>下</u> H<sub>2</sub>O x<sup>2</sup> <mark>亮</mark> <code>a_b</code></p>'),
    '**粗** *斜* ~~删~~ <u>下</u> H<sub>2</sub>O x<sup>2</sup> ==亮== `a_b`',
  );
});

test('样式表示的格式：font-weight、font-style、line-through、underline、vertical-align、等宽字体', () => {
  assert.equal(
    md(
      '<p><span style="font-weight:700">粗</span><span style="font-style:italic">斜</span><span style="text-decoration:line-through">删</span>' +
        '<span style="text-decoration: underline">下</span><span style="vertical-align:super">上</span><span style="font-family:Consolas">c</span></p>',
    ),
    '**粗***斜*~~删~~<u>下</u><sup>上</sup>`c`',
  );
});

test('字体、字号、颜色、背景、对齐等样式丢弃（US1-2）', () => {
  assert.equal(
    md(
      '<p style="color:red;text-align:center;font-size:20px"><font color="blue" face="宋体"><span style="background:yellow">文字</span></font> <b>粗</b></p>',
    ),
    '文字 **粗**',
  );
});

test('空白移到标记外；嵌套同类格式不重复', () => {
  assert.equal(md('<p>前<b> 粗 </b>后</p>'), '前 **粗** 后');
  assert.equal(md('<p><b>外<strong>内</strong></b></p>'), '**外内**');
  assert.equal(md('<p><b><i>粗斜</i></b></p>'), '***粗斜***');
});

test('行内代码含反引号时加长定界符', () => {
  assert.equal(md('<p><code>a`b</code></p>'), '``a`b``');
  assert.equal(md('<p><code>`x</code></p>'), '`` `x ``');
});

test('链接：http(s)、mailto、锚点；其他协议只保留文字（FR-2605）', () => {
  assert.equal(md('<p><a href="https://a.com/x y(1)">文</a></p>'), '[文](https://a.com/x%20y%281%29)');
  assert.equal(md('<p><a href="mailto:a@b.c">信</a> <a href="#sec">锚</a></p>'), '[信](mailto:a@b.c) [锚](#sec)');
  assert.equal(convert('<p><a href="javascript:alert(1)">坏</a></p>').kind, 'plain');
  assert.equal(md('<p><b>粗</b><a href="data:text/html,x">坏</a><a href="vbscript:x">坏2</a></p>'), '**粗**坏坏2');
});

test('链接内的下划线不写为 <u>；链接内图片', () => {
  assert.equal(md('<p><a href="https://a.com" style="text-decoration:underline"><u>文</u></a></p>'), '[文](https://a.com)');
  assert.equal(
    convert('<p><a href="https://a.com"><img src="https://a.com/i.png" alt="图"></a></p>').markdown,
    '[![图](https://a.com/i.png)](https://a.com)',
  );
});

test('无序、有序（起始序号）、嵌套三层列表', () => {
  assert.equal(
    md('<ul><li>一<ul><li>二<ol start="3"><li>三</li><li>四</li></ol></li></ul></li><li>五</li></ul>'),
    '- 一\n  - 二\n    3. 三\n    4. 四\n- 五',
  );
  assert.equal(md('<ol><li>a<ul><li>b</li></ul></li></ol>'), '1. a\n   - b');
});

test('列表项中的段落；直接放在 <ul> 下的嵌套列表接在上一项后', () => {
  assert.equal(md('<ul><li><p>一</p></li><li><p>二</p></li></ul>'), '- 一\n- 二');
  assert.equal(md('<ul><li>一</li><ul><li>子</li></ul><li>二</li></ul>'), '- 一\n  - 子\n- 二');
});

test('任务列表', () => {
  assert.equal(
    md('<ul><li class="task-list-item"><input type="checkbox" checked> 完成</li><li><p><input type="checkbox"> 待办</p></li></ul>'),
    '- [x] 完成\n- [ ] 待办',
  );
});

test('引用（含多段与列表）、分隔线', () => {
  assert.equal(md('<blockquote><p>一</p><p>二</p></blockquote><hr><p>后</p>'), '> 一\n>\n> 二\n\n---\n\n后');
  assert.equal(md('<blockquote><ul><li>项</li></ul></blockquote>'), '> - 项');
});

test('代码块：保留换行、缩进与语言名', () => {
  assert.equal(md('<pre><code class="language-js">if (a) {\n  b();\n}\n</code></pre>'), '```js\nif (a) {\n  b();\n}\n```');
  assert.equal(md('<div class="highlight highlight-source-python"><pre>x = 1</pre></div><p>后</p>'), '```python\nx = 1\n```\n\n后');
  assert.equal(md('<pre data-language="rust">fn a() {}<br>fn b() {}</pre><p>x</p>'), '```rust\nfn a() {}\nfn b() {}\n```\n\nx');
  assert.equal(md('<pre>a\n```\nb</pre><p>x</p>'), '````\na\n```\nb\n````\n\nx');
});

test('段落内换行为硬换行；块之间一个空行', () => {
  assert.equal(md('<p><b>一</b><br>二<br></p><div>三</div>'), '**一**\\\n二\n\n三');
});

test('表格：规则同 specs/020', () => {
  const out = md('<h2>表</h2><table><tr><th>名</th><th>值</th></tr><tr><td>a|b</td><td><a href="https://x.com">链</a></td></tr></table>');
  const lines = out.split('\n');
  assert.equal(lines[0], '## 表');
  assert.match(lines[2], /^\| 名\s+\| 值\s+\|$/);
  assert.match(lines[4], /a\\\|b/);
  assert.match(lines[4], /\[链\]\(https:\/\/x\.com\)/);
});

test('只有一个表格时交给 specs/020 的表格粘贴（SC-003）', () => {
  const excel =
    '<html><head><meta charset="utf-8"><style>td{mso-number-format:General}</style></head><body><!--StartFragment--><table><tr><td>1</td><td>2</td></tr></table><!--EndFragment--></body></html>';
  assert.equal(convert(excel).kind, 'table-only');
  assert.equal(
    convert('<google-sheets-html-origin><style>x{}</style><table><tr><td>1</td></tr></table></google-sheets-html-origin>').kind,
    'table-only',
  );
  assert.notEqual(convert('<p>前</p><table><tr><td>1</td><td>2</td></tr></table>').kind, 'table-only');
});

test('排版用的表格（单格或嵌套表格）按容器展开', () => {
  assert.equal(md('<table><tr><td><h1>题</h1><p><b>粗</b></p></td></tr></table><p>x</p>'), '# 题\n\n**粗**\n\nx');
});

test('视频、嵌入框架写为链接，保留文字', () => {
  assert.equal(md('<p>看<video src="https://v.com/a.mp4">视频</video></p>'), '看[视频](https://v.com/a.mp4)');
  assert.equal(md('<iframe src="https://e.com/embed"></iframe>'), '[https://e.com/embed](https://e.com/embed)');
  assert.equal(md('<p><b>x</b><video><source src="https://v.com/b.mp4"></video></p>'), '**x**[https://v.com/b.mp4](https://v.com/b.mp4)');
});

test('KaTeX 公式还原为 $…$ 与 $$…$$', () => {
  assert.equal(md(`<p>设 ${katexLike('a^2', false)} 则</p>`), '设 $a^2$ 则');
  assert.equal(md(`<div class="math-block">${katexLike('\\sum x', true)}</div>`), '$$\n\\sum x\n$$');
});

// ---------------------------------------------------------------- 图片（FR-2603）

test('网络图片保留地址；内嵌与本机临时图片输出占位符；无地址计为失败', () => {
  const r = convert(
    '<p>文<img src="https://a.com/1.png" alt="网"><img src="data:image/png;base64,AAAA" alt="嵌"><img src="file:///C:/Users/x/AppData/Local/Temp/msohtmlclip1/01/clip_image001.png"><img alt="空"></p>',
  );
  assert.equal(r.kind, 'markdown');
  assert.equal(r.markdown, '文![网](https://a.com/1.png)\u0000IMG0\u0000\u0000IMG1\u0000\u0000IMG2\u0000');
  assert.deepEqual(
    r.images.map((i) => [i.kind, i.alt]),
    [
      ['data', '嵌'],
      ['file', ''],
      ['none', '空'],
    ],
  );
  assert.equal(
    HtmlToMd.fillImages(r.markdown, r.images, ['file:///img/a b.png', null, null]),
    '文![网](https://a.com/1.png)![嵌](file:///img/a%20b.png)',
  );
});

test('图片单独成段且保存失败时，整行删去', () => {
  const r = convert('<p>前</p><p><img src="data:image/png;base64,AA"></p><p><b>后</b></p>');
  assert.equal(HtmlToMd.fillImages(r.markdown, r.images, [null]), '前\n\n**后**');
});

test('只有图片没有文字：image-only（交给粘贴图片流程）', () => {
  assert.equal(convert('<meta charset="utf-8"><img src="https://a.com/x.png">').kind, 'image-only');
  assert.equal(convert('<p>说明</p><img src="https://a.com/x.png">').kind, 'markdown');
});

test('非图片的 data: 地址不当作图片保存', () => {
  const r = convert('<p><b>x</b><img src="data:text/html;base64,PHNjcmlwdD4="></p>');
  assert.deepEqual(
    r.images.map((i) => i.kind),
    ['none'],
  );
});

// ---------------------------------------------------------------- 安全（FR-2605）

test('脚本、样式、表单、事件属性、javascript: 链接不进入结果', () => {
  const out = md(
    '<style>p{color:red}</style><script>alert(1)</script><p onclick="x()"><b onmouseover="y()">粗</b><img src="x" onerror="alert(2)"></p>' +
      '<form action="https://e.com"><input value="secret"><textarea>t</textarea><button>按钮</button><select><option>选</option></select></form>' +
      '<p><a href="javascript:alert(3)">链</a> &lt;script&gt;alert(4)&lt;/script&gt;</p>',
  );
  assert.doesNotMatch(out, /alert\(1\)|alert\(2\)|onclick|onerror|onmouseover|secret|按钮|选|color:red|javascript/);
  assert.match(out, /\\<script>alert\(4\)\\<\/script>/); // 文字中的标签被转义，不会被当作 HTML
  const rendered = render(out);
  assert.doesNotMatch(rendered, /<script|<img/);
});

test('隐藏元素丢弃', () => {
  assert.equal(
    md('<p><b>见</b><span style="display:none">藏</span><span hidden>藏2</span><span style="mso-hide:all">藏3</span></p>'),
    '**见**',
  );
});

// ---------------------------------------------------------------- 纯文本判定（FR-2602）

test('没有任何结构时为 plain：普通段落、只有 span、聊天软件', () => {
  assert.equal(convert('<p>第一段</p><p>第二段</p>').kind, 'plain');
  assert.equal(convert('<span style="color:#333;font-size:14px">只是文字</span>').kind, 'plain');
  assert.equal(convert('<div><span>你好</span><br><span>世界</span></div>').kind, 'plain');
  assert.equal(convert('   ').kind, 'plain');
});

test('代码编辑器（VS Code 的 white-space:pre、JetBrains 的 <pre>）为 plain', () => {
  const vscode =
    '<meta charset=\'utf-8\'><div style="color: #d4d4d4;background-color: #1e1e1e;font-family: Menlo, Monaco, monospace;white-space: pre;"><div><span style="color: #569cd6;">const</span><span> a = </span><span style="color: #b5cea8;">1</span>;</div></div>';
  assert.equal(convert(vscode).kind, 'plain');
  const jetbrains =
    '<html><head><meta http-equiv="content-type" content="text/html; charset=UTF-8"></head><body><pre style="background-color:#2b2b2b;color:#a9b7c6;font-family:\'JetBrains Mono\',monospace;"><span style="color:#cc7832;">val </span>x = <span style="color:#6897bb;">1</span></pre></body></html>';
  assert.equal(convert(jetbrains).kind, 'plain');
});

// ---------------------------------------------------------------- 转义（NFR-2604）

test('普通文字中的标记字符被转义，渲染后文字与原文一致', () => {
  const samples = [
    '1. 不是列表',
    '# 不是标题',
    '- 不是列表',
    '> 不是引用',
    '星号 *a* 与 **b**',
    '下划线 _a_ 与 snake_case_name',
    '反引号 `x` 与反斜杠 \\',
    '价格 $5 和 $x$ 公式',
    '[1] 引用 [链](地址)',
    '~~删~~ 与 ==亮== 与 a~b',
    '<div> 与 &amp; 实体',
    '---',
  ];
  for (const s of samples) {
    const html = `<p><b>粗</b> ${s.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</p><p>${s.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</p>`;
    const out = md(html);
    const rendered = render(out);
    assert.equal(textOf(rendered), `粗 ${s} ${s}`, `${s} → ${out}`);
    assert.doesNotMatch(rendered, /<(h1|ol|ul|blockquote|em|strong(?!>粗)|code|del|mark|math|a |hr|div)/, out);
  }
});

test('中文标点不转义；snake_case 中的下划线不转义', () => {
  assert.equal(md('<p><b>注意</b>：（一）“引号”、snake_case。</p>'), '**注意**：（一）“引号”、snake_case。');
});

// ---------------------------------------------------------------- 超限

test('超过 2MB 或转换后超过 1 万行：too-large', () => {
  assert.equal(convert('<b>x</b>' + ' '.repeat(HtmlToMd.MAX_HTML)).kind, 'too-large');
  const many = '<ul>' + '<li>项</li>'.repeat(HtmlToMd.MAX_LINES + 1) + '</ul>';
  assert.equal(convert(many).kind, 'too-large');
});

// ---------------------------------------------------------------- 行内 / 块

test('结果只有一个段落时可插入行内', () => {
  assert.equal(convert('<b>粗</b>').inline, true);
  assert.equal(convert('<p>a <b>粗</b></p>').inline, true);
  assert.equal(convert('<p><b>一</b></p><p>二</p>').inline, false);
  assert.equal(convert('<h1>题</h1>').inline, false);
});

// ---------------------------------------------------------------- 来源夹具

test('夹具：WebKit 网页（研究 R2 采集，自写文本）', () => {
  const html = fs.readFileSync(path.join(__dirname, 'fixtures/clipboard/webkit-article.html'), 'utf8');
  const r = convert(html);
  assert.equal(r.kind, 'markdown');
  const lines = r.markdown.split('\n');
  assert.equal(lines[0], '# 示例标题');
  assert.equal(
    lines[2],
    '普通段落，含 **加粗**、*斜体*、~~删除~~、<u>下划线</u>、H<sub>2</sub>O、x<sup>2</sup>、`inline_code` 和 [链接](https://example.com/doc?a=1)。',
  );
  assert.ok(
    r.markdown.includes('## 列表\n\n- 第一项\n  - 嵌套一\n    - 三层\n- 第二项\n\n3. 三\n4. 四\n\n- [x] 已完成\n- [ ] 未完成'),
    r.markdown,
  );
  assert.ok(r.markdown.includes('> 引用一段话。'));
  assert.ok(r.markdown.includes('```js\nconst a = 1;\nconsole.log(a * 2);\n```'));
  assert.match(r.markdown, /\| 名称 \| 值 {2}\|\n\| -+ \| -+ \|\n\| 甲 {3}\| 1 {3}\|/);
  assert.ok(r.markdown.includes('---\n\n带样式的文字 \\* 星号 \\_下划线\\_ #井号'));
  assert.ok(r.markdown.includes('![远程图](https://example.com/a.png) \u0000IMG0\u0000'));
  assert.equal(r.images[0].kind, 'data');
  assert.ok(r.markdown.endsWith('坏链接'));
});

test('夹具（手写，按 Word 剪贴板格式）：mso-list 列表还原嵌套，序号文字丢弃', () => {
  const word = `<html xmlns:o="urn:schemas-microsoft-com:office:office"><head><style><!-- p.MsoNormal{margin:0} --></style></head><body lang=ZH-CN>
<!--StartFragment--><p class=MsoNormal><b><span style='font-family:等线'>标题文字<o:p></o:p></span></b></p>
<p class=MsoListParagraphCxSpFirst style='text-indent:-18.0pt;mso-list:l0 level1 lfo1'><![if !supportLists]><span style='mso-list:Ignore'>1.<span style='font:7.0pt "Times New Roman"'>&nbsp;&nbsp; </span></span><![endif]>第一<o:p></o:p></p>
<p class=MsoListParagraphCxSpMiddle style='margin-left:42.0pt;mso-list:l0 level2 lfo1'><![if !supportLists]><span style='font-family:Wingdings;mso-list:Ignore'>l<span style='font:7.0pt "Times New Roman"'>&nbsp; </span></span><![endif]>子项<o:p></o:p></p>
<p class=MsoListParagraphCxSpLast style='text-indent:-18.0pt;mso-list:l0 level1 lfo1'><![if !supportLists]><span style='mso-list:Ignore'>2.<span style='font:7.0pt "Times New Roman"'>&nbsp;&nbsp; </span></span><![endif]>第二<o:p></o:p></p>
<p class=MsoNormal><span style='font-family:"Courier New"'>let a = 1;<o:p></o:p></span></p>
<p class=MsoNormal><span style='font-family:"Courier New"'>let b = 2;<o:p></o:p></span></p>
<p class=MsoNormal><o:p>&nbsp;</o:p></p><!--EndFragment--></body></html>`;
  assert.equal(md(word), '**标题文字**\n\n1. 第一\n   - 子项\n2. 第二\n\n```\nlet a = 1;\nlet b = 2;\n```');
});

test('夹具（手写，按 Google 文档剪贴板格式）：最外层 <b style="font-weight:normal"> 不是加粗', () => {
  const gdocs =
    '<meta charset="utf-8"><b style="font-weight:normal;" id="docs-internal-guid-1234"><h2 dir="ltr"><span style="font-size:16pt;font-weight:400">小节</span></h2>' +
    '<p dir="ltr"><span style="font-weight:400">普通</span><span style="font-weight:700">加粗</span><span style="font-style:italic">斜体</span></p>' +
    '<ul><li dir="ltr" aria-level="1"><p dir="ltr" role="presentation"><span>项一</span></p></li><ul><li aria-level="2"><p role="presentation"><span>子</span></p></li></ul></ul></b>';
  assert.equal(md(gdocs), '## 小节\n\n普通**加粗***斜体*\n\n- 项一\n  - 子');
});

// ---------------------------------------------------------------- 往返（Inkmark 导出的 HTML 能粘贴回来）

test('往返：markdown-it 渲染后再转回，渲染结构一致', () => {
  const source = [
    '# 标题一',
    '',
    '段落含 **加粗**、*斜体*、~~删除~~、<u>下划线</u>、==高亮==、`代码`、[链接](https://example.com/a?b=1)、H<sub>2</sub>O 与 x<sup>2</sup>。',
    '',
    '## 列表',
    '',
    '- 一',
    '  - 二',
    '    - 三',
    '- 四',
    '',
    '3. 甲',
    '4. 乙',
    '',
    '- [x] 完成',
    '- [ ] 待办',
    '',
    '> 引用的话',
    '',
    '```js',
    'const a = 1 * 2;',
    '```',
    '',
    '| 名称 | 值 |',
    '| ---- | -- |',
    '| 甲   | 1  |',
    '',
    '---',
    '',
    '行内公式 $a^2$ 结束',
    '',
    '$$',
    '\\sum_i x_i',
    '$$',
    '',
    '![图](https://example.com/i.png)',
  ].join('\n');
  const html = render(source);
  const back = md(html);
  assert.equal(shapeOf(render(back)), shapeOf(html), back);
});

// ---------------------------------------------------------------- 审查意见（PR #14）

test('H1：相邻文本节点拼接后不能组成 HTML 或链接', () => {
  const cases = [
    '<p><b>x</b> <span>&lt;</span>img src=x onerror=alert(1)&gt;</p>',
    '<p><b>x</b> <span>[</span>click<span>](javascript:alert(1))</span></p>',
    '<p><b>x</b> <span>&lt;</span>style&gt;body{display:none}<span>&lt;</span>/style&gt;</p>',
    '<p><b>x</b> <span>\\</span><span>[</span>a<span>](https://e.com)</span></p>',
    '<p><b>x</b> &lt;<i>img</i> src=x onerror=alert(1)&gt;</p>',
  ];
  for (const html of cases) {
    const out = md(html);
    const rendered = render(out);
    assert.doesNotMatch(rendered, /<(img|style)\b|href="javascript|>(a|click)<\/a>/i, `${html} → ${out} → ${rendered}`);
  }
  assert.equal(textOf(render(md(cases[0]))), 'x <img src=x onerror=alert(1)>');
});

test('M3：表格单元格中的 < 与 [ ] 被转义（含 specs/020 的表格粘贴）', () => {
  const html =
    '<table><tr><td>&lt;img src=x onerror=alert(1)&gt;</td><td>[a](javascript:b)</td></tr><tr><td><a href="https://e.com">a[1]</a></td><td>2</td></tr></table>';
  for (const out of [md(html + '<p><b>x</b></p>'), PasteTable.fromHtml(html, { parseHtml, tableUtils: TableUtils }).markdown]) {
    const rendered = render(out);
    assert.doesNotMatch(rendered, /<img|href="javascript/i, out);
    assert.match(rendered, /<a href="https:\/\/e.com">a\[1\]<\/a>/, out);
  }
});

test('H2：TeX 会跳出公式定界符时不写成公式', () => {
  const inline = (tex) => md(`<p><b>a</b> ${katexLike(tex.replace(/</g, '&lt;'), false)}</p>`);
  assert.equal(inline('x^2'), '**a** $x^2$');
  assert.equal(inline('\\$5'), '**a** $\\$5$');
  for (const tex of ['x$ <img src=x onerror=alert(1)> $y', 'a\\', '2x', 'a\nb']) {
    const out = inline(tex);
    assert.doesNotMatch(out, /\$/.test(tex) ? /^\*\*a\*\* \$/ : /^\*\*a\*\* \$(?!`)/, out);
    assert.doesNotMatch(render(out), /<img/, out);
  }
  const block = md(
    `<div class="katex-display"><annotation encoding="application/x-tex">a\n$$\n&lt;img src=x onerror=alert(1)&gt;</annotation></div>`,
  );
  assert.equal(block, '```tex\na\n$$\n<img src=x onerror=alert(1)>\n```');
  assert.doesNotMatch(render(block), /<img/);
});

test('M1：强调标记不满足 CommonMark 定界规则时写为 HTML 标签，渲染结果都是强调', () => {
  const cases = [
    ['<p><b>注意：</b>内容</p>', '<strong>注意：</strong>内容'],
    ['<p>中文<b>(注)</b>中文</p>', '中文<strong>(注)</strong>中文'],
    ['<p>前<i>“引”</i>后</p>', '前<em>“引”</em>后'],
    ['<p>前<s>（删）</s>后</p>', '前<del>（删）</del>后'],
    ['<p><b>粗</b>体</p>', '**粗**体'],
    ['<p>中文 <b>(注)</b> 中文</p>', '中文 **(注)** 中文'],
    ['<p><b><i>x</i></b> 文</p>', '***x*** 文'],
  ];
  for (const [html, expected] of cases) {
    const out = md(html);
    assert.equal(out, expected);
    const rendered = render(out);
    assert.doesNotMatch(textOf(rendered), /\*|~~/, `${out} → ${rendered}`);
    assert.match(rendered, /<(strong|em|del)>/, rendered);
  }
});

test('L6：列表项中的多段不合并；相邻的同种列表不合成一个', () => {
  assert.equal(md('<ul><li><p>a</p><p>b</p></li></ul>'), '- a\n\n  b');
  assert.match(render(md('<ul><li><p>a</p><p>b</p></li></ul>')), /<p>a<\/p>\s*<p>b<\/p>/);
  for (const tag of ['ol', 'ul']) {
    const out = md(`<${tag}><li>a</li></${tag}><${tag}><li>b</li></${tag}>`);
    assert.equal((render(out).match(new RegExp(`<${tag}>`, 'g')) || []).length, 2, out);
  }
  assert.equal(md('<ul><li>a</li></ul><ol><li>b</li></ol>'), '- a\n\n1. b');
});

test('L1：Inkmark 复制为富文本生成的内容按纯文本粘贴', () => {
  assert.equal(
    convert('<div data-inkmark="1" style="color:#333"><h1>标题</h1><p><img src="data:image/png;base64,AA=="></p></div>').kind,
    'plain',
  );
});
