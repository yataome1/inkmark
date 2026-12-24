// CodeMirror 6 编辑器（FR-601）：编辑状态即 Markdown 原文，换行统一为 LF（BOM、换行符由 doc-format.js 处理）。
/* global CM, LivePreview, Finder, EditorCommands, EditorPaste, Scrollbar, TextUtils, BlockEditor */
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
    undo,
    redo,
    undoDepth,
    redoDepth,
    selectAll,
    lineNumbers,
    highlightActiveLine,
    highlightActiveLineGutter,
  } = CM;

  const { isolated, formatCommands } = EditorCommands;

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
    const isDark = () => matchMedia('(prefers-color-scheme: dark)').matches;
    const paste = EditorPaste.create({ onPasteImages, savePastedImage, onStatus, onReadOnly });
    const cancelPendingPastes = () => paste.cancelPending();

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
            paste.mapRanges(u.changes);
            onChange();
          }),
          EditorView.domEventHandlers({ paste: paste.pasteHandler }),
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
        paste.pastePlainText(view, text);
      },
      /** 统一剪贴板粘贴入口（右键“粘贴”与 Ctrl+V 行为一致，FR-2010） */
      pasteClipboard({ html, text, files, plainOnly } = {}) {
        if (view.state.readOnly) return onReadOnly?.();
        if (plainOnly) return paste.pastePlainText(view, text || '');
        if (paste.tryPasteRich(view, html, files || [])) return;
        if (text) return paste.pastePlainText(view, text);
        if (files?.length) onPasteImages(files);
      },
      /** 标记下一次原生粘贴仅粘贴纯文本（macOS ⌘⇧V / 右键纯文本粘贴，FR-2009） */
      preparePlainPaste() {
        paste.setPlainOnce();
      },
      insert(text) {
        isolated(view, () => view.dispatch(view.state.replaceSelection(text), { scrollIntoView: true }));
      },
      /** 提交分栏弹窗编辑结果：单步可撤销且保持背景正文滚动位置不变（specs/031 FR-3105） */
      applyBlockEdit({ kind, source, isNew, from, to }) {
        if (view.state.readOnly) return onReadOnly?.();
        if (isNew) {
          const res = BlockEditor.buildBlockReplacement({ kind, source, isNew: true, docText: '', from: 0, to: 0 });
          if (res) EditorPaste.insertTableBlock(view, res.insert);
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
