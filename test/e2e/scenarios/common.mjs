// 场景共用的步骤。
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { mac, sleep, until } from '../app.mjs';

export const text = (p) => readFileSync(p, 'utf8');
export const dirty = async (app) => (await app.state()).title.includes('•');
export const docText = (app) => app.run(() => editor.getValue());
/** 平台按键：登记表（src/commands.json）中有 macOS 例外的几项 */
export const KEYS = { replace: mac ? 'Alt+Mod+f' : 'Mod+h', redo: mac ? 'Shift+Mod+z' : 'Mod+y' };

export function write(t, name, content) {
  const file = join(t.box.docs, name);
  writeFileSync(file, content);
  return file;
}

export const hasText = (app, expected) =>
  until(`正文为 ${JSON.stringify(expected).slice(0, 80)}`, async () => (await docText(app)) === expected);

/** 点击正文中第一处 needle 的末尾，光标落在其后 */
export async function clickAfter(app, needle, root = '.cm-content') {
  const p = await until(`文字“${needle}”`, () =>
    app.run(
      (sel, word) => {
        const walker = document.createTreeWalker(document.querySelector(sel), NodeFilter.SHOW_TEXT);
        while (walker.nextNode()) {
          const i = walker.currentNode.data.indexOf(word);
          if (i === -1) continue;
          const r = document.createRange();
          r.setStart(walker.currentNode, i);
          r.setEnd(walker.currentNode, i + word.length);
          const b = r.getBoundingClientRect();
          if (b.width) return { x: b.right - 1, y: b.y + b.height / 2 };
        }
        return null;
      },
      root,
      needle,
    ),
  );
  await app.click(p.x, p.y);
}

/** 打开内容为 content 的文件，在首行末尾输入 typed */
export async function openAndType(t, content, typed) {
  const file = write(t, '文档.md', content);
  const app = await t.launch([file]);
  await app.clickOn('.cm-content .cm-line');
  await app.key('End');
  await app.type(typed);
  await until('标题出现未保存标记', () => dirty(app));
  return { app, file };
}

/** 一次撤销就应回到 expected；之前先停顿，避免与此前的输入合并为一步 */
export async function undoOnce(app, expected) {
  await app.key('Mod+z');
  await sleep(200);
  assert.equal(await docText(app), expected, '一次撤销即恢复');
}

/** 从命令面板执行命令，query 为拼音首字母；expected 为应选中的命令名称 */
export async function palette(app, query, expected) {
  await app.key('Shift+Mod+p');
  await app.type(query);
  await until(`命令面板选中“${expected}”`, () =>
    app.run(() => document.querySelector('.palette-item.active .palette-title')?.textContent).then((s) => s === expected),
  );
  await app.key('Enter');
}

/** 点击 root 中文字为 label 的按钮 */
export async function clickButton(app, root, label) {
  const p = await until(`按钮“${label}”`, () =>
    app.run(
      (sel, name) => {
        const b = [...document.querySelectorAll(`${sel} button`)].find((x) => x.textContent.trim() === name);
        const r = b?.getBoundingClientRect();
        return r?.width ? { x: r.x + r.width / 2, y: r.y + r.height / 2 } : null;
      },
      root,
      label,
    ),
  );
  await app.click(p.x, p.y);
}
