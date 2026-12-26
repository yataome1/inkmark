// 原型场景（specs/033 首批场景 2、4、10、16）。编号与 spec.md 的表一致。
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { lockDir, sleep, until } from './app.mjs';

const text = (p) => readFileSync(p, 'utf8');
const dirty = async (app) => (await app.state()).title.includes('•');

/** 打开内容为 content 的文件，在正文末尾输入 typed */
async function openAndType(t, content, typed) {
  const file = join(t.box.docs, '文档.md');
  writeFileSync(file, content);
  const app = await t.launch([file]);
  await app.clickOn('.cm-content .cm-line');
  await app.key('End');
  await app.type(typed);
  await until('标题出现未保存标记', () => dirty(app));
  return { app, file };
}

export const scenarios = {
  2: {
    name: '编辑后保存，磁盘内容正确，未保存标记消失',
    async run(t) {
      const { app, file } = await openAndType(t, 'hello\n', ' world');
      assert.equal(text(file), 'hello\n', '保存前磁盘内容不变');
      await app.key('Mod+s');
      await until('磁盘内容更新', () => text(file) === 'hello world\n');
      await until('未保存标记消失', async () => !(await dirty(app)));
    },
  },
  4: {
    name: '有未保存修改时关闭窗口：取消、不保存、保存',
    async run(t) {
      const ask = async (app, choice) => {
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
  10: {
    name: '保存失败时显示报错，内容仍为未保存',
    async run(t) {
      const { app, file } = await openAndType(t, 'hello\n', ' world');
      const unlock = lockDir(t.box.docs); // 文件夹不可写，保存时无法写入临时文件
      try {
        await app.key('Mod+s');
        const d = await app.waitDialog('无法保存文件');
        assert.ok(d.texts.join('\n').includes('文档.md'), '报错包含文件路径');
        await app.press('确定');
        await until('对话框关闭', async () => !(await app.dialog()));
        assert.ok(await dirty(app), '仍为未保存');
        assert.equal(text(file), 'hello\n');
      } finally {
        unlock();
      }
    },
  },
  16: {
    name: '图表“复制为图片”得到完整图表',
    async run(t) {
      const file = join(t.box.docs, '图表.md');
      writeFileSync(file, '# 图表\n\n```mermaid\nflowchart TD\n  A[开始] --> B{判断}\n  B --> C[结束]\n```\n\n末尾\n');
      const app = await t.launch([file]);
      const shown = await until('图表渲染', () =>
        app.page(
          `(() => { const r = document.querySelector('.im-mermaid .im-block-body svg')?.getBoundingClientRect(); return r && r.width > 50 ? { x: r.x, y: r.y, width: r.width, height: r.height } : null; })()`,
        ),
      );
      await app.clipboardSave();
      try {
        await app.move(shown.x + shown.width / 2, shown.y + 20); // 悬停后操作栏才出现
        await app.clickOn('.im-mermaid .im-block-copy-image');
        const png = await until('剪贴板中出现图片', () => app.clipboardPng(join(t.box.dir, 'clip.png')));
        const [w, h] = [png.readUInt32BE(16), png.readUInt32BE(20)];
        t.note(`图表显示 ${Math.round(shown.width)}×${Math.round(shown.height)}，图片 ${w}×${h}`);
        assert.ok(w >= shown.width && h >= shown.height, `图片 ${w}×${h} 小于图表`);
        assert.ok(Math.abs(w / h / (shown.width / shown.height) - 1) < 0.05, '图片与图表比例一致');
      } finally {
        await app.clipboardRestore();
      }
    },
  },
};
