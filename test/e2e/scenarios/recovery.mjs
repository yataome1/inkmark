// 恢复与历史：场景 6、7。
import assert from 'node:assert/strict';
import { existsSync, readdirSync, renameSync } from 'node:fs';
import { join } from 'node:path';
import { until } from '../app.mjs';
import { clickButton, dirty, docText, hasText, openAndType, palette, text, undoOnce } from './common.mjs';

const barText = (app) =>
  app.run(() => (document.querySelector('#external-bar').hidden ? '' : document.querySelector('#external-bar').textContent));

export default {
  6: {
    name: '强制结束后恢复未保存的修改；正常退出后不提示恢复',
    async run(t) {
      const { app, file } = await openAndType(t, '原文\n', ' abc');
      const recovery = join(t.box.dirs.data, 'recovery');
      // 先写临时文件再改名：等改名完成再结束程序，只有临时文件的情形在下面单独检查
      const names = (ext) => (existsSync(recovery) ? readdirSync(recovery).filter((f) => f.endsWith(ext)) : []);
      const snapshots = () => names('.json').length;
      t.step('等待快照写入');
      await until('写入恢复快照', () => snapshots() > 0, 10000);
      await app.kill();
      assert.equal(text(file), '原文\n', '原文件不变');

      t.step('强制结束后重新启动');
      const restored = await t.launch();
      await hasText(restored, '原文 abc\n');
      assert.ok(await dirty(restored), '恢复的标签为未保存');

      t.step('写快照中途被强制结束后重新启动'); // 022 FR-2202：已写完、还没有改名
      await restored.kill();
      const [snapshot] = names('.json');
      renameSync(join(recovery, snapshot), join(recovery, `${snapshot}.4321.0.tmp`));
      const next = await t.launch();
      await hasText(next, '原文 abc\n');
      assert.deepEqual(names('.tmp'), [], '没有残留的临时文件');
      assert.ok(await dirty(next), '恢复的标签为未保存');
      assert.match(await barText(next), /已恢复上次未保存的修改/);
      await next.key('Mod+s');
      await until('保存到原文件', () => text(file) === '原文 abc\n');
      await until('未保存标记消失', async () => !(await dirty(next))); // 写盘先于标记更新，此时关闭会询问是否保存

      t.step('正常退出后重新启动');
      await next.quit();
      assert.equal(snapshots(), 0, '正常退出后没有残留的快照');
      const last = await t.launch();
      assert.equal(await barText(last), '', '不提示恢复');
      assert.ok(!(await dirty(last)));
    },
  },
  7: {
    name: '恢复历史版本：一步撤销，不直接写盘',
    async run(t) {
      const { app, file } = await openAndType(t, 'v1\n', 'b');
      const save = async (expected) => {
        await app.key('Mod+s');
        await until(`已保存 ${expected}`, () => text(file) === expected);
        await until('未保存标记消失', async () => !(await dirty(app)));
      };
      await save('v1b\n');
      await app.type('c');
      await save('v1bc\n');

      t.step('打开版本历史');
      await palette(app, 'bbls', '版本历史…');
      const count = await until('列出版本', () => app.run(() => document.querySelectorAll('#history .history-item').length));
      await clickButton(app, '#history', '全文');
      let found = false;
      for (let i = 1; i <= count && !found; i++) {
        await app.clickOn(`#history .history-list li:nth-child(${i}) .history-item`);
        await until('读取完成', () => app.run(() => !document.querySelector('#history .primary').disabled));
        found = (await app.run(() => document.querySelector('#history .history-content').innerText)).trim() === 'v1b';
      }
      assert.ok(found, '列表中有第一次保存的版本');

      t.step('恢复此版本');
      await clickButton(app, '#history', '恢复此版本');
      await hasText(app, 'v1b\n');
      assert.ok(await dirty(app), '恢复后为未保存');
      assert.equal(text(file), 'v1bc\n', '不直接写盘');
      await undoOnce(app, 'v1bc\n');
      assert.ok(!(await dirty(app)), '撤销后没有未保存标记');
      assert.equal(await docText(app), text(file));
    },
  },
};
