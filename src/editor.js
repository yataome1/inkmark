// CodeMirror 6 编辑器（FR-601）：编辑状态即 Markdown 原文，换行统一为 LF（BOM、换行符由 doc-format.js 处理）。
/* global CM, LivePreview, Finder, TableUtils, PasteTable, HtmlToMd, CellFormat, Scrollbar, TextUtils, BlockEditor */
'use strict';

(function (root) {
  const {
    EditorState,
    EditorView,
    Compartment,
    history,
    defaultKeymap,
    historyKeymap,
    indentWithTab,
    keymap,
    markdown,
    markdownLanguage,
    placeholder,
    Decoration,
    EditorSelection,
    ViewPlugin,
    syntaxTree,
    ensureSyntaxTree,
    isolateHistory,
    undo,
    redo,
    undoDepth,
    redoDepth,
    selectAll,
    lineNumbers,
    highlightActiveLine,
    highlightActiveLineGutter,
  } = CM;

  // ---------------------------------------------------------------- 排版命令（FR-012）：每个命令一个事务

  function toggleWrap(view, open, close = open) {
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

  const selectedLines = (state) => {
    const { from, to } = state.selection.main;
    const first = state.doc.lineAt(from).number;
    const last = state.doc.lineAt(to).number;
    return Array.from({ length: last - first + 1 }, (_, i) => state.doc.line(first + i));
  };

  const PREFIX = /^(\s*)(#{1,6}\s+|[-*+]\s+\[[ xX]\]\s+|[-*+]\s+|\d+[.)]\s+)?/;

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
  const isolated = (view, run) => {
    view.dispatch({ annotations: isolateHistory.of('full') });
    run();
    view.dispatch({ annotations: isolateHistory.of('full') });
  };

  function clearInlineFormat(view) {
    const { state } = view;
    const { from, to } = state.selection.main;
    const targetFrom = from === to ? state.doc.lineAt(from).from : from;
    const targetTo = from === to ? state.doc.lineAt(from).to : to;
    const raw = state.sliceDoc(targetFrom, targetTo);
    const clean = CellFormat.stripInline(raw);
    if (clean === raw) return;
    view.dispatch({
      changes: { from: targetFrom, to: targetTo, insert: clean },
      selection:
        from === to ? EditorSelection.cursor(targetFrom + clean.length) : EditorSelection.range(targetFrom, targetFrom + clean.length),
      scrollIntoView: true,
    });
  }

  const formatCommands = (view) => ({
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
    table: ({ rows, cols } = { rows: 3, cols: 3 }) => insertBlock(view, TableUtils.formatTable(TableUtils.createTable(rows, cols)), ''),
    line: () => insertBlock(view, '---', ''),
    alert: (type) => insertBlock(view, `> [!${type.toUpperCase()}]\n> `, ''), // specs/023 FR-2304
  });

  // ---------------------------------------------------------------- 专注 / 打字机（FR-008）

  function activeBlockLines(view) {
    const { state } = view;
    const head = state.selection.main.head;
    let node = syntaxTree(state).resolveInner(head, 1);
    while (node.parent && node.parent.name !== 'Document') node = node.parent;
    const from = state.doc.lineAt(node.name === 'Document' ? head : Math.min(node.from, head)).number;
    const to = state.doc.lineAt(node.name === 'Document' ? head : Math.max(node.to, head)).number;
    const deco = [];
    for (let n = from; n <= to; n++) deco.push(Decoration.line({ class: 'im-active' }).range(state.doc.line(n).from));
    return Decoration.set(deco);
  }

  const focusMode = ViewPlugin.fromClass(
    class {
      constructor(view) {
        this.decorations = activeBlockLines(view);
      }
      update(u) {
        if (u.docChanged || u.selectionSet) this.decorations = activeBlockLines(u.view);
      }
    },
    { decorations: (v) => v.decorations },
  );

  const typewriterMode = EditorState.transactionExtender.of((tr) =>
    tr.docChanged || tr.selection ? { effects: EditorView.scrollIntoView(tr.newSelection.main.head, { y: 'center' }) } : null,
  );

  const PLAIN_PASTE_NODES = new Set(['FencedCode', 'CodeBlock', 'InlineCode', 'MathBlock', 'InlineMath', 'Table']);

  /** 光标或选区端点位于代码块、行内代码、数学公式或已有表格内时，不触发自动转表格（FR-2008） */
  function isPlainPasteContext(state) {
    const tree = syntaxTree(state);
    const { from, to } = state.selection.main;
    const hitAt = (pos, side) => {
      for (let n = tree.resolveInner(pos, side); n; n = n.parent) {
        if (PLAIN_PASTE_NODES.has(n.name)) return true;
      }
      return false;
    };
    return hitAt(from, -1) || hitAt(from, 1) || (to !== from && (hitAt(to, -1) || hitAt(to, 1)));
  }

  /** 在正文合适空行边界内插入 Markdown 块（表格、富文本粘贴），光标落在其下方新段落行，作为单步撤销（FR-2001、FR-2011、FR-2604） */
  function insertTableBlock(view, markdown, range = view.state.selection.main) {
    const { state } = view;
    const { from, to } = range;
    const head = state.doc.lineAt(from);
    const tail = state.doc.lineAt(to);
    const lead = from > head.from ? '\n\n' : head.number > 1 && state.doc.line(head.number - 1).text.trim() ? '\n' : '';
    const nextLine = tail.number < state.doc.lines ? state.doc.line(tail.number + 1) : null;
    const trail = to < tail.to ? '\n\n' : nextLine && !nextLine.text.trim() ? '\n' : '\n\n';
    const caret = from + lead.length + markdown.length + 2;
    isolated(view, () =>
      view.dispatch({
        changes: { from, to, insert: lead + markdown + trail },
        selection: EditorSelection.cursor(caret),
        userEvent: 'input.paste',
        scrollIntoView: true,
      }),
    );
  }

  // ---------------------------------------------------------------- Front Matter 重新解析（specs/023 research.md）

  const FRONT_MATTER_LIMIT = 65536;
  const markdownLang = () => markdown({ base: markdownLanguage, extensions: LivePreview.syntax });

  /** Front Matter 由无变有时，lezer 会复用开头旧的分隔线片段；在同一事务中重新配置语言，从头解析 */
  const frontMatterReparse = (langConf) =>
    EditorState.transactionExtender.of((tr) => {
      if (!tr.docChanged) return null;
      let near = false;
      tr.changes.iterChangedRanges((fromA) => {
        if (fromA < FRONT_MATTER_LIMIT) near = true;
      });
      if (!near || !/^(---|\+\+\+)\s*$/.test(tr.newDoc.line(1).text)) return null;
      const has = (doc) => !!TextUtils.frontMatter(doc.sliceString(0, FRONT_MATTER_LIMIT + 1));
      return has(tr.startState.doc) || !has(tr.newDoc) ? null : { effects: langConf.reconfigure(markdownLang()) };
    });

  /** 手打 $$ 闭合块级公式时，lezer 会复用上方旧的未闭合 $$ 段落；检测到变更行含独立 $$ 时刷新解析（specs/031） */
  const mathBlockReparse = (langConf) =>
    EditorState.transactionExtender.of((tr) => {
      if (!tr.docChanged) return null;
      let hit = false;
      tr.changes.iterChangedRanges((_fA, _tA, fB, tB) => {
        if (hit) return;
        const startLine = tr.newDoc.lineAt(fB).number;
        const endLine = tr.newDoc.lineAt(tB).number;
        for (let ln = startLine; ln <= endLine; ln++) {
          if (/^\s*\$\$\s*$/.test(tr.newDoc.line(ln).text)) {
            hit = true;
            return;
          }
        }
      });
      return hit ? { effects: langConf.reconfigure(markdownLang()) } : null;
    });

  function create(
    parent,
    { onChange, onPasteImages, savePastedImage, imageUrl, onStatus, onReadOnly, onEditBlock, onCopyBlock, onCopyBlockImage },
  ) {
    // 源代码模式移除即时渲染并显示行号与柔和当前行高亮，文本与选区不变（FR-607、FR-2901）
    const previewFor = (isSource) =>
      isSource
        ? [lineNumbers(), highlightActiveLine(), highlightActiveLineGutter()]
        : LivePreview.extension({ imageUrl, onEditBlock, onCopyBlock, onCopyBlockImage });
    const mode = new Compartment();
    const langConf = new Compartment();
    const focusConf = new Compartment();
    const typewriterConf = new Compartment();
    let focusOn = false;
    let typewriterOn = false;
    let nextPastePlain = false;
    const isDark = () => matchMedia('(prefers-color-scheme: dark)').matches;

    function pastePlainText(view, text) {
      if (!text) return;
      isolated(view, () => view.dispatch(view.state.replaceSelection(text), { userEvent: 'input.paste', scrollIntoView: true }));
    }

    // 富文本粘贴等待图片保存期间的插入位置：随文档修改映射；换入其他文档时取消（plan 设计要点 3）
    const pendingPastes = new Set();

    /** 带格式内容转为 Markdown 粘贴（specs/026 FR-2601..2604）；返回 true 表示已消费粘贴事件 */
    function tryPasteRich(view, html, files = []) {
      if (!html || !root.HtmlToMd || isPlainPasteContext(view.state)) return false;
      const res = HtmlToMd.convert(html);
      if (res.kind === 'table-only') return tryPasteHtmlTable(view, html); // specs/020，行为不变
      if (res.kind === 'too-large') onStatus?.('内容过大，已按纯文本粘贴');
      if (res.kind !== 'markdown' && res.kind !== 'image-only') return false;
      // 浏览器“复制图片”：交给粘贴图片流程，保存到图片文件夹（specs/011）
      if (res.kind === 'image-only' && files.some((f) => f.type.startsWith('image/'))) return false;
      const { from, to } = view.state.selection.main;
      const pos = { from, to, cancelled: false };
      const finish = (urls) => {
        pendingPastes.delete(pos);
        if (pos.cancelled) return onStatus?.('粘贴已取消');
        const md = res.images.length ? HtmlToMd.fillImages(res.markdown, res.images, urls) : res.markdown;
        const len = view.state.doc.length;
        const range = { from: Math.min(pos.from, len), to: Math.min(pos.to, len) };
        if (md) insertMarkdown(view, md, res.inline, range);
        const failed = urls.filter((u) => !u).length;
        if (failed) onStatus?.(`${failed} 张图片无法读取，已跳过`);
      };
      if (!res.images.length) {
        finish([]);
        return true;
      }
      pendingPastes.add(pos);
      Promise.allSettled(res.images.map((img) => (savePastedImage ? savePastedImage(img) : Promise.reject()))).then((list) =>
        finish(list.map((r) => (r.status === 'fulfilled' ? r.value : null))),
      );
      return true;
    }

    /** 只有一个段落时插入行内，否则作为独立的块；一步撤销 */
    function insertMarkdown(view, md, inline, range) {
      if (!inline) return insertTableBlock(view, md, range);
      isolated(view, () =>
        view.dispatch({
          changes: { from: range.from, to: range.to, insert: md },
          selection: EditorSelection.cursor(range.from + md.length),
          userEvent: 'input.paste',
          scrollIntoView: true,
        }),
      );
    }

    const cancelPendingPastes = () => {
      for (const p of pendingPastes) p.cancelled = true;
      pendingPastes.clear();
    };

    /** 尝试将剪贴板 HTML 表格转换为 GFM 表格；返回 true 表示已消费粘贴事件 */
    function tryPasteHtmlTable(view, html) {
      if (!html || !root.PasteTable || isPlainPasteContext(view.state)) return false;
      const res = PasteTable.fromHtml(html);
      if (res.kind === 'table') {
        insertTableBlock(view, res.markdown);
        if (res.merged) onStatus?.('已粘贴为表格（合并单元格已自动拆分）');
        return true;
      }
      if (res.kind === 'too-large') {
        onStatus?.('表格过大，已按纯文本粘贴');
      }
      return false;
    }

    // 打开时光标放在 Front Matter 之后，属性块默认收起（specs/023 US1-1）
    const initialCaret = (doc) => {
      const fm = TextUtils.frontMatter(doc);
      return fm ? EditorSelection.cursor(Math.min(fm.end + 1, doc.length)) : undefined;
    };

    const newState = (doc, readOnly, source = false, caret = null) =>
      EditorState.create({
        doc,
        selection: caret === null ? initialCaret(doc) : EditorSelection.cursor(caret),
        extensions: [
          // 只读文档（specs/013 FR-1304）：changeFilter 兜底拦截菜单命令等直接派发的修改
          readOnly ? [EditorState.readOnly.of(true), EditorState.changeFilter.of(() => false)] : [],
          history({ newGroupDelay: 500 }), // FR-603
          keymap.of([...defaultKeymap, ...historyKeymap, indentWithTab]),
          langConf.of(markdownLang()),
          frontMatterReparse(langConf),
          mathBlockReparse(langConf),
          EditorView.lineWrapping,
          placeholder('开始写作…'),
          mode.of(previewFor(source)),
          focusConf.of(focusOn ? focusMode : []),
          typewriterConf.of(typewriterOn ? typewriterMode : []),
          Finder.extension,
          EditorView.updateListener.of((u) => {
            if (!u.docChanged) return;
            for (const p of pendingPastes) Object.assign(p, TextUtils.mapPasteRange(p, u.changes));
            onChange();
          }),
          EditorView.domEventHandlers({
            paste(e, v) {
              if (e.target?.closest?.('.im-table')) {
                nextPastePlain = false;
                return false;
              }
              if (v.state.readOnly) {
                nextPastePlain = false;
                e.preventDefault();
                onReadOnly?.();
                return true;
              }
              const plainOnly = nextPastePlain;
              nextPastePlain = false;
              const html = e.clipboardData.getData('text/html');
              const hasText = e.clipboardData.types.includes('text/plain');
              const text = hasText ? e.clipboardData.getData('text/plain') : '';
              if (plainOnly) {
                e.preventDefault();
                pastePlainText(v, text);
                return true;
              }
              const images = [...e.clipboardData.files].filter((f) => f.type.startsWith('image/'));
              // Inkmark 复制的表格（data-inkmark="table"）粘回正文时无损还原原 Markdown 表格（specs/028 US1-2）
              if (html && /data-inkmark=["']table["']/i.test(html) && text.trim() && !isPlainPasteContext(v.state)) {
                e.preventDefault();
                insertTableBlock(v, text.replace(/\r\n/g, '\n').trim());
                return true;
              }
              if (tryPasteRich(v, html, images)) {
                e.preventDefault();
                return true;
              }
              if (hasText) return false;
              if (!images.length) return false;
              e.preventDefault();
              onPasteImages(images);
              return true;
            },
          }),
        ],
      });

    /** 一个标签的编辑进度：EditorState 含文档、选区和撤销历史（FR-803） */
    /** caret：恢复快照时的光标位置（specs/022），首次显示时滚动到该处 */
    function createDoc(text, readOnly = false, source = false, caret = null) {
      const at = Number.isInteger(caret) && caret >= 0 ? Math.min(caret, text.length) : null;
      const state = newState(text, readOnly, source, at);
      return { state, saved: state.doc, source, scroll: null, initialCaret: at, dark: isDark(), focusOn, typewriterOn };
    }

    let current = createDoc('');
    const view = new EditorView({ parent, state: current.state });
    const docOf = (doc) => (doc === current ? view.state.doc : doc.state.doc);
    Scrollbar.attach(view.scrollDOM, view.contentDOM, parent);

    // 恢复快照首次显示时把光标居中：大文档超过 CodeMirror 虚拟高度上限后，
    // 单次 scrollIntoView 会因视口外行高重算发生偏移，连续几帧按实际位置微调直至稳定（specs/022）
    let settleToken = 0;
    const cancelSettle = () => {
      settleToken++;
    };
    view.scrollDOM.addEventListener('wheel', cancelSettle, { passive: true });
    view.scrollDOM.addEventListener('pointerdown', cancelSettle, { passive: true });
    view.contentDOM.addEventListener('keydown', cancelSettle, { passive: true });

    function settleCaret(doc, pos) {
      const mine = ++settleToken;
      let tries = 0;
      const check = () => {
        if (mine !== settleToken || doc !== current) return;
        view.requestMeasure({
          read(v) {
            const rect = v.scrollDOM.getBoundingClientRect();
            const block = v.lineBlockAt(pos);
            return v.documentTop + block.top + block.height / 2 - rect.top - rect.height / 2;
          },
          write(delta, v) {
            if (mine !== settleToken || doc !== current) return;
            if (Math.abs(delta) > 8) {
              const before = v.scrollDOM.scrollTop;
              v.scrollDOM.scrollTop = before + delta;
              if (Math.abs(v.scrollDOM.scrollTop - before) < 1) return;
            }
            if (++tries < 8) requestAnimationFrame(check);
          },
        });
      };
      requestAnimationFrame(check);
    }

    matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
      current.dark = isDark();
      view.dispatch({ effects: LivePreview.refresh.of(null) });
    });

    /** 换入另一个文档；未激活的文档只保留状态，不占用 DOM（NFR-802） */
    function activate(doc) {
      if (doc === current) return;
      cancelSettle();
      cancelPendingPastes();
      current.state = view.state;
      current.scroll = view.scrollSnapshot();
      current = doc;
      LivePreview.clearJump();
      view.setState(doc.state);
      const effects = [];
      if (doc.focusOn !== focusOn) effects.push(focusConf.reconfigure(focusOn ? focusMode : []));
      if (doc.typewriterOn !== typewriterOn) effects.push(typewriterConf.reconfigure(typewriterOn ? typewriterMode : []));
      if (doc.dark !== isDark()) effects.push(LivePreview.refresh.of(null));
      doc.focusOn = focusOn;
      doc.typewriterOn = typewriterOn;
      doc.dark = isDark();
      const caret = doc.initialCaret;
      doc.initialCaret = null;
      if (caret !== null) effects.push(EditorView.scrollIntoView(caret, { y: 'center' }));
      else if (doc.scroll) effects.push(doc.scroll);
      else view.scrollDOM.scrollTop = 0;
      if (effects.length) view.dispatch({ effects });
      if (caret !== null) settleCaret(doc, caret);
    }

    return {
      dom: view.contentDOM,
      format: Object.fromEntries(
        Object.entries(formatCommands(view)).map(([name, run]) => [
          name,
          (arg) => {
            if (name === 'math-block' && !current.source && onEditBlock) {
              const { from, to } = view.state.selection.main;
              const selected = from < to ? view.state.sliceDoc(from, to) : undefined;
              onEditBlock({ kind: 'math', source: selected, isNew: true, view });
              return;
            }
            isolated(view, () => run(arg));
          },
        ]),
      ),
      setFocusMode(on) {
        focusOn = on;
        current.focusOn = on;
        view.dispatch({ effects: focusConf.reconfigure(on ? focusMode : []) });
      },
      setTypewriterMode(on) {
        typewriterOn = on;
        current.typewriterOn = on;
        view.dispatch({ effects: typewriterConf.reconfigure(on ? typewriterMode : []) });
      },
      view,
      getValue: () => view.state.doc.toString(),
      getSelectionText: () => view.state.sliceDoc(view.state.selection.main.from, view.state.selection.main.to),
      /** 复制为富文本的内容（specs/026 FR-2606）：选区；没有选区时整篇，不含 Front Matter（specs/023） */
      copySource() {
        const { from, to } = view.state.selection.main;
        if (from !== to) return view.state.sliceDoc(from, to);
        const text = view.state.doc.toString();
        const fm = TextUtils.frontMatter(text);
        return fm ? text.slice(fm.end).replace(/^(\r?\n)+/, '') : text;
      },
      createDoc,
      activate,
      docText: (doc) => docOf(doc).toString(),
      isDocDirty: (doc) => !!doc && (!doc.saved || !doc.saved.eq(docOf(doc))), // 懒加载前 doc 为 null
      isDirty: () => !current.saved || !current.saved.eq(view.state.doc),
      markSaved(doc = current, saved = docOf(doc)) {
        doc.saved = saved;
      },
      /** 文档内容的版本：CodeMirror 的 Text 不可变，内容未变时为同一对象（specs/022 快照去重） */
      docRevision: (doc) => docOf(doc),
      /** 光标位置（写入恢复快照，specs/022） */
      docCursor: (doc) => (doc === current ? view.state : doc.state).selection.main.head,
      /** 以 text 为已保存基准（specs/022：恢复的标签以磁盘当前内容为基准）；null 表示始终未保存 */
      setSavedText(doc, text) {
        doc.saved = text === null ? null : EditorState.create({ doc: text }).doc;
      },
      /**
       * 当前文档内容改为 text：一步可撤销的编辑，不改变已保存基准（specs/022 恢复此版本）。
       * 只替换不同的部分，光标按修改映射：留在不同之处，相同部分中的光标不动
       */
      replaceDoc(text) {
        const changes = TextUtils.diffRange(view.state.doc.toString(), text);
        isolated(view, () => view.dispatch({ changes, scrollIntoView: true }));
      },
      /** 外部删除时标记为未保存，保留当前编辑内容（FR-1808） */
      markUnsaved(doc = current) {
        doc.saved = null;
      },
      /** 外部更新时重新加载内容：重置撤销历史与已保存基准，尽量保持滚动位置与模式（FR-1802、FR-1803） */
      reloadDoc(doc, text) {
        const isCurrent = doc === current;
        const readOnly = isCurrent ? view.state.readOnly : doc.state.readOnly;
        const nextState = newState(text, readOnly, doc.source);
        doc.dark = isDark();
        doc.focusOn = focusOn;
        doc.typewriterOn = typewriterOn;
        if (!isCurrent) {
          doc.state = nextState;
          doc.saved = nextState.doc;
          return;
        }
        cancelPendingPastes();
        const before = view.coordsAtPos(view.state.selection.main.head);
        const boxTop = view.scrollDOM.getBoundingClientRect().top;
        const relY = before ? Math.max(16, Math.round(before.top - boxTop)) : null;
        const head = Math.min(view.state.selection.main.head, text.length);
        const withSel = nextState.update({ selection: EditorSelection.cursor(head) }).state;
        doc.state = withSel;
        doc.saved = withSel.doc;
        doc.scroll = null;
        LivePreview.clearJump();
        view.setState(withSel);
        // 大文档重建 EditorState 后行高会重新估算，按光标位置对齐滚动而非硬写旧像素 scrollTop
        const effect = EditorView.scrollIntoView(head, relY !== null ? { y: 'start', yMargin: relY } : { y: 'center' });
        view.dispatch({ effects: effect });
        requestAnimationFrame(() => {
          if (doc === current) view.dispatch({ effects: effect });
        });
      },
      isSource: () => current.source,
      isReadOnly: () => view.state.readOnly,
      toggleSource() {
        current.source = !current.source;
        view.dispatch({ effects: mode.reconfigure(previewFor(current.source)) });
      },
      /** 整篇文档中 Markdown 图片的地址与位置（specs/011）：[{ from, to, src }] */
      imageRefs() {
        const { state } = view;
        const tree = ensureSyntaxTree(state, state.doc.length, 5000) ?? syntaxTree(state);
        const out = [];
        tree.iterate({
          enter(n) {
            if (n.name !== 'Image') return;
            const url = n.node.getChild('URL');
            if (url) out.push({ from: url.from, to: url.to, src: state.sliceDoc(url.from, url.to).replace(/^<(.*)>$/, '$1') });
          },
        });
        return out;
      },
      /** 一次替换多处，作为一步撤销 */
      replaceRanges(edits) {
        isolated(view, () => view.dispatch({ changes: edits }));
      },
      // 右键菜单（specs/014 FR-1402）：与快捷键使用同一撤销历史
      undo: () => undo(view),
      redo: () => redo(view),
      canUndo: () => undoDepth(view.state) > 0,
      canRedo: () => redoDepth(view.state) > 0,
      selectAll: () => selectAll(view),
      pasteText(text) {
        if (view.state.readOnly) return onReadOnly?.();
        pastePlainText(view, text);
      },
      /** 统一剪贴板粘贴入口（右键“粘贴”与 Ctrl+V 行为一致，FR-2010） */
      pasteClipboard({ html, text, files, plainOnly } = {}) {
        if (view.state.readOnly) return onReadOnly?.();
        if (plainOnly) return pastePlainText(view, text || '');
        if (tryPasteRich(view, html, files || [])) return;
        if (text) return pastePlainText(view, text);
        if (files?.length) onPasteImages(files);
      },
      /** 标记下一次原生粘贴仅粘贴纯文本（macOS ⌘⇧V / 右键纯文本粘贴，FR-2009） */
      preparePlainPaste() {
        nextPastePlain = true;
      },
      insert(text) {
        isolated(view, () => view.dispatch(view.state.replaceSelection(text), { scrollIntoView: true }));
      },
      /** 提交分栏弹窗编辑结果：单步可撤销且保持背景正文滚动位置不变（specs/031 FR-3105） */
      applyBlockEdit({ kind, source, isNew, from, to }) {
        if (view.state.readOnly) return onReadOnly?.();
        if (isNew) {
          const res = BlockEditor.buildBlockReplacement({ kind, source, isNew: true, docText: '', from: 0, to: 0 });
          if (res) insertTableBlock(view, res.insert);
          return;
        }
        const docText = view.state.doc.toString();
        const res = BlockEditor.buildBlockReplacement({ kind, source, isNew: false, docText, from, to });
        if (!res) return;
        const savedTop = view.scrollDOM.scrollTop;
        isolated(view, () => view.dispatch({ changes: res, userEvent: 'input' }));
        requestAnimationFrame(() => {
          view.scrollDOM.scrollTop = savedTop;
        });
      },
      /** line 为 0 起始行号 */
      scrollToLine(line) {
        const { from } = view.state.doc.line(Math.min(line + 1, view.state.doc.lines));
        LivePreview.jumpTo(view, from);
      },
      /** 滚动到第 line 行（0 起始）并把光标放到行首（specs/023 FR-2306） */
      jumpToLine(line) {
        const { from } = view.state.doc.line(Math.min(line + 1, view.state.doc.lines));
        view.dispatch({ selection: EditorSelection.cursor(from) });
        LivePreview.jumpTo(view, from);
        view.focus();
      },
      /** 第 line 行（0 起始）中 [from, to) 列选中并滚动到可见（specs/024 US2-4） */
      revealRange(line, from, to) {
        const l = view.state.doc.line(Math.min(line + 1, view.state.doc.lines));
        const a = Math.min(l.from + from, l.to);
        const b = Math.min(l.from + to, l.to);
        if (!current.source && LivePreview.revealInTable(view, a, b)) return;
        view.dispatch({ selection: EditorSelection.range(a, b) });
        LivePreview.jumpTo(view, a);
        view.focus();
      },
      focus: () => view.focus(),
    };
  }

  root.Editor = { create };
})(this);
