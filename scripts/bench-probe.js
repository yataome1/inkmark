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
    return { n: s.length, p50: +q(0.5).toFixed(2), p95: +q(0.95).toFixed(2), max: +s[s.length - 1].toFixed(2) };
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

  /** 文档中部相邻的表格、块公式、Mermaid 图与其间的段落 */
  function blockStops(state) {
    const CMx = root.CM;
    const tree = CMx.ensureSyntaxTree(state, state.doc.length, 5000) || CMx.syntaxTree(state);
    const start = Math.floor(state.doc.length / 2);
    const found = {};
    tree.iterate({
      from: start,
      enter(n) {
        if (n.name === 'Table' && !found.table) found.table = n.from;
        else if (n.name === 'MathBlock' && !found.math) found.math = n.from + 3;
        else if (n.name === 'FencedCode' && !found.mermaid && /^```mermaid/.test(state.sliceDoc(n.from, n.from + 10)))
          found.mermaid = n.from + 11;
        return !['Paragraph', 'FencedCode', 'Table', 'MathBlock'].includes(n.name);
      },
    });
    const stops = [];
    for (const key of ['table', 'math', 'mermaid']) {
      if (found[key] === undefined) continue;
      const line = state.doc.lineAt(found[key]);
      stops.push(state.doc.line(Math.max(1, line.number - 2)).to); // 块上方（段落或空行）
      stops.push(key === 'table' ? state.doc.line(line.number + 2).from + 2 : found[key]); // 块内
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
      times.push(timed(view, { selection: { anchor }, scrollIntoView: true, userEvent: 'select' }));
      await frame();
    }
    return times;
  }

  /** 打开到可输入：openPath 开始到聚焦后的第一帧 */
  async function open(path) {
    const t0 = performance.now();
    await openPath(path);
    while (!(tabs.current && tabs.current.path === path && tabs.current.doc)) await frame();
    await frame();
    return performance.now() - t0;
  }

  async function run({ path = null, count = 300, moveCount = 200 } = {}) {
    const result = { ua: navigator.userAgent, when: new Date().toISOString() };
    if (path) result.openMs = +(await open(path)).toFixed(1);
    const view = editor.view;
    result.lines = view.state.doc.lines;
    result.mode = editor.isSource() ? 'source' : 'live';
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
    return result;
  }

  root.InkmarkBench = { run, stats };
  if (!root.__inkmarkBenchAuto) run().then((r) => console.log(JSON.stringify(r, null, 2)));
})(this);
