// 编辑：场景 5、11、18。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { sleep, until } from '../app.mjs';
import { KEYS, clickAfter, dirty, docText, hasText, undoOnce, write } from './common.mjs';

const cursor = (app) => app.run(() => editor.view.state.selection.main.head);
const mode = (app) => app.run(() => document.querySelector('#status-mode').textContent);

export default {
  5: {
    name: '切换标签后内容、光标与撤销历史各自保留',
    async run(t) {
      const app = await t.launch([write(t, 'a.md', 'aaa\n\nsecond\n'), write(t, 'b.md', 'bbb\n')]);
      const show = async (n, name) => {
        t.step(`切换到 ${name}`);
        await app.clickOn(`.tab:nth-child(${n})`);
        await until(`标题为 ${name}`, async () => (await app.state()).title.includes(name));
      };
      await until('两个标签', () => app.run(() => document.querySelectorAll('.tab').length === 2));
      await show(1, 'a.md');
      await clickAfter(app, 'second');
      await app.key('End');
      await app.type('XY');
      await hasText(app, 'aaa\n\nsecondXY\n');
      const at = await cursor(app);
      await show(2, 'b.md');
      await hasText(app, 'bbb\n');
      await clickAfter(app, 'bbb');
      await app.key('End');
      await app.type('Z');
      await hasText(app, 'bbbZ\n');
      await show(1, 'a.md');
      assert.equal(await docText(app), 'aaa\n\nsecondXY\n', 'a.md 的内容保留');
      assert.equal(await cursor(app), at, 'a.md 的光标保留');
      // 输入较慢时可能分成两步撤销
      for (let i = 0; i < 2 && (await docText(app)) !== 'aaa\n\nsecond\n'; i++) await app.key('Mod+z');
      assert.equal(await docText(app), 'aaa\n\nsecond\n', '撤销只作用于 a.md');
      await show(2, 'b.md');
      assert.equal(await docText(app), 'bbbZ\n', 'b.md 不受影响');
      await undoOnce(app, 'bbb\n');
    },
  },
  11: {
    name: '即时渲染与源代码模式来回切换，文本不变',
    async run(t) {
      const source = [
        '---\ntitle: 示例\n---\n',
        '# 标题 *强调*\n',
        '**粗体**、`代码`、[链接](https://example.com)、$a^2$\n',
        '| 甲 | 乙 |\n|:--|--:|\n| 1  |  2 |\n',
        '```js\nconst a = 1;\n```\n',
        '$$\nE = mc^2\n$$\n',
        '- [ ] 任务\n  - 嵌套\n\n1) 一\n2) 二\n',
        '> [!NOTE]\n> 提示\n',
        '```mermaid\nflowchart TD\n  A --> B\n```\n',
        '末行没有换行',
      ].join('\n');
      const file = write(t, '文档.md', source);
      const before = readFileSync(file);
      const app = await t.launch([file]);
      await until('标题已渲染', () => app.run(() => !document.querySelector('.cm-content').innerText.includes('**粗体**')));
      const names = new Set([await mode(app)]);
      for (let i = 0; i < 4; i++) {
        t.step(`第 ${i + 1} 次切换`);
        const was = await mode(app);
        await app.key('Mod+/');
        await until('模式已切换', async () => (await mode(app)) !== was);
        names.add(await mode(app));
        assert.equal(await docText(app), source, '文本不变');
        assert.ok(!(await dirty(app)), '没有未保存标记');
      }
      assert.deepEqual([...names].sort(), ['即时渲染', '源代码模式'].sort());
      assert.deepEqual(readFileSync(file), before);
    },
  },
  18: {
    name: '查找、逐个替换、全部替换与撤销',
    async run(t) {
      const source = 'foo Foo foo\n\nfoo 末尾\n';
      const app = await t.launch([write(t, '文档.md', source)]);
      await app.clickOn('.cm-content .cm-line');
      await app.key('Home');
      const count = (n) =>
        until(`匹配数为 ${n}`, () => app.run((x) => document.querySelector('#find-count').textContent.endsWith(`/${x}`), n));
      await app.key(KEYS.replace);
      await until('替换栏打开', () => app.run(() => document.activeElement.id === 'find-input'));
      await app.type('foo');
      await count(4);
      await app.clickOn('#find-case');
      await count(3);
      await app.clickOn('#replace-input');
      await app.type('bar');

      t.step('逐个替换');
      await app.clickOn('#replace-one');
      await hasText(app, 'bar Foo foo\n\nfoo 末尾\n');
      await count(2);
      await app.clickOn('#replace-one');
      await hasText(app, 'bar Foo bar\n\nfoo 末尾\n');
      await app.clickOn('#find-close');
      await undoOnce(app, 'bar Foo foo\n\nfoo 末尾\n');
      await undoOnce(app, source);

      t.step('全部替换');
      await app.key(KEYS.replace);
      await count(3);
      await app.clickOn('#replace-all');
      await hasText(app, 'bar Foo bar\n\nbar 末尾\n');
      await app.clickOn('#find-close');
      await sleep(100);
      await undoOnce(app, source);
    },
  },
};
