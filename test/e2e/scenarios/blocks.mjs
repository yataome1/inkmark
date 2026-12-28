// 公式、图表与代码块：场景 12、15、16。
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { sleep, until } from '../app.mjs';
import { clickButton, dirty, docText, hasText, undoOnce, write } from './common.mjs';

const chart = '# 图表\n\n```mermaid\nflowchart TD\n  A[开始] --> B{判断}\n  B --> C[结束]\n```\n\n末尾\n';
const svgSize = (app) =>
  until('图表渲染', () =>
    app.run(() => {
      const r = document.querySelector('.im-mermaid .im-block-body svg')?.getBoundingClientRect();
      return r && r.width > 50 ? { x: r.x, y: r.y, width: r.width, height: r.height } : null;
    }),
  );

export default {
  12: {
    name: '公式、图表、代码高亮不依赖网络',
    async run(t) {
      const source =
        '行内 $a^2$\n\n$$\n\\frac{1}{2}\n$$\n\n```js\nconst answer = 42;\n```\n\n```mermaid\nflowchart TD\n  A --> B\n```\n\n末尾\n';
      const app = await t.launch([write(t, '文档.md', source)]);
      await svgSize(app);
      t.step('渲染结果');
      const seen = await app.run(async () => {
        await document.fonts.ready;
        return {
          inline: !!document.querySelector('.im-math .katex'),
          block: !!document.querySelector('.im-block.im-math-block .katex, .im-block .katex-display'),
          font: [...document.fonts].some((f) => f.family.includes('KaTeX') && f.status === 'loaded'),
          code: document.querySelectorAll('.cm-content [class*="hljs-"]').length,
          chart: document.querySelector('.im-mermaid .im-block-body svg').textContent,
          broken: document.querySelectorAll('.im-error, .katex-error').length,
        };
      });
      assert.ok(seen.inline, '行内公式已渲染');
      assert.ok(seen.block, '公式块已渲染');
      assert.ok(seen.font, '公式字体已从应用中载入');
      assert.ok(seen.code > 0, '代码有语法高亮');
      assert.match(seen.chart, /A[\s\S]*B/, '图表有节点文字');
      assert.equal(seen.broken, 0, '没有渲染错误');

      t.step('网络请求');
      const net = await app.run(async () => {
        const blocked = new Promise((resolve) => {
          document.addEventListener('securitypolicyviolation', (e) => resolve(e.effectiveDirective), { once: true });
          setTimeout(() => resolve(null), 3000);
        });
        const outcome = await fetch('https://example.com/').then(
          () => 'loaded',
          () => 'failed',
        );
        const local = /^(tauri|asset|ipc|data|blob):|^https?:\/\/(tauri|asset|ipc)\.localhost\//;
        return {
          outcome,
          blocked: await blocked,
          remote: performance
            .getEntriesByType('resource')
            .map((e) => e.name)
            .filter((n) => !local.test(n) && !n.startsWith('https://example.com')),
        };
      });
      assert.equal(net.outcome, 'failed', '页面不能访问网络');
      assert.equal(net.blocked, 'connect-src', '由 CSP 拦截，而不是碰巧断网');
      assert.deepEqual(net.remote, [], '资源全部来自应用自身');
    },
  },
  15: {
    name: '图表弹窗：写回、一步撤销；有草稿时关闭先确认',
    async run(t) {
      const app = await t.launch([write(t, '图表.md', chart)]);
      const isOpen = () => app.run(() => document.querySelector('#block-editor').open);
      const open = async () => {
        const s = await svgSize(app);
        await app.move(s.x + s.width / 2, s.y + 20);
        await app.clickOn('.im-mermaid .im-block-edit');
        await until('弹窗打开', () => app.run(() => document.activeElement.classList.contains('block-editor-textarea')));
        // 光标移到源码末尾
        await app.run(() => {
          const el = document.activeElement;
          el.setSelectionRange(el.value.length, el.value.length);
        });
      };
      const changed = chart.replace('C[结束]\n', 'C[结束]%%x\n');

      t.step('写回');
      await open();
      await app.type('%%x');
      await app.key('Mod+Enter');
      await until('弹窗关闭', async () => !(await isOpen()));
      await hasText(app, changed);
      await undoOnce(app, chart);

      const asked = () => until('显示确认条', () => app.run(() => !document.querySelector('#block-editor .confirm-discard').hidden));
      const notAsked = () => until('隐藏确认条', () => app.run(() => document.querySelector('#block-editor .confirm-discard').hidden));
      const draft = () => app.run(() => document.querySelector('.block-editor-textarea').value);

      t.step('未修改时按 Esc 直接关闭');
      await open();
      await app.key('Escape');
      await until('弹窗关闭', async () => !(await isOpen()));
      assert.equal(await docText(app), chart, '未修改关闭后正文不变');
      assert.ok(!(await dirty(app)));

      t.step('有草稿时连续按 Esc 切换确认与继续编辑，不关闭弹窗');
      await open();
      await app.type('%%y');
      await app.key('Escape');
      await asked();
      await app.key('Escape');
      await notAsked();
      assert.ok(await isOpen(), '确认态再按 Esc 应回到编辑而非关闭');
      assert.ok((await draft()).endsWith('%%y'), '回到编辑后草稿保留');
      // 再次连续按两次 Esc，验证不被浏览器 CloseWatcher 强制关闭
      await app.key('Escape');
      await asked();
      await app.key('Escape');
      await notAsked();
      assert.ok(await isOpen(), '多次连续按 Esc 仍不关闭');

      t.step('确认态下点×维持确认，直接输入或点继续编辑回到编辑');
      await app.key('Escape');
      await asked();
      await app.clickOn('#block-editor .dialog-close');
      await asked();
      assert.ok(await isOpen(), '确认态点×不直接关闭');
      await app.type('1');
      await notAsked();
      assert.ok((await draft()).endsWith('%%y1'), '直接输入退出确认态并保留新内容');
      await app.key('Escape');
      await asked();
      await clickButton(app, '#block-editor', '继续编辑');
      await notAsked();
      assert.ok(await isOpen());

      t.step('有草稿时关闭窗口');
      await app.closeWindow();
      await asked();
      await sleep(500);
      assert.ok(app.running() && (await app.state()).visible, '窗口没有关闭');
      assert.ok(await isOpen(), '弹窗仍在');
      assert.ok((await draft()).endsWith('%%y1'), '草稿保留');
      await clickButton(app, '#block-editor', '放弃修改');
      await until('弹窗关闭', async () => !(await isOpen()));
      assert.equal(await docText(app), chart, '放弃后正文不变');
      assert.ok(!(await dirty(app)));

      t.step('确认态下点完成写回文档并可一步撤销');
      await open();
      await app.type('%%z');
      await app.key('Escape');
      await asked();
      await clickButton(app, '#block-editor', '完成');
      await until('弹窗关闭', async () => !(await isOpen()));
      await hasText(app, chart.replace('C[结束]\n', 'C[结束]%%z\n'));
      await undoOnce(app, chart);
    },
  },
  16: {
    name: '图表“复制为图片”得到完整图表',
    async run(t) {
      const app = await t.launch([write(t, '图表.md', chart)]);
      const shown = await svgSize(app);
      await app.clipboardSave();
      try {
        await app.move(shown.x + shown.width / 2, shown.y + 20); // 悬停后操作栏才出现
        t.step('复制为图片');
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
