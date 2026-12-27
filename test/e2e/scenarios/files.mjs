// 打开、保存与关闭：场景 1、2、3、4、8、9、10。
import assert from 'node:assert/strict';
import { readFileSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { lockDir, lockFile, sleep, until } from '../app.mjs';
import { clickAfter, dirty, docText, hasText, openAndType, text, write } from './common.mjs';

export default {
  1: {
    name: '以命令行参数打开文件；再次启动时交给已运行的窗口',
    async run(t) {
      const [a, b] = [write(t, '甲.md', '# 甲\n'), write(t, '乙.md', '# 乙\n')];
      const app = await t.launch([a]);
      assert.match((await app.state()).title, /甲\.md/);
      await hasText(app, '# 甲\n');
      t.step('再次启动');
      const second = await app.again([b]);
      assert.equal(second.signal, null, '第二个进程自行退出');
      await until('标题为乙.md', async () => (await app.state()).title.includes('乙.md'));
      await hasText(app, '# 乙\n');
      assert.ok(app.running(), '原来的进程仍在运行');
      const names = await app.run(() => [...document.querySelectorAll('.tab-name')].map((e) => e.textContent));
      assert.equal(names.length, 2, `两个文件在同一窗口的两个标签中：${names}`);
    },
  },
  2: {
    name: '编辑后保存，磁盘内容正确，未保存标记消失',
    async run(t) {
      const { app, file } = await openAndType(t, 'hello\n', ' world');
      assert.equal(text(file), 'hello\n', '保存前磁盘内容不变');
      t.step('保存');
      await app.key('Mod+s');
      await until('磁盘内容更新', () => text(file) === 'hello world\n');
      await until('未保存标记消失', async () => !(await dirty(app)));
    },
  },
  3: {
    name: '打开后不编辑直接保存，文件逐字节不变',
    async run(t) {
      const samples = {
        'CRLF.md': '# 标题\r\n\r\n- 甲\r\n- 乙\r\n\r\n| a | b |\r\n|:--|--:|\r\n| 1 |  2|\r\n',
        'BOM.md': '\ufeff# 标题\n\n*强调* __加粗__   \n末行没有换行',
        '属性块.md': '---\ntitle: "示例"\ntags: [a,  b]\n---\n\n正文\n\n\n* * *\n\n1) 一\n2) 二\n',
      };
      const long = new Date('2020-01-01T00:00:00Z');
      for (const [name, content] of Object.entries(samples)) {
        t.step(name);
        const file = write(t, name, content);
        const before = readFileSync(file);
        utimesSync(file, long, long);
        const app = await t.launch([file]);
        await app.clickOn('.cm-content .cm-line');
        await app.key('Mod+s');
        await until('文件确实被写入', () => statSync(file).mtimeMs > long.getTime());
        assert.deepEqual(readFileSync(file), before, `${name} 逐字节不变`);
        assert.ok(!(await dirty(app)), '没有未保存标记');
        await app.kill();
      }
    },
  },
  4: {
    name: '有未保存修改时关闭窗口：取消、不保存、保存',
    async run(t) {
      const ask = async (app, choice) => {
        t.step(`关闭窗口，选择“${choice}”`);
        await app.closeWindow();
        const d = await app.waitDialog('是否保存');
        for (const b of ['保存', '不保存', '取消']) assert.ok(d.buttons.includes(b), `对话框有“${b}”按钮`);
        await app.press(choice);
        await until('对话框关闭', async () => !(await app.dialog()));
      };

      const a = await openAndType(t, 'one\n', ' two');
      await ask(a.app, '取消');
      await sleep(300);
      assert.ok((await a.app.state()).visible, '取消后窗口仍在');
      assert.ok(await dirty(a.app), '取消后仍为未保存');
      assert.equal(text(a.file), 'one\n');
      await ask(a.app, '保存');
      await a.app.closed();
      assert.equal(text(a.file), 'one two\n', '保存后写入磁盘');
      await a.app.kill();

      const b = await openAndType(t, 'one\n', ' three');
      await ask(b.app, '不保存');
      await b.app.closed();
      assert.equal(text(b.file), 'one\n', '不保存时磁盘内容不变');
    },
  },
  8: {
    name: '外部修改：没有未保存修改时自动重载，有修改时保留内容并提示',
    async run(t) {
      const file = write(t, '文档.md', '第一版\n');
      const app = await t.launch([file]);
      await hasText(app, '第一版\n');
      t.step('没有未保存修改');
      writeFileSync(file, '第二版\n');
      await hasText(app, '第二版\n');
      assert.ok(!(await dirty(app)));
      t.step('有未保存修改');
      await clickAfter(app, '第二版');
      await app.key('End');
      await app.type('abc');
      await hasText(app, '第二版abc\n');
      writeFileSync(file, '第三版\n');
      await until('出现提示条', () =>
        app.run(
          () =>
            !document.querySelector('#external-bar').hidden && document.querySelector('#external-bar').textContent.includes('已在外部修改'),
        ),
      );
      assert.equal(await docText(app), '第二版abc\n', '编辑的内容保留');
      assert.ok(await dirty(app), '仍为未保存');
      assert.equal(text(file), '第三版\n', '不写盘');
    },
  },
  9: {
    name: '系统只读文件不能编辑；另存为后可以编辑',
    async run(t) {
      const file = write(t, '只读.md', '原文\n');
      const unlock = lockFile(file);
      try {
        const app = await t.launch([file]);
        await until('状态栏显示“只读”', () => app.run(() => document.querySelector('#status-flags').textContent.includes('只读')));
        await clickAfter(app, '原文');
        await app.type('x');
        await app.key('Mod+b');
        await app.key('Mod+s');
        await sleep(300);
        assert.equal(await docText(app), '原文\n', '不能编辑');
        assert.ok(!(await dirty(app)));
        assert.equal(await app.dialog(), null, '保存被拦下，没有报错对话框');
        t.step('另存为');
        const copy = join(t.box.docs, '副本.md');
        await app.key('Shift+Mod+s');
        await app.pick(copy);
        await until('标题为副本.md', async () => (await app.state()).title.includes('副本.md'));
        await until('只读标识消失', () => app.run(() => !document.querySelector('#status-flags').textContent.includes('只读')));
        t.step('编辑副本');
        await clickAfter(app, '原文');
        await app.key('End');
        await app.type('!');
        await app.key('Mod+s');
        await until('副本已保存', () => text(copy) === '原文!\n');
        assert.equal(text(file), '原文\n', '原文件不变');
      } finally {
        unlock();
      }
    },
  },
  10: {
    name: '保存失败时显示报错，内容仍为未保存',
    async run(t) {
      const { app, file } = await openAndType(t, 'hello\n', ' world');
      const unlock = lockDir(t.box.docs); // 文件夹不可写，保存时无法写入临时文件
      try {
        t.step('保存');
        await app.key('Mod+s');
        const d = await app.waitDialog('无法保存文件');
        assert.ok(d.texts.join('\n').includes('文档.md'), '报错包含文件路径');
        await app.press('确定');
        await until('对话框关闭', async () => !(await app.dialog()));
        assert.ok(await dirty(app), '仍为未保存');
        assert.equal(await docText(app), 'hello world\n', '内容保留');
        assert.equal(text(file), 'hello\n');
      } finally {
        unlock();
      }
    },
  },
};
