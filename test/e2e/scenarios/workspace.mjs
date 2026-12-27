// 快捷键的作用范围、工作区与滚动：场景 17、19、20。
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { sleep, until } from '../app.mjs';
import { docText, palette, write } from './common.mjs';

const KEYS_ELSEWHERE = ['Mod+b', 'Mod+1', 'Shift+Mod+v', 'Mod+z'];

export default {
  17: {
    name: '焦点在查找框、单元格、弹窗时，快捷键不改动正文',
    async run(t) {
      const source = '正文一行\n\n| 甲 | 乙 |\n|---|---|\n| 一 | 二 |\n\n```mermaid\nflowchart TD\n  A --> B\n```\n\n末尾\n';
      const app = await t.launch([write(t, '文档.md', source)]);
      await app.clickOn('.cm-content .cm-line');
      await app.clipboardSave();
      try {
        await app.clipboardWrite({ text: '粘贴' });
        const press = async (where, keys) => {
          for (const k of keys) {
            t.step(`${where}：${k}`);
            await app.key(k);
            await sleep(250);
            assert.equal(await docText(app), source, `${where}中按 ${k} 不改动正文`);
          }
        };
        await app.key('Mod+f');
        await until('焦点在查找框', () => app.run(() => document.activeElement.id === 'find-input'));
        await press('查找框', KEYS_ELSEWHERE);
        await app.key('Escape');

        t.step('单元格');
        await app.clickOn('.im-table tr:nth-child(2) td:nth-child(1)');
        await until('焦点在单元格', () => app.run(() => !!document.activeElement.closest('.im-table')));
        await press('单元格', ['Mod+1', 'Shift+Mod+k']);

        t.step('弹窗');
        const at = await app.center('.im-mermaid .im-block-body svg');
        await app.move(at.x, at.y);
        await app.clickOn('.im-mermaid .im-block-edit');
        await until('弹窗打开', () => app.run(() => document.activeElement.classList.contains('block-editor-textarea')));
        await press('弹窗', KEYS_ELSEWHERE);
      } finally {
        await app.clipboardRestore();
      }
    },
  },
  19: {
    name: '打开文件夹、快速打开、文件夹内搜索并跳转到匹配处',
    async run(t) {
      const folder = join(t.box.docs, '笔记');
      mkdirSync(join(folder, '子目录'), { recursive: true });
      write(t, '笔记/甲.md', '# 甲\n\n普通内容\n');
      write(t, '笔记/子目录/readme.md', '第一行\n\n这里有 needle 一处\n');
      const app = await t.launch();
      await app.key('Shift+Mod+o');
      await app.pick(folder, true);
      const rows = () => app.run(() => [...document.querySelectorAll('#tree .row .name')].map((e) => e.textContent));
      await until('文件树列出内容', async () => (await rows()).length === 2);
      assert.deepEqual((await rows()).sort(), ['子目录', '甲.md'].sort());

      t.step('快速打开');
      await app.key('Mod+p');
      await app.type('readme');
      await until('列出 readme.md', () =>
        app.run(() => document.querySelector('.palette-item.active .palette-title')?.textContent === 'readme.md'),
      );
      await app.key('Enter');
      await until('标题为 readme.md', async () => (await app.state()).title.includes('readme.md'));

      t.step('文件夹内搜索');
      await app.key('Shift+Mod+f');
      await until('焦点在搜索框', () => app.run(() => document.activeElement.classList.contains('search-input')));
      await app.type('needle');
      await app.key('Enter');
      await app.clickOn('.search-line');
      await until('选中匹配处', () =>
        app.run(() => {
          const { state } = editor.view;
          return state.sliceDoc(state.selection.main.from, state.selection.main.to) === 'needle';
        }),
      );
    },
  },
  20: {
    name: '侧边栏、起始页、命令面板等滚动区可用滚轮滚动',
    async run(t) {
      const folder = join(t.box.docs, '很多文件');
      mkdirSync(folder);
      for (let i = 10; i < 90; i++) write(t, `很多文件/这是一个名称很长以至于在侧边栏中会被截断的文件 ${i}.md`, `# ${i}\n`);
      const long = write(t, '长文档.md', Array.from({ length: 200 }, (_, i) => `第 ${i} 行\n\n`).join(''));
      const app = await t.launch([long]);

      /** 指针停在 over 上滚动，scroller 的位置应改变 */
      const wheel = async (what, scroller, over) => {
        t.step(what);
        await until(`${what}可以滚动`, () =>
          app.run((s) => {
            const el = document.querySelector(s);
            return !!el && el.scrollHeight > el.clientHeight + 20;
          }, scroller),
        );
        const p = await app.center(over);
        await app.wheel(p.x, p.y, 120);
        await until(`${what}已滚动`, () => app.run((s) => document.querySelector(s).scrollTop > 0, scroller), 3000);
      };

      await wheel('正文', '.cm-scroller', '.cm-line:nth-child(5)');
      await app.key('Shift+Mod+o');
      await app.pick(folder, true);
      await wheel('文件树', '#pane-files', '#tree li:nth-child(5) .name');
      await app.key('Shift+Mod+p');
      await wheel('命令面板', '.palette-list', '.palette-item:nth-child(4) .palette-title');
      await app.key('Escape');
      await palette(app, 'jpkjj', '键盘快捷键');
      await wheel('快捷键列表', '#about .about-body', '#about .about-body');
      await app.key('Escape');
      t.step('起始页');
      for (let i = 0; i < 5; i++) await app.key('Mod+=');
      await app.key('Mod+w');
      await wheel('起始页', '#start-page', '#start-page button');
    },
  },
};
