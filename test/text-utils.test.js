const test = require('node:test');
const assert = require('node:assert/strict');
const T = require('../src/text-utils');
const { countWords, parseHeadings } = T;

test('countWords: 中文按字、英文按词', () => {
  assert.deepEqual(countWords('你好 world'), { words: 3, chars: 7 });
});

test('countWords: 忽略 Markdown 标记与链接地址', () => {
  const r = countWords('# Title\n\n- **bold** [link](http://x.com)');
  assert.equal(r.words, 3);
});

test('countWords: 空文档', () => {
  assert.deepEqual(countWords(''), { words: 0, chars: 0 });
});

test('parseHeadings: ATX 标题与层级', () => {
  const h = parseHeadings('# A\ntext\n## B ##\n### `C`');
  assert.deepEqual(h, [
    { level: 1, text: 'A', line: 0 },
    { level: 2, text: 'B', line: 2 },
    { level: 3, text: 'C', line: 3 },
  ]);
});

test('parseHeadings: 跳过代码围栏中的 #', () => {
  const h = parseHeadings('```\n# not\n```\n# yes\n~~~\n## no\n~~~');
  assert.deepEqual(h, [{ level: 1, text: 'yes', line: 3 }]);
});

test('parseHeadings: Setext 标题', () => {
  const h = parseHeadings('Title\n=====\n\nSub\n---');
  assert.deepEqual(h, [
    { level: 1, text: 'Title', line: 0 },
    { level: 2, text: 'Sub', line: 3 },
  ]);
});

test('parseHeadings: 列表项后的 --- 不是 Setext 标题', () => {
  assert.deepEqual(parseHeadings('- item\n---'), []);
});

test('normalizeZoom / stepZoom: 一档 10%，范围 50%–300%，无效值为 1', () => {
  assert.equal(T.stepZoom(1, 1), 1.1);
  assert.equal(T.stepZoom(1.1, -1), 1);
  assert.equal(T.stepZoom(3, 1), 3);
  assert.equal(T.stepZoom(0.5, -1), 0.5);
  assert.equal(T.normalizeZoom('1.3'), 1.3);
  for (const bad of [undefined, null, 'x', -2, 0, NaN]) assert.equal(T.normalizeZoom(bad), 1);
  assert.equal(T.normalizeZoom(9), 3);
});

test('applyEdits: 按位置替换，与顺序无关', () => {
  const text = '![a](x.png) 和 ![b](y.png)';
  const edits = [
    { from: 5, to: 10, insert: 'file:///C:/i/1.png' },
    { from: 19, to: 24, insert: 'b.assets/2.png' },
  ];
  assert.equal(T.applyEdits(text, edits), '![a](file:///C:/i/1.png) 和 ![b](b.assets/2.png)');
  assert.equal(T.applyEdits(text, [...edits].reverse()), T.applyEdits(text, edits));
});

// ---------------------------------------------------------------- 路径（specs/015）

test('路径：Windows 兼容两种斜杠', () => {
  const os = 'windows';
  assert.equal(T.basename('D:\\doc\\a.md', os), 'a.md');
  assert.equal(T.basename('D:/doc/a.md', os), 'a.md');
  assert.equal(T.dirname('D:\\doc\\a.md', os), 'D:\\doc');
  assert.equal(T.joinPath('D:\\doc', 'a.html', os), 'D:\\doc\\a.html');
  assert.equal(T.resolvePath('D:\\doc', '../img/a.png', os), 'D:\\img\\a.png');
  assert.equal(T.resolvePath('D:\\doc', 'C:\\x.md', os), 'C:\\x.md');
  assert.ok(T.isAbsolutePath('\\\\srv\\share', os));
  assert.ok(!T.isAbsolutePath('/a.md', os));
  assert.equal(T.fileUrl('C:\\a b\\中.png', os), 'file:///C:/a%20b/%E4%B8%AD.png');
});

test('路径：macOS 只以 / 分隔', () => {
  const os = 'macos';
  assert.equal(T.basename('/Users/a/x\\y.md', os), 'x\\y.md');
  assert.equal(T.dirname('/Users/a/b.md', os), '/Users/a');
  assert.equal(T.dirname('/b.md', os), '/');
  assert.equal(T.joinPath('/', 'b.md', os), '/b.md');
  assert.equal(T.joinPath('/Users/a', 'b.md', os), '/Users/a/b.md');
  assert.equal(T.resolvePath('/Users/a/doc', '../img/a.png', os), '/Users/a/img/a.png');
  assert.equal(T.resolvePath('/Users/a/doc', 'img\\a.png', os), '/Users/a/doc/img/a.png'); // Windows 写的相对路径
  assert.equal(T.resolvePath('/Users/a', '/etc/x.md', os), '/etc/x.md');
  assert.ok(T.isAbsolutePath('/a', os));
  assert.ok(!T.isAbsolutePath('C:\\a', os));
  assert.equal(T.fileUrl('/Users/a b/中.png', os), 'file:///Users/a%20b/%E4%B8%AD.png');
});

// ---------------------------------------------------------------- Front Matter（specs/023 FR-2301、FR-2302）

const { frontMatter } = T;

test('frontMatter: YAML 以 --- 或 ... 结束', () => {
  const fm = frontMatter('---\ntitle: 你好\ndate: 2026-01-01\ntags:\n  - a\n---\n\n# 正文');
  assert.equal(fm.lang, 'yaml');
  assert.equal(fm.endLine, 5);
  assert.equal(fm.end, '---\ntitle: 你好\ndate: 2026-01-01\ntags:\n  - a\n---'.length);
  assert.equal(fm.keys, 3);
  assert.equal(fm.title, '你好');
  assert.equal(frontMatter('---\na: 1\n...\n正文').endLine, 2);
});

test('frontMatter: TOML 用 +++ 包围', () => {
  const fm = frontMatter("+++\ntitle = 'Hugo'\n[params]\nx = 1\n+++\n");
  assert.equal(fm.lang, 'toml');
  assert.equal(fm.keys, 2);
  assert.equal(fm.title, 'Hugo');
  assert.equal(frontMatter('+++\na = 1\n---\n'), null);
});

test('frontMatter: 不识别的情况', () => {
  assert.equal(frontMatter('---\ntitle: a\n'), null); // 无结束标记
  assert.equal(frontMatter('\n---\na: 1\n---\n'), null); // 第一行前有空行
  assert.equal(frontMatter('# 标题\n\n---\na\n---\n'), null); // 中间的 ---
  assert.equal(frontMatter('----\na: 1\n----\n'), null);
  assert.equal(frontMatter('---'), null);
});

test('frontMatter: 空区段、行尾空白、带引号与不带引号的 title', () => {
  assert.deepEqual(frontMatter('---\n---\n'), { lang: 'yaml', end: 7, endLine: 1, body: '', keys: 0, title: null });
  assert.equal(frontMatter('---  \ntitle: "A: B"\n---  \n').title, 'A: B');
  assert.equal(frontMatter('---\ntitle: 不带引号\n---').title, '不带引号');
  assert.equal(frontMatter('---\nname: x\n---').title, null);
  assert.equal(frontMatter('---\ntitle: [坏 YAML\n---').title, '[坏 YAML'); // 语法错误不报错
});

test('frontMatter: 只看前 64KB', () => {
  const long = 'a: b\n'.repeat(14000); // 约 70KB
  assert.equal(frontMatter(`---\n${long}---\n`), null);
  assert.ok(frontMatter(`---\n${'a: b\n'.repeat(1000)}---\n`));
});

test('parseHeadings、countWords: 跳过 Front Matter，行号为全文行号', () => {
  const md = '---\ntitle: 很多字\nsub\n---\n# 正文\n文字';
  assert.deepEqual(parseHeadings(md), [{ level: 1, text: '正文', line: 4 }]);
  assert.deepEqual(countWords(md), countWords('\n# 正文\n文字'));
  assert.deepEqual(parseHeadings('---\n标题\n==='), [{ level: 1, text: '标题', line: 1 }]); // 无结束行：保持原样
});

test('frontMatter: title 去掉行尾注释与引号（YAML、TOML）', () => {
  assert.equal(frontMatter('+++\ntitle = "A" # 注释\n+++').title, 'A');
  assert.equal(frontMatter('---\ntitle: A # 注释\n---').title, 'A');
  assert.equal(frontMatter("---\ntitle: 'A # 不是注释'\n---").title, 'A # 不是注释');
  assert.equal(frontMatter('---\ntitle: C#\n---').title, 'C#');
});

test('matchHeading: 按行号对应；行号对不上时按同文字序号，数目不一致则放弃（FR-2307）', () => {
  const { matchHeading } = T;
  const rendered = [
    { text: 'foo', slug: 'foo', line: 4 },
    { text: 'foo', slug: 'foo-1', line: 6 },
  ];
  const outline = [
    { level: 1, text: 'foo', line: 4 },
    { level: 1, text: 'foo', line: 6 },
  ];
  assert.equal(matchHeading(outline, rendered, outline[1]).slug, 'foo-1');
  const shifted = [
    { level: 1, text: 'foo', line: 5 },
    { level: 1, text: 'foo', line: 7 },
  ];
  assert.equal(matchHeading(shifted, rendered, shifted[1]).slug, 'foo-1');
  // 公式块中的“# foo”被大纲误认为标题：数目不一致，不复制
  const extra = [{ level: 1, text: 'foo', line: 1 }, ...shifted];
  assert.equal(matchHeading(extra, rendered, extra[2]), null);
});

test('mapPasteRange：等待图片期间在插入点或选区内输入的文字不会被替换（specs/026 审查 M2）', () => {
  const { ChangeSet } = require('./cm-harness').load().CM;
  const map = (range, spec, len) => {
    return T.mapPasteRange(range, ChangeSet.of(spec, len));
  };
  // 空选区：在插入点输入，粘贴内容落在输入之后，范围仍为空
  assert.deepEqual(map({ from: 3, to: 3 }, { from: 3, insert: 'ab' }, 10), { from: 5, to: 5 });
  // 选区内输入（替换选区）：范围收缩为输入之后的空点
  assert.deepEqual(map({ from: 2, to: 6 }, { from: 2, to: 6, insert: 'x' }, 10), { from: 3, to: 3 });
  // 在选区前后修改：范围整体平移，选区保持
  assert.deepEqual(map({ from: 2, to: 6 }, { from: 0, insert: 'yy' }, 10), { from: 4, to: 8 });
  assert.deepEqual(map({ from: 2, to: 6 }, { from: 8, insert: 'z' }, 10), { from: 2, to: 6 });
  // 在选区边缘输入：输入的文字不进入范围
  assert.deepEqual(map({ from: 2, to: 6 }, { from: 6, insert: 'q' }, 10), { from: 2, to: 6 });
  assert.deepEqual(map({ from: 2, to: 6 }, { from: 2, insert: 'q' }, 10), { from: 3, to: 7 });
  // 删除选区内一部分：同样收缩，不删除用户留下的文字
  assert.deepEqual(map({ from: 2, to: 6 }, { from: 3, to: 4 }, 10), { from: 5, to: 5 });
});

test('diffRange: 只替换不同的部分（specs/022 恢复此版本）', () => {
  const { diffRange } = T;
  const apply = (a, r) => a.slice(0, r.from) + r.insert + a.slice(r.to);
  const cases = [
    ['abc', 'abc'],
    ['第一段\n\n第二段加了很多字\n\n第三段\n', '第一段\n\n第二段\n\n第三段\n'],
    ['短', '变长了很多的内容'],
    ['', 'x'],
    ['x', ''],
    ['aaa', 'aa'],
    ['a😀b', 'a😃b'], // 代理对的高位相同，不从中间拆开
    ['x😀', 'x😃'],
  ];
  for (const [a, b] of cases) assert.equal(apply(a, diffRange(a, b)), b, JSON.stringify([a, b]));
  assert.deepEqual(diffRange('第一段\n\n第二段加了很多字\n\n第三段\n', '第一段\n\n第二段\n\n第三段\n'), { from: 8, to: 13, insert: '' });
  assert.deepEqual(diffRange('abc', 'abc'), { from: 3, to: 3, insert: '' });
  const r = diffRange('a😀b', 'a😃b');
  assert.deepEqual([r.from, r.to, r.insert], [1, 3, '😃']);
});

test('stripInline: 单词中间的 _ 保留，强调用的 _ 去掉（大纲与目录）', () => {
  const { stripInline } = T;
  assert.equal(stripInline('snake_case 与 kebab-case'), 'snake_case 与 kebab-case');
  assert.equal(stripInline('_斜体_ 与 __粗体__'), '斜体 与 粗体');
  assert.equal(stripInline('**加粗** 与 *斜体*'), '加粗 与 斜体');
  assert.equal(stripInline('`npm run lint` 命令'), 'npm run lint 命令');
  assert.equal(stripInline('[链接文字](https://example.com) 说明'), '链接文字 说明');
  assert.equal(stripInline('a_b_c (x_)'), 'a_b_c (x)');
});
