// 文件树操作的路径换算（specs/024 FR-2405）
const test = require('node:test');
const assert = require('node:assert/strict');
globalThis.TabUtils = require('../src/tab-utils');
const { mapPath, under, relative } = require('../src/file-tree-ops');

test('under: 等于或位于其下，不把同前缀的兄弟当作子项', () => {
  assert.ok(under('/w/a', '/w/a', 'macos'));
  assert.ok(under('/w/a/b.md', '/w/a', 'macos'));
  assert.ok(under('/w/A/b.md', '/w/a/', 'macos'), '不区分大小写');
  assert.ok(!under('/w/ab.md', '/w/a', 'macos'));
  assert.ok(under('C:\\w\\a\\b.md', 'c:/w/a', 'windows'));
  assert.ok(!under('C:\\w\\ab.md', 'C:\\w\\a', 'windows'));
});

test('mapPath: 改名、移动后替换前缀，保留其余部分的原样', () => {
  assert.equal(mapPath('/w/a/Sub/x.md', '/w/a', '/w/b', 'macos'), '/w/b/Sub/x.md');
  assert.equal(mapPath('/w/a.md', '/w/a.md', '/w/A.md', 'macos'), '/w/A.md');
  assert.equal(mapPath('/w/other.md', '/w/a', '/w/b', 'macos'), null);
  assert.equal(mapPath(null, '/w/a', '/w/b', 'macos'), null);
  assert.equal(mapPath('C:\\w\\a\\x.md', 'C:\\w\\a', 'C:\\w\\新\\a', 'windows'), 'C:\\w\\新\\a\\x.md');
});

test('relative: 相对于工作区根目录', () => {
  assert.equal(relative('/w/a/x.md', '/w', 'macos'), 'a/x.md');
  assert.equal(relative('C:\\w\\a\\x.md', 'C:\\w\\', 'windows'), 'a\\x.md');
  assert.equal(relative('/elsewhere/x.md', '/w', 'macos'), '/elsewhere/x.md');
});
