// Markdown 排版命令（FR-012）：每个命令对应一个 CodeMirror 事务。
// 浏览器中挂到 window.EditorCommands，Node 中供测试 require。
'use strict';

(function (root) {
  const PREFIX = /^(\s*)(#{1,6}\s+|[-*+]\s+\[[ xX]\]\s+|[-*+]\s+|\d+[.)]\s+)?/;

  function cmOf() {
    return root.CM || globalThis.CM;
  }

  function selectedLines(state) {
    const { from, to } = state.selection.main;
    const first = state.doc.lineAt(from).number;
    const last = state.doc.lineAt(to).number;
    return Array.from({ length: last - first + 1 }, (_, i) => state.doc.line(first + i));
  }

  function toggleWrap(view, open, close = open) {
    const { EditorSelection } = cmOf();
    const { state } = view;
    view.dispatch(
      state.changeByRange((r) => {
        const before = state.sliceDoc(Math.max(0, r.from - open.length), r.from);
        const after = state.sliceDoc(r.to, r.to + close.length);
        const nested = open === '*' && state.sliceDoc(Math.max(0, r.from - 2), r.from) === '**' && state.sliceDoc(r.to, r.to + 2) === '**';
        if (before === open && after === close && !nested) {
          return {
            changes: [
              { from: r.from - open.length, to: r.from },
              { from: r.to, to: r.to + close.length },
            ],
            range: EditorSelection.range(r.from - open.length, r.to - open.length),
          };
        }
        return {
          changes: [
            { from: r.from, insert: open },
            { from: r.to, insert: close },
          ],
          range: EditorSelection.range(r.from + open.length, r.to + open.length),
        };
      }),
      { scrollIntoView: true },
    );
  }

  /** next(i) 为第 i 行的新前缀；所有选中行已是同类前缀（same）时去掉 */
  function setLinePrefix(view, next, same) {
    const { state } = view;
    const lines = selectedLines(state);
    const parsed = lines.map((l) => PREFIX.exec(l.text));
    const remove = same && parsed.every((m) => same.test(m[2] || ''));
    const changes = lines.map((l, i) => ({
      from: l.from + parsed[i][1].length,
      to: l.from + parsed[i][1].length + (parsed[i][2] || '').length,
      insert: remove ? '' : next(i),
    }));
    view.dispatch({ changes, scrollIntoView: true });
  }

  function toggleQuote(view) {
    const { state } = view;
    const lines = selectedLines(state);
    const all = lines.every((l) => /^\s*>/.test(l.text));
    const changes = lines.map((l) => {
      if (!all) return { from: l.from, insert: '> ' };
      const m = /^\s*>\s?/.exec(l.text);
      return { from: l.from, to: l.from + m[0].length };
    });
    view.dispatch({ changes, scrollIntoView: true });
  }

  /** 在独立的块中插入 before + 选中文字 + after，光标放在选中文字处 */
  function insertBlock(view, before, after) {
    const { EditorSelection } = cmOf();
    const { state } = view;
    const { from, to } = state.selection.main;
    const head = state.doc.lineAt(from);
    const tail = state.doc.lineAt(to);
    const lead = from > head.from ? '\n\n' : '';
    const trail = to < tail.to ? '\n\n' : '';
    const text = state.sliceDoc(from, to);
    const caret = from + lead.length + before.length;
    view.dispatch({
      changes: { from, to, insert: lead + before + text + after + trail },
      selection: EditorSelection.range(caret, caret + text.length),
      scrollIntoView: true,
    });
  }

  function insertLink(view) {
    const { EditorSelection } = cmOf();
    const { state } = view;
    view.dispatch(
      state.changeByRange((r) => {
        const text = state.sliceDoc(r.from, r.to);
        return {
          changes: { from: r.from, to: r.to, insert: `[${text}]()` },
          range: EditorSelection.cursor(text ? r.from + text.length + 3 : r.from + 1),
        };
      }),
      { scrollIntoView: true },
    );
  }

  // 每个排版命令、插入都是独立的一步撤销（US1-4），即使间隔很短
  function isolated(view, run) {
    const { isolateHistory } = cmOf();
    view.dispatch({ annotations: isolateHistory.of('full') });
    run();
    view.dispatch({ annotations: isolateHistory.of('full') });
  }

  function clearInlineFormat(view) {
    const { EditorSelection } = cmOf();
    const cellFmt = root.CellFormat || globalThis.CellFormat;
    const { state } = view;
    const { from, to } = state.selection.main;
    const targetFrom = from === to ? state.doc.lineAt(from).from : from;
    const targetTo = from === to ? state.doc.lineAt(from).to : to;
    const raw = state.sliceDoc(targetFrom, targetTo);
    const clean = cellFmt.stripInline(raw);
    if (clean === raw) return;
    view.dispatch({
      changes: { from: targetFrom, to: targetTo, insert: clean },
      selection:
        from === to ? EditorSelection.cursor(targetFrom + clean.length) : EditorSelection.range(targetFrom, targetFrom + clean.length),
      scrollIntoView: true,
    });
  }

  function formatCommands(view) {
    const tableUtils = root.TableUtils || globalThis.TableUtils;
    return {
      bold: () => toggleWrap(view, '**'),
      italic: () => toggleWrap(view, '*'),
      strike: () => toggleWrap(view, '~~'),
      underline: () => toggleWrap(view, '<u>', '</u>'),
      highlight: () => toggleWrap(view, '=='),
      'inline-code': () => toggleWrap(view, '`'),
      math: () => toggleWrap(view, '$'),
      link: () => insertLink(view),
      'clear-format': () => clearInlineFormat(view),
      heading: (n) => setLinePrefix(view, () => `${'#'.repeat(n)} `, new RegExp(`^#{${n}}\\s`)),
      paragraph: () => setLinePrefix(view, () => ''),
      quote: () => toggleQuote(view),
      list: () => setLinePrefix(view, () => '- ', /^[-*+]\s+(?!\[)/),
      'ordered-list': () => setLinePrefix(view, (i) => `${i + 1}. `, /^\d/),
      check: () => setLinePrefix(view, () => '- [ ] ', /\[[ xX]\]/),
      'code-block': () => insertBlock(view, '```\n', '\n```'),
      'math-block': () => insertBlock(view, '$$\n', '\n$$'),
      table: ({ rows, cols } = { rows: 3, cols: 3 }) => insertBlock(view, tableUtils.formatTable(tableUtils.createTable(rows, cols)), ''),
      line: () => insertBlock(view, '---', ''),
      alert: (type) => insertBlock(view, `> [!${type.toUpperCase()}]\n> `, ''), // specs/023 FR-2304
    };
  }

  const api = {
    isolated,
    toggleWrap,
    setLinePrefix,
    toggleQuote,
    insertBlock,
    insertLink,
    clearInlineFormat,
    formatCommands,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.EditorCommands = api;
})(this);
