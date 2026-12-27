// 表格与粘贴：场景 13、14。
import assert from 'node:assert/strict';
import { sleep, until } from '../app.mjs';
import { clickAfter, docText, hasText, undoOnce, write } from './common.mjs';

export default {
  13: {
    name: '单元格编辑与多格粘贴，一步撤销',
    async run(t) {
      const source = '| 甲 | 乙 |\n| --- | --- |\n| 1 | 2 |\n\n末尾\n';
      const app = await t.launch([write(t, '表格.md', source)]);
      const cells = () => app.run(() => [...document.querySelectorAll('.im-table tr')].map((r) => [...r.cells].map((c) => c.textContent)));
      const cell = '.im-table tr:nth-child(2) td:nth-child(2)';
      await app.clickOn(cell);
      await until('焦点在单元格', () => app.run((s) => document.activeElement === document.querySelector(s), cell));
      await app.key('End');
      await app.type('x');
      await hasText(app, source.replace('| 2 |', '| 2x |'));

      t.step('多格粘贴');
      const edited = await docText(app);
      await app.clipboardSave();
      try {
        const row = (...v) => `<tr>${v.map((x) => `<td>${x}</td>`).join('')}</tr>`;
        await app.clipboardWrite({ html: `<table>${row('A', 'B')}${row('C', 'D')}</table>`, text: 'A\tB\nC\tD' });
        await sleep(600); // 与上面的输入分为两步撤销
        await app.key('Mod+v');
        await until('行列已扩充', async () => (await cells()).length === 3);
      } finally {
        await app.clipboardRestore();
      }
      assert.deepEqual(await cells(), [
        ['甲', '乙', ''],
        ['1', 'A', 'B'],
        ['', 'C', 'D'],
      ]);
      await undoOnce(app, edited);
    },
  },
  14: {
    name: '带格式内容粘贴为 Markdown；粘贴为纯文本不转换',
    async run(t) {
      const app = await t.launch([write(t, '文档.md', '开头\n')]);
      await clickAfter(app, '开头');
      await app.key('End');
      await app.clipboardSave();
      try {
        await app.clipboardWrite({
          html: '<h2>小标题</h2><p><b style="color:red">粗</b>和<a href="https://example.com/">链接</a></p><ul><li>一</li><li>二</li></ul>',
          text: '小标题\n粗和链接\n一\n二',
        });
        await app.key('Mod+v');
        await until('已粘贴', async () => (await docText(app)).includes('小标题'));
        const pasted = await docText(app);
        for (const part of ['## 小标题', '**粗**和[链接](https://example.com/)'])
          assert.ok(pasted.includes(part), `包含 ${part}：${pasted}`);
        assert.match(pasted, /^[-*] 一\n[-*] 二$/m, `列表已转换：${pasted}`);
        assert.ok(!pasted.includes('color'), '丢弃样式');
        await undoOnce(app, '开头\n');
        t.step('粘贴为纯文本');
        await app.key('Shift+Mod+v');
        await until('已粘贴', async () => (await docText(app)).includes('小标题'));
        assert.equal(await docText(app), '开头小标题\n粗和链接\n一\n二\n');
      } finally {
        await app.clipboardRestore();
      }
    },
  },
};
