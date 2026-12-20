// 快速打开与命令面板的纯函数（specs/024 FR-2401、FR-2403）
const test = require('node:test');
const assert = require('node:assert/strict');
globalThis.Fuzzy = require('../src/fuzzy');
globalThis.PinyinInitials = require('../src/pinyin-initials');
const Palette = require('../src/palette');

test('parse: # 为标题，> 为命令，其余为文件', () => {
  assert.deepEqual(Palette.parse('rmd'), { mode: 'files', text: 'rmd' });
  assert.deepEqual(Palette.parse('#安装'), { mode: 'headings', text: '安装' });
  assert.deepEqual(Palette.parse('> 打字机'), { mode: 'commands', text: '打字机' });
  assert.deepEqual(Palette.parse('>'), { mode: 'commands', text: '' });
});

const files = [
  { path: '/w/docs/readme.md', name: 'readme.md', rel: 'docs/readme.md' },
  { path: '/w/notes/reading.md', name: 'reading.md', rel: 'notes/reading.md' },
  { path: '/w/rmd/a.md', name: 'a.md', rel: 'rmd/a.md' },
  { path: '/w/z.md', name: 'z.md', rel: 'z.md' },
];
const ctx = (open = [], recent = []) => ({ key: (p) => p.toLowerCase(), open: new Set(open), recent });

test('rankFiles: 文件名命中优先于路径命中，已打开与最近文件靠前', () => {
  const names = (r) => r.map((x) => x.item.rel);
  const r = Palette.rankFiles('rmd', files, ctx());
  assert.deepEqual(names(r), ['docs/readme.md', 'notes/reading.md', 'rmd/a.md']);
  const boosted = Palette.rankFiles('rea', files, ctx(['/w/notes/reading.md']));
  assert.equal(boosted[0].item.rel, 'notes/reading.md');
  const recent = Palette.rankFiles('rea', files, ctx([], ['/w/notes/reading.md']));
  assert.equal(recent[0].item.rel, 'notes/reading.md');
  assert.ok(r[2].relRanges.length && !r[2].nameRanges.length, '路径命中时高亮路径');
});

test('rankFiles: 查询为空时只列最近文件与已打开的标签，最近的在前', () => {
  const r = Palette.rankFiles('', files, ctx(['/w/z.md'], ['/w/docs/readme.md', '/w/z.md']));
  assert.deepEqual(
    r.map((x) => x.item.rel),
    ['z.md', 'docs/readme.md'],
  );
  assert.deepEqual(Palette.rankFiles('', files, ctx()), []);
});

test('rankFiles: 最多 50 项', () => {
  const many = Array.from({ length: 80 }, (_, i) => ({ path: `/w/n${i}.md`, name: `n${i}.md`, rel: `n${i}.md` }));
  assert.equal(Palette.rankFiles('n', many, ctx()).length, Palette.LIMIT);
});

test('rankHeadings: 空查询按文档顺序，否则按匹配', () => {
  const hs = [
    { text: '简介', level: 1, line: 0 },
    { text: '安装步骤', level: 2, line: 3 },
  ];
  assert.deepEqual(
    Palette.rankHeadings('', hs).map((x) => x.item.line),
    [0, 3],
  );
  assert.deepEqual(
    Palette.rankHeadings('安装', hs).map((x) => x.item.line),
    [3],
  );
});

test('rankCommands: 拼音首字母、最近使用优先、不可用排在后面', () => {
  const cmds = [
    { id: 'save', label: '保存', enabled: false },
    { id: 'typewriter-mode', label: '打字机模式', enabled: true },
    { id: 'focus-mode', label: '专注模式', enabled: true },
    { id: 'source-mode', label: '源代码模式', enabled: true },
  ];
  assert.equal(Palette.rankCommands('dzj', cmds, [])[0].item.id, 'typewriter-mode');
  const ms = Palette.rankCommands('ms', cmds, ['source-mode']).map((x) => x.item.id);
  assert.equal(ms[0], 'source-mode', '最近用过的在前');
  assert.deepEqual(ms.slice(1).sort(), ['focus-mode', 'typewriter-mode']);
  const all = Palette.rankCommands('', cmds, ['focus-mode']).map((x) => x.item.id);
  assert.equal(all[0], 'focus-mode');
  assert.equal(all.at(-1), 'save', '不可用的在最后');
});

test('pushRecent: 去重并保留 20 个', () => {
  let r = [];
  for (let i = 0; i < 25; i++) r = Palette.pushRecent(r, `c${i}`);
  assert.equal(r.length, 20);
  assert.deepEqual(Palette.pushRecent(['a', 'b'], 'b'), ['b', 'a']);
});
