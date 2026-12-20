// 长文档性能探针（specs/025 NFR-2501、NFR-2502）。测量方法见 specs/025-perf-find/checklist.md“性能基准”。
// 用法：开发版（npm start）中打开基准文档（node scripts/bench-docs.mjs 生成），在 Web 检查器控制台粘贴本文件执行；
// macOS 上也可由 scripts/bench-webkit.swift 自动执行。
// 每次“按键”或“光标移动”计：view.dispatch 的同步耗时 + 随后一次布局（view.measure()，读写 DOM 布局）的耗时。
/* global editor, openPath, tabs, updatePanels */
'use strict';

(function (root) {
  const frame = () => new Promise((r) => requestAnimationFrame(() => r()));
  const stats = (xs) => {
    const s = [...xs].sort((a, b) => a - b);
    if (!s.length) return null;
    const q = (p) => s[Math.min(s.length - 1, Math.ceil(p * s.length) - 1)];
    const mean = s.reduce((sum, x) => sum + x, 0) / s.length;
    return { n: s.length, mean: +mean.toFixed(2), p50: +q(0.5).toFixed(2), p95: +q(0.95).toFixed(2), max: +s[s.length - 1].toFixed(2) };
  };

  /** 同步派发并强制一次布局，返回毫秒 */
  function timed(view, spec) {
    const t0 = performance.now();
    view.dispatch(spec);
    if (typeof view.measure === 'function') view.measure();
    else view.contentDOM.getBoundingClientRect();
    return performance.now() - t0;
  }

  /** 文档 frac 处之后第一个普通段落行的行尾 */
  function paragraphPos(state, frac) {
    const { doc } = state;
    for (let n = Math.max(1, Math.floor(doc.lines * frac)); n <= doc.lines; n++) {
      const line = doc.line(n);
      if (line.length > 20 && /^[\p{L}*[]/u.test(line.text) && !/^\[toc\]/i.test(line.text)) return line.to;
    }
    return doc.length;
  }

  async function typing(view, frac, count) {
    let pos = paragraphPos(view.state, frac);
    view.dispatch({ selection: { anchor: pos }, scrollIntoView: true });
    await frame();
    await frame();
    const times = [];
    for (let i = 0; i < count; i++) {
      const ch = i % 10 === 9 ? ' ' : 'a';
      times.push(timed(view, { changes: { from: pos, insert: ch }, selection: { anchor: pos + 1 }, userEvent: 'input.type' }));
      pos += 1;
      await frame();
    }
    // 还原输入，不计时
    view.dispatch({ changes: { from: pos - count, to: pos }, selection: { anchor: pos - count } });
    await frame();
    return times;
  }

  /** 文档中部同一屏内相邻的表格、块公式、Mermaid 图（基准文档每 30 节有一处三者齐全）及其上方的行 */
  function blockStops(state) {
    const CMx = root.CM;
    const tree = CMx.ensureSyntaxTree(state, state.doc.length, 5000) || CMx.syntaxTree(state);
    const { doc } = state;
    const blocks = [];
    tree.iterate({
      enter(n) {
        if (n.name === 'Table') blocks.push({ kind: 'table', from: n.from });
        else if (n.name === 'MathBlock') blocks.push({ kind: 'math', from: n.from });
        else if (n.name === 'FencedCode' && /^```mermaid/.test(state.sliceDoc(n.from, n.from + 10)))
          blocks.push({ kind: 'mermaid', from: n.from });
        return !['Paragraph', 'FencedCode', 'Table', 'MathBlock'].includes(n.name);
      },
    });
    const near = (b, kind) => blocks.find((x) => x.kind === kind && Math.abs(doc.lineAt(x.from).number - doc.lineAt(b.from).number) < 60);
    const center = blocks.find((b) => b.kind === 'mermaid' && b.from > doc.length / 2 && near(b, 'table') && near(b, 'math'));
    if (!center) return [];
    const stops = [];
    for (const b of [near(center, 'table'), near(center, 'math'), center]) {
      const line = doc.lineAt(b.from);
      stops.push(doc.line(Math.max(1, line.number - 2)).to); // 块上方（段落末尾或空行）
      stops.push(b.kind === 'table' ? doc.line(line.number + 2).from + 2 : doc.line(line.number + 1).from); // 块内
    }
    return stops;
  }

  async function moves(view, count) {
    const stops = blockStops(view.state);
    if (stops.length < 2) return [];
    view.dispatch({ selection: { anchor: stops[0] }, scrollIntoView: true });
    await frame();
    const times = [];
    for (let i = 0; i < count; i++) {
      const anchor = stops[(i + 1) % stops.length];
      times.push(timed(view, { selection: { anchor }, userEvent: 'select' }));
      await frame();
    }
    return times;
  }

  const SAMPLE = [
    '---',
    'title: 示例',
    'tags: [a, b]',
    '---',
    '',
    '[TOC]',
    '',
    '# 标题一',
    '',
    '> [!NOTE]',
    '> 提示块内容 section',
    '',
    '- 列表项',
    '  $$',
    '  x^2',
    '  $$',
    '- 列表中的代码',
    '  ```js',
    '  let a = 1;',
    '  ```',
    '',
    '| a | b |',
    '| --- | --- |',
    '| section 1 | **section** 2 |',
    '',
    '```mermaid',
    'flowchart LR',
    '  A --> B',
    '```',
    '',
    '## 标题二',
    '',
    '段落 section。',
    '',
  ].join('\n');

  /** 对拍用的操作序列（只在 verify 时执行）：结构变化、查找、表格编辑、Front Matter、目录、专注模式、撤销 */
  async function scenarios(view) {
    const { undo, redo } = root.CM;
    const settle = async (n = 3) => {
      for (let i = 0; i < n; i++) await frame();
    };
    const type = async (pos, text) => {
      for (const ch of text) {
        view.dispatch({ changes: { from: pos, insert: ch }, selection: { anchor: pos + 1 }, userEvent: 'input.type' });
        pos++;
        await frame();
      }
      return pos;
    };
    // 1. 段首输入围栏，其后结构整体翻转；再删掉
    const p = view.state.doc.lineAt(paragraphPos(view.state, 0.4)).from;
    await type(p, '```');
    await settle(10);
    view.dispatch({ changes: { from: p, to: p + 3 } });
    await settle(10);
    // 2. 查找、跳转、文档修改后匹配清空、关闭
    const q1 = { text: 'outline', caseSensitive: false, wholeWord: false, regex: false };
    await root.Finder.search(view, q1, true);
    await settle();
    for (let i = 0; i < 5; i++) {
      await root.Finder.step(view, true, q1, true);
      await frame();
    }
    const stops = blockStops(view.state);
    if (stops.length) await type(stops[1], 'x');
    await root.Finder.refresh(view, q1, true);
    await settle();
    root.Finder.clear(view);
    // 3. 撤销、重做
    undo(view);
    await frame();
    redo(view);
    await frame();
    undo(view);
    await settle();
    // 4. 全选再收起
    view.dispatch({ selection: { anchor: 0, head: view.state.doc.length } });
    await frame();
    view.dispatch({ selection: { anchor: paragraphPos(view.state, 0.6) } });
    await settle();
    // 5. 小文档：Front Matter、目录、提示块、列表中的公式与代码、逐行移动光标、查找命中属性块
    editor.replaceDoc(SAMPLE);
    await settle(10);
    for (let n = 1; n <= view.state.doc.lines; n++) {
      view.dispatch({ selection: { anchor: view.state.doc.line(n).from } });
      await frame();
    }
    await root.Finder.search(view, { text: '示例', caseSensitive: false, wholeWord: false, regex: false }, true);
    await settle();
    root.Finder.clear(view);
    let q = await type(view.state.doc.line(8).to, ' 改');
    view.dispatch({ changes: { from: q - 2, to: q } });
    await settle();
    view.dispatch({ changes: { from: view.state.doc.line(4).from, to: view.state.doc.line(4).to + 1 } }); // 删掉 Front Matter 结束行
    await settle(5);
    undo(view);
    await settle(5);
    q = view.state.doc.line(24).from + 2;
    await type(q, '格');
    editor.setFocusMode(true);
    await type(view.state.doc.line(33).to, '专注');
    editor.setFocusMode(false);
    await settle();
  }

  /** 打开到可输入：openPath 开始到聚焦后的第一帧 */
  async function open(path) {
    const t0 = performance.now();
    await openPath(path);
    while (!(tabs.current && tabs.current.path === path && tabs.current.doc)) await frame();
    await frame();
    return performance.now() - t0;
  }

  async function run({ path = null, count = 300, moveCount = 200, verify = false } = {}) {
    const result = { ua: navigator.userAgent, when: new Date().toISOString() };
    if (verify) root.LivePreview.verifyIncremental = true; // 对拍：每次增量更新后整篇重建比较（耗时不代表真实性能）
    if (path) result.openMs = +(await open(path)).toFixed(1);
    const view = editor.view;
    result.lines = view.state.doc.lines;
    result.mode = editor.isSource() ? 'source' : 'live';
    const bar = document.querySelector('#external-bar');
    result.banner = bar.hidden ? null : bar.textContent;
    // 等后台解析与图表首次渲染安静下来
    for (let i = 0; i < 60; i++) await frame();
    const all = [];
    for (const [name, frac] of [
      ['start', 0.01],
      ['middle', 0.5],
      ['end', 0.97],
    ]) {
      const times = await typing(view, frac, count);
      all.push(...times);
      result[`type_${name}`] = stats(times);
    }
    result.type_all = stats(all);
    result.move = stats(await moves(view, moveCount));
    // 字数与大纲刷新在主线程上的同步耗时（FR-2503）：停顿后的这次刷新会挡住紧接着的按键
    const panels = [];
    for (let i = 0; i < 10; i++) {
      const t0 = performance.now();
      updatePanels();
      panels.push(performance.now() - t0);
      await frame();
    }
    result.panels = stats(panels);
    for (let i = 0; i < 30; i++) await frame();
    result.outline = document.querySelectorAll('#outline li').length;
    result.count = document.querySelector('#status-count').textContent;
    if (verify) {
      await scenarios(view);
      result.verify = root.LivePreview.verifyStats();
    }
    return result;
  }

  root.InkmarkBench = { run, stats };
  if (!root.__inkmarkBenchAuto) run().then((r) => console.log(JSON.stringify(r, null, 2)));
})(this);
